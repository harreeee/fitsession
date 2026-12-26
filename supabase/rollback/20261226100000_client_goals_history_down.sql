-- Undo of 20261226100000_client_goals_history.sql. Deploy the earlier app version first.
-- Goals and notices already recorded stay in their tables; client_goals still holds the current
-- weight goal and can be edited by coaches again.
begin;
drop trigger if exists meal_items_alert_insert on public.meal_items;
drop trigger if exists meal_items_alert_update on public.meal_items;
drop trigger if exists meal_items_alert_delete on public.meal_items;
drop trigger if exists meals_alert_delete on public.meals;
drop trigger if exists meals_alert_update on public.meals;
drop trigger if exists client_goals_weight_guard on public.client_goals;
drop function if exists public.my_nutrition_alerts(), public.mark_nutrition_alert_seen(uuid), public.end_weight_goal(uuid),
  public.end_nutrition_goal(uuid), public.save_weight_goal(uuid, text, numeric, numeric, numeric, date),
  public.save_nutrition_goal(uuid, integer, integer, integer, integer, integer[], date);
drop function if exists fxa_private.meal_items_alert(), fxa_private.meals_alert(), fxa_private.client_goals_weight_guard(),
  fxa_private.close_weight_goal(uuid), fxa_private.sync_nutrition_alert(uuid, date), fxa_private.require_goal_setter(uuid), fxa_private.toronto_today();
commit;
