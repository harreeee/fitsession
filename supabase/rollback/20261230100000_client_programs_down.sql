-- Undoes 20261230100000_client_programs. Clients keep every workout and every recorded session, but
-- the program itself (order, cycles, skips, who did what) is lost: copy the client_programs,
-- client_program_skips and client_program_events tables first if they are in use.
begin;
drop function if exists public.assign_workouts(uuid, uuid, jsonb, boolean), public.assign_client_program(uuid, uuid, text, jsonb, integer, uuid), public.set_client_program_status(uuid, timestamptz, text),
  public.save_client_program(uuid, timestamptz, jsonb, integer), public.skip_program_workout(uuid, uuid, integer, boolean), public.set_program_session_counted(uuid, boolean),
  public.training_overview(uuid[]), public.client_program_history(uuid);

create or replace function fxa_private.client_workout_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_id <> old.client_id then
    raise exception 'A workout cannot move to another client.';
  end if;
  return new;
end;
$$;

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

create or replace function public.log_workout_session(
  p_client_workout_id uuid,
  p_sets jsonb,
  p_notes text default null,
  p_request_id uuid default null,
  p_performed_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_workout public.client_workouts%rowtype;
  v_session_id uuid;
  v_set jsonb;
  v_item public.client_workout_items%rowtype;
  v_weight numeric;
  v_reps integer;
  v_set_no integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Request id required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 43));
  select id into v_session_id from public.workout_sessions where request_id = p_request_id and logged_by = auth.uid();
  if v_session_id is not null then
    return v_session_id;
  end if;

  select * into v_workout from public.client_workouts where id = p_client_workout_id;
  v_user := fxa_private.require_workout_recorder(v_workout);

  if p_sets is null or jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then
    raise exception 'Add at least one set.';
  end if;
  if p_notes is not null and char_length(p_notes) > 2000 then
    raise exception 'Notes are too long.';
  end if;
  if p_performed_at is not null and (p_performed_at > now() + interval '10 minutes' or p_performed_at < now() - interval '14 days') then
    raise exception 'Workout date must be within the last 14 days.';
  end if;

  insert into public.workout_sessions (client_workout_id, client_id, mode, performed_at, logged_by, notes, request_id)
  values (v_workout.id, v_workout.client_id, v_workout.mode, coalesce(p_performed_at, now()), v_user, nullif(btrim(p_notes), ''), p_request_id)
  returning id into v_session_id;

  for v_set in select * from jsonb_array_elements(p_sets) loop
    select * into v_item from public.client_workout_items
    where id = (v_set ->> 'item_id')::uuid and client_workout_id = v_workout.id;
    if v_item.id is null then
      raise exception 'Exercise does not belong to this workout.';
    end if;
    v_set_no := (v_set ->> 'set_no')::integer;
    v_weight := nullif(v_set ->> 'weight_kg', '')::numeric;
    v_reps := nullif(v_set ->> 'reps', '')::integer;
    if v_set_no is null or v_set_no not between 1 and 20 then
      raise exception 'Invalid set number.';
    end if;
    if v_weight is not null and v_weight not between 0 and 1000 then
      raise exception 'Weight must be between 0 and 1000 kg.';
    end if;
    if v_reps is not null and v_reps not between 0 and 200 then
      raise exception 'Reps must be between 0 and 200.';
    end if;
    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps)
    values (v_session_id, v_item.id, v_item.exercise_name, v_item.exercise_name_en, v_set_no, v_weight, v_reps);
  end loop;

  delete from public.workout_drafts where client_workout_id = v_workout.id and user_id = v_user and request_id = p_request_id;
  return v_session_id;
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
  update public.workout_templates
     set program = case when p_template ? 'program' then nullif(btrim(p_template ->> 'program'), '') else program end,
         title_en = case when p_template ? 'title_en' then nullif(btrim(p_template ->> 'title_en'), '') else title_en end,
         goal = case when p_template ? 'goal' then nullif(btrim(p_template ->> 'goal'), '') else goal end,
         goal_en = case when p_template ? 'goal_en' then nullif(btrim(p_template ->> 'goal_en'), '') else goal_en end,
         minutes = case when p_template ? 'minutes' then nullif(p_template ->> 'minutes', '')::integer else minutes end
   where id = v_template.id;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;

drop function if exists fxa_private.cycle_for_session(uuid, timestamptz), fxa_private.finish_program_if_done(uuid), fxa_private.end_program(uuid, text, text), fxa_private.program_event(uuid, text, text),
  fxa_private.program_cycle_full(uuid, integer), fxa_private.program_days(uuid, integer), fxa_private.copy_template(uuid, uuid, text, text, uuid, uuid, integer, boolean),
  fxa_private.open_program_for_change(uuid, timestamptz, boolean), fxa_private.require_program_coach(uuid);
alter table public.workout_sessions drop column if exists client_program_id, drop column if exists program_cycle, drop column if exists program_counted;
alter table public.client_workouts drop column if exists client_program_id, drop column if exists program_position, drop column if exists program_counts, drop column if exists assign_request_id, drop column if exists title_en;
drop table if exists public.client_program_events, public.client_program_skips, public.client_programs;
alter table public.workout_templates drop column if exists program_day, drop column if exists program_extra;
drop index if exists public.workout_sessions_workout_idx;
do $do$
declare t text;
begin
  foreach t in array array['workout_exercises', 'workout_templates', 'workout_template_items'] loop
    execute format('drop policy if exists %1$s_staff_read on public.%1$s', t);
    execute format('drop policy if exists %1$s_coach_write on public.%1$s', t);
  end loop;
end
$do$;
create policy workout_exercises_staff_all on public.workout_exercises for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));

create policy workout_templates_staff_all on public.workout_templates for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));

create policy workout_template_items_staff_all on public.workout_template_items for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
drop policy if exists workout_programs_staff_insert on public.workout_programs;
drop policy if exists workout_programs_staff_update on public.workout_programs;
create policy workout_programs_staff_insert on public.workout_programs for insert to authenticated
  with check ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));

create policy workout_programs_staff_update on public.workout_programs for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));
commit;
