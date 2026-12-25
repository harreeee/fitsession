-- Rollback of 20261225110000_v32_m1_lockdown.sql: gives the previous app version its access back.
-- This reopens the profile exposure; use only while the older app version must run.
begin;
create policy "Authenticated users can read profiles" on public.profiles for select to authenticated using (true);
create policy meals_client_insert on public.meals for insert to authenticated
  with check (public.fxa_is_own_client(client_id) and source = 'client' and recorded_by = auth.uid()
    and review_status = 'pending' and reviewed_by is null and coach_feedback is null);
create policy meals_client_update on public.meals for update to authenticated
  using (public.fxa_is_own_client(client_id))
  with check (public.fxa_is_own_client(client_id));
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id));
create policy meal_items_client_write on public.meal_items for all to authenticated
  using (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)))
  with check (exists (select 1 from public.meals m where m.id = meal_id and public.fxa_is_own_client(m.client_id)));
grant insert, update on public.meals to authenticated;
grant insert, update, delete on public.meal_items, public.workout_template_items, public.client_workout_items to authenticated;
grant insert, delete on public.client_workouts to authenticated;
commit;
