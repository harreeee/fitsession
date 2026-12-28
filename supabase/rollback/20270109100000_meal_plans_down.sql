-- Undo of 20270109100000_meal_plans.sql. Every meal plan is deleted: export public.meal_plans first if any was sent.
begin;
drop function if exists public.save_meal_plan_draft(uuid, jsonb, text, date, timestamptz);
drop function if exists public.send_meal_plan(uuid, timestamptz);
drop function if exists public.discard_meal_plan_draft(uuid);
drop function if exists public.end_meal_plan(uuid);
drop function if exists public.mark_meal_plan_seen(uuid);
drop table if exists public.meal_plans;
drop function if exists fxa_private.meal_plan_content(jsonb, boolean);
drop function if exists fxa_private.meal_plan_item(jsonb);
commit;
