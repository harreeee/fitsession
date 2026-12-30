-- Undo of 20270120100000_drop_sets. Sets stay recorded; only the "drop set" and "seconds" marks are lost.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'log_workout_session', 'set_no, weight_kg, reps, kind, sort)', 'set_no, weight_kg, reps, sort)');
select pg_temp.patch_function('public', 'log_workout_session', $a$v_reps, nullif(v_set ->> 'kind', ''), $a$, 'v_reps, ');
select pg_temp.patch_function('public', 'save_own_workout', 'set_no, weight_kg, reps, kind, created_at)', 'set_no, weight_kg, reps, created_at)');
select pg_temp.patch_function('public', 'save_own_workout', $a$v_reps, nullif(v_set.v ->> 'kind', ''), $a$, 'v_reps, ');
select pg_temp.patch_function('public', 'save_my_workout', $a$(jsonb_build_object('weight_kg', v_weight, 'reps', v_reps) || case when v_set ->> 'kind' in ('drop', 'time') then jsonb_build_object('kind', v_set ->> 'kind') else '{}' end);$a$, $b$jsonb_build_object('weight_kg', v_weight, 'reps', v_reps);$b$);
alter table public.workout_set_logs drop column if exists kind;
commit;
notify pgrst, 'reload schema';
