-- Undo of 20261225180000_own_workouts.sql. Clients can no longer record their own workouts.
-- What they recorded stays and stays readable, so the columns and the nullable link stay too.
begin;
drop function if exists public.client_exercises(), public.save_own_workout(uuid, text, timestamptz, jsonb, text, uuid), public.delete_own_workout(uuid);
commit;
