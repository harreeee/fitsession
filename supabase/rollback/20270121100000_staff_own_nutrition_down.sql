-- Undo of 20270121100000_staff_own_nutrition. It deletes the trainers' own targets, meal plans and meals; export them first:
--   select * from staff_meals; select * from staff_meal_plans; select * from staff_nutrition_goals; select * from staff_nutrition_days;
-- Client nutrition is not touched. The photo bucket and its files stay, readable by nobody; empty and delete it from the Storage page.
begin;
drop function if exists public.save_my_meal(uuid, uuid, integer, jsonb, jsonb), public.delete_my_meal(uuid), public.copy_my_meal_day(uuid, date, date), public.save_my_nutrition_goal(jsonb), public.end_my_nutrition_goal(),
  public.set_my_day_kind(date, text), public.save_my_meal_plan(uuid, uuid, timestamptz, text, jsonb, text), public.copy_my_meal_plan(uuid, uuid, text), public.use_my_meal_plan(uuid), public.delete_my_meal_plan(uuid);
drop table if exists public.staff_meals, public.staff_meal_plans, public.staff_nutrition_days, public.staff_nutrition_goals;
drop function if exists fxa_private.staff_meal_items(jsonb);
do $do$
begin
  if to_regclass('storage.objects') is null then return; end if;
  execute 'drop policy if exists "Trainers read own meal photos" on storage.objects';
  execute 'drop policy if exists "Trainers upload own meal photos" on storage.objects';
  execute 'drop policy if exists "Trainers delete own meal photos" on storage.objects';
end $do$;
commit;
notify pgrst, 'reload schema';
