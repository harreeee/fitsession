-- Workout library, client workouts and weight logs (phase 2).
--
--   * Library (exercises + templates) is shared by all coaching staff:
--     admin, manager, trainer and nutrition_coach (who also trains online).
--   * Assigning a template copies it into client_workouts / client_workout_items,
--     so a PT can customise one client's copy without touching the library.
--   * mode 'pt'  : done with a PT, the staff member records weights and reps.
--     mode 'self': the client trains alone and records their own sets.
--   * Clients only ever see workouts assigned to them and their own logs.
-- Logging a workout never touches session balances, bookings or finance.

-- 1. Tables ------------------------------------------------------------------------

create table if not exists public.workout_exercises (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  name_en text check (name_en is null or char_length(name_en) <= 120),
  category text check (category is null or char_length(category) <= 60),
  equipment text check (equipment is null or char_length(equipment) <= 60),
  video_url text check (video_url is null or (video_url ~ '^https://' and char_length(video_url) <= 500)),
  notes text check (notes is null or char_length(notes) <= 2000),
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists workout_exercises_name_unique on public.workout_exercises (lower(btrim(name)));

create table if not exists public.workout_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text check (description is null or char_length(description) <= 2000),
  goal text check (goal is null or char_length(goal) <= 60),
  level text check (level is null or level in ('beginner', 'intermediate', 'advanced')),
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workout_template_items (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.workout_templates(id) on delete cascade,
  position integer not null check (position between 0 and 99),
  exercise_id uuid not null references public.workout_exercises(id),
  sets integer not null default 3 check (sets between 1 and 20),
  reps text not null default '10' check (char_length(reps) between 1 and 20),
  rest_seconds integer check (rest_seconds is null or rest_seconds between 0 and 900),
  notes text check (notes is null or char_length(notes) <= 500)
);
create index if not exists workout_template_items_template_idx on public.workout_template_items (template_id, position);

create table if not exists public.client_workouts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  template_id uuid references public.workout_templates(id) on delete set null,
  title text not null check (char_length(btrim(title)) between 1 and 120),
  mode text not null default 'pt' check (mode in ('pt', 'self')),
  notes text check (notes is null or char_length(notes) <= 2000),
  status text not null default 'active' check (status in ('active', 'archived')),
  assigned_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists client_workouts_client_idx on public.client_workouts (client_id, status, created_at desc);

create table if not exists public.client_workout_items (
  id uuid primary key default gen_random_uuid(),
  client_workout_id uuid not null references public.client_workouts(id) on delete cascade,
  position integer not null check (position between 0 and 99),
  exercise_id uuid references public.workout_exercises(id) on delete set null,
  exercise_name text not null check (char_length(btrim(exercise_name)) between 1 and 120),
  video_url text check (video_url is null or (video_url ~ '^https://' and char_length(video_url) <= 500)),
  sets integer not null default 3 check (sets between 1 and 20),
  reps text not null default '10' check (char_length(reps) between 1 and 20),
  rest_seconds integer check (rest_seconds is null or rest_seconds between 0 and 900),
  target_kg numeric(6, 2) check (target_kg is null or target_kg between 0 and 1000),
  notes text check (notes is null or char_length(notes) <= 500)
);
create index if not exists client_workout_items_workout_idx on public.client_workout_items (client_workout_id, position);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  client_workout_id uuid not null references public.client_workouts(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  mode text not null check (mode in ('pt', 'self')),
  performed_at timestamptz not null default now(),
  logged_by uuid references public.profiles(id) on delete set null,
  notes text check (notes is null or char_length(notes) <= 2000),
  request_id uuid not null unique,
  created_at timestamptz not null default now()
);
create index if not exists workout_sessions_client_idx on public.workout_sessions (client_id, performed_at desc);

create table if not exists public.workout_set_logs (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.workout_sessions(id) on delete cascade,
  item_id uuid references public.client_workout_items(id) on delete set null,
  exercise_name text not null,
  set_no integer not null check (set_no between 1 and 20),
  weight_kg numeric(6, 2) check (weight_kg is null or weight_kg between 0 and 1000),
  reps integer check (reps is null or reps between 0 and 200),
  created_at timestamptz not null default now()
);
create index if not exists workout_set_logs_session_idx on public.workout_set_logs (session_id);
create index if not exists workout_set_logs_item_idx on public.workout_set_logs (item_id, created_at desc);

-- 2. Row level security ----------------------------------------------------------------

alter table public.workout_exercises enable row level security;
alter table public.workout_templates enable row level security;
alter table public.workout_template_items enable row level security;
alter table public.client_workouts enable row level security;
alter table public.client_workout_items enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.workout_set_logs enable row level security;

-- Coaching staff: read and edit the library and client workouts.
create policy workout_exercises_staff_all on public.workout_exercises for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_templates_staff_all on public.workout_templates for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_template_items_staff_all on public.workout_template_items for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy client_workouts_staff_all on public.client_workouts for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy client_workout_items_staff_all on public.client_workout_items for all to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));

