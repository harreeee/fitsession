-- Undo of 20261227200000_workout_plan_details.sql. Run the undo of the handbook import first.
-- Put the earlier app version back before this. Block, RIR and range details on client copies are
-- removed; their exercises, sets, reps, rest and records stay.
begin;
do $$ begin
  if exists (select 1 from public.workout_templates where program_id is not null) then
    raise exception 'Undo the handbook import first (20261227210000).';
  end if;
end $$;
drop trigger if exists workout_template_guard on public.workout_templates;
drop function if exists fxa_private.workout_template_guard();
drop trigger if exists client_workout_track_guard on public.client_workouts;
drop function if exists fxa_private.client_workout_track_guard();
drop function if exists public.assign_workout_template(uuid, uuid, text, text, integer[]);
create or replace function public.assign_workout_template(
  p_client_id uuid,
  p_template_id uuid,
  p_mode text default 'pt',
  p_title text default null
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

  insert into public.client_workouts (client_id, template_id, title, mode, notes, assigned_by)
  values (p_client_id, v_template.id, coalesce(nullif(btrim(p_title), ''), v_template.title), p_mode, v_template.description, v_user)
  returning id into v_workout_id;

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, notes)
  select v_workout_id, i.position, e.id, e.name, e.name_en, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes
  from public.workout_template_items i
  join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = v_template.id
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
    update public.workout_templates
       set title = btrim(p_template ->> 'title'), description = nullif(btrim(p_template ->> 'description'), ''),
           level = nullif(p_template ->> 'level', ''), updated_at = clock_timestamp()
     where id = v_template.id;
    delete from public.workout_template_items where template_id = v_template.id;
  end if;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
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
     set position = i.ord - 1, exercise_id = nullif(i.v ->> 'exercise_id', '')::uuid, exercise_name = btrim(i.v ->> 'exercise_name'),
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
alter table public.client_workout_items drop column if exists plan;
alter table public.client_workouts drop column if exists plan, drop column if exists notes_en, drop column if exists title_en;
alter table public.workout_template_items drop column if exists plan;
alter table public.workout_templates drop column if exists plan, drop column if exists status, drop column if exists description_en,
  drop column if exists title_en, drop column if exists track_key, drop column if exists program_id;
drop table if exists public.workout_programs;
revoke execute on function public.assign_workout_template(uuid, uuid, text, text) from public, anon;
grant execute on function public.assign_workout_template(uuid, uuid, text, text) to authenticated, service_role;
notify pgrst, 'reload schema';
commit;
