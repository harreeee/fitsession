-- Undo of 20270120100000_typed_training_records. Workouts stay recorded; what this migration added about them
-- (seconds, metres, rounds, warm-up and drop marks, time trained, block results) is lost. Export first if it is needed:
--   select * from workout_set_logs where kind is not null or measure is not null; select id, duration_seconds, results from workout_sessions;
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
/* A new parameter makes a second function with the same name; the earlier one goes. */
create or replace function pg_temp.change_parameters(p_name text, p_from text, p_to text, p_drop regprocedure)
returns void language plpgsql as $$
declare v_def text := pg_get_functiondef(p_drop);
begin
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute format('drop function %s', p_drop);
  execute replace(v_def, p_from, p_to);
  execute (select format('revoke all on function %s from public, anon; grant execute on function %s to authenticated, service_role', p.oid::regprocedure, p.oid::regprocedure) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = p_name);
end;
$$;
select pg_temp.patch_function('fxa_private', 'check_workout_items', $q$    if jsonb_typeof(v_item -> 'plan') = 'object' and coalesce(v_item #>> '{plan,block,block_type}', '') not in ('straight_set', 'superset', 'triset', 'giant_set', 'circuit', 'emom', 'amrap', 'tabata', 'interval', 'for_time') then
      raise exception 'Unknown kind of block.';
    end if;
  end loop;
end;$q$, $q$  end loop;
end;$q$);
select pg_temp.patch_function('public', 'save_workout_template', $q$nullif(p_template ->> 'level', ''), case when p_template ->> 'status' = 'draft' then 'draft' else 'ready' end, nullif(p_template ->> 'program_day', '')::smallint, v_user)$q$, $q$nullif(p_template ->> 'level', ''), v_user)$q$);
select pg_temp.patch_function('public', 'save_workout_template', $q$insert into public.workout_templates (title, description, level, status, program_day, created_by)$q$, $q$insert into public.workout_templates (title, description, level, created_by)$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$nullif(btrim(p_notes), ''), v_done, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')
$q$, $q$nullif(btrim(p_notes), ''), v_done)
$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$performed_at, notes, exercises, duration_seconds, results)
$q$, $q$performed_at, notes, exercises)
$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$exercises = v_done, updated_at = now(), duration_seconds = coalesce((v_extra ->> 'duration_seconds')::integer, duration_seconds), results = coalesce(v_extra -> 'results', results),$q$, $q$exercises = v_done, updated_at = now(),$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$  if v_count > 200 then raise exception 'Too many sets.'; end if;
  v_valid := v_valid or v_extra -> 'results' is not null;
$q$, $q$  if v_count > 200 then raise exception 'Too many sets.'; end if;
$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_done := v_done || (jsonb_build_object('exercise_id', v_library.id, 'name', v_name, 'name_en', v_library.name_en, 'sets', v_sets) || jsonb_strip_nulls(jsonb_build_object('planned', nullif(left(btrim(v_exercise ->> 'planned'), 200), ''))));$q$, $q$v_done := v_done || jsonb_build_object('exercise_id', v_library.id, 'name', v_name, 'name_en', v_library.name_en, 'sets', v_sets);$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_sets := v_sets || (jsonb_build_object('weight_kg', v_weight, 'reps', v_reps) || v_facts);$q$, $q$v_sets := v_sets || jsonb_build_object('weight_kg', v_weight, 'reps', v_reps);$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$coalesce(v_reps, 0) > 0 or coalesce((v_facts ->> 'amount')::numeric, 0) > 0;$q$, $q$coalesce(v_reps, 0) > 0;$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$      v_facts := fxa_private.set_facts(v_set);
      if v_weight is null and v_reps is null and v_facts -> 'amount' is null then$q$, $q$      if v_weight is null and v_reps is null then$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$not between 1 and 40 then
      raise exception 'Enter 1 to 40 sets$q$, $q$not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$btrim(coalesce(p_notes, '')) = '' and v_extra -> 'results' is null then$q$, $q$btrim(coalesce(p_notes, '')) = '' then$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_valid boolean := false;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$, $q$v_valid boolean := false;
begin$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$v_weight, v_reps, v_library.id, v_facts ->> 'kind', v_facts ->> 'measure', (v_facts ->> 'amount')::numeric, v_facts ->> 'load_per', (v_facts ->> 'per_side')::boolean, clock_timestamp());$q$, $q$v_weight, v_reps, clock_timestamp());$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$set_no, weight_kg, reps, exercise_id, kind, measure, amount, load_per, per_side, created_at)$q$, $q$set_no, weight_kg, reps, created_at)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$      v_facts := fxa_private.set_facts(v_set.v);
      if v_weight is null and v_reps is null and v_facts -> 'amount' is null then$q$, $q$      if v_weight is null and v_reps is null then$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$not between 1 and 40 then
      raise exception 'Enter 1 to 40 sets$q$, $q$not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$performed_at = p_performed_at, updated_at = now(),
      duration_seconds = coalesce((v_extra ->> 'duration_seconds')::integer, duration_seconds), results = coalesce(v_extra -> 'results', results)$q$, $q$performed_at = p_performed_at, updated_at = now()$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$nullif(btrim(p_notes), ''), p_request_id, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$, $q$nullif(btrim(p_notes), ''), p_request_id)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$logged_by, title, notes, request_id, duration_seconds, results)$q$, $q$logged_by, title, notes, request_id)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$btrim(coalesce(p_notes, '')) = '' and v_extra -> 'results' is null then$q$, $q$btrim(coalesce(p_notes, '')) = '' then$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$  v_count integer := 0;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$, $q$  v_count integer := 0;
