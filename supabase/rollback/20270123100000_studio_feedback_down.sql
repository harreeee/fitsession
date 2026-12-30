-- Undo of 20270123100000_studio_feedback. This deletes what clients sent through the wall code: export studio_feedback first.
begin;
drop function if exists public.new_studio_code(), public.studio_code_works(text), public.send_studio_feedback(uuid, text, text, integer, text), public.handle_studio_feedback(uuid, boolean, text);
drop table if exists public.studio_feedback, public.studio_codes;
commit;
notify pgrst, 'reload schema';
