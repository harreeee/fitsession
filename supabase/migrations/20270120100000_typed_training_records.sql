-- What a set, a block and a session really are: warm-ups, drops, seconds, metres, rounds, one dumbbell or two.
-- Only new, optional facts: earlier records stay exactly as they are and read as "not stated".
begin;
alter table public.workout_set_logs
  add column if not exists exercise_id uuid references public.workout_exercises(id) on delete set null,
  add column if not exists kind text, add column if not exists measure text, add column if not exists amount numeric(9,2),
  add column if not exists load_per text, add column if not exists per_side boolean;
alter table public.workout_set_logs
  add constraint workout_set_logs_kind_check check (kind in ('warmup', 'drop', 'mini')),
  add constraint workout_set_logs_measure_check check (measure in ('reps', 'seconds', 'meters', 'rounds')),
  add constraint workout_set_logs_amount_check check ((amount is null or (amount >= 0 and measure is not null and measure <> 'reps')) and (reps is null or coalesce(measure, 'reps') = 'reps')),
  add constraint workout_set_logs_load_per_check check (load_per in ('total', 'each'));
-- The exercise of a record is known when its workout row still names the same one.
update public.workout_set_logs l set exercise_id = i.exercise_id from public.client_workout_items i where i.id = l.item_id and i.exercise_name = l.exercise_name and l.exercise_id is null;
-- What an earlier set counted is filled in only where its plan says so in words: the unit of a structured plan, or a written
-- "30 sec" / "10 reps". A bare number, a set beyond the planned ones and a workout without a plan stay unclassified.
create or replace function pg_temp.planned_unit(p_plan jsonb, p_reps text) returns text language sql immutable as $$
  select case
    when p_plan #>> '{prescription,quantity_unit}' in ('reps', 'seconds') then p_plan #>> '{prescription,quantity_unit}'
    when p_plan #>> '{prescription,quantity_unit}' is not null then null
    when p_reps ~* '^\s*[0-9]+(\s*[-–]\s*[0-9]+)?\s*(s|secs?|seconds?|giây)\M' then 'seconds'
    when p_reps ~* '^\s*[0-9]+(\s*[-–]\s*[0-9]+)?\s*(reps?|lần)\M' then 'reps' end
$$;
update public.workout_set_logs l set measure = x.unit, amount = case when x.unit = 'seconds' then l.reps end, reps = case when x.unit = 'reps' then l.reps end
from (select i.id, i.exercise_name, i.sets, pg_temp.planned_unit(i.plan, i.reps) as unit from public.client_workout_items i) x
where x.id = l.item_id and x.exercise_name = l.exercise_name and x.unit is not null and l.measure is null and l.reps is not null and l.set_no <= x.sets;
update public.staff_fitness_workouts w set exercises = (
  select jsonb_agg(case when p.unit is null or jsonb_typeof(e.value -> 'sets') is distinct from 'array' then e.value else jsonb_set(e.value, '{sets}', (
    select coalesce(jsonb_agg(case when s.n > p.sets or s.value ? 'measure' or nullif(s.value ->> 'reps', '') is null then s.value
      when p.unit = 'seconds' then s.value || jsonb_build_object('measure', 'seconds', 'amount', s.value -> 'reps', 'reps', null)
      else s.value || jsonb_build_object('measure', 'reps') end order by s.n), '[]') from jsonb_array_elements(e.value -> 'sets') with ordinality s(value, n))) end order by e.n)
  from jsonb_array_elements(w.exercises) with ordinality e(value, n)
  left join lateral (select min(pg_temp.planned_unit(i.value -> 'plan', i.value ->> 'reps')) as unit, min((i.value ->> 'sets')::integer) as sets
    from jsonb_array_elements(r.items) i where i.value ->> 'exercise_id' = e.value ->> 'exercise_id'
    having count(*) = 1) p on true)
