-- Undo of 20270122100000_client_follows_coach_program. Recorded workouts stay as they are.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'library_to_train', $q$array['trainer']$q$, $q$array['client', 'trainer']$q$);
select pg_temp.patch_function('public', 'library_workout', $q$array['trainer']$q$, $q$array['client', 'trainer']$q$);
grant execute on function public.start_library_program(uuid, text, text) to authenticated;
select pg_temp.patch_function('fxa_private', 'require_workout_recorder', $q$      raise exception 'Workout not found.';
    end if;
  elsif$q$, $q$      raise exception 'Workout not found.';
    end if;
    if p_workout.mode <> 'self' then
      raise exception 'This workout is recorded by your trainer.';
    end if;
  elsif$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$case when public.current_user_role() = 'client' then 'self' else v_workout.mode end$q$, $q$v_workout.mode$q$);
commit;
notify pgrst, 'reload schema';