-- Sessions and set logs are written only through log_workout_session().
create policy workout_sessions_staff_read on public.workout_sessions for select to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_set_logs_staff_read on public.workout_set_logs for select to authenticated
  using (public.current_user_role() in ('admin', 'manager', 'trainer', 'nutrition_coach'));

-- Clients: only workouts assigned to them, and their own logs.
create policy client_workouts_client_read on public.client_workouts for select to authenticated
  using (exists (select 1 from public.clients c where c.id = client_workouts.client_id and c.profile_id = auth.uid()));
create policy client_workout_items_client_read on public.client_workout_items for select to authenticated
  using (exists (
    select 1 from public.client_workouts w join public.clients c on c.id = w.client_id
    where w.id = client_workout_items.client_workout_id and c.profile_id = auth.uid()
  ));
create policy workout_sessions_client_read on public.workout_sessions for select to authenticated
  using (exists (select 1 from public.clients c where c.id = workout_sessions.client_id and c.profile_id = auth.uid()));
create policy workout_set_logs_client_read on public.workout_set_logs for select to authenticated
  using (exists (
    select 1 from public.workout_sessions s join public.clients c on c.id = s.client_id
    where s.id = workout_set_logs.session_id and c.profile_id = auth.uid()
  ));

revoke all on public.workout_exercises, public.workout_templates, public.workout_template_items,
  public.client_workouts, public.client_workout_items, public.workout_sessions, public.workout_set_logs from anon;
grant select, insert, update, delete on public.workout_exercises, public.workout_templates, public.workout_template_items,
  public.client_workouts, public.client_workout_items to authenticated;
grant select on public.workout_sessions, public.workout_set_logs to authenticated;

-- 3. Assign a template to a client (copies the items) ---------------------------------

create or replace function public.assign_workout_template(
  p_client_id uuid,
  p_template_id uuid,
  p_mode text default 'pt',
  p_title text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_template public.workout_templates%rowtype;
  v_workout_id uuid;
begin
  v_user := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  if coalesce(p_mode, '') not in ('pt', 'self') then
    raise exception 'Mode must be pt or self.';
  end if;
  if not exists (select 1 from public.clients where id = p_client_id) then
    raise exception 'Client not found.';
  end if;
  select * into v_template from public.workout_templates where id = p_template_id and is_active;
  if v_template.id is null then
    raise exception 'Workout template not found.';
  end if;

  insert into public.client_workouts (client_id, template_id, title, mode, notes, assigned_by)
  values (p_client_id, v_template.id, coalesce(nullif(btrim(p_title), ''), v_template.title), p_mode, v_template.description, v_user)
  returning id into v_workout_id;

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, video_url, sets, reps, rest_seconds, notes)
  select v_workout_id, i.position, e.id, e.name, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes
  from public.workout_template_items i
  join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = v_template.id
  order by i.position;

  return v_workout_id;
end;
$$;

-- 4. Record a workout --------------------------------------------------------------------
-- p_sets: [{"item_id": uuid, "set_no": 1, "weight_kg": 40, "reps": 10}, ...]
-- Staff may log any active workout. A client may log only their own 'self' workouts.
-- Idempotent on p_request_id so a retried save never creates a duplicate.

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
  v_user uuid := auth.uid();
  v_role text;
  v_workout public.client_workouts%rowtype;
  v_session_id uuid;
  v_set jsonb;
  v_item public.client_workout_items%rowtype;
  v_weight numeric;
  v_reps integer;
  v_set_no integer;
