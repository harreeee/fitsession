-- Draft workouts, tracks and grouped prescriptions for the workout library.
-- Additive; needs 20261230100000_client_programs. Every new column is empty for the workouts that
-- exist today, and they behave as before.
--
-- workout_programs           program_key, revision and details: schedule, tracks, criteria, notes.
-- workout_templates          draft/ready, the track inside the program, English description, session notes.
-- *_items.plan               the full prescription: block, rounds, ranges, RIR, both rests, options.
--                            sets, reps and rest_seconds stay the values that coaches edit.
begin;
alter table public.workout_programs
  add column if not exists program_key text check (char_length(program_key) between 1 and 80),
  add column if not exists revision integer check (revision > 0),
  add column if not exists details jsonb check (jsonb_typeof(details) = 'object');
create unique index if not exists workout_programs_key on public.workout_programs (program_key);
alter table public.workout_templates
  add column if not exists track_key text check (char_length(track_key) between 1 and 40),
  add column if not exists description_en text check (char_length(description_en) <= 2000),
  add column if not exists status text not null default 'ready' check (status in ('draft', 'ready')),
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object');
alter table public.workout_template_items
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object' and char_length(plan::text) <= 8000);
alter table public.client_workouts
  add column if not exists notes_en text check (char_length(notes_en) <= 2000),
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object');
alter table public.client_workout_items
  add column if not exists plan jsonb check (jsonb_typeof(plan) = 'object' and char_length(plan::text) <= 8000);

-- An admin approves drafts; the track is set by the import.
create or replace function fxa_private.workout_template_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if auth.uid() is not null and (new.status, new.track_key) is distinct from (old.status, old.track_key)
    and coalesce(public.current_user_role(), '') <> 'admin' then
    raise exception 'Only an admin can approve a draft workout.' using errcode = '42501';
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
    perform pg_advisory_xact_lock(hashtextextended('fxa-assign/' || new.client_id, 0));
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

-- The functions below are those of 20261230100000 and 20261225100000, now also carrying the plan.
drop function if exists fxa_private.copy_template(uuid, uuid, text, text, uuid, uuid, integer, boolean);
create or replace function fxa_private.copy_template(p_client uuid, p_template uuid, p_mode text, p_title text, p_request uuid,
  p_program uuid default null, p_position integer default null, p_counts boolean default true, p_optional jsonb default '[]')
returns uuid
language plpgsql set search_path = ''
as $$
declare
  t public.workout_templates%rowtype;
  v_id uuid;
