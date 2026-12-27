-- Training programs for one client: assign a whole program, follow its cycles, start the next workout.
--
-- Additive; needs 20261229100000_advanced_programs. Exercises stay in client_workouts and
-- client_workout_items, results in workout_sessions and workout_set_logs. A program only adds the
-- order of the workouts, the cycle and the status. Progress is worked out from recorded sessions
-- every time, so a correction is reflected at once and nothing is counted twice.
-- Never touches bookings, sessions left, session_history, payments or payroll.
-- Workouts clients already have are not put into a program.

begin;

-- 1. Tables ------------------------------------------------------------------------------------
-- The order given in the source file, and workouts outside the main cycle (cardio, steps, extra days).
-- program_day is empty where the source gives no order: the coach then confirms it.
alter table public.workout_templates add column if not exists program_day smallint check (program_day between 1 and 60);
alter table public.workout_templates add column if not exists program_extra boolean not null default false;
update public.workout_templates t set program_day = v.day, program_extra = v.extra
  from (values
    ('fxa-21/01', 1, false), ('fxa-21/02', 2, false), ('fxa-21/03', 3, false), ('fxa-21/04', 4, false), ('fxa-21/05', 5, false),
    ('fxa-21/06', 1, false), ('fxa-21/07', 2, false), ('fxa-21/08', 3, true),
    ('fxa-21/10', 1, false), ('fxa-21/11', 2, false), ('fxa-21/12', 3, false), ('fxa-21/09', 4, true),
    ('fxa-21/13', null, true),
    ('fxa-21/19', 1, false), ('fxa-21/20', 2, false), ('fxa-21/21', 3, true), ('fxa-21/18', 4, true)
  ) as v(key, day, extra)
 where t.source_key = v.key and t.program_day is null and not t.program_extra;
update public.workout_templates set program_day = split_part(source_key, '/', 3)::smallint, program_extra = source_key in ('fxa-adv/NC-01/7', 'fxa-adv/NC-02/7', 'fxa-adv/NC-04/5')
 where source_key like 'fxa-adv/%' and program_day is null and not program_extra;

create table if not exists public.client_programs (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  source_program text references public.workout_programs(name) on update cascade on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  title_en text check (title_en is null or char_length(title_en) <= 120),
  status text not null default 'active' check (status in ('active', 'paused', 'completed', 'archived')),
  cycle integer not null default 1 check (cycle > 0),
  -- Ends after this many cycles; empty = repeats until a coach ends it.
  end_after smallint check (end_after between 1 and 104),
  request_id uuid not null unique,
  assigned_by uuid references public.profiles(id) on delete set null,
  assigned_at timestamptz not null default now(),
  ended_by uuid references public.profiles(id) on delete set null,
  ended_at timestamptz,
  updated_at timestamptz not null default clock_timestamp()
);
create unique index if not exists client_programs_one_open on public.client_programs (client_id) where status in ('active', 'paused');
create index if not exists client_programs_client_idx on public.client_programs (client_id, assigned_at desc);

alter table public.client_workouts
  add column if not exists title_en text check (char_length(btrim(title_en)) between 1 and 120),
  add column if not exists client_program_id uuid references public.client_programs(id) on delete set null,
  -- Place in the program; empty = not (or no longer) one of its workouts.
  add column if not exists program_position smallint check (program_position between 0 and 59),
  -- False for extra work that does not move the program forward.
  add column if not exists program_counts boolean not null default true,
  add column if not exists assign_request_id uuid;
create index if not exists client_workouts_program_idx on public.client_workouts (client_program_id, program_position) where client_program_id is not null;
create index if not exists client_workouts_request_idx on public.client_workouts (assign_request_id) where assign_request_id is not null;

alter table public.workout_sessions
  add column if not exists client_program_id uuid references public.client_programs(id) on delete set null,
  add column if not exists program_cycle integer check (program_cycle > 0),
  add column if not exists program_counted boolean not null default false;
create index if not exists workout_sessions_program_idx on public.workout_sessions (client_program_id, program_cycle, client_workout_id) where client_program_id is not null;
create index if not exists workout_sessions_workout_idx on public.workout_sessions (client_workout_id, performed_at desc);

