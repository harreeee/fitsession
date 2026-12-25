-- Rollback of 20261225100000_v32_m1_foundation.sql. Run 20261225110000_v32_m1_lockdown_down.sql first
-- if step B was applied, and redeploy the previous app version.
-- The permission fixes on the older functions (sections 1 and 2) are kept on purpose.
-- Deletes unfinished workout drafts; no finished record is removed.
begin;
drop function if exists public.save_meal(uuid, uuid, integer, jsonb, jsonb);
drop function if exists public.review_meal(uuid, integer, text, text);
drop function if exists public.save_workout_template(uuid, timestamptz, jsonb, jsonb);
drop function if exists public.save_client_workout_items(uuid, timestamptz, jsonb);
drop function if exists public.save_workout_draft(uuid, uuid, integer, jsonb);
drop function if exists public.fxa_staff_names(uuid[]);
drop function if exists public.fxa_staff_directory();
drop function if exists public.fxa_nutrition_overview(date);
drop trigger if exists meals_insert_guard on public.meals;
drop trigger if exists meals_not_future on public.meals;
drop trigger if exists body_weight_not_future on public.body_weight_entries;
drop trigger if exists body_measurements_not_future on public.body_measurements;
drop trigger if exists activity_not_future on public.activity_entries;
drop trigger if exists recovery_not_future on public.recovery_logs;
drop trigger if exists client_workout_guard on public.client_workouts;
drop trigger if exists profiles_deactivation_guard on public.profiles;
drop function if exists fxa_private.meal_insert_guard();
drop function if exists fxa_private.reject_future_entry();
drop function if exists fxa_private.client_workout_guard();
drop function if exists fxa_private.profile_deactivation_guard();
drop table if exists public.workout_drafts;
drop policy if exists client_workouts_coach_read on public.client_workouts;
drop policy if exists client_workouts_coach_update on public.client_workouts;
drop policy if exists client_workout_items_coach_read on public.client_workout_items;
drop policy if exists workout_sessions_coach_read on public.workout_sessions;
drop policy if exists workout_set_logs_coach_read on public.workout_set_logs;
create policy client_workouts_staff_all on public.client_workouts for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy client_workout_items_staff_all on public.client_workout_items for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_sessions_staff_read on public.workout_sessions for select to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_set_logs_staff_read on public.workout_set_logs for select to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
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
  v_user uuid;
  v_template public.workout_templates%rowtype;
  v_workout_id uuid;
begin
  v_user := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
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

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, video_url, sets, reps, rest_seconds, notes)
  select v_workout_id, i.position, e.id, e.name, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes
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
  v_user uuid := auth.uid();
  v_role text;
  v_workout public.client_workouts%rowtype;
  v_session_id uuid;
  v_set jsonb;
  v_item public.client_workout_items%rowtype;
  v_weight numeric;
  v_reps integer;
  v_set_no integer;
begin
  v_role := public.current_user_role();
  if v_user is null or v_role is null then
    raise exception 'Sign in required.';
  end if;
  if p_request_id is null then
    raise exception 'Request id required.';
  end if;

  select id into v_session_id from public.workout_sessions where request_id = p_request_id;
  if v_session_id is not null then
    return v_session_id;
  end if;

  select * into v_workout from public.client_workouts where id = p_client_workout_id;
  if v_workout.id is null or v_workout.status <> 'active' then
    raise exception 'Workout not found.';
  end if;

  if v_role = 'client' then
    if not exists (select 1 from public.clients where id = v_workout.client_id and profile_id = v_user) then
      raise exception 'Workout not found.';
    end if;
    if v_workout.mode <> 'self' then
      raise exception 'This workout is recorded by your trainer.';
    end if;
  elsif v_role not in ('admin', 'manager', 'trainer', 'nutrition_coach') then
    raise exception 'Access denied.';
  end if;

  if jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then
    raise exception 'Add at least one set.';
  end if;
  if p_notes is not null and char_length(p_notes) > 2000 then
    raise exception 'Notes are too long.';
  end if;
  if p_performed_at is not null and (p_performed_at > now() + interval '1 hour' or p_performed_at < now() - interval '14 days') then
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
    insert into public.workout_set_logs (session_id, item_id, exercise_name, set_no, weight_kg, reps)
    values (v_session_id, v_item.id, v_item.exercise_name, v_set_no, v_weight, v_reps);
  end loop;

  return v_session_id;
end;
$$;
drop function if exists fxa_private.require_workout_recorder(public.client_workouts);
drop function if exists fxa_private.check_workout_items(jsonb);
create or replace function fxa_private.progress_entry_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by then
    raise exception 'Client, source and author of an entry cannot change.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create or replace function fxa_private.meal_update_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_client boolean := public.fxa_is_own_client(old.client_id);
  v_content_changed boolean :=
    new.eaten_at is distinct from old.eaten_at or new.meal_type is distinct from old.meal_type
    or new.mode is distinct from old.mode or new.photo_path is distinct from old.photo_path
    or new.notes is distinct from old.notes;
begin
  -- Updates made by meal_items_touch (nested trigger) carry the reopen already.
  if pg_trigger_depth() > 1 then
    new.updated_at := now();
    return new;
  end if;

  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by
     or new.created_at <> old.created_at or new.copied_from is distinct from old.copied_from then
    raise exception 'Client, source and author of a meal cannot change.';
  end if;

  if v_is_client then
    -- Clients never write the review; any content change reopens it.
    new.review_status := old.review_status;
    new.coach_feedback := old.coach_feedback;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.reviewed_version := old.reviewed_version;
    if v_content_changed then
      new.version := old.version + 1;
      new.review_status := 'pending';
    else
      new.version := old.version;
    end if;
  elsif auth.uid() is not null then
    -- Coaching staff: review fields only, stamped with who and which version.
    if v_content_changed or new.version <> old.version then
      raise exception 'Coaching staff can review a meal but not change it.';
    end if;
    if new.review_status is distinct from old.review_status or new.coach_feedback is distinct from old.coach_feedback then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
      new.reviewed_version := old.version;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;
-- Added columns (profiles.deactivated_at, meals.request_id, exercise_name_en) are harmless and stay.
commit;
