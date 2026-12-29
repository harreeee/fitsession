-- A trainer's own training: private programs, routines, workouts and body measures.
-- Additive. Nothing here refers to clients, packages, sessions, check-ins, pay or reports, and
-- nobody else is given access: not other trainers, not clients, not admins or managers.
begin;

create table if not exists public.staff_fitness_programs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  source_program text,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  title_en text,
  status text not null default 'active' check (status in ('active', 'ended')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  unique (owner_id, request_id)
);
create unique index if not exists staff_fitness_programs_one_active on public.staff_fitness_programs (owner_id) where status = 'active';

-- A workout to do again: one day of a program, or a routine on its own. Always a copy, never the library's row.
create table if not exists public.staff_fitness_routines (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null default gen_random_uuid(),
  program_id uuid references public.staff_fitness_programs(id) on delete cascade,
  position integer,
  counts boolean not null default true,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  title_en text,
  items jsonb not null check (jsonb_typeof(items) = 'array' and pg_column_size(items) < 200000),
  created_at timestamptz not null default now(),
  unique (owner_id, request_id),
  check ((program_id is null) = (position is null))
);
create index if not exists staff_fitness_routines_program on public.staff_fitness_routines (program_id, position);

create table if not exists public.staff_fitness_workouts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  routine_id uuid references public.staff_fitness_routines(id) on delete set null,
  program_id uuid references public.staff_fitness_programs(id) on delete set null,
  cycle integer,
  -- Moves the program forward: a main workout of the program with at least one finished set.
  counted boolean not null default false,
  title text not null check (char_length(btrim(title)) between 1 and 200),
  performed_at timestamptz not null,
  notes text check (char_length(notes) <= 2000),
  -- [{exercise_id, name, name_en, sets: [{weight_kg, reps}]}]: one row, so a workout is saved whole or not at all.
  exercises jsonb not null default '[]' check (jsonb_typeof(exercises) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, request_id)
);
create index if not exists staff_fitness_workouts_owner on public.staff_fitness_workouts (owner_id, performed_at desc);
create index if not exists staff_fitness_workouts_program on public.staff_fitness_workouts (program_id, cycle);

create table if not exists public.staff_fitness_measures (
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  day date not null,
  metric text not null check (metric in ('weight', 'waist', 'hips', 'chest', 'neck', 'left_arm', 'right_arm', 'left_thigh', 'right_thigh', 'left_calf', 'right_calf')),
  -- Weight in kg, everything else in cm.
  value numeric(6, 2) not null check (case when metric = 'weight' then value between 20 and 400 else value between 5 and 300 end),
  updated_at timestamptz not null default now(),
  primary key (owner_id, metric, day)
);

do $$
declare v text;
begin
  foreach v in array array['staff_fitness_programs', 'staff_fitness_routines', 'staff_fitness_workouts', 'staff_fitness_measures'] loop
    execute format('alter table public.%I enable row level security', v);
    execute format('revoke all on public.%I from public, anon, authenticated', v);
    execute format('grant select on public.%I to authenticated', v);
    execute format('drop policy if exists %I on public.%I', v || '_own_read', v);
    execute format('create policy %I on public.%I for select to authenticated using (owner_id = (select auth.uid()) and (select public.current_user_role()) = ''trainer'')', v || '_own_read', v);
  end loop;
end $$;

-- Measures are single values, written directly. Programs, routines and workouts only through the functions below.
grant insert, update, delete on public.staff_fitness_measures to authenticated;
drop policy if exists staff_fitness_measures_own_insert on public.staff_fitness_measures;
create policy staff_fitness_measures_own_insert on public.staff_fitness_measures for insert to authenticated
  with check (owner_id = (select auth.uid()) and (select public.current_user_role()) = 'trainer' and day <= (now() at time zone 'America/Toronto')::date);
drop policy if exists staff_fitness_measures_own_update on public.staff_fitness_measures;
create policy staff_fitness_measures_own_update on public.staff_fitness_measures for update to authenticated
  using (owner_id = (select auth.uid()) and (select public.current_user_role()) = 'trainer')
  with check (owner_id = (select auth.uid()) and day <= (now() at time zone 'America/Toronto')::date);
drop policy if exists staff_fitness_measures_own_delete on public.staff_fitness_measures;
create policy staff_fitness_measures_own_delete on public.staff_fitness_measures for delete to authenticated
  using (owner_id = (select auth.uid()) and (select public.current_user_role()) = 'trainer');

