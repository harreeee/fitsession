-- Undo of 20270117100000_longer_programs. Programs already given with more than 14 workouts keep them.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  elsif strpos(v_def, p_to) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('public', 'assign_client_program', $b$between 1 and 60 then raise exception 'Choose 1 to 60 workouts.'$b$, $b$between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'$b$);
select pg_temp.patch_function('public', 'save_client_program', $b$between 1 and 60 then raise exception 'Choose 1 to 60 workouts.'$b$, $b$between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'$b$);
select pg_temp.patch_function('public', 'save_client_workout_items', $b$- 'exercise_key' - 'coach_note' - 'method_options' - 'substitution_candidates_en' - 'source_name' - 'how' - 'source_video' end$b$,
  $b$- 'exercise_key' - 'coach_note' - 'method_options' - 'substitution_candidates_en' end$b$);
commit;
