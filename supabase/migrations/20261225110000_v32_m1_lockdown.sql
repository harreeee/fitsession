-- V3.2 Milestone 1, step 3 of 3: remove the old broad access.
-- Apply right after the app version that uses the functions from step 2 is live.
-- No row is changed. Rollback: supabase/rollback/20261225110000_v32_m1_lockdown_down.sql

-- 1. Staff profile rows: names come from fxa_staff_names() / fxa_staff_directory() now.
drop policy if exists fxa_interim_staff_names on public.profiles;

-- 2. Client records: PTs and nutrition coaches read every client (owner decision 2026-12-24)
-- except a colleague's own record; the note can be changed for assigned clients only.
drop policy if exists trainers_and_admins_can_read_clients on public.clients;
drop policy if exists clients_select_staff_roles on public.clients;
drop policy if exists staff_update_client_note_only on public.clients;
create policy clients_coach_read on public.clients for select to authenticated
  using (id in (select public.fxa_viewable_client_ids()));
create policy clients_coach_note_update on public.clients for update to authenticated
  using (id in (select public.fxa_my_client_ids()))
  with check (id in (select public.fxa_my_client_ids()));

-- 3. Session records: a coach's own sessions plus those of clients they may view.
drop policy if exists "Admin staff can view session history" on public.session_history;
drop policy if exists "staff can read session history" on public.session_history;
create policy session_history_coach_read on public.session_history for select to authenticated
  using (
    (trainer_id = auth.uid() and public.current_user_role() in ('trainer', 'nutrition_coach'))
    or client_id in (select public.fxa_viewable_client_ids())
  );
drop policy if exists trainers_and_admins_can_read_logs on public.session_logs;
drop policy if exists trainers_and_admins_can_insert_logs on public.session_logs;
drop policy if exists session_logs_trainer_insert on public.session_logs;
drop policy if exists session_logs_select_trainer_own on public.session_logs;
create policy session_logs_coach_read on public.session_logs for select to authenticated
  using (
    (trainer_id = auth.uid() and public.current_user_role() in ('trainer', 'nutrition_coach'))
    or client_id in (select public.fxa_viewable_client_ids())
  );

-- 4. Packages; purchases (prices and debt) are for management only.
drop policy if exists session_packages_select_staff_roles on public.session_packages;
drop policy if exists "staff can read session packages" on public.session_packages;
drop policy if exists trainers_and_admins_can_read_packages on public.session_packages;
create policy session_packages_coach_read on public.session_packages for select to authenticated
  using (client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists client_purchases_select_staff_roles on public.client_purchases;

-- 5. Meals and workout contents change only through the atomic functions.
drop policy if exists meals_coach_review on public.meals;
drop policy if exists meals_client_insert on public.meals;
drop policy if exists meals_client_update on public.meals;
drop policy if exists meal_items_client_write on public.meal_items;
drop policy if exists client_workout_items_coach_write on public.client_workout_items;
revoke insert, update on public.meals from authenticated;
revoke insert, update, delete on public.meal_items from authenticated;
revoke insert, update, delete on public.workout_template_items from authenticated;
revoke insert, update, delete on public.client_workout_items from authenticated;
revoke insert, delete on public.client_workouts from authenticated;