-- Where a program stands. Worked out from the saved workouts, so nothing can move it twice.
create or replace function fxa_private.staff_program_state(p_program uuid, out cycle integer, out next_id uuid, out is_full boolean)
language sql stable security definer set search_path = '' as $$
  with c as (select coalesce(max(w.cycle) filter (where w.counted), 1) as n from public.staff_fitness_workouts w where w.program_id = p_program),
  d as (
    select r.id, r.position, exists (select 1 from public.staff_fitness_workouts w, c where w.routine_id = r.id and w.program_id = p_program and w.counted and w.cycle = c.n) as done
    from public.staff_fitness_routines r where r.program_id = p_program and r.counts
  )
  select c.n, coalesce((select d.id from d where not d.done order by d.position limit 1), (select d.id from d order by d.position limit 1)),
    not exists (select 1 from d where not d.done) and exists (select 1 from d)
  from c;
$$;

create or replace function fxa_private.staff_library_items(p_template uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'exercise_id', e.id, 'exercise_name', e.name, 'exercise_name_en', e.name_en, 'video_url', e.video_url,
    'sets', i.sets, 'reps', i.reps, 'rest_seconds', i.rest_seconds, 'notes', i.notes, 'plan', i.plan, 'position', i.position) order by i.position), '[]')
  from public.workout_template_items i join public.workout_exercises e on e.id = i.exercise_id where i.template_id = p_template;
$$;

create or replace function public.start_my_program(p_request_id uuid, p_program text, p_track text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); v_id uuid; v_info public.workout_programs%rowtype;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 71));
  select id into v_id from public.staff_fitness_programs where owner_id = v_uid and request_id = p_request_id;
  if v_id is not null then return v_id; end if;
  select * into v_info from public.workout_programs where name = p_program;
  -- Drafts wait for an admin, here as for clients.
  if v_info.name is null or not exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready') then
    raise exception 'This program is not available.';
  end if;
  if exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready' and t.track_key is not null)
    and not exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready' and t.track_key = p_track) then
    raise exception 'TRACK_REQUIRED';
  end if;
  update public.staff_fitness_programs set status = 'ended', ended_at = now() where owner_id = v_uid and status = 'active';
  insert into public.staff_fitness_programs (owner_id, request_id, source_program, title, title_en)
    values (v_uid, p_request_id, v_info.name, v_info.title, v_info.title_en) returning id into v_id;
  insert into public.staff_fitness_routines (owner_id, program_id, position, counts, title, title_en, items)
    select v_uid, v_id, row_number() over (order by t.program_extra, t.program_day nulls last, t.title), not t.program_extra, t.title, t.title_en, fxa_private.staff_library_items(t.id)
    from public.workout_templates t
    where t.program = p_program and t.is_active and t.status = 'ready' and (t.track_key is null or t.track_key = p_track);
  if not exists (select 1 from public.staff_fitness_routines where program_id = v_id and counts) then raise exception 'This program is not available.'; end if;
  return v_id;
end $$;

create or replace function public.end_my_program(p_program_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  update public.staff_fitness_programs set status = 'ended', ended_at = now() where id = p_program_id and owner_id = v_uid and status = 'active';
  if not found then raise exception 'Program not found.'; end if;
end $$;

/* The current program in the shape the app already uses for a client's program. */
create or replace function public.my_program() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); p public.staff_fitness_programs%rowtype; s record; v_days jsonb; v_total integer; v_done integer;
begin
  select * into p from public.staff_fitness_programs where owner_id = v_uid and status = 'active';
  if p.id is null then return null; end if;
  select * into s from fxa_private.staff_program_state(p.id);
  select jsonb_agg(jsonb_build_object('id', r.id, 'title', r.title, 'title_en', r.title_en, 'mode', 'self', 'counts', r.counts, 'done_at', x.at, 'skipped', false, 'items', r.items) order by r.position),
    count(*) filter (where r.counts), count(*) filter (where r.counts and x.at is not null)
    into v_days, v_total, v_done
  from public.staff_fitness_routines r
  left join lateral (select min(w.performed_at) as at from public.staff_fitness_workouts w where w.routine_id = r.id and w.counted and w.cycle = s.cycle) x on true
  where r.program_id = p.id;
  return jsonb_build_object('id', p.id, 'title', p.title, 'title_en', p.title_en, 'source', p.source_program, 'status', 'active', 'cycle', s.cycle, 'end_after', null,
    'updated_at', p.started_at, 'assigned_at', p.started_at, 'assigned_by', null, 'total', v_total, 'done', v_done, 'skipped', 0, 'full', s.is_full, 'next_id', s.next_id, 'days', v_days,
    'completed', (select count(distinct (w.cycle, w.routine_id)) from public.staff_fitness_workouts w where w.program_id = p.id and w.counted),
    'last', (select jsonb_build_object('at', w.performed_at, 'title', w.title, 'title_en', null) from public.staff_fitness_workouts w where w.program_id = p.id and w.counted order by w.performed_at desc limit 1));