from public.staff_fitness_routines r where r.id = w.routine_id and jsonb_array_length(w.exercises) > 0;
alter table public.workout_sessions add column if not exists duration_seconds integer check (duration_seconds between 1 and 21600), add column if not exists results jsonb check (jsonb_typeof(results) = 'array');
alter table public.staff_fitness_workouts add column if not exists duration_seconds integer check (duration_seconds between 1 and 21600), add column if not exists results jsonb check (jsonb_typeof(results) = 'array');
alter table public.workout_templates drop constraint if exists workout_templates_program_day_check;
alter table public.workout_templates add constraint workout_templates_program_day_check check (program_day between 1 and 400);

/* kind: a warm-up, a drop, or a short set of a rest-pause, cluster or myo-rep. measure: what was counted.
   load_per: the weight is all of it, or of each hand or side. per_side: the reps are of each side. */
create or replace function fxa_private.set_facts(p_set jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_kind text := nullif(p_set ->> 'kind', ''); v_measure text := nullif(p_set ->> 'measure', ''); v_load text := nullif(p_set ->> 'load_per', ''); v_amount numeric := nullif(p_set ->> 'amount', '')::numeric;
begin
  if v_kind not in ('warmup', 'drop', 'mini') then raise exception 'Unknown kind of set.'; end if;
  if v_measure not in ('reps', 'seconds', 'meters', 'rounds') then raise exception 'Unknown measure.'; end if;
  if v_load not in ('total', 'each') then raise exception 'Unknown load.'; end if;
  if v_amount is not null and (v_amount not between 0 and 100000 or coalesce(v_measure, 'reps') = 'reps') then raise exception 'Say what was measured.'; end if;
  if nullif(p_set ->> 'reps', '') is not null and coalesce(v_measure, 'reps') <> 'reps' then raise exception 'Seconds, distance and rounds are not reps.'; end if;
  return jsonb_strip_nulls(jsonb_build_object('kind', v_kind, 'measure', v_measure, 'amount', v_amount, 'load_per', v_load, 'per_side', case when p_set ->> 'per_side' = 'true' then true end));
end $$;

/* Time trained and the results of timed blocks (EMOM, AMRAP, For Time ...). */
create or replace function fxa_private.workout_extra(p_extra jsonb) returns jsonb language plpgsql immutable set search_path = '' as $$
declare v_seconds integer := (p_extra ->> 'duration_seconds')::numeric::integer; v_results jsonb := nullif(p_extra -> 'results', 'null'); r jsonb;
begin
  if v_seconds is not null and v_seconds not between 1 and 21600 then raise exception 'The time trained must be under 6 hours.'; end if;
  if v_results is not null then
    if jsonb_typeof(v_results) <> 'array' or jsonb_array_length(v_results) > 20 or char_length(v_results::text) > 12000 then raise exception 'Too many block results.'; end if;
    for r in select value from jsonb_array_elements(v_results) loop
      if coalesce(r ->> 'protocol', '') = '' or coalesce(r ->> 'measure', '') not in ('rounds', 'seconds', 'reps') or coalesce((r ->> 'amount')::numeric, -1) not between 0 and 100000 then raise exception 'A block result is not complete.'; end if;
    end loop;
    if jsonb_array_length(v_results) = 0 then v_results := null; end if;
  end if;
  return jsonb_strip_nulls(jsonb_build_object('duration_seconds', v_seconds)) || case when v_results is null then '{}' else jsonb_build_object('results', v_results) end;
end $$;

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
select pg_temp.change_parameters('log_workout_session', $q$p_performed_at timestamp with time zone DEFAULT NULL::timestamp with time zone)$q$, $q$p_performed_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_extra jsonb DEFAULT NULL::jsonb)$q$, 'public.log_workout_session(uuid,jsonb,text,uuid,timestamp with time zone)');
select pg_temp.change_parameters('finish_online_workout', $q$p_request_id uuid)$q$, $q$p_request_id uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, 'public.finish_online_workout(uuid,jsonb,text,uuid)');
select pg_temp.change_parameters('save_own_workout', $q$p_session_id uuid DEFAULT NULL::uuid)$q$, $q$p_session_id uuid DEFAULT NULL::uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, 'public.save_own_workout(uuid,text,timestamp with time zone,jsonb,text,uuid)');
select pg_temp.change_parameters('save_my_workout', $q$p_routine_id uuid DEFAULT NULL::uuid)$q$, $q$p_routine_id uuid DEFAULT NULL::uuid, p_extra jsonb DEFAULT NULL::jsonb)$q$, 'public.save_my_workout(uuid,text,timestamp with time zone,jsonb,text,uuid,uuid)');
select pg_temp.patch_function('public', 'log_workout_session', $q$  v_cycle integer;
begin$q$, $q$  v_cycle integer;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$(jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client')$q$, $q$(jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client' and v_extra -> 'results' is null)$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$client_program_id, program_cycle, program_counted)
$q$, $q$client_program_id, program_cycle, program_counted, duration_seconds, results)
$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_cycle is not null and v_workout.program_counts)$q$, $q$v_cycle is not null and v_workout.program_counts, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_item.exercise_name, v_item.exercise_name_en from public.workout_exercises x$q$, $q$v_item.exercise_name, v_item.exercise_name_en, v_item.exercise_id from public.workout_exercises x$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$select x.name, x.name_en into$q$, $q$select x.name, x.name_en, x.id into$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_set_no not between 1 and 20$q$, $q$v_set_no not between 1 and 40$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, sort)
$q$, $q$    v_facts := fxa_private.set_facts(v_set);
    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, exercise_id, kind, measure, amount, load_per, per_side, sort)
