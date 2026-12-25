-- Workouts a client does on their own, without one assigned by a coach.
--
-- Additive; needs 20261225100000_v32_m1_foundation. They live next to the other recorded
-- workouts, so coaches read them under the rules they already have. A session without an
-- assigned workout is the client's own: only that client writes, changes or removes it.
-- Never touches bookings, sessions left, session_history or payroll.

alter table public.workout_sessions alter column client_workout_id drop not null;
alter table public.workout_sessions add column if not exists title text check (title is null or char_length(btrim(title)) between 1 and 120);
alter table public.workout_sessions add column if not exists updated_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'workout_sessions_own_check') then
    alter table public.workout_sessions add constraint workout_sessions_own_check
      check (client_workout_id is not null or (mode = 'self' and title is not null and logged_by is not null));
  end if;
end $$;

-- Active exercises for a client's picker. Staff notes on an exercise stay with staff.
create or replace function public.client_exercises()
returns table (id uuid, name text, name_en text, category text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['client']);
  return query select e.id, e.name, e.name_en, e.category from public.workout_exercises e where e.is_active order by e.name;
end;
$$;

-- p_exercises: [{"exercise_id": uuid|null, "name": "Squat", "sets": [{"weight_kg": 40, "reps": 10}, ...]}, ...]
-- An exercise is from the library or in the client's own words. p_session_id changes an earlier
-- one. Sending the same request again returns the session it already made.
create or replace function public.save_own_workout(
  p_request_id uuid,
  p_title text,
  p_performed_at timestamptz,
  p_exercises jsonb default '[]',
  p_notes text default null,
  p_session_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['client']);
  v_client uuid;
  v_old public.workout_sessions%rowtype;
  v_id uuid;
  v_exercise record;
  v_set record;
  v_library public.workout_exercises%rowtype;
  v_name text;
  v_weight numeric;
  v_reps integer;
  v_count integer := 0;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select c.id into v_client from public.clients c where c.profile_id = v_uid and c.status = 'active' order by c.created_at limit 1;
  if v_client is null then raise exception 'Client not found.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 120 then raise exception 'Give the workout a name.'; end if;
  if char_length(coalesce(p_notes, '')) > 2000 then raise exception 'Notes are too long.'; end if;
  if p_exercises is null or jsonb_typeof(p_exercises) <> 'array' or jsonb_array_length(p_exercises) > 30 then raise exception 'Too many exercises.'; end if;
  if jsonb_array_length(p_exercises) = 0 and btrim(coalesce(p_notes, '')) = '' then raise exception 'Add an exercise or a note.'; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 43));
  if p_session_id is null then
    select s.id into v_id from public.workout_sessions s where s.request_id = p_request_id and s.logged_by = v_uid;
    if v_id is not null then return v_id; end if;
  else
    select * into v_old from public.workout_sessions s
      where s.id = p_session_id and s.client_id = v_client and s.logged_by = v_uid and s.client_workout_id is null for update;
    if v_old.id is null then raise exception 'Workout not found.'; end if;
  end if;
  if p_performed_at is null or (p_performed_at is distinct from v_old.performed_at
      and (p_performed_at > now() + interval '10 minutes' or p_performed_at < now() - interval '32 days')) then
    raise exception 'Choose a date in the last 31 days.';
  end if;

  if v_old.id is null then
    insert into public.workout_sessions (client_id, mode, performed_at, logged_by, title, notes, request_id)
      values (v_client, 'self', p_performed_at, v_uid, btrim(p_title), nullif(btrim(p_notes), ''), p_request_id)
      returning id into v_id;
  else
    v_id := v_old.id;
    update public.workout_sessions set title = btrim(p_title), notes = nullif(btrim(p_notes), ''), performed_at = p_performed_at, updated_at = now() where id = v_id;
    delete from public.workout_set_logs where session_id = v_id;
  end if;

  for v_exercise in select value as v from jsonb_array_elements(p_exercises) with ordinality order by ordinality loop
    v_library := null;
    if nullif(v_exercise.v ->> 'exercise_id', '') is not null then
      select * into v_library from public.workout_exercises e where e.id = (v_exercise.v ->> 'exercise_id')::uuid;
    else
      select * into v_library from public.workout_exercises e
        where lower(btrim(v_exercise.v ->> 'name')) in (lower(btrim(e.name)), lower(btrim(e.name_en))) order by e.is_active desc, e.created_at limit 1;
    end if;
    -- Library names come from the library, so records of one exercise always match.
    v_name := coalesce(v_library.name, btrim(v_exercise.v ->> 'name'));
    if char_length(coalesce(v_name, '')) not between 1 and 120 then raise exception 'Give every exercise a name.'; end if;
    if jsonb_typeof(v_exercise.v -> 'sets') is distinct from 'array' or jsonb_array_length(v_exercise.v -> 'sets') not between 1 and 20 then
      raise exception 'Enter 1 to 20 sets for each exercise.';
    end if;
    for v_set in select value as v, ordinality as n from jsonb_array_elements(v_exercise.v -> 'sets') with ordinality order by ordinality loop
      v_weight := nullif(v_set.v ->> 'weight_kg', '')::numeric;
      v_reps := nullif(v_set.v ->> 'reps', '')::integer;
      if v_weight is null and v_reps is null then raise exception 'Enter kg or reps for each set.'; end if;
      if v_weight is not null and v_weight not between 0 and 1000 then raise exception 'Weight must be between 0 and 1000 kg.'; end if;
      if v_reps is not null and v_reps not between 0 and 200 then raise exception 'Reps must be between 0 and 200.'; end if;
      v_count := v_count + 1;
      if v_count > 200 then raise exception 'Too many sets.'; end if;
      -- One moment per set keeps the exercises in the order they were done.
      insert into public.workout_set_logs (session_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, created_at)
        values (v_id, v_name, v_library.name_en, v_set.n, v_weight, v_reps, clock_timestamp());
    end loop;
  end loop;
  return v_id;
end;
$$;

create or replace function public.delete_own_workout(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := fxa_private.require_role(array['client']);
begin
  delete from public.workout_sessions s
    where s.id = p_session_id and s.logged_by = v_uid and s.client_workout_id is null and public.fxa_is_own_client(s.client_id);
  if not found then raise exception 'Workout not found.'; end if;
end;
$$;

revoke all on function public.client_exercises(), public.save_own_workout(uuid, text, timestamptz, jsonb, text, uuid), public.delete_own_workout(uuid) from public, anon;
grant execute on function public.client_exercises(), public.save_own_workout(uuid, text, timestamptz, jsonb, text, uuid), public.delete_own_workout(uuid) to authenticated, service_role;