begin
  if coalesce(p_mode, '') not in ('pt', 'self') then raise exception 'Mode must be pt or self.'; end if;
  select * into t from public.workout_templates where id = p_template and is_active;
  if t.id is null then raise exception 'Workout template not found.'; end if;
  if t.status <> 'ready' then raise exception 'TEMPLATE_DRAFT' using errcode = 'P0001'; end if;
  -- Optional blocks are left out unless the coach chose them.
  if exists (select 1 from jsonb_array_elements_text(coalesce(p_optional, '[]')) b where not exists (
    select 1 from public.workout_template_items i where i.template_id = t.id and (i.plan #>> '{block,order}') = b and (i.plan #>> '{block,optional}')::boolean)) then
    raise exception 'Optional block not found.';
  end if;
  insert into public.client_workouts (client_id, template_id, title, title_en, mode, notes, notes_en, plan, assigned_by, assign_request_id, client_program_id, program_position, program_counts)
  values (p_client, t.id, coalesce(nullif(btrim(p_title), ''), t.title), case when nullif(btrim(p_title), '') is null then nullif(btrim(t.title_en), '') end,
    p_mode, t.description, t.description_en,
    case when t.plan is not null then t.plan || jsonb_strip_nulls(jsonb_build_object('track_key', t.track_key)) end, auth.uid(), p_request, p_program, p_position, p_counts)
  returning id into v_id;
  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, notes, plan)
  select v_id, (row_number() over (order by i.position) - 1)::integer, e.id, e.name, e.name_en, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes, i.plan
  from public.workout_template_items i join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = t.id
    and (not coalesce((i.plan #>> '{block,optional}')::boolean, false) or coalesce(p_optional, '[]') @> (i.plan #> '{block,order}'))
  order by i.position;
  return v_id;
end;
$$;

create or replace function public.assign_workouts(p_request_id uuid, p_client_id uuid, p_items jsonb, p_allow_duplicate boolean default false)
returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_item jsonb;
  v_same text;
begin
  perform fxa_private.require_program_coach(p_client_id);
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select array_agg(id order by created_at, id) into v_ids from public.client_workouts where assign_request_id = p_request_id and client_id = p_client_id;
  if v_ids is not null then return v_ids; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not coalesce(p_allow_duplicate, false) then
    select string_agg(distinct w.title, ', ') into v_same from public.client_workouts w
      where w.client_id = p_client_id and w.status = 'active' and w.template_id in (select (i ->> 'template_id')::uuid from jsonb_array_elements(p_items) i);
    if v_same is not null then raise exception 'WORKOUT_DUPLICATE: %', v_same using errcode = 'P0001'; end if;
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_ids := v_ids || fxa_private.copy_template(p_client_id, (v_item ->> 'template_id')::uuid, coalesce(v_item ->> 'mode', 'pt'), v_item ->> 'title', p_request_id, p_optional => coalesce(v_item -> 'optional_blocks', '[]'));
  end loop;
  return v_ids;
end;
$$;

create or replace function public.assign_client_program(p_request_id uuid, p_client_id uuid, p_program text, p_days jsonb, p_end_after integer default null, p_replace uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_open uuid;
  v_info public.workout_programs%rowtype;
  d record;
begin
  perform fxa_private.require_program_coach(p_client_id);
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select id into v_id from public.client_programs where request_id = p_request_id and client_id = p_client_id;
  if v_id is not null then return v_id; end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not exists (select 1 from jsonb_array_elements(p_days) i where coalesce((i ->> 'counts')::boolean, true)) then raise exception 'A program needs at least one main workout.'; end if;
  if exists (select 1 from jsonb_array_elements(p_days) i where not exists (
    select 1 from public.workout_templates t where t.id = (i ->> 'template_id')::uuid and t.is_active and t.program = p_program)) then
    raise exception 'Workout is not part of this program.';
  end if;
  select id into v_open from public.client_programs where client_id = p_client_id and status in ('active', 'paused') for update;
  if v_open is distinct from p_replace then
    raise exception '%', case when p_replace is null then 'PROGRAM_EXISTS' else 'PROGRAM_CHANGED' end using errcode = 'P0001';
  end if;
  if v_open is not null then perform fxa_private.end_program(v_open, 'archived', 'replaced'); end if;

  select * into v_info from public.workout_programs where name = p_program;
  insert into public.client_programs (client_id, source_program, title, title_en, end_after, request_id, assigned_by)
  values (p_client_id, v_info.name, coalesce(v_info.title, p_program), v_info.title_en, p_end_after, p_request_id, auth.uid())
  returning id into v_id;
  for d in select v, ord from jsonb_array_elements(p_days) with ordinality as i(v, ord) loop
    perform fxa_private.copy_template(p_client_id, (d.v ->> 'template_id')::uuid, coalesce(d.v ->> 'mode', 'pt'), null, p_request_id, v_id, d.ord::integer - 1, coalesce((d.v ->> 'counts')::boolean, true), coalesce(d.v -> 'optional_blocks', '[]'));
  end loop;
  perform fxa_private.program_event(v_id, 'assigned');
  return v_id;
end;
$$;

create or replace function public.save_client_program(p_id uuid, p_expected_updated_at timestamptz, p_days jsonb, p_end_after integer default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.client_programs%rowtype := fxa_private.open_program_for_change(p_id, p_expected_updated_at);
  v_keep uuid[];
  d record;
begin
  if p.status not in ('active', 'paused') then raise exception 'This program has ended.'; end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not exists (select 1 from jsonb_array_elements(p_days) i where coalesce((i ->> 'counts')::boolean, true)) then raise exception 'A program needs at least one main workout.'; end if;
  if exists (select 1 from jsonb_array_elements(p_days) i where coalesce(i ->> 'mode', 'pt') not in ('pt', 'self')) then raise exception 'Mode must be pt or self.'; end if;
  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_keep from jsonb_array_elements(p_days) i where nullif(i ->> 'id', '') is not null;
  if (select count(distinct k) from unnest(v_keep) k) <> cardinality(v_keep) or exists (select 1 from unnest(v_keep) k where not exists (
    select 1 from public.client_workouts w where w.id = k and w.client_id = p.client_id and w.status = 'active' and (w.client_program_id = p.id or w.program_position is null))) then
    raise exception 'Workout is not part of this program.';
  end if;
  update public.client_workouts set program_position = null, status = 'archived', updated_at = clock_timestamp()
    where client_program_id = p.id and program_position is not null and not (id = any (v_keep));
  for d in select v, ord from jsonb_array_elements(p_days) with ordinality as i(v, ord) loop
    if nullif(d.v ->> 'id', '') is not null then
      update public.client_workouts set client_program_id = p.id, program_position = d.ord - 1, program_counts = coalesce((d.v ->> 'counts')::boolean, true),
          mode = coalesce(d.v ->> 'mode', 'pt') where id = (d.v ->> 'id')::uuid;
    else
      perform fxa_private.copy_template(p.client_id, (d.v ->> 'template_id')::uuid, coalesce(d.v ->> 'mode', 'pt'), null, null, p.id, d.ord::integer - 1, coalesce((d.v ->> 'counts')::boolean, true), coalesce(d.v -> 'optional_blocks', '[]'));
    end if;
  end loop;
  update public.client_programs set end_after = p_end_after, updated_at = clock_timestamp() where id = p.id;
  if p_end_after < p.cycle then raise exception 'The program is already past that cycle.'; end if;
  perform fxa_private.program_event(p.id, 'edited');
  perform fxa_private.finish_program_if_done(p.id);
end;
$$;

create or replace function public.save_workout_template(p_template_id uuid, p_expected_updated_at timestamptz, p_template jsonb, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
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
    insert into public.workout_templates (title, description, level, created_by)
    values (btrim(p_template ->> 'title'), nullif(btrim(p_template ->> 'description'), ''), nullif(p_template ->> 'level', ''), v_user)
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
           level = nullif(p_template ->> 'level', ''), updated_at = clock_timestamp()
     where id = v_template.id;
    delete from public.workout_template_items where template_id = v_template.id;
  end if;
  update public.workout_templates
     set program = case when p_template ? 'program' then nullif(btrim(p_template ->> 'program'), '') else program end,
         title_en = case when p_template ? 'title_en' then nullif(btrim(p_template ->> 'title_en'), '') else title_en end,
         description_en = case when p_template ? 'description_en' then nullif(btrim(p_template ->> 'description_en'), '') else description_en end,
         goal = case when p_template ? 'goal' then nullif(btrim(p_template ->> 'goal'), '') else goal end,
         goal_en = case when p_template ? 'goal_en' then nullif(btrim(p_template ->> 'goal_en'), '') else goal_en end,
         minutes = case when p_template ? 'minutes' then nullif(p_template ->> 'minutes', '')::integer else minutes end
   where id = v_template.id;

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

revoke all on function fxa_private.copy_template(uuid, uuid, text, text, uuid, uuid, integer, boolean, jsonb), fxa_private.workout_template_guard(), fxa_private.client_workout_track_guard() from public, anon, authenticated;
notify pgrst, 'reload schema';
commit;
