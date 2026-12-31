-- Undo of 20270126100000_supersets_everywhere. Supersets already saved in workouts and routines stay; those of workouts done alone are lost.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'save_my_workout', $q$results = coalesce(v_extra -> 'results', results), groups = coalesce(v_extra -> 'groups', groups)$q$, $q$results = coalesce(v_extra -> 'results', results)$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$(v_extra ->> 'duration_seconds')::integer, v_extra -> 'results', v_extra -> 'groups')$q$, $q$(v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$exercises, duration_seconds, results, groups)$q$, $q$exercises, duration_seconds, results)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$results = coalesce(v_extra -> 'results', results), groups = coalesce(v_extra -> 'groups', groups)$q$, $q$results = coalesce(v_extra -> 'results', results)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$(v_extra ->> 'duration_seconds')::integer, v_extra -> 'results', v_extra -> 'groups')$q$, $q$(v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$request_id, duration_seconds, results, groups)$q$, $q$request_id, duration_seconds, results)$q$);
select pg_temp.patch_function('fxa_private', 'workout_extra', $q$  if jsonb_typeof(p_extra -> 'groups') = 'array' then
    if jsonb_array_length(p_extra -> 'groups') > 15 then raise exception 'Too many supersets.'; end if;
    for r in select value from jsonb_array_elements(p_extra -> 'groups') loop
      if coalesce(r ->> 'kind', '') not in ('superset', 'triset', 'giant_set', 'circuit') or jsonb_typeof(r -> 'at') is distinct from 'array' or jsonb_array_length(r -> 'at') not between 2 and 30
        or exists (select 1 from jsonb_array_elements(r -> 'at') x where jsonb_typeof(x.value) <> 'number' or x.value::text !~ '^[0-9]{1,2}$') then raise exception 'A superset is not complete.'; end if;
    end loop;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('duration_seconds', v_seconds)) || case when jsonb_typeof(p_extra -> 'groups') = 'array' then jsonb_build_object('groups', p_extra -> 'groups') else '{}' end$q$, $q$  return jsonb_strip_nulls(jsonb_build_object('duration_seconds', v_seconds))$q$);
select pg_temp.patch_function('public', 'save_my_routine', $q$'plan', case when v_item #>> '{plan,block,block_type}' in ('superset', 'triset', 'giant_set', 'circuit') and char_length((v_item -> 'plan')::text) <= 4000 then v_item -> 'plan' end, 'position', n)$q$, $q$'plan', null, 'position', n)$q$);
select pg_temp.patch_function('public', 'save_client_workout_items', $q$nullif(btrim(i.v ->> 'notes'), ''),
         case when i.v -> 'structured' = 'true'::jsonb then nullif(i.v -> 'plan', 'null'::jsonb) end
  from jsonb_array_elements(p_items) with ordinality as i(v, ord)
  where nullif$q$, $q$nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord)
  where nullif$q$);
select pg_temp.patch_function('public', 'save_client_workout_items', $q$sets, reps, rest_seconds, target_kg, notes, plan)$q$, $q$sets, reps, rest_seconds, target_kg, notes)$q$);
select pg_temp.patch_function('public', 'save_client_workout_items', $q$set plan = case when i.v -> 'structured' = 'true'::jsonb then nullif(i.v -> 'plan', 'null'::jsonb) when x.exercise_id is not$q$, $q$set plan = case when x.exercise_id is not$q$);
alter table public.workout_sessions drop column groups;
alter table public.staff_fitness_workouts drop column groups;
commit;
notify pgrst, 'reload schema';