create table if not exists public.client_program_skips (
  client_program_id uuid not null references public.client_programs(id) on delete cascade,
  cycle integer not null check (cycle > 0),
  client_workout_id uuid not null references public.client_workouts(id) on delete cascade,
  skipped_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (client_program_id, cycle, client_workout_id)
);
-- Who did what to a program. Written by the functions below only.
create table if not exists public.client_program_events (
  id bigint generated always as identity primary key,
  client_program_id uuid not null references public.client_programs(id) on delete cascade,
  action text not null check (action in ('assigned', 'replaced', 'edited', 'paused', 'resumed', 'completed', 'archived', 'skipped', 'unskipped', 'corrected')),
  detail text check (detail is null or char_length(detail) <= 300),
  actor uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists client_program_events_idx on public.client_program_events (client_program_id, id desc);

-- No direct access: everything goes through the functions, which check who is asking.
alter table public.client_programs enable row level security;
alter table public.client_program_skips enable row level security;
alter table public.client_program_events enable row level security;
revoke all on public.client_programs, public.client_program_skips, public.client_program_events from public, anon, authenticated;
grant all on public.client_programs, public.client_program_skips, public.client_program_events to service_role;

-- 2. Progress ------------------------------------------------------------------------------------
create or replace function fxa_private.program_days(p_program uuid, p_cycle integer)
returns table (workout_id uuid, place smallint, title text, title_en text, mode text, counts boolean, done_at timestamptz, skipped boolean)
language sql stable set search_path = ''
as $$
  select w.id, w.program_position, w.title, w.title_en, w.mode, w.program_counts, d.done_at,
    d.done_at is null and exists (select 1 from public.client_program_skips k where k.client_program_id = p_program and k.cycle = p_cycle and k.client_workout_id = w.id)
  from public.client_workouts w
  left join lateral (
    select max(s.performed_at) as done_at from public.workout_sessions s
    where s.client_workout_id = w.id and s.client_program_id = p_program and s.program_cycle = p_cycle and (s.program_counted or not w.program_counts)
  ) d on true
  where w.client_program_id = p_program and w.program_position is not null
  order by w.program_position, w.id;
$$;

-- Every main workout of the cycle is done, or a coach skipped it.
create or replace function fxa_private.program_cycle_full(p_program uuid, p_cycle integer)
returns boolean
language sql stable set search_path = ''
as $$
  select coalesce(bool_and(done_at is not null or skipped), false) from fxa_private.program_days(p_program, p_cycle) where counts;
$$;

create or replace function fxa_private.program_event(p_program uuid, p_action text, p_detail text default null)
returns void
language sql set search_path = ''
as $$
  insert into public.client_program_events (client_program_id, action, detail, actor) values (p_program, p_action, left(p_detail, 300), auth.uid());
$$;

-- Completed or archived: its workouts leave the active list, with all their history.
create or replace function fxa_private.end_program(p_program uuid, p_status text, p_action text)
returns void
language plpgsql set search_path = ''
as $$
begin
  update public.client_programs set status = p_status, ended_by = auth.uid(), ended_at = now(), updated_at = clock_timestamp() where id = p_program;
  update public.client_workouts set status = 'archived', updated_at = clock_timestamp()
    where client_program_id = p_program and program_position is not null and status = 'active';
  perform fxa_private.program_event(p_program, p_action);
end;
$$;

create or replace function fxa_private.finish_program_if_done(p_program uuid)
returns void
language plpgsql set search_path = ''
as $$
declare p public.client_programs%rowtype;
begin
  select * into p from public.client_programs where id = p_program for update;
  if p.status in ('active', 'paused') and p.end_after is not null and p.cycle >= p.end_after and fxa_private.program_cycle_full(p.id, p.cycle) then
    perform fxa_private.end_program(p.id, 'completed', 'completed');
  end if;
end;
$$;

-- The cycle a new record of this workout belongs to; empty when the program has ended.
-- The same workout on the same day is the same completion (coach and client both saved it, or a
-- second try), so it never starts or fills another cycle.
create or replace function fxa_private.cycle_for_session(p_workout uuid, p_at timestamptz)
returns integer
language plpgsql set search_path = ''
as $$
declare
  w public.client_workouts%rowtype;
  p public.client_programs%rowtype;
  v_cycle integer;
begin
  select * into w from public.client_workouts where id = p_workout;
  select * into p from public.client_programs where id = w.client_program_id for update;
  select * into w from public.client_workouts where id = p_workout;
  if p.id is null or w.program_position is null then return null; end if;
  select s.program_cycle into v_cycle from public.workout_sessions s
    where s.client_workout_id = w.id and s.client_program_id = p.id and s.program_cycle is not null and s.program_counted = w.program_counts
      and (s.performed_at at time zone 'America/Toronto')::date = (p_at at time zone 'America/Toronto')::date
    order by s.created_at desc limit 1;
  if v_cycle is not null then return v_cycle; end if;
  if p.status not in ('active', 'paused') then return null; end if;
  if w.program_counts and fxa_private.program_cycle_full(p.id, p.cycle) then
    update public.client_programs set cycle = cycle + 1 where id = p.id returning cycle into v_cycle;
    return v_cycle;
  end if;
  return p.cycle;
end;
$$;

create or replace function public.log_workout_session(
  p_client_workout_id uuid,
  p_sets jsonb,
  p_notes text default null,
  p_request_id uuid default null,
  p_performed_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_workout public.client_workouts%rowtype;
  v_session_id uuid;
  v_set jsonb;
  v_item public.client_workout_items%rowtype;
  v_weight numeric;
  v_reps integer;
  v_set_no integer;
  v_cycle integer;
begin
  if auth.uid() is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_request_id is null then
    raise exception 'Request id required.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 43));
  select id into v_session_id from public.workout_sessions where request_id = p_request_id and logged_by = auth.uid();
  if v_session_id is not null then
    return v_session_id;
  end if;

  select * into v_workout from public.client_workouts where id = p_client_workout_id;
  v_user := fxa_private.require_workout_recorder(v_workout);

  if p_sets is null or jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then
    raise exception 'Add at least one set.';
  end if;
  if p_notes is not null and char_length(p_notes) > 2000 then
    raise exception 'Notes are too long.';
  end if;
  if p_performed_at is not null and (p_performed_at > now() + interval '10 minutes' or p_performed_at < now() - interval '14 days') then
    raise exception 'Workout date must be within the last 14 days.';
  end if;

  -- Which cycle of the client's program this belongs to, if any. Locks the program, so two saves count one after the other.
  if v_workout.client_program_id is not null and v_workout.program_position is not null then
    v_cycle := fxa_private.cycle_for_session(v_workout.id, coalesce(p_performed_at, now()));
  end if;

  insert into public.workout_sessions (client_workout_id, client_id, mode, performed_at, logged_by, notes, request_id, client_program_id, program_cycle, program_counted)
  values (v_workout.id, v_workout.client_id, v_workout.mode, coalesce(p_performed_at, now()), v_user, nullif(btrim(p_notes), ''), p_request_id,
    case when v_cycle is not null then v_workout.client_program_id end, v_cycle, v_cycle is not null and v_workout.program_counts)
  returning id into v_session_id;

  for v_set in select * from jsonb_array_elements(p_sets) loop
    select * into v_item from public.client_workout_items
    where id = (v_set ->> 'item_id')::uuid and client_workout_id = v_workout.id;
    if v_item.id is null then
      raise exception 'Exercise does not belong to this workout.';
    end if;
    v_set_no := (v_set ->> 'set_no')::integer;
    v_weight := nullif(v_set ->> 'weight_kg', '')::numeric;
    v_reps := nullif(v_set ->> 'reps', '')::integer;
    if v_set_no is null or v_set_no not between 1 and 20 then
      raise exception 'Invalid set number.';
    end if;
    if v_weight is not null and v_weight not between 0 and 1000 then
      raise exception 'Weight must be between 0 and 1000 kg.';
    end if;
    if v_reps is not null and v_reps not between 0 and 200 then
      raise exception 'Reps must be between 0 and 200.';
    end if;
    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps)
    values (v_session_id, v_item.id, v_item.exercise_name, v_item.exercise_name_en, v_set_no, v_weight, v_reps);
  end loop;

  delete from public.workout_drafts where client_workout_id = v_workout.id and user_id = v_user and request_id = p_request_id;
  if v_cycle is not null then perform fxa_private.finish_program_if_done(v_workout.client_program_id); end if;
  return v_session_id;
end;
$$;

-- 3. Assigning ------------------------------------------------------------------------------------
-- One client's own copy of a library workout.
create or replace function fxa_private.copy_template(p_client uuid, p_template uuid, p_mode text, p_title text, p_request uuid,
  p_program uuid default null, p_position integer default null, p_counts boolean default true)
returns uuid
language plpgsql set search_path = ''
as $$
declare
  t public.workout_templates%rowtype;
  v_id uuid;
begin
  if coalesce(p_mode, '') not in ('pt', 'self') then raise exception 'Mode must be pt or self.'; end if;
  select * into t from public.workout_templates where id = p_template and is_active;
  if t.id is null then raise exception 'Workout template not found.'; end if;
  insert into public.client_workouts (client_id, template_id, title, title_en, mode, notes, assigned_by, assign_request_id, client_program_id, program_position, program_counts)
  values (p_client, t.id, coalesce(nullif(btrim(p_title), ''), t.title), case when nullif(btrim(p_title), '') is null then nullif(btrim(t.title_en), '') end,
    p_mode, t.description, auth.uid(), p_request, p_program, p_position, p_counts)
  returning id into v_id;
  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, notes)
  select v_id, i.position, e.id, e.name, e.name_en, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes
  from public.workout_template_items i join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = t.id order by i.position;
  return v_id;
