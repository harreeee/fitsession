-- Programs with descriptions in both languages, draft workouts, and grouped prescriptions.
-- Additive: every new column is empty for the workouts that exist today, and they behave as before.
--
-- workout_programs           one row per program: names, goal, schedule and tracks.
-- workout_templates          English text, draft/ready, the track inside the program.
-- *_items.plan               the full prescription: block, rounds, ranges, RIR, both rests, options.
--                            sets, reps and rest_seconds stay the values that coaches edit.
begin;
create table if not exists public.workout_programs (
  id uuid primary key default gen_random_uuid(),
  program_key text not null unique check (char_length(program_key) between 1 and 80),
  revision integer not null default 1 check (revision > 0),
  sort_order smallint not null default 0,
  name_vi text not null check (char_length(btrim(name_vi)) between 1 and 60),
  name_en text not null check (char_length(btrim(name_en)) between 1 and 60),
  description_vi text, description_en text,
  goal_vi text, goal_en text,
  phase text,
  duration_weeks smallint check (duration_weeks between 1 and 52),
  details jsonb not null default '{}' check (jsonb_typeof(details) = 'object'),
  created_at timestamptz not null default now()
);
alter table public.workout_programs enable row level security;
-- Same readers as the library. Nobody writes from the app.
drop policy if exists workout_programs_staff_read on public.workout_programs;
create policy workout_programs_staff_read on public.workout_programs for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));
revoke all on public.workout_programs from public, anon, authenticated;
grant select on public.workout_programs to authenticated;
grant all on public.workout_programs to service_role;

alter table public.workout_templates
  add column if not exists program_id uuid references public.workout_programs(id) on delete set null,
  add column if not exists track_key text check (char_length(track_key) between 1 and 40),
  add column if not exists title_en text check (char_length(btrim(title_en)) between 1 and 120),
  add column if not exists description_en text check (char_length(description_en) <= 2000),
  add column if not exists status text not null default 'ready' check (status in ('draft', 'ready')),
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object');
create index if not exists workout_templates_program_idx on public.workout_templates (program_id);
alter table public.workout_template_items
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object' and char_length(plan::text) <= 8000);
alter table public.client_workouts
  add column if not exists title_en text check (char_length(btrim(title_en)) between 1 and 120),
  add column if not exists notes_en text check (char_length(notes_en) <= 2000),
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object');
alter table public.client_workout_items
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object' and char_length(plan::text) <= 8000);

-- Drafts are approved by an admin or manager; the place in a program is set by the import.
create or replace function fxa_private.workout_template_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and (new.status, new.program_id, new.track_key) is distinct from (old.status, old.program_id, old.track_key)
    and coalesce(public.current_user_role(), '') not in ('admin', 'manager') then
    raise exception 'Only an admin or manager can approve a draft workout.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists workout_template_guard on public.workout_templates;
create trigger workout_template_guard before update on public.workout_templates
  for each row execute function fxa_private.workout_template_guard();

-- Two tracks of one program (GM and GM+) are never active together for a client.
create or replace function fxa_private.client_workout_track_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active' and new.plan ->> 'track_key' is not null then
    perform pg_advisory_xact_lock(hashtextextended('fxa-track/' || new.client_id, 0));
    if exists (
      select 1 from public.client_workouts w
      where w.client_id = new.client_id and w.id <> new.id and w.status = 'active'
        and w.plan ->> 'program_key' = new.plan ->> 'program_key' and w.plan ->> 'track_key' <> new.plan ->> 'track_key'
    ) then
      raise exception 'TRACK_CONFLICT' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists client_workout_track_guard on public.client_workouts;
create trigger client_workout_track_guard before insert or update of status, plan on public.client_workouts
  for each row execute function fxa_private.client_workout_track_guard();