$q$);
select pg_temp.patch_function('public', 'log_workout_session', $q$v_weight, v_reps, (v_set ->> '_n')::integer);$q$, $q$v_weight, v_reps, v_item.exercise_id, v_facts ->> 'kind', v_facts ->> 'measure', (v_facts ->> 'amount')::numeric, v_facts ->> 'load_per', (v_facts ->> 'per_side')::boolean, (v_set ->> '_n')::integer);$q$);
select pg_temp.patch_function('public', 'finish_online_workout', $q$public.log_workout_session(w.id, p_sets, p_notes, p_request_id)$q$, $q$public.log_workout_session(w.id, p_sets, p_notes, p_request_id, null, p_extra)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$  v_count integer := 0;
begin$q$, $q$  v_count integer := 0;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$btrim(coalesce(p_notes, '')) = '' then$q$, $q$btrim(coalesce(p_notes, '')) = '' and v_extra -> 'results' is null then$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$logged_by, title, notes, request_id)$q$, $q$logged_by, title, notes, request_id, duration_seconds, results)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$nullif(btrim(p_notes), ''), p_request_id)$q$, $q$nullif(btrim(p_notes), ''), p_request_id, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$performed_at = p_performed_at, updated_at = now()$q$, $q$performed_at = p_performed_at, updated_at = now(),
      duration_seconds = coalesce((v_extra ->> 'duration_seconds')::integer, duration_seconds), results = coalesce(v_extra -> 'results', results)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets$q$, $q$not between 1 and 40 then
      raise exception 'Enter 1 to 40 sets$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$      if v_weight is null and v_reps is null then$q$, $q$      v_facts := fxa_private.set_facts(v_set.v);
      if v_weight is null and v_reps is null and v_facts -> 'amount' is null then$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$set_no, weight_kg, reps, created_at)$q$, $q$set_no, weight_kg, reps, exercise_id, kind, measure, amount, load_per, per_side, created_at)$q$);
