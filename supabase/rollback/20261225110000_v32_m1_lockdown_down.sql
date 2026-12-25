-- Rollback of 20261225110000_v32_m1_lockdown.sql, for when the previous app version must run
-- again. It returns only what that version needs to write meals and workouts, plus staff names.
-- Prices, client notes of unassigned clients and staff contact details stay closed to coaches.
begin;
create policy fxa_interim_staff_names on public.profiles for select to authenticated using (role <> 'client');
create policy meals_client_insert on public.meals for insert to authenticated
  with check (public.fxa_is_own_client(client_id) and source = 'client' and recorded_by = auth.uid()
    and review_status = 'pending' and reviewed_by is null and coach_feedback is null);
create policy meals_client_update on public.meals for update to authenticated
  using (public.fxa_is_own_client(client_id))
  with check (public.fxa_is_own_client(client_id));
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id));
create policy meal_items_client_write on public.meal_items for all to authenticated
  using (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)))
  with check (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)));
create policy client_workout_items_coach_write on public.client_workout_items for all to authenticated
  using (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)))
  with check (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)));
grant insert, update on public.meals to authenticated;
grant insert, update, delete on public.meal_items, public.workout_template_items, public.client_workout_items to authenticated;
grant insert, delete on public.client_workouts to authenticated;
commit;
