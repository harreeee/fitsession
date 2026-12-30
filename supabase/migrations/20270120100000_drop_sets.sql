-- A recorded set can say that it was a drop set, or that its number is seconds and not reps.
-- Totals and the next weight need to know. Earlier records stay as they are.
begin;
alter table public.workout_set_logs add column if not exists kind text;
alter table public.workout_set_logs drop constraint if exists workout_set_logs_kind_check;
alter table public.workout_set_logs add constraint workout_set_logs_kind_check check (kind in ('drop', 'time'));

create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_to) > 0 then return;
  elsif strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  else raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('public', 'log_workout_session', 'set_no, weight_kg, reps, sort)', 'set_no, weight_kg, reps, kind, sort)');
select pg_temp.patch_function('public', 'log_workout_session', $a$v_weight, v_reps, (v_set ->> '_n')::integer);$a$, $b$v_weight, v_reps, nullif(v_set ->> 'kind', ''), (v_set ->> '_n')::integer);$b$);
select pg_temp.patch_function('public', 'save_own_workout', 'set_no, weight_kg, reps, created_at)', 'set_no, weight_kg, reps, kind, created_at)');
select pg_temp.patch_function('public', 'save_own_workout', 'v_weight, v_reps, clock_timestamp());', $b$v_weight, v_reps, nullif(v_set.v ->> 'kind', ''), clock_timestamp());$b$);
select pg_temp.patch_function('public', 'save_my_workout', $a$v_sets := v_sets || jsonb_build_object('weight_kg', v_weight, 'reps', v_reps);$a$,
  $b$v_sets := v_sets || (jsonb_build_object('weight_kg', v_weight, 'reps', v_reps) || case when v_set ->> 'kind' in ('drop', 'time') then jsonb_build_object('kind', v_set ->> 'kind') else '{}' end);$b$);
commit;
notify pgrst, 'reload schema';