select pg_temp.patch_function('public', 'save_own_workout', $q$v_weight, v_reps, clock_timestamp());$q$, $q$v_weight, v_reps, v_library.id, v_facts ->> 'kind', v_facts ->> 'measure', (v_facts ->> 'amount')::numeric, v_facts ->> 'load_per', (v_facts ->> 'per_side')::boolean, clock_timestamp());$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_valid boolean := false;
begin$q$, $q$v_valid boolean := false;
  v_facts jsonb;
  v_extra jsonb := fxa_private.workout_extra(p_extra);
begin$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$btrim(coalesce(p_notes, '')) = '' then$q$, $q$btrim(coalesce(p_notes, '')) = '' and v_extra -> 'results' is null then$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets$q$, $q$not between 1 and 40 then
      raise exception 'Enter 1 to 40 sets$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$      if v_weight is null and v_reps is null then$q$, $q$      v_facts := fxa_private.set_facts(v_set);
      if v_weight is null and v_reps is null and v_facts -> 'amount' is null then$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$coalesce(v_reps, 0) > 0;$q$, $q$coalesce(v_reps, 0) > 0 or coalesce((v_facts ->> 'amount')::numeric, 0) > 0;$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_sets := v_sets || jsonb_build_object('weight_kg', v_weight, 'reps', v_reps);$q$, $q$v_sets := v_sets || (jsonb_build_object('weight_kg', v_weight, 'reps', v_reps) || v_facts);$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$v_done := v_done || jsonb_build_object('exercise_id', v_library.id, 'name', v_name, 'name_en', v_library.name_en, 'sets', v_sets);$q$, $q$v_done := v_done || (jsonb_build_object('exercise_id', v_library.id, 'name', v_name, 'name_en', v_library.name_en, 'sets', v_sets) || jsonb_strip_nulls(jsonb_build_object('planned', nullif(left(btrim(v_exercise ->> 'planned'), 200), ''))));$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$  if v_count > 200 then raise exception 'Too many sets.'; end if;
$q$, $q$  if v_count > 200 then raise exception 'Too many sets.'; end if;
  v_valid := v_valid or v_extra -> 'results' is not null;
$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$exercises = v_done, updated_at = now(),$q$, $q$exercises = v_done, updated_at = now(), duration_seconds = coalesce((v_extra ->> 'duration_seconds')::integer, duration_seconds), results = coalesce(v_extra -> 'results', results),$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$performed_at, notes, exercises)
$q$, $q$performed_at, notes, exercises, duration_seconds, results)
$q$);
select pg_temp.patch_function('public', 'save_my_workout', $q$nullif(btrim(p_notes), ''), v_done)
$q$, $q$nullif(btrim(p_notes), ''), v_done, (v_extra ->> 'duration_seconds')::integer, v_extra -> 'results')
$q$);
select pg_temp.patch_function('public', 'save_workout_template', $q$insert into public.workout_templates (title, description, level, created_by)$q$, $q$insert into public.workout_templates (title, description, level, status, program_day, created_by)$q$);
select pg_temp.patch_function('public', 'save_workout_template', $q$nullif(p_template ->> 'level', ''), v_user)$q$, $q$nullif(p_template ->> 'level', ''), case when p_template ->> 'status' = 'draft' then 'draft' else 'ready' end, nullif(p_template ->> 'program_day', '')::smallint, v_user)$q$);
select pg_temp.patch_function('fxa_private', 'check_workout_items', $q$  end loop;
end;$q$, $q$    if jsonb_typeof(v_item -> 'plan') = 'object' and coalesce(v_item #>> '{plan,block,block_type}', '') not in ('straight_set', 'superset', 'triset', 'giant_set', 'circuit', 'emom', 'amrap', 'tabata', 'interval', 'for_time') then
      raise exception 'Unknown kind of block.';
    end if;
  end loop;
end;$q$);

/* The lines a client and an admin read in the session history. */
create or replace function fxa_private.session_lines(p_session_id uuid) returns text language sql stable security definer set search_path = '' as $$
  select string_agg(z.line, E'\n' order by z.part, z.sort nulls last, z.position, z.name) from (
    select 1 as part, min(l.sort) as sort, coalesce(i.position, 1000) as position, l.exercise_name as name, '- ' || l.exercise_name || ': ' || string_agg(
        case l.kind when 'drop' then '↓ ' when 'mini' then '+ ' when 'warmup' then 'warm-up ' else '' end ||
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', case l.measure when 'seconds' then trim_scale(l.amount)::text || 's' when 'meters' then trim_scale(l.amount)::text || ' m' when 'rounds' then trim_scale(l.amount)::text || ' rounds'
          else l.reps::text || case when l.measure is null and i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end end), ', ' order by l.set_no) as line
    from public.workout_set_logs l left join public.client_workout_items i on i.id = l.item_id
    where l.session_id = p_session_id group by i.id, i.position, i.plan, l.exercise_name
    union all
    select 2, null, r.n::integer, '', '- ' || coalesce(r.v ->> 'name', r.v ->> 'protocol') || ': ' || case r.v ->> 'measure' when 'seconds' then (r.v ->> 'amount') || 's' else (r.v ->> 'amount') || ' ' || (r.v ->> 'measure') || coalesce(' + ' || nullif(r.v ->> 'extra_reps', '0') || ' reps', '') end
    from public.workout_sessions s cross join lateral jsonb_array_elements(s.results) with ordinality r(v, n) where s.id = p_session_id) z;