end $$;

/* A routine of one's own: a copy of one library workout, or the exercises of a workout done before. */
create or replace function public.save_my_routine(p_request_id uuid, p_template_id uuid default null, p_title text default null, p_items jsonb default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']); v_id uuid; v_title text; v_title_en text; v_items jsonb := '[]'; v_item jsonb; v_library public.workout_exercises%rowtype; v_name text; n integer := 0;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 71));
  select id into v_id from public.staff_fitness_routines where owner_id = v_uid and request_id = p_request_id;
  if v_id is not null then return v_id; end if;
  if (select count(*) from public.staff_fitness_routines where owner_id = v_uid and program_id is null) >= 100 then raise exception 'You have 100 routines. Remove one first.'; end if;
  if p_template_id is not null then
    select t.title, t.title_en, fxa_private.staff_library_items(t.id) into v_title, v_title_en, v_items
      from public.workout_templates t where t.id = p_template_id and t.is_active and t.status = 'ready';
    if v_title is null then raise exception 'This workout is not available.'; end if;
  else
    v_title := btrim(coalesce(p_title, ''));
    if char_length(v_title) not between 1 and 120 then raise exception 'Give the workout a name.'; end if;
    if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then raise exception 'Add 1 to 30 exercises.'; end if;
    for v_item in select value from jsonb_array_elements(p_items) loop
      v_library := null;
      select * into v_library from public.workout_exercises e where e.id = nullif(v_item ->> 'exercise_id', '')::uuid;
      if v_library.id is null then
        select * into v_library from public.workout_exercises e
          where lower(btrim(v_item ->> 'name')) in (lower(btrim(e.name)), lower(btrim(e.name_en))) order by e.is_active desc, e.created_at limit 1;
      end if;
      v_name := coalesce(v_library.name, btrim(v_item ->> 'name'));
      if char_length(coalesce(v_name, '')) not between 1 and 120 then raise exception 'Give every exercise a name.'; end if;
      if coalesce((v_item ->> 'sets')::integer, 0) not between 1 and 20 then raise exception 'Enter 1 to 20 sets for each exercise.'; end if;
      if char_length(coalesce(v_item ->> 'reps', '')) > 20 then raise exception 'Reps are too long.'; end if;
      n := n + 1;
      v_items := v_items || jsonb_build_object('id', n::text, 'exercise_id', v_library.id, 'exercise_name', v_name, 'exercise_name_en', v_library.name_en, 'video_url', v_library.video_url,
        'sets', (v_item ->> 'sets')::integer, 'reps', coalesce(v_item ->> 'reps', ''), 'rest_seconds', null, 'notes', null, 'plan', null, 'position', n);
    end loop;
  end if;
  insert into public.staff_fitness_routines (owner_id, request_id, title, title_en, items) values (v_uid, p_request_id, v_title, v_title_en, v_items) returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_my_routine(p_routine_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  delete from public.staff_fitness_routines where id = p_routine_id and owner_id = v_uid and program_id is null;
  if not found then raise exception 'Workout not found.'; end if;
end $$;

/* Same limits as a client's own workout. The owner is always the signed-in trainer. */
create or replace function public.save_my_workout(p_request_id uuid, p_title text, p_performed_at timestamptz, p_exercises jsonb default '[]', p_notes text default null, p_workout_id uuid default null, p_routine_id uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['trainer']);
  v_old public.staff_fitness_workouts%rowtype;
  v_routine public.staff_fitness_routines%rowtype;
  v_library public.workout_exercises%rowtype;
  v_state record;
  v_id uuid; v_program uuid; v_cycle integer; v_exercise jsonb; v_set jsonb; v_sets jsonb; v_done jsonb := '[]'; v_name text; v_weight numeric; v_reps integer; v_count integer := 0; v_valid boolean := false;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 200 then raise exception 'Give the workout a name.'; end if;
  if char_length(coalesce(p_notes, '')) > 2000 then raise exception 'Notes are too long.'; end if;
  if jsonb_typeof(p_exercises) is distinct from 'array' or jsonb_array_length(p_exercises) > 30 then raise exception 'Too many exercises.'; end if;
  if jsonb_array_length(p_exercises) = 0 and btrim(coalesce(p_notes, '')) = '' then raise exception 'Add an exercise or a note.'; end if;

  -- One save of this trainer at a time: two phones cannot open the next cycle together.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 71));
  if p_workout_id is null then
    select id into v_id from public.staff_fitness_workouts where owner_id = v_uid and request_id = p_request_id;
    if v_id is not null then return v_id; end if;
  else
    select * into v_old from public.staff_fitness_workouts where id = p_workout_id and owner_id = v_uid for update;
    if v_old.id is null then raise exception 'Workout not found.'; end if;
  end if;
  if p_performed_at is null or (p_performed_at is distinct from v_old.performed_at
      and (p_performed_at > now() + interval '10 minutes' or p_performed_at < now() - interval '32 days')) then
    raise exception 'Choose a date in the last 31 days.';
  end if;

  for v_exercise in select value from jsonb_array_elements(p_exercises) loop
    v_library := null;
    if nullif(v_exercise ->> 'exercise_id', '') is not null then
      select * into v_library from public.workout_exercises e where e.id = (v_exercise ->> 'exercise_id')::uuid;
    else
      select * into v_library from public.workout_exercises e
        where lower(btrim(v_exercise ->> 'name')) in (lower(btrim(e.name)), lower(btrim(e.name_en))) order by e.is_active desc, e.created_at limit 1;
    end if;
    -- Library names come from the library, so records of one exercise always match.
    v_name := coalesce(v_library.name, btrim(v_exercise ->> 'name'));
    if char_length(coalesce(v_name, '')) not between 1 and 120 then raise exception 'Give every exercise a name.'; end if;
    if jsonb_typeof(v_exercise -> 'sets') is distinct from 'array' or jsonb_array_length(v_exercise -> 'sets') not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets for each exercise.';
    end if;
    v_sets := '[]';
    for v_set in select value from jsonb_array_elements(v_exercise -> 'sets') loop
      v_weight := nullif(v_set ->> 'weight_kg', '')::numeric;
      v_reps := nullif(v_set ->> 'reps', '')::integer;
      if v_weight is null and v_reps is null then raise exception 'Enter kg or reps for each set.'; end if;
      if v_weight is not null and v_weight not between 0 and 1000 then raise exception 'Weight must be between 0 and 1000 kg.'; end if;
      if v_reps is not null and v_reps not between 0 and 200 then raise exception 'Reps must be between 0 and 200.'; end if;
      v_count := v_count + 1;
      v_valid := v_valid or coalesce(v_reps, 0) > 0;
      v_sets := v_sets || jsonb_build_object('weight_kg', v_weight, 'reps', v_reps);
    end loop;
    v_done := v_done || jsonb_build_object('exercise_id', v_library.id, 'name', v_name, 'name_en', v_library.name_en, 'sets', v_sets);
  end loop;
  if v_count > 200 then raise exception 'Too many sets.'; end if;

  if v_old.id is not null then
    select * into v_routine from public.staff_fitness_routines where id = v_old.routine_id;
    update public.staff_fitness_workouts set title = btrim(p_title), performed_at = p_performed_at, notes = nullif(btrim(p_notes), ''), exercises = v_done, updated_at = now(),
      counted = v_old.program_id is not null and coalesce(v_routine.counts, false) and v_valid where id = v_old.id;
    return v_old.id;
  end if;

  if p_routine_id is not null then
    select * into v_routine from public.staff_fitness_routines where id = p_routine_id and owner_id = v_uid;
    -- A program that ended while the workout was open: the workout is kept, the program stays ended.
    select p.id into v_program from public.staff_fitness_programs p where p.id = v_routine.program_id and p.status = 'active';
    if v_program is not null then
      select * into v_state from fxa_private.staff_program_state(v_program);
      v_cycle := v_state.cycle + case when v_state.is_full and v_routine.counts and v_valid then 1 else 0 end;
    end if;
  end if;
  insert into public.staff_fitness_workouts (owner_id, request_id, routine_id, program_id, cycle, counted, title, performed_at, notes, exercises)
    values (v_uid, p_request_id, v_routine.id, v_program, v_cycle, v_program is not null and v_routine.counts and v_valid, btrim(p_title), p_performed_at, nullif(btrim(p_notes), ''), v_done)
    returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_my_workout(p_workout_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer']);
begin
  delete from public.staff_fitness_workouts where id = p_workout_id and owner_id = v_uid;
  if not found then raise exception 'Workout not found.'; end if;
end $$;

revoke all on function fxa_private.staff_program_state(uuid), fxa_private.staff_library_items(uuid) from public, anon, authenticated;
revoke all on function public.start_my_program(uuid, text, text), public.end_my_program(uuid), public.my_program(), public.save_my_routine(uuid, uuid, text, jsonb), public.delete_my_routine(uuid),
  public.save_my_workout(uuid, text, timestamptz, jsonb, text, uuid, uuid), public.delete_my_workout(uuid) from public, anon;
grant execute on function public.start_my_program(uuid, text, text), public.end_my_program(uuid), public.my_program(), public.save_my_routine(uuid, uuid, text, jsonb), public.delete_my_routine(uuid),
  public.save_my_workout(uuid, text, timestamptz, jsonb, text, uuid, uuid), public.delete_my_workout(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