end;
$$;

-- Locks this client's assignments and checks the coach. Managers read only.
create or replace function fxa_private.require_program_coach(p_client uuid)
returns void
language plpgsql set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if p_client is null or not exists (select 1 from public.clients where id = p_client) or not public.fxa_can_coach_client(p_client) then
    raise exception 'You are not assigned to this client.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-assign/' || p_client, 0));
end;
$$;

-- One or more single workouts, all or nothing. p_items: [{template_id, mode, title?}].
-- The same request returns what it made the first time.
create or replace function public.assign_workouts(p_request_id uuid, p_client_id uuid, p_items jsonb, p_allow_duplicate boolean default false)
returns uuid[]
language plpgsql security definer set search_path = ''
as $$
declare
  v_ids uuid[];
  v_item jsonb;
  v_same text;
begin
  perform fxa_private.require_program_coach(p_client_id);
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select array_agg(id order by created_at, id) into v_ids from public.client_workouts where assign_request_id = p_request_id and client_id = p_client_id;
  if v_ids is not null then return v_ids; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not coalesce(p_allow_duplicate, false) then
    select string_agg(distinct w.title, ', ') into v_same from public.client_workouts w
      where w.client_id = p_client_id and w.status = 'active' and w.template_id in (select (i ->> 'template_id')::uuid from jsonb_array_elements(p_items) i);
    if v_same is not null then raise exception 'WORKOUT_DUPLICATE: %', v_same using errcode = 'P0001'; end if;
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_ids := v_ids || fxa_private.copy_template(p_client_id, (v_item ->> 'template_id')::uuid, coalesce(v_item ->> 'mode', 'pt'), v_item ->> 'title', p_request_id);
  end loop;
  return v_ids;
