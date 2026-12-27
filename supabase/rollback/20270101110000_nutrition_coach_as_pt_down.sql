-- Undo of 20270101110000_nutrition_coach_as_pt.sql. Put the previous app version back first.
-- Clients whose PT is a nutrition coach keep that assignment on record; choose a PT for them after this.
begin;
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
select pg_temp.patch_function('public', 'fxa_can_coach_client', 'auth.uid() in (c.assigned_nutrition_coach_id, c.assigned_trainer_id))', 'c.assigned_nutrition_coach_id = auth.uid())');
select pg_temp.patch_function('public', 'fxa_my_client_ids', 'auth.uid() in (c.assigned_nutrition_coach_id, c.assigned_trainer_id))', 'c.assigned_nutrition_coach_id = auth.uid())');
select pg_temp.patch_function('fxa_private', 'fxa_reserve_booking', 'id=p_trainer_id and role in (''trainer'',''nutrition_coach'')', 'id=p_trainer_id and role=''trainer''');
select pg_temp.patch_function('public', 'fxa_block_time', 'array[''trainer'',''nutrition_coach'',''admin'']', 'array[''trainer'',''admin'']');
select pg_temp.patch_function('public', 'fxa_save_availability', 'array[''trainer'',''nutrition_coach'',''admin'']', 'array[''trainer'',''admin'']');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'array[''client'',''trainer'',''nutrition_coach'',''admin'']', 'array[''client'',''trainer'',''admin'']');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'if r in (''trainer'',''nutrition_coach'') and', 'if r=''trainer'' and');
select pg_temp.patch_function('public', 'fxa_cancel_booking', 'if r in (''admin'',''trainer'',''nutrition_coach'') and', 'if r in (''admin'',''trainer'') and');
select pg_temp.patch_function('fxa_private', 'require_goal_setter', 'public.fxa_coaches_nutrition(p_client_id)', 'public.fxa_can_coach_client(p_client_id)');
select pg_temp.patch_function('public', 'review_meal', 'public.fxa_coaches_nutrition(v_meal.client_id)', 'public.fxa_can_coach_client(v_meal.client_id)');

drop policy if exists fxa_booking_read on public.bookings;
create policy fxa_booking_read on public.bookings for select to authenticated using (
  exists (select 1 from public.profiles where id = auth.uid() and role in ('admin', 'manager'))
  or (trainer_id = auth.uid() and exists (select 1 from public.profiles where id = auth.uid() and role in ('trainer')))
  or exists (select 1 from public.clients where clients.id = bookings.client_id and clients.profile_id = auth.uid()));
drop policy if exists meals_coach_review on public.meals;
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id));
drop function if exists public.fxa_coaches_nutrition(uuid);
commit;
