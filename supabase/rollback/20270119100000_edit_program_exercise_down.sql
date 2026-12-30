-- Undo of 20270119100000_edit_program_exercise. Changes people already made to their own programs stay.
begin;
drop function if exists public.edit_my_program_exercise(uuid, text, uuid, integer, text, boolean, boolean);
drop function if exists fxa_private.other_exercise_plan(jsonb);
commit;
notify pgrst, 'reload schema';