begin
  v_role := public.current_user_role();
  if v_user is null or v_role is null then
    raise exception 'Sign in required.';
  end if;
  if p_request_id is null then
    raise exception 'Request id required.';
  end if;

  select id into v_session_id from public.workout_sessions where request_id = p_request_id;
  if v_session_id is not null then
    return v_session_id;
  end if;

  select * into v_workout from public.client_workouts where id = p_client_workout_id;
  if v_workout.id is null or v_workout.status <> 'active' then
    raise exception 'Workout not found.';
  end if;

  if v_role = 'client' then
    if not exists (select 1 from public.clients where id = v_workout.client_id and profile_id = v_user) then
      raise exception 'Workout not found.';
    end if;
    if v_workout.mode <> 'self' then
      raise exception 'This workout is recorded by your trainer.';
    end if;
  elsif v_role not in ('admin', 'manager', 'trainer', 'nutrition_coach') then
    raise exception 'Access denied.';
  end if;

  if jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then
    raise exception 'Add at least one set.';
  end if;
  if p_notes is not null and char_length(p_notes) > 2000 then
    raise exception 'Notes are too long.';
  end if;
  if p_performed_at is not null and (p_performed_at > now() + interval '1 hour' or p_performed_at < now() - interval '14 days') then
    raise exception 'Workout date must be within the last 14 days.';
  end if;

  insert into public.workout_sessions (client_workout_id, client_id, mode, performed_at, logged_by, notes, request_id)
  values (v_workout.id, v_workout.client_id, v_workout.mode, coalesce(p_performed_at, now()), v_user, nullif(btrim(p_notes), ''), p_request_id)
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
    insert into public.workout_set_logs (session_id, item_id, exercise_name, set_no, weight_kg, reps)
    values (v_session_id, v_item.id, v_item.exercise_name, v_set_no, v_weight, v_reps);
  end loop;

  return v_session_id;
end;
$$;

revoke execute on function public.assign_workout_template(uuid, uuid, text, text) from public, anon;
revoke execute on function public.log_workout_session(uuid, jsonb, text, uuid, timestamptz) from public, anon;
grant execute on function public.assign_workout_template(uuid, uuid, text, text) to authenticated, service_role;
grant execute on function public.log_workout_session(uuid, jsonb, text, uuid, timestamptz) to authenticated, service_role;

-- 5. Starter exercises so the library is not empty on day one ----------------------------

insert into public.workout_exercises (name, name_en, category, equipment) values
  ('Squat với tạ đòn', 'Barbell back squat', 'legs', 'barbell'),
  ('Goblet squat', 'Goblet squat', 'legs', 'dumbbell'),
  ('Deadlift', 'Deadlift', 'posterior chain', 'barbell'),
  ('Romanian deadlift', 'Romanian deadlift', 'posterior chain', 'barbell'),
  ('Hip thrust', 'Hip thrust', 'glutes', 'barbell'),
  ('Lunge', 'Walking lunge', 'legs', 'dumbbell'),
  ('Leg press', 'Leg press', 'legs', 'machine'),
  ('Đẩy ngực tạ đòn', 'Barbell bench press', 'chest', 'barbell'),
  ('Đẩy ngực tạ đơn', 'Dumbbell bench press', 'chest', 'dumbbell'),
  ('Hít đất', 'Push-up', 'chest', 'bodyweight'),
  ('Đẩy vai tạ đơn', 'Dumbbell shoulder press', 'shoulders', 'dumbbell'),
  ('Dang tay ngang', 'Lateral raise', 'shoulders', 'dumbbell'),
  ('Kéo xà', 'Pull-up', 'back', 'bodyweight'),
  ('Kéo cáp xuống', 'Lat pulldown', 'back', 'machine'),
  ('Chèo tạ đơn', 'One-arm dumbbell row', 'back', 'dumbbell'),
  ('Chèo cáp ngồi', 'Seated cable row', 'back', 'cable'),
  ('Cuốn tay trước', 'Biceps curl', 'arms', 'dumbbell'),
  ('Đẩy tay sau với cáp', 'Triceps pushdown', 'arms', 'cable'),
  ('Plank', 'Plank', 'core', 'bodyweight'),
  ('Dead bug', 'Dead bug', 'core', 'bodyweight'),
  ('Farmer carry', 'Farmer carry', 'full body', 'dumbbell'),
  ('Đạp xe', 'Bike intervals', 'cardio', 'machine')
on conflict ((lower(btrim(name)))) do nothing;
