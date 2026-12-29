-- Undo of 20270118100000_train_from_library. Programs clients already started stay as ordinary programs.
begin;
drop function if exists public.library_to_train(), public.library_workout(uuid), public.start_library_program(uuid, text, text), public.stop_library_program(uuid);
commit;
notify pgrst, 'reload schema';
