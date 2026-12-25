-- V3.2 Milestone 1, step B: remove the old broad access.
-- Apply only after the app version that uses the functions from step A is live.
-- No row is changed. Rollback: supabase/rollback/20261225110000_v32_m1_lockdown_down.sql

-- Profiles: signed-in users no longer read everyone's email and phone. Own row, admin,
-- manager and the marketing manager's staff list keep their existing policies.
drop policy if exists "Authenticated users can read basic profiles" on public.profiles;
drop policy if exists "Authenticated users can read profiles" on public.profiles;
drop policy if exists profiles_select_staff_clients on public.profiles;

-- Meals and workout contents change only through the atomic functions.
drop policy if exists meals_coach_review on public.meals;
drop policy if exists meals_client_insert on public.meals;
drop policy if exists meals_client_update on public.meals;
drop policy if exists meal_items_client_write on public.meal_items;
revoke insert, update on public.meals from authenticated;
revoke insert, update, delete on public.meal_items from authenticated;
revoke insert, update, delete on public.workout_template_items from authenticated;
revoke insert, update, delete on public.client_workout_items from authenticated;
revoke insert, delete on public.client_workouts from authenticated;

-- Signed-out visitors have no reason to touch any table. Row-level security already
-- returned nothing; this removes the underlying grants as well.
revoke all on all tables in schema public from anon;
