-- Clients train with the program their PT or coach chose. The library itself is for staff: clients can no longer read or start
-- its programs, and they can record any workout assigned to them, also one meant for a session with the PT.
-- What a client records is self-training: it moves the program on, is never up for a scan and never uses a paid session.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'library_to_train', $q$array['client', 'trainer']$q$, $q$array['trainer']$q$);
select pg_temp.patch_function('public', 'library_workout', $q$array['client', 'trainer']$q$, $q$array['trainer']$q$);
revoke execute on function public.start_library_program(uuid, text, text) from authenticated;
select pg_temp.patch_function('fxa_private', 'require_workout_recorder', $q$    if p_workout.mode <> 'self' then
      raise exception 'This workout is recorded by your trainer.';
    end if;
$q$, '');
select pg_temp.patch_function('public', 'log_workout_session', $q$v_workout.client_id, v_workout.mode, coalesce(p_performed_at, now())$q$, $q$v_workout.client_id, case when public.current_user_role() = 'client' then 'self' else v_workout.mode end, coalesce(p_performed_at, now())$q$);
commit;
notify pgrst, 'reload schema';