begin$q$);
select pg_temp.patch_function('public', 'finish_online_workout', $q$public.log_workout_session(w.id, p_sets, p_notes, p_request_id, null, p_extra)$q$, $q$public.log_workout_session(w.id, p_sets, p_notes, p_request_id)$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_weight, v_reps, v_item.exercise_id, v_facts ->> 'kind', v_facts ->> 'measure', (v_facts ->> 'amount')::numeric, v_facts ->> 'load_per', (v_facts ->> 'per_side')::boolean, (v_set ->> '_n')::integer);$q$, $q$v_weight, v_reps, (v_set ->> '_n')::integer);$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$    v_facts := fxa_private.set_facts(v_set);
    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, exercise_id, kind, measure, amount, load_per, per_side, sort)
$q$, $q$    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, sort)
$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_set_no not between 1 and 40$q$, $q$v_set_no not between 1 and 20$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$select x.name, x.name_en, x.id into$q$, $q$select x.name, x.name_en into$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_item.exercise_name, v_item.exercise_name_en, v_item.exercise_id from public.workout_exercises x$q$, $q$v_item.exercise_name, v_item.exercise_name_en from public.workout_exercises x$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_cycle is not null and v_workout.program_counts, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$, $q$v_cycle is not null and v_workout.program_counts)$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$client_program_id, program_cycle, program_counted, duration_seconds, results)
$q$, $q$client_program_id, program_cycle, program_counted)
$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$(jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client' and v_extra -> 'results' is null)$q$, $q$(jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client')$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$  v_cycle integer;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$, $q$  v_cycle integer;
begin$q$);
select pg_temp.change_parameters('save_my_workout', $q$p_routine_id uuid DEFAULT NULL::uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, $q$p_routine_id uuid DEFAULT NULL::uuid)$q$, 'public.save_my_workout(uuid,text,timestamp with time zone,jsonb,text,uuid,uuid,jsonb)');
select pg_temp.change_parameters('save_own_workout', $q$p_session_id uuid DEFAULT NULL::uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, $q$p_session_id uuid DEFAULT NULL::uuid)$q$, 'public.save_own_workout(uuid,text,timestamp with time zone,jsonb,text,uuid,jsonb)');
select pg_temp.change_parameters('finish_online_workout', $q$p_request_id uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, $q$p_request_id uuid)$q$, 'public.finish_online_workout(uuid,jsonb,text,uuid,jsonb)');
select pg_temp.change_parameters('log_workout_session', $q$p_performed_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_extra jsonb DEFAULT NULL::jsonb)$q$, $q$p_performed_at timestamp with time zone DEFAULT NULL::timestamp with time zone)$q$, 'public.log_workout_session(uuid,jsonb,text,uuid,timestamp with time zone,jsonb)');
create or replace function fxa_private.workout_template_guard() returns trigger language plpgsql set search_path = '' as $f$
begin
  if auth.uid() is not null and (new.status, new.track_key) is distinct from (old.status, old.track_key)
    and coalesce(public.current_user_role(), '') <> 'admin' then
    raise exception 'Only an admin can approve a draft workout.' using errcode = '42501';
  end if;
  return new;
end;
$f$;
create or replace function fxa_private.session_lines(p_session_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select string_agg(x.line, E'\n' order by x.sort nulls last, x.position, x.name) from (
    select min(l.sort) as sort, coalesce(i.position, 1000) as position, l.exercise_name as name, '- ' || l.exercise_name || ': ' || string_agg(
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
    from public.workout_set_logs l left join public.client_workout_items i on i.id = l.item_id
    where l.session_id = p_session_id group by i.id, i.position, i.plan, l.exercise_name) x;
$$;
drop function if exists public.publish_library_program(text), public.arrange_library_program(text, jsonb), public.copy_library_days(text, jsonb), public.create_library_program(uuid, text, text, integer, integer, text),
  fxa_private.copy_library_workout(uuid, text, integer, text, text, uuid), fxa_private.workout_extra(jsonb), fxa_private.set_facts(jsonb);
-- Seconds go back to where the earlier app kept them.
alter table public.workout_set_logs drop constraint if exists workout_set_logs_amount_check;
update public.workout_set_logs set reps = amount::integer where measure = 'seconds' and reps is null and amount between 1 and 200;
update public.staff_fitness_workouts w set exercises = (select jsonb_agg(case when jsonb_typeof(e.value -> 'sets') = 'array' then jsonb_set(e.value, '{sets}', (select coalesce(jsonb_agg((case when s.value ->> 'measure' = 'seconds' then s.value || jsonb_build_object('reps', s.value -> 'amount') else s.value end) - array['kind', 'measure', 'amount', 'load_per', 'per_side'] order by s.n), '[]') from jsonb_array_elements(e.value -> 'sets') with ordinality s(value, n))) else e.value end order by e.n) from jsonb_array_elements(w.exercises) with ordinality e(value, n)) where jsonb_array_length(w.exercises) > 0;
alter table public.workout_set_logs drop column if exists kind, drop column if exists measure, drop column if exists amount, drop column if exists load_per, drop column if exists per_side, drop column if exists exercise_id;
-- Longer programs keep their days; the earlier limit comes back only when no program needs more.
do $f$ begin
  if not exists (select 1 from public.workout_templates where program_day > 60) then
    alter table public.workout_templates drop constraint if exists workout_templates_program_day_check;
    alter table public.workout_templates add constraint workout_templates_program_day_check check (program_day between 1 and 60);
  end if;
end $f$;
revoke all on function public.save_my_workout(uuid, text, timestamptz, jsonb, text, uuid, uuid) from service_role;
alter table public.workout_sessions drop column if exists duration_seconds, drop column if exists results;
alter table public.staff_fitness_workouts drop column if exists duration_seconds, drop column if exists results;
commit;
notify pgrst, 'reload schema';