end;
$$;

-- Kept for screens opened before this version. It no longer makes a second copy by accident.
create or replace function public.assign_workout_template(p_client_id uuid, p_template_id uuid, p_mode text default 'pt', p_title text default null)
returns uuid
language sql security definer set search_path = ''
as $$
  select (public.assign_workouts(gen_random_uuid(), p_client_id, jsonb_build_array(jsonb_build_object('template_id', p_template_id, 'mode', coalesce(p_mode, ''), 'title', p_title))))[1];
$$;

-- A whole program. p_days in training order: [{template_id, mode, counts}]. If the client already has
-- one, p_replace must name it: the coach has then seen and confirmed what is being replaced.
create or replace function public.assign_client_program(p_request_id uuid, p_client_id uuid, p_program text, p_days jsonb, p_end_after integer default null, p_replace uuid default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_open uuid;
  v_info public.workout_programs%rowtype;
  d record;
begin
  perform fxa_private.require_program_coach(p_client_id);
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select id into v_id from public.client_programs where request_id = p_request_id and client_id = p_client_id;
  if v_id is not null then return v_id; end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not exists (select 1 from jsonb_array_elements(p_days) i where coalesce((i ->> 'counts')::boolean, true)) then raise exception 'A program needs at least one main workout.'; end if;
  if exists (select 1 from jsonb_array_elements(p_days) i where not exists (
    select 1 from public.workout_templates t where t.id = (i ->> 'template_id')::uuid and t.is_active and t.program = p_program)) then
    raise exception 'Workout is not part of this program.';
  end if;
  select id into v_open from public.client_programs where client_id = p_client_id and status in ('active', 'paused') for update;
  if v_open is distinct from p_replace then
    raise exception '%', case when p_replace is null then 'PROGRAM_EXISTS' else 'PROGRAM_CHANGED' end using errcode = 'P0001';
  end if;
  if v_open is not null then perform fxa_private.end_program(v_open, 'archived', 'replaced'); end if;

  select * into v_info from public.workout_programs where name = p_program;
  insert into public.client_programs (client_id, source_program, title, title_en, end_after, request_id, assigned_by)
  values (p_client_id, v_info.name, coalesce(v_info.title, p_program), v_info.title_en, p_end_after, p_request_id, auth.uid())
  returning id into v_id;
  for d in select v, ord from jsonb_array_elements(p_days) with ordinality as i(v, ord) loop
    perform fxa_private.copy_template(p_client_id, (d.v ->> 'template_id')::uuid, coalesce(d.v ->> 'mode', 'pt'), null, p_request_id, v_id, d.ord::integer - 1, coalesce((d.v ->> 'counts')::boolean, true));
  end loop;
  perform fxa_private.program_event(v_id, 'assigned');
  return v_id;
end;
$$;

-- 4. Managing ---------------------------------------------------------------------------------------
-- Finds the program, checks the coach and refuses a change made on an outdated screen.
create or replace function fxa_private.open_program_for_change(p_id uuid, p_expected timestamptz, p_check boolean default true)
returns public.client_programs
language plpgsql set search_path = ''
as $$
declare p public.client_programs%rowtype;
begin
  select * into p from public.client_programs where id = p_id;
  perform fxa_private.require_program_coach(p.client_id);
  select * into p from public.client_programs where id = p_id for update;
  if p_check and p_expected is distinct from p.updated_at then raise exception 'PROGRAM_CHANGED' using errcode = 'P0001'; end if;
  return p;
end;
$$;

create or replace function public.set_client_program_status(p_id uuid, p_expected_updated_at timestamptz, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare p public.client_programs%rowtype := fxa_private.open_program_for_change(p_id, p_expected_updated_at);
begin
  if p_status = p.status then return; end if;
  if p_status = 'active' then
    if p.status <> 'paused' and exists (select 1 from public.client_programs where client_id = p.client_id and status in ('active', 'paused')) then
      raise exception 'PROGRAM_EXISTS' using errcode = 'P0001';
    end if;
    -- Continuing a program that had reached its end: it now repeats until a coach ends it.
    update public.client_programs set status = 'active', ended_at = null, ended_by = null, updated_at = clock_timestamp(),
      end_after = case when p.status <> 'paused' and p.cycle >= p.end_after and fxa_private.program_cycle_full(p.id, p.cycle) then null else end_after end where id = p.id;
    if p.status <> 'paused' then
      update public.client_workouts set status = 'active', updated_at = clock_timestamp() where client_program_id = p.id and program_position is not null;
    end if;
    perform fxa_private.program_event(p.id, 'resumed');
  elsif p_status = 'paused' and p.status = 'active' then
    update public.client_programs set status = 'paused', updated_at = clock_timestamp() where id = p.id;
    perform fxa_private.program_event(p.id, 'paused');
  elsif p_status in ('completed', 'archived') and p.status in ('active', 'paused') then
    perform fxa_private.end_program(p.id, p_status, p_status);
  else
    raise exception 'This change is not possible.';
  end if;
end;
$$;

-- Order, modes, extra or main, added and removed workouts, and when it ends; in one step.
-- p_days: [{id} or {template_id}, mode, counts]. An id is one of its workouts, or a single workout
-- of the client that joins the program. A removed workout is archived with its history.
create or replace function public.save_client_program(p_id uuid, p_expected_updated_at timestamptz, p_days jsonb, p_end_after integer default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.client_programs%rowtype := fxa_private.open_program_for_change(p_id, p_expected_updated_at);
  v_keep uuid[];
  d record;
begin
  if p.status not in ('active', 'paused') then raise exception 'This program has ended.'; end if;
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) not between 1 and 14 then raise exception 'Choose 1 to 14 workouts.'; end if;
  if not exists (select 1 from jsonb_array_elements(p_days) i where coalesce((i ->> 'counts')::boolean, true)) then raise exception 'A program needs at least one main workout.'; end if;
  if exists (select 1 from jsonb_array_elements(p_days) i where coalesce(i ->> 'mode', 'pt') not in ('pt', 'self')) then raise exception 'Mode must be pt or self.'; end if;
  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_keep from jsonb_array_elements(p_days) i where nullif(i ->> 'id', '') is not null;
  if (select count(distinct k) from unnest(v_keep) k) <> cardinality(v_keep) or exists (select 1 from unnest(v_keep) k where not exists (
    select 1 from public.client_workouts w where w.id = k and w.client_id = p.client_id and w.status = 'active' and (w.client_program_id = p.id or w.program_position is null))) then
    raise exception 'Workout is not part of this program.';
  end if;
  update public.client_workouts set program_position = null, status = 'archived', updated_at = clock_timestamp()
    where client_program_id = p.id and program_position is not null and not (id = any (v_keep));
  for d in select v, ord from jsonb_array_elements(p_days) with ordinality as i(v, ord) loop
    if nullif(d.v ->> 'id', '') is not null then
      update public.client_workouts set client_program_id = p.id, program_position = d.ord - 1, program_counts = coalesce((d.v ->> 'counts')::boolean, true),
          mode = coalesce(d.v ->> 'mode', 'pt') where id = (d.v ->> 'id')::uuid;
    else
      perform fxa_private.copy_template(p.client_id, (d.v ->> 'template_id')::uuid, coalesce(d.v ->> 'mode', 'pt'), null, null, p.id, d.ord::integer - 1, coalesce((d.v ->> 'counts')::boolean, true));
    end if;
  end loop;
  update public.client_programs set end_after = p_end_after, updated_at = clock_timestamp() where id = p.id;
  if p_end_after < p.cycle then raise exception 'The program is already past that cycle.'; end if;
  perform fxa_private.program_event(p.id, 'edited');
  perform fxa_private.finish_program_if_done(p.id);
end;
$$;

-- Skips a workout of this cycle, or takes the skip back. A skipped workout is never counted as done.
-- p_cycle is the cycle on the coach's screen, so a second tap cannot skip into the next one.
create or replace function public.skip_program_workout(p_id uuid, p_workout_id uuid, p_cycle integer, p_skip boolean default true)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  p public.client_programs%rowtype := fxa_private.open_program_for_change(p_id, null, false);
  v_title text;
begin
  if p.status not in ('active', 'paused') then raise exception 'This program has ended.'; end if;
  select w.title into v_title from public.client_workouts w where w.id = p_workout_id and w.client_program_id = p.id and w.program_position is not null and w.program_counts;
  if v_title is null then raise exception 'Workout is not part of this program.'; end if;
  if not coalesce(p_skip, true) then
    delete from public.client_program_skips where client_program_id = p.id and cycle = p_cycle and p_cycle = p.cycle and client_workout_id = p_workout_id;
    if found then perform fxa_private.program_event(p.id, 'unskipped', v_title); end if;
    return;
  end if;
  if exists (select 1 from public.client_program_skips where client_program_id = p.id and cycle = p_cycle and client_workout_id = p_workout_id) then return; end if;
  if fxa_private.program_cycle_full(p.id, p.cycle) then
    if p_cycle is distinct from p.cycle + 1 then raise exception 'PROGRAM_CHANGED' using errcode = 'P0001'; end if;
    update public.client_programs set cycle = cycle + 1 where id = p.id;
  elsif p_cycle is distinct from p.cycle then raise exception 'PROGRAM_CHANGED' using errcode = 'P0001';
  end if;
  if exists (select 1 from fxa_private.program_days(p.id, p_cycle) x where x.workout_id = p_workout_id and x.done_at is not null) then raise exception 'This workout is already done.'; end if;
  insert into public.client_program_skips (client_program_id, cycle, client_workout_id, skipped_by) values (p.id, p_cycle, p_workout_id, auth.uid());
  perform fxa_private.program_event(p.id, 'skipped', v_title);
  perform fxa_private.finish_program_if_done(p.id);
end;
$$;

-- Corrects the record: this session does, or does not, count toward the program. The session and its sets stay.
create or replace function public.set_program_session_counted(p_session_id uuid, p_counted boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.workout_sessions%rowtype;
  v_title text;
begin
  select * into s from public.workout_sessions where id = p_session_id;
  perform fxa_private.open_program_for_change(s.client_program_id, null, false);
  select * into s from public.workout_sessions where id = p_session_id for update;
  select title into v_title from public.client_workouts where id = s.client_workout_id and program_counts;
  if s.program_cycle is null or v_title is null then raise exception 'This record is not part of a program.'; end if;
  if s.program_counted = p_counted then return; end if;
  update public.workout_sessions set program_counted = p_counted where id = s.id;
  perform fxa_private.program_event(s.client_program_id, 'corrected', v_title);
  perform fxa_private.finish_program_if_done(s.client_program_id);
end;
$$;

-- Program workouts change only through the functions above.
create or replace function fxa_private.client_workout_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_id <> old.client_id then
    raise exception 'A workout cannot move to another client.';
  end if;
  if current_user in ('authenticated', 'anon') and (
    (new.client_program_id, new.program_position, new.program_counts) is distinct from (old.client_program_id, old.program_position, old.program_counts)
    or (old.program_position is not null and new.status <> old.status)) then
    raise exception 'Change this workout in the program.';
  end if;
  return new;
end;
$$;

-- 5. Reading -------------------------------------------------------------------------------------------
-- Where these clients are now. One row per client the caller may see; no set logs are read.
create or replace function public.training_overview(p_client_ids uuid[])
returns table (client_id uuid, program jsonb, standalone integer, last_at timestamptz, last_title text, last_title_en text)
language plpgsql stable security definer set search_path = ''
as $$
declare v_staff boolean := coalesce(public.current_user_role(), '') in ('admin', 'manager', 'trainer', 'nutrition_coach');
begin
  if cardinality(p_client_ids) > 200 then raise exception 'Too many clients at once.'; end if;
  return query
  select c.id,
    case when p.id is not null then jsonb_build_object(
      'id', p.id, 'title', p.title, 'title_en', p.title_en, 'source', p.source_program, 'status', p.status, 'cycle', p.cycle, 'end_after', p.end_after,
      'updated_at', p.updated_at, 'assigned_at', p.assigned_at, 'assigned_by', case when v_staff then (select full_name from public.profiles where id = p.assigned_by) end,
      'total', x.total, 'done', x.done, 'skipped', x.skipped, 'full', x.total > 0 and x.total = x.done + x.skipped,
      'next_id', coalesce(x.next_id, x.first_id), 'days', x.days,
      'completed', (select count(distinct (s.program_cycle, s.client_workout_id)) from public.workout_sessions s where s.client_program_id = p.id and s.program_counted),
      'last', (select jsonb_build_object('at', s.performed_at, 'title', w.title, 'title_en', w.title_en) from public.workout_sessions s
        join public.client_workouts w on w.id = s.client_workout_id where s.client_program_id = p.id and s.program_counted order by s.performed_at desc limit 1)
    ) end,
    (select count(*)::integer from public.client_workouts w where w.client_id = c.id and w.status = 'active' and w.program_position is null),
    l.performed_at, l.title, l.title_en
  from public.clients c
  left join public.client_programs p on p.client_id = c.id and p.status in ('active', 'paused')
  left join lateral (
    select count(*) filter (where d.counts)::integer as total, count(*) filter (where d.counts and d.done_at is not null)::integer as done,
      count(*) filter (where d.counts and d.skipped)::integer as skipped,
      (array_agg(d.workout_id order by d.place) filter (where d.counts and d.done_at is null and not d.skipped))[1] as next_id,
      (array_agg(d.workout_id order by d.place) filter (where d.counts))[1] as first_id,
      jsonb_agg(jsonb_build_object('id', d.workout_id, 'title', d.title, 'title_en', d.title_en, 'mode', d.mode, 'counts', d.counts, 'done_at', d.done_at, 'skipped', d.skipped) order by d.place) as days
    from fxa_private.program_days(p.id, p.cycle) d
  ) x on true
  left join lateral (
    select s.performed_at, coalesce(w.title, s.title) as title, w.title_en from public.workout_sessions s
    left join public.client_workouts w on w.id = s.client_workout_id where s.client_id = c.id order by s.performed_at desc limit 1
  ) l on true
  where c.id = any (p_client_ids) and ((v_staff and c.id in (select public.fxa_viewable_client_ids())) or public.fxa_is_own_client(c.id));
end;
$$;

-- Ended programs, newest first. Staff also see who did what.
create or replace function public.client_program_history(p_client_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_staff boolean := coalesce(public.current_user_role(), '') in ('admin', 'manager', 'trainer', 'nutrition_coach') and public.fxa_can_view_client(p_client_id);
begin
  if not v_staff and not coalesce(public.fxa_is_own_client(p_client_id), false) then raise exception 'Access denied.' using errcode = '42501'; end if;
  return jsonb_build_object(
    'programs', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title, 'title_en', p.title_en, 'status', p.status, 'assigned_at', p.assigned_at, 'ended_at', p.ended_at,
        'updated_at', p.updated_at, 'cycle', p.cycle,
        'completed', (select count(distinct (s.program_cycle, s.client_workout_id)) from public.workout_sessions s where s.client_program_id = p.id and s.program_counted)) order by p.ended_at desc)
      from (select * from public.client_programs where client_id = p_client_id and status in ('completed', 'archived') order by ended_at desc limit 20) p), '[]'::jsonb),
    'events', case when v_staff then coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'at', e.created_at, 'action', e.action, 'detail', e.detail, 'title', e.title, 'title_en', e.title_en, 'by', e.full_name) order by e.id desc)
      from (select e.*, p.title, p.title_en, a.full_name from public.client_program_events e join public.client_programs p on p.id = e.client_program_id
        left join public.profiles a on a.id = e.actor where p.client_id = p_client_id order by e.id desc limit 30) e), '[]'::jsonb) else '[]'::jsonb end);