drop function if exists public.assign_workout_template(uuid, uuid, text, text);
create or replace function public.assign_workout_template(
  p_client_id uuid,
  p_template_id uuid,
  p_mode text default 'pt',
  p_title text default null,
  p_optional_blocks integer[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_template public.workout_templates%rowtype;
  v_workout_id uuid;
begin
  if not public.fxa_can_coach_client(p_client_id) then
    raise exception 'You are not assigned to this client.' using errcode = '42501';
  end if;
  if coalesce(p_mode, '') not in ('pt', 'self') then
    raise exception 'Mode must be pt or self.';
  end if;
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'Client not found.';
  end if;
  select * into v_template from public.workout_templates where id = p_template_id and is_active;
  if v_template.id is null then
    raise exception 'Workout template not found.';
  end if;
  if v_template.status <> 'ready' then
    raise exception 'TEMPLATE_DRAFT' using errcode = 'P0001';
  end if;
  -- Optional blocks are left out unless the coach chose them.
  if exists (
    select 1 from unnest(p_optional_blocks) b
    where not exists (select 1 from public.workout_template_items i where i.template_id = v_template.id
      and (i.plan #>> '{block,order}')::integer = b and (i.plan #>> '{block,optional}')::boolean)
  ) then
    raise exception 'Optional block not found.';
  end if;

  insert into public.client_workouts (client_id, template_id, title, title_en, mode, notes, notes_en, plan, assigned_by)
  values (p_client_id, v_template.id, coalesce(nullif(btrim(p_title), ''), v_template.title),
    case when nullif(btrim(p_title), '') is null then v_template.title_en end, p_mode, v_template.description, v_template.description_en,
    case when v_template.plan is not null then v_template.plan || jsonb_build_object('track_key', v_template.track_key,
      'program_key', (select p.program_key from public.workout_programs p where p.id = v_template.program_id)) end, v_user)
  returning id into v_workout_id;

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, notes, plan)
  select v_workout_id, (row_number() over (order by i.position) - 1)::integer, e.id, e.name, e.name_en, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes, i.plan
  from public.workout_template_items i
  join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = v_template.id
    and (not coalesce((i.plan #>> '{block,optional}')::boolean, false) or (i.plan #>> '{block,order}')::integer = any (p_optional_blocks))
  order by i.position;

  return v_workout_id;
end;
$$;

create or replace function public.save_workout_template(p_template_id uuid, p_expected_updated_at timestamptz, p_template jsonb, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  v_template public.workout_templates%rowtype;
begin
  perform fxa_private.check_workout_items(p_items);
  if char_length(btrim(coalesce(p_template ->> 'title', ''))) not between 1 and 120 then
    raise exception 'The template needs a title.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where not exists (select 1 from public.workout_exercises e where e.id = nullif(i ->> 'exercise_id', '')::uuid)
  ) then
    raise exception 'Exercise not found.';
  end if;

  if p_template_id is null then
    insert into public.workout_templates (title, title_en, description, description_en, level, created_by)
    values (btrim(p_template ->> 'title'), nullif(btrim(p_template ->> 'title_en'), ''), nullif(btrim(p_template ->> 'description'), ''), nullif(btrim(p_template ->> 'description_en'), ''), nullif(p_template ->> 'level', ''), v_user)
    returning * into v_template;
  else
    select * into v_template from public.workout_templates where id = p_template_id for update;
    if v_template.id is null then
      raise exception 'Workout template not found.';
    end if;
    if p_expected_updated_at is distinct from v_template.updated_at then
      raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
    end if;
    -- A page opened before this version does not send the plan details; saving from it would drop them.
    if exists (select 1 from public.workout_template_items i where i.template_id = v_template.id and i.plan is not null)
      and not exists (select 1 from jsonb_array_elements(p_items) i where i ? 'plan') then
      raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
    end if;
    update public.workout_templates
       set title = btrim(p_template ->> 'title'), description = nullif(btrim(p_template ->> 'description'), ''),
           title_en = case when p_template ? 'title_en' then nullif(btrim(p_template ->> 'title_en'), '') else title_en end,
           description_en = case when p_template ? 'description_en' then nullif(btrim(p_template ->> 'description_en'), '') else description_en end,
           level = nullif(p_template ->> 'level', ''), updated_at = clock_timestamp()
     where id = v_template.id;
    delete from public.workout_template_items where template_id = v_template.id;
  end if;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes, plan)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), ''), nullif(i.v -> 'plan', 'null'::jsonb)
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;

create or replace function public.save_client_workout_items(p_workout_id uuid, p_expected_updated_at timestamptz, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workout public.client_workouts%rowtype;
  v_keep uuid[];
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  select * into v_workout from public.client_workouts where id = p_workout_id for update;
  if v_workout.id is null or not public.fxa_can_coach_client(v_workout.client_id) then
    raise exception 'You are not assigned to this client.' using errcode = '42501';
  end if;
  if p_expected_updated_at is distinct from v_workout.updated_at then
    raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
  end if;
  perform fxa_private.check_workout_items(p_items);
  if exists (select 1 from jsonb_array_elements(p_items) i where btrim(coalesce(i ->> 'exercise_name', '')) = '') then
    raise exception 'Every exercise needs a name.';
  end if;

  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_keep
  from jsonb_array_elements(p_items) i where nullif(i ->> 'id', '') is not null;
  if exists (
    select 1 from unnest(v_keep) k
    where not exists (select 1 from public.client_workout_items x where x.id = k and x.client_workout_id = v_workout.id)
  ) then
    raise exception 'Exercise does not belong to this workout.';
  end if;

  delete from public.client_workout_items where client_workout_id = v_workout.id and not (id = any (v_keep));

  update public.client_workout_items x
     set plan = case when x.exercise_id is not distinct from nullif(i.v ->> 'exercise_id', '')::uuid then x.plan
           -- Another exercise: what was written about the earlier one no longer applies.
           else x.plan - 'exercise_key' - 'coach_note' - 'method_options' - 'substitution_candidates_en' end,
         position = i.ord - 1, exercise_id = nullif(i.v ->> 'exercise_id', '')::uuid, exercise_name = btrim(i.v ->> 'exercise_name'),
         exercise_name_en = nullif(btrim(i.v ->> 'exercise_name_en'), ''), video_url = nullif(i.v ->> 'video_url', ''),
         sets = (i.v ->> 'sets')::integer, reps = btrim(i.v ->> 'reps'), rest_seconds = (i.v ->> 'rest_seconds')::integer,
         target_kg = (i.v ->> 'target_kg')::numeric, notes = nullif(btrim(i.v ->> 'notes'), '')
    from jsonb_array_elements(p_items) with ordinality as i(v, ord)
   where x.id = nullif(i.v ->> 'id', '')::uuid;

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, target_kg, notes)
  select v_workout.id, i.ord - 1, nullif(i.v ->> 'exercise_id', '')::uuid, btrim(i.v ->> 'exercise_name'),
         nullif(btrim(i.v ->> 'exercise_name_en'), ''), nullif(i.v ->> 'video_url', ''), (i.v ->> 'sets')::integer,
         btrim(i.v ->> 'reps'), (i.v ->> 'rest_seconds')::integer, (i.v ->> 'target_kg')::numeric, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord)
  where nullif(i.v ->> 'id', '') is null;

  update public.client_workouts set updated_at = clock_timestamp() where id = v_workout.id;
end;
$$;

revoke execute on function public.assign_workout_template(uuid, uuid, text, text, integer[]) from public, anon;
grant execute on function public.assign_workout_template(uuid, uuid, text, text, integer[]) to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
