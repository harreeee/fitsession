-- Undo of 20261225170000_session_evaluations.sql. Switching the feature off is enough; this only
-- removes the functions. Evaluations and their edits stay.
begin;
drop function if exists public.save_session_evaluation(uuid, integer, text[], text, text), public.missing_evaluations();
commit;
