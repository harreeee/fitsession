-- Undo 20270116100000_staff_own_fitness. DELETES every trainer's private training records: export first if any exist.
begin;
drop function if exists public.start_my_program(uuid, text, text), public.end_my_program(uuid), public.my_program(), public.save_my_routine(uuid, uuid, text, jsonb), public.delete_my_routine(uuid),
  public.save_my_workout(uuid, text, timestamptz, jsonb, text, uuid, uuid), public.delete_my_workout(uuid), fxa_private.staff_program_state(uuid), fxa_private.staff_library_items(uuid);
drop table if exists public.staff_fitness_measures, public.staff_fitness_workouts, public.staff_fitness_routines, public.staff_fitness_programs;
commit;
notify pgrst, 'reload schema';
