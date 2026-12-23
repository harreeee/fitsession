-- Release A, part 1: body weight, daily activity and client goals.
--
-- * Clients record their own weight (kg or lb, stored in kg) and activity (steps,
--   cardio) and may edit or delete only their own manual entries.
-- * Coaching staff who work with the client (assigned PT or nutrition coach, or a
--   staff member who ran one of the client's sessions in the last 90 days) and
--   admins/managers can read them and record entries on the client's behalf.
-- * Every row keeps its source (client, coach, inbody, integration) and an
--   optional external id so future Apple Health / Health Connect imports can
--   be de-duplicated. Nothing here touches session balances or finance.

-- 1. Access helpers -------------------------------------------------------------------

create or replace function public.fxa_is_own_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.clients where id = p_client_id and profile_id = auth.uid());
$$;

create or replace function public.fxa_can_coach_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case public.current_user_role()
    when 'admin' then true
    when 'manager' then true
    when 'trainer' then exists (
      select 1 from public.clients c
      where c.id = p_client_id and (c.assigned_trainer_id = auth.uid() or c.assigned_nutrition_coach_id = auth.uid())
    ) or exists (
      select 1 from public.session_history sh
      where sh.client_id = p_client_id and sh.trainer_id = auth.uid() and sh.created_at > now() - interval '90 days'
    )
    when 'nutrition_coach' then exists (
      select 1 from public.clients c
      where c.id = p_client_id and (c.assigned_trainer_id = auth.uid() or c.assigned_nutrition_coach_id = auth.uid())
    ) or exists (
      select 1 from public.session_history sh
      where sh.client_id = p_client_id and sh.trainer_id = auth.uid() and sh.created_at > now() - interval '90 days'
    )
    else false
  end;
$$;

revoke execute on function public.fxa_is_own_client(uuid) from public, anon;
revoke execute on function public.fxa_can_coach_client(uuid) from public, anon;
grant execute on function public.fxa_is_own_client(uuid) to authenticated, service_role;
grant execute on function public.fxa_can_coach_client(uuid) to authenticated, service_role;

-- 2. Body weight ---------------------------------------------------------------------------

create table if not exists public.body_weight_entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  measured_at timestamptz not null,
  weight_kg numeric(5, 2) not null check (weight_kg between 20 and 400),
  entered_unit text not null default 'kg' check (entered_unit in ('kg', 'lb')),
  source text not null check (source in ('client', 'coach', 'inbody', 'integration')),
  source_ref text check (source_ref is null or char_length(source_ref) <= 200),
  notes text check (notes is null or char_length(notes) <= 500),
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (measured_at <= created_at + interval '1 day')
);
create index if not exists body_weight_entries_client_idx on public.body_weight_entries (client_id, measured_at desc);
create unique index if not exists body_weight_entries_source_ref_unique
  on public.body_weight_entries (client_id, source, source_ref) where source_ref is not null;

-- 3. Daily activity ------------------------------------------------------------------------

create table if not exists public.activity_entries (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  activity_date date not null,
  kind text not null check (kind in ('steps', 'cardio')),
  steps integer check (steps is null or steps between 0 and 200000),
  distance_km numeric(6, 2) check (distance_km is null or distance_km between 0 and 1000),
  duration_min integer check (duration_min is null or duration_min between 0 and 1440),
  cardio_type text check (cardio_type is null or char_length(cardio_type) <= 60),
  notes text check (notes is null or char_length(notes) <= 500),
  source text not null check (source in ('client', 'coach', 'integration')),
  source_ref text check (source_ref is null or char_length(source_ref) <= 200),
  recorded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind <> 'steps' or steps is not null),
  check (kind <> 'cardio' or duration_min is not null or distance_km is not null)
);
create index if not exists activity_entries_client_idx on public.activity_entries (client_id, activity_date desc);
create unique index if not exists activity_entries_source_ref_unique
  on public.activity_entries (client_id, source, source_ref) where source_ref is not null;

-- 4. Goals (set by coaches; weight direction decides how a change is shown) -----------------

create table if not exists public.client_goals (
  client_id uuid primary key references public.clients(id) on delete cascade,
  weight_direction text check (weight_direction is null or weight_direction in ('lose', 'gain', 'maintain')),
  target_weight_kg numeric(5, 2) check (target_weight_kg is null or target_weight_kg between 20 and 400),
  daily_steps integer check (daily_steps is null or daily_steps between 0 and 100000),
  weekly_cardio_min integer check (weekly_cardio_min is null or weekly_cardio_min between 0 and 5000),
  notes text check (notes is null or char_length(notes) <= 1000),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 5. Row level security ---------------------------------------------------------------------

alter table public.body_weight_entries enable row level security;
alter table public.activity_entries enable row level security;
alter table public.client_goals enable row level security;

-- Weight
create policy body_weight_select on public.body_weight_entries for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_coach_client(client_id));
create policy body_weight_client_insert on public.body_weight_entries for insert to authenticated
  with check (public.fxa_is_own_client(client_id) and source = 'client' and recorded_by = auth.uid());
create policy body_weight_coach_insert on public.body_weight_entries for insert to authenticated
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach' and recorded_by = auth.uid());
create policy body_weight_client_update on public.body_weight_entries for update to authenticated
  using (public.fxa_is_own_client(client_id) and source = 'client')
  with check (public.fxa_is_own_client(client_id) and source = 'client');
create policy body_weight_coach_update on public.body_weight_entries for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach')
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach');
create policy body_weight_client_delete on public.body_weight_entries for delete to authenticated
  using (public.fxa_is_own_client(client_id) and source = 'client');
create policy body_weight_coach_delete on public.body_weight_entries for delete to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach');

-- Activity
create policy activity_select on public.activity_entries for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_coach_client(client_id));
create policy activity_client_insert on public.activity_entries for insert to authenticated
  with check (public.fxa_is_own_client(client_id) and source = 'client' and recorded_by = auth.uid());
create policy activity_coach_insert on public.activity_entries for insert to authenticated
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach' and recorded_by = auth.uid());
create policy activity_client_update on public.activity_entries for update to authenticated
  using (public.fxa_is_own_client(client_id) and source = 'client')
  with check (public.fxa_is_own_client(client_id) and source = 'client');
create policy activity_coach_update on public.activity_entries for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach')
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach');
create policy activity_client_delete on public.activity_entries for delete to authenticated
  using (public.fxa_is_own_client(client_id) and source = 'client');
create policy activity_coach_delete on public.activity_entries for delete to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and source = 'coach');

-- Goals: client reads; coaches (not managers) write.
create policy client_goals_select on public.client_goals for select to authenticated
  using (public.fxa_is_own_client(client_id) or public.fxa_can_coach_client(client_id));
create policy client_goals_coach_write on public.client_goals for all to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id) and updated_by = auth.uid());

revoke all on public.body_weight_entries, public.activity_entries, public.client_goals from anon;
grant select, insert, update, delete on public.body_weight_entries, public.activity_entries, public.client_goals to authenticated;

-- Clients may not rewrite who recorded an entry or move it to another client.
create or replace function fxa_private.progress_entry_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by then
    raise exception 'Client, source and author of an entry cannot change.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists body_weight_entries_guard on public.body_weight_entries;
create trigger body_weight_entries_guard before update on public.body_weight_entries
  for each row execute function fxa_private.progress_entry_guard();
drop trigger if exists activity_entries_guard on public.activity_entries;
create trigger activity_entries_guard before update on public.activity_entries
  for each row execute function fxa_private.progress_entry_guard();
