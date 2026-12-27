-- A nutrition coach can also be a client's PT: chosen as PT, giving workouts, own hours and bookings.
-- Needs 20261226100000 and 20261230100000. No data changes: nobody is made a PT by this.
--
-- Nutrition goals and official meal reviews stay with the client's own nutrition coach. A nutrition
-- coach who is only the PT reads them, like any PT.
begin;
create or replace function public.fxa_coaches_nutrition(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.fxa_can_coach_client(p_client_id) and (public.current_user_role() is distinct from 'nutrition_coach'
    or exists (select 1 from public.clients c where c.id = p_client_id and c.assigned_nutrition_coach_id = auth.uid()));
$$;
revoke all on function public.fxa_coaches_nutrition(uuid) from public, anon;
grant execute on function public.fxa_coaches_nutrition(uuid) to authenticated, service_role;

-- Edits the live text of a function in place, so nothing else in it can change; an unexpected
-- text stops the whole migration.
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void
language plpgsql
as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  elsif strpos(v_def, p_to) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('public', 'fxa_can_coach_client', 'c.assigned_nutrition_coach_id = auth.uid())', 'auth.uid() in (c.assigned_nutrition_coach_id, c.assigned_trainer_id))');
select pg_temp.patch_function('public', 'fxa_my_client_ids', 'c.assigned_nutrition_coach_id = auth.uid())', 'auth.uid() in (c.assigned_nutrition_coach_id, c.assigned_trainer_id))');
select pg_temp.patch_function('fxa_private', 'fxa_reserve_booking', 'id=p_trainer_id and role=''trainer''', 'id=p_trainer_id and role in (''trainer'',''nutrition_coach'')');
select pg_temp.patch_function('public', 'fxa_block_time', 'array[''trainer'',''admin'']', 'array[''trainer'',''nutrition_coach'',''admin'']');
select pg_temp.patch_function('public', 'fxa_save_availability', 'array[''trainer'',''admin'']', 'array[''trainer'',''nutrition_coach'',''admin'']');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'array[''client'',''trainer'',''admin'']', 'array[''client'',''trainer'',''nutrition_coach'',''admin'']');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'if r=''trainer'' and', 'if r in (''trainer'',''nutrition_coach'') and');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'if r in (''admin'',''trainer'') and', 'if r in (''admin'',''trainer'',''nutrition_coach'') and');
select pg_temp.patch_function('fxa_private', 'require_goal_setter', 'public.fxa_can_coach_client(p_client_id)', 'public.fxa_coaches_nutrition(p_client_id)');
select pg_temp.patch_function('public', 'review_meal', 'public.fxa_can_coach_client(v_meal.client_id)', 'public.fxa_coaches_nutrition(v_meal.client_id)');

drop policy if exists fxa_booking_read on public.bookings;
create policy fxa_booking_read on public.bookings for select to authenticated using (
  exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'manager'))
  or (trainer_id = auth.uid() and exists (select 1 from public.profiles where id = auth.uid() and role in ('trainer', 'nutrition_coach')))
  or exists (select 1 from public.clients where clients.id = bookings.client_id and clients.profile_id = auth.uid()));
drop policy if exists meals_coach_review on public.meals;
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_coaches_nutrition(client_id))
  with check (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_coaches_nutrition(client_id));
commit;