end;
$$;

-- 6. Managers read the workout library; admins and coaches write it -----------------------------------------
drop policy if exists workout_exercises_staff_all on public.workout_exercises;
drop policy if exists workout_templates_staff_all on public.workout_templates;
drop policy if exists workout_template_items_staff_all on public.workout_template_items;
do $do$
declare t text;
begin
  foreach t in array array['workout_exercises', 'workout_templates', 'workout_template_items'] loop
    execute format('drop policy if exists %1$s_staff_read on public.%1$s', t);
    execute format('drop policy if exists %1$s_coach_write on public.%1$s', t);
    execute format('create policy %1$s_staff_read on public.%1$s for select to authenticated using ((select public.current_user_role()) in (''admin'', ''manager'', ''trainer'', ''nutrition_coach''))', t);
    execute format('create policy %1$s_coach_write on public.%1$s for all to authenticated using ((select public.current_user_role()) in (''admin'', ''trainer'', ''nutrition_coach'')) with check ((select public.current_user_role()) in (''admin'', ''trainer'', ''nutrition_coach''))', t);
  end loop;
end
$do$;
drop policy if exists workout_programs_staff_insert on public.workout_programs;
drop policy if exists workout_programs_staff_update on public.workout_programs;
create policy workout_programs_staff_insert on public.workout_programs for insert to authenticated
  with check ((select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach'));
create policy workout_programs_staff_update on public.workout_programs for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach'))
  with check ((select public.current_user_role()) in ('admin', 'trainer', 'nutrition_coach'));

-- Same as before, without managers.
create or replace function public.save_workout_template(p_template_id uuid, p_expected_updated_at timestamptz, p_template jsonb, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_template public.workout_templates%rowtype;
begin
  perform fxa_private.check_workout_items(p_items);
  if char_length(btrim(coalesce(p_template ->> 'title', ''))) not between 1 and 120 then
    raise exception 'The template needs a title.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where not exists (select 1 from public.workout_exercises e where e.id = nullif(i ->> 'exercise_id', '')::uuid)
  ) then
    raise exception 'Exercise not found.';
  end if;

  if p_template_id is null then
    insert into public.workout_templates (title, description, level, created_by)
    values (btrim(p_template ->> 'title'), nullif(btrim(p_template ->> 'description'), ''), nullif(p_template ->> 'level', ''), v_user)
    returning * into v_template;
  else
    select * into v_template from public.workout_templates where id = p_template_id for update;
    if v_template.id is null then
      raise exception 'Workout template not found.';
    end if;
    if p_expected_updated_at is distinct from v_template.updated_at then
      raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
    end if;
    update public.workout_templates
       set title = btrim(p_template ->> 'title'), description = nullif(btrim(p_template ->> 'description'), ''),
           level = nullif(p_template ->> 'level', ''), updated_at = clock_timestamp()
     where id = v_template.id;
    delete from public.workout_template_items where template_id = v_template.id;
  end if;
  update public.workout_templates
     set program = case when p_template ? 'program' then nullif(btrim(p_template ->> 'program'), '') else program end,
         title_en = case when p_template ? 'title_en' then nullif(btrim(p_template ->> 'title_en'), '') else title_en end,
         goal = case when p_template ? 'goal' then nullif(btrim(p_template ->> 'goal'), '') else goal end,
         goal_en = case when p_template ? 'goal_en' then nullif(btrim(p_template ->> 'goal_en'), '') else goal_en end,
         minutes = case when p_template ? 'minutes' then nullif(p_template ->> 'minutes', '')::integer else minutes end
   where id = v_template.id;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;

-- 7. Who may call what ----------------------------------------------------------------------------------------
do $do$
declare f text;
begin
  foreach f in array array['public.assign_workouts(uuid, uuid, jsonb, boolean)', 'public.assign_workout_template(uuid, uuid, text, text)',
    'public.assign_client_program(uuid, uuid, text, jsonb, integer, uuid)', 'public.set_client_program_status(uuid, timestamptz, text)',
    'public.save_client_program(uuid, timestamptz, jsonb, integer)', 'public.skip_program_workout(uuid, uuid, integer, boolean)',
    'public.set_program_session_counted(uuid, boolean)', 'public.training_overview(uuid[])', 'public.client_program_history(uuid)'] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
  foreach f in array array['program_days(uuid, integer)', 'program_cycle_full(uuid, integer)', 'program_event(uuid, text, text)', 'end_program(uuid, text, text)',
    'finish_program_if_done(uuid)', 'cycle_for_session(uuid, timestamptz)', 'copy_template(uuid, uuid, text, text, uuid, uuid, integer, boolean)',
    'require_program_coach(uuid)', 'open_program_for_change(uuid, timestamptz, boolean)'] loop
    execute format('revoke execute on function fxa_private.%s from public, anon, authenticated', f);
  end loop;
end
$do$;

commit;
