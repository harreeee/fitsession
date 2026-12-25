-- Rollback of 20261225130000_food_library.sql. Logged meals are not affected.
-- Foods added or corrected by the studio are deleted with the table: export them first.
drop table if exists public.foods;
drop function if exists fxa_private.food_guard();
drop function if exists fxa_private.valid_portions(jsonb);
