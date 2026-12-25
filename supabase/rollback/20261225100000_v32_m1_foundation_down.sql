-- Rollback of 20261225100000_v32_m1_foundation.sql. Run 20261225110000_v32_m1_lockdown_down.sql first
-- if step 3 was applied, and redeploy the previous app version.
-- The hotfix (step 1) is kept on purpose, and so is assignment-based access to workouts:
-- undoing them would reopen known holes. Reactivate deactivated staff before running this.
-- Deletes unfinished workout drafts and substitute grants; no finished record is removed.
begin;
drop function if exists public.save_meal(uuid, uuid, integer, jsonb, jsonb);
drop function if exists public.review_meal(uuid, integer, text, text);
drop function if exists public.save_workout_template(uuid, timestamptz, jsonb, jsonb);
drop function if exists public.save_client_workout_items(uuid, timestamptz, jsonb);
drop function if exists public.save_workout_draft(uuid, uuid, integer, jsonb);
do $do$
begin
  if exists (select 1 from public.profiles where role = 'deactivated') then
    raise exception 'Reactivate or re-role deactivated staff first.';
  end if;
end
$do$;
drop function if exists public.fxa_set_staff_active(uuid, uuid, boolean);
drop function if exists public.fxa_grant_session_access(uuid, uuid, timestamptz, timestamptz, text);
drop function if exists public.fxa_revoke_session_access(uuid);
drop function if exists public.fxa_resolve_past_booking(uuid, text, uuid, text);
drop function if exists public.fxa_coach_mismatches();
drop function if exists public.fxa_set_nutrition_coach(uuid, uuid);
drop trigger if exists clients_sync_follow_up_coach on public.clients;
drop function if exists fxa_private.sync_follow_up_coach();
drop function if exists public.fxa_my_clients();
drop function if exists public.fxa_client_names(uuid[]);
update public.session_access_grants set revoked_at = now() where revoked_at is null;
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
truncate public.workout_drafts;
drop policy if exists client_workouts_coach_read on public.client_workouts;
drop policy if exists client_workouts_coach_update on public.client_workouts;
drop policy if exists client_workout_items_coach_read on public.client_workout_items;
drop policy if exists workout_sessions_coach_read on public.workout_sessions;
drop policy if exists workout_set_logs_coach_read on public.workout_set_logs;
create policy client_workouts_coach_all on public.client_workouts for all to authenticated
  using (public.fxa_can_coach_client(client_id)) with check (public.fxa_can_coach_client(client_id));
create policy client_workout_items_coach_all on public.client_workout_items for all to authenticated
  using (exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)))
  with check (exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)));
create policy workout_sessions_coach_read on public.workout_sessions for select to authenticated using (public.fxa_can_coach_client(client_id));
create policy workout_set_logs_coach_read on public.workout_set_logs for select to authenticated
  using (exists (select 1 from public.workout_sessions s where s.id = session_id and public.fxa_can_coach_client(s.client_id)));
-- assign_workout_template() and log_workout_session() keep their new versions: same signature,
-- and the old ones did not check the assignment. Only the draft clean-up inside
-- log_workout_session() needs the drafts table, so that table stays (empty).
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