$$;

/* Copies library workouts, for a new week, a repeated day or a whole program. Copies are drafts until published. */
create or replace function fxa_private.copy_library_workout(p_id uuid, p_program text, p_day integer, p_title text, p_title_en text, p_user uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  insert into public.workout_templates (title, title_en, description, description_en, goal, goal_en, level, minutes, program, program_day, program_extra, track_key, plan, status, created_by)
    select left(coalesce(nullif(btrim(p_title), ''), title), 120), left(coalesce(nullif(btrim(p_title_en), ''), case when nullif(btrim(p_title), '') is null then title_en end), 120), description, description_en, goal, goal_en, level, minutes, p_program, p_day, program_extra, track_key, plan, 'draft', p_user
    from public.workout_templates where id = p_id and is_active returning id into v_id;
  if v_id is null then raise exception 'Workout template not found.'; end if;
  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes, plan)
    select v_id, position, exercise_id, sets, reps, rest_seconds, notes, plan from public.workout_template_items where template_id = p_id;
  return v_id;
end $$;

create or replace function public.create_library_program(p_request_id uuid, p_title text, p_title_en text default null, p_weeks integer default null, p_days integer default null, p_from text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']); v_name text := 'P-' || upper(substr(md5(p_request_id::text), 1, 8)); t record;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 120 then raise exception 'Give the program a name.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_name, 72));
  if exists (select 1 from public.workout_programs where name = v_name) then return v_name; end if;
  if p_from is not null and not exists (select 1 from public.workout_programs where name = p_from) then raise exception 'This program is not available.'; end if;
  insert into public.workout_programs (name, title, title_en, position, weeks, days_per_week, goal, goal_en, how_to, how_to_en, goals, level, place, best_for, best_for_en)
    select v_name, btrim(p_title), nullif(btrim(p_title_en), ''), (select coalesce(max(position), 0) + 1 from public.workout_programs), coalesce(p_weeks, s.weeks), coalesce(p_days, s.days_per_week), s.goal, s.goal_en, s.how_to, s.how_to_en, coalesce(s.goals, '{}'), s.level, s.place, s.best_for, s.best_for_en
    from (select 1) one left join public.workout_programs s on s.name = p_from;
  if p_from is not null then
    for t in select id, program_day from public.workout_templates where program = p_from and is_active and status = 'ready' loop
      perform fxa_private.copy_library_workout(t.id, v_name, t.program_day, null, null, v_uid);
    end loop;
  end if;
  return v_name;
