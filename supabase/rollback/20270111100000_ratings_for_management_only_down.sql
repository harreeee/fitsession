-- Undo of 20270111100000_ratings_for_management_only.sql: coaches see their average and approved comments again.
begin;
grant execute on function public.get_my_trainer_feedback() to authenticated;
grant execute on function public.set_feedback_visibility(uuid, boolean) to authenticated;
commit;
