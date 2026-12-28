-- Client ratings are read by management only. Coaches no longer get their average or any comment.
-- The functions stay in the database for the undo; nobody signed in can call them.
begin;
revoke all on function public.get_my_trainer_feedback() from public, anon, authenticated;
revoke all on function public.set_feedback_visibility(uuid, boolean) from public, anon, authenticated;
commit;