end $$;

/* p_days: what to copy and where, [{id, day, title, title_en}]. */
create or replace function public.copy_library_days(p_program text, p_days jsonb) returns uuid[]
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']); v_ids uuid[] := '{}'; d jsonb;
begin
  if not exists (select 1 from public.workout_programs where name = p_program) then raise exception 'This program is not available.'; end if;
  if jsonb_typeof(p_days) is distinct from 'array' or jsonb_array_length(p_days) not between 1 and 60 then raise exception 'Choose 1 to 60 workouts.'; end if;
  for d in select value from jsonb_array_elements(p_days) loop
    v_ids := v_ids || fxa_private.copy_library_workout((d ->> 'id')::uuid, p_program, nullif(d ->> 'day', '')::integer, d ->> 'title', d ->> 'title_en', v_uid);
  end loop;
  return v_ids;
end $$;

/* The place of every workout in the program, in one step. Programs people already follow keep their own copy. */
create or replace function public.arrange_library_program(p_program text, p_days jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if jsonb_typeof(p_days) is distinct from 'array' or exists (select 1 from jsonb_array_elements(p_days) d where not exists (select 1 from public.workout_templates t where t.id = (d ->> 'id')::uuid and t.program = p_program and t.is_active)) then
    raise exception 'Workout template not found.';
  end if;
  update public.workout_templates t set program_day = (d ->> 'day')::integer, title = left(coalesce(nullif(btrim(d ->> 'title'), ''), t.title), 120),
      title_en = case when d ? 'title_en' then left(nullif(btrim(d ->> 'title_en'), ''), 120) else t.title_en end, updated_at = clock_timestamp()
    from jsonb_array_elements(p_days) d where t.id = (d ->> 'id')::uuid;
end $$;

/* Coaches can already add finished workouts; now they can also finish a draft they made. Who made a draft cannot be changed,
   so imported drafts still wait for an admin. */
create or replace function fxa_private.workout_template_guard() returns trigger language plpgsql set search_path = '' as $f$
begin
  if auth.uid() is not null and coalesce(public.current_user_role(), '') <> 'admin' then
    if new.track_key is distinct from old.track_key or new.created_by is distinct from old.created_by
      or (new.status is distinct from old.status and not (old.status = 'draft' and new.status = 'ready' and old.created_by is not distinct from auth.uid())) then
      raise exception 'Only an admin can approve a draft workout.' using errcode = '42501';
    end if;
  end if;
  return new;
end $f$;

/* Drafts of one's own making can be published by their maker; imported ones still wait for an admin. */
create or replace function public.publish_library_program(p_program text) returns integer
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']); v_count integer;
begin
  if public.current_user_role() <> 'admin' and exists (select 1 from public.workout_templates where program = p_program and is_active and status = 'draft' and created_by is distinct from v_uid) then
    raise exception 'An admin must approve this program.' using errcode = '42501';
  end if;
  if exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'draft' and not exists (select 1 from public.workout_template_items i where i.template_id = t.id)) then raise exception 'A workout has no exercises yet.'; end if;
  update public.workout_templates set status = 'ready', updated_at = clock_timestamp() where program = p_program and is_active and status = 'draft';
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function fxa_private.set_facts(jsonb), fxa_private.workout_extra(jsonb), fxa_private.copy_library_workout(uuid, text, integer, text, text, uuid) from public, anon, authenticated;
revoke all on function public.create_library_program(uuid, text, text, integer, integer, text), public.copy_library_days(text, jsonb), public.arrange_library_program(text, jsonb), public.publish_library_program(text) from public, anon;
grant execute on function public.create_library_program(uuid, text, text, integer, integer, text), public.copy_library_days(text, jsonb), public.arrange_library_program(text, jsonb), public.publish_library_program(text) to authenticated;
commit;
notify pgrst, 'reload schema';
