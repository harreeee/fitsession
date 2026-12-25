-- V3.2 Milestone 1, step 2 of 3: atomic writes, drafts, substitute access, account status.
--
-- Apply after 20261225090000_v32_m1_hotfix.sql, while the previous app version is still
-- running: it adds tables, columns and functions and tightens client-workout access.
-- 20261225110000_v32_m1_lockdown.sql follows once the new app version is live.
-- No existing business row is changed.
--
-- Rollback: supabase/rollback/20261225100000_v32_m1_foundation_down.sql

-- 3. Names without contact details -----------------------------------------------------------

-- Staff may resolve any name; clients only the staff who coach, train or review them.
create or replace function public.fxa_staff_names(p_ids uuid[])
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text := public.current_user_role();
  v_uid uuid := auth.uid();
begin
  if v_uid is null or v_role is null then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_ids, 1), 0) > 500 then
    raise exception 'Too many ids.';
  end if;
  if v_role <> 'client' then
    return query select p.id, p.full_name from public.profiles p where p.id = any (p_ids);
    return;
  end if;
  return query
    select p.id, p.full_name from public.profiles p
    where p.id = any (p_ids) and p.role <> 'client'
      and exists (
        select 1 from public.clients c where c.profile_id = v_uid and (
          p.id in (c.assigned_trainer_id, c.assigned_nutrition_coach_id)
          or exists (select 1 from public.session_history sh where sh.client_id = c.id and sh.trainer_id = p.id)
          or exists (select 1 from public.bookings b where b.client_id = c.id and b.trainer_id = p.id)
          or exists (select 1 from public.workout_sessions ws where ws.client_id = c.id and ws.logged_by = p.id)
          or exists (select 1 from public.meals m where m.client_id = c.id and m.reviewed_by = p.id)
        )
      );
end;
$$;

-- Staff directory: id, name and role only. Deactivated people stay listed (with that role)
-- so that history keeps their names; pickers filter by role.
create or replace function public.fxa_staff_directory()
returns table (id uuid, full_name text, role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach', 'marketing_manager']);
  return query
    select p.id, p.full_name, p.role::text from public.profiles p
    where p.role in ('admin', 'manager', 'trainer', 'nutrition_coach', 'marketing_manager', 'deactivated')
    order by p.full_name;
end;
$$;

-- 4. Staff deactivation ------------------------------------------------------------------------
-- Every policy, function and server route decides by profiles.role. Moving the account to the
-- role 'deactivated' therefore closes all of them at once, also for a session that is still
-- open. The earlier role is kept so that reactivation restores exactly that.
alter table public.profiles add column if not exists deactivated_at timestamptz;
alter table public.profiles add column if not exists role_before_deactivation text;
do $do$
declare
  c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.profiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%role%' loop
    execute format('alter table public.profiles drop constraint %I', c);
  end loop;
end
$do$;
alter table public.profiles add constraint profiles_role_check
  check (role in ('admin', 'manager', 'marketing_manager', 'trainer', 'nutrition_coach', 'client', 'deactivated'));

create table if not exists public.staff_account_events (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (action in ('deactivated', 'reactivated')),
  role text not null,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.staff_account_events enable row level security;
create policy staff_account_events_admin_read on public.staff_account_events for select to authenticated
  using (public.current_user_role() = 'admin');
revoke all on public.staff_account_events from anon, authenticated;
grant select on public.staff_account_events to authenticated;

create or replace function fxa_private.profile_deactivation_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user in ('authenticated', 'anon') and (
    new.deactivated_at is distinct from old.deactivated_at
    or new.role_before_deactivation is distinct from old.role_before_deactivation
    or (new.role is distinct from old.role and 'deactivated' in (new.role, old.role))
  ) then
    raise exception 'Account status can only be changed on the staff page.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_deactivation_guard on public.profiles;
create trigger profiles_deactivation_guard before update on public.profiles
  for each row execute function fxa_private.profile_deactivation_guard();

-- Called by the server with the service role after it verified the admin's session.
create or replace function public.fxa_set_staff_active(p_actor uuid, p_staff uuid, p_active boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_staff public.profiles%rowtype;
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'admin') then
    raise exception 'Admin access is required.' using errcode = '42501';
  end if;
  if p_actor = p_staff then
    raise exception 'You cannot change your own account.';
  end if;
  select * into v_staff from public.profiles where id = p_staff for update;
  if v_staff.id is null or v_staff.role = 'client' then
    raise exception 'Staff account not found.';
  end if;

  if p_active then
    if v_staff.role <> 'deactivated' then
      return v_staff.role;
    end if;
    update public.profiles
       set role = v_staff.role_before_deactivation, role_before_deactivation = null, deactivated_at = null
     where id = p_staff
    returning * into v_staff;
    insert into public.staff_account_events (staff_id, action, role, actor_id) values (p_staff, 'reactivated', v_staff.role, p_actor);
  elsif v_staff.role <> 'deactivated' then
    insert into public.staff_account_events (staff_id, action, role, actor_id) values (p_staff, 'deactivated', v_staff.role, p_actor);
    update public.profiles set role_before_deactivation = role, role = 'deactivated', deactivated_at = now() where id = p_staff;
    -- Temporary access does not come back with the account.
    update public.session_access_grants set revoked_at = now(), revoked_by = p_actor
     where user_id = p_staff and revoked_at is null and ends_at > now();
  end if;
  return (select role from public.profiles where id = p_staff);
end;
$$;

-- 4b. Substitute access for one session ------------------------------------------------------------
-- Admin or manager lets a coach cover one client for a limited time: they may record PT
-- workouts for that client. The long-term program and everything else stay read-only.
create table if not exists public.session_access_grants (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  note text check (note is null or char_length(note) <= 500),
  granted_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id) on delete set null,
  check (ends_at > starts_at and ends_at <= starts_at + interval '24 hours')
);
create index if not exists session_access_grants_user_idx on public.session_access_grants (user_id, client_id, ends_at desc);
alter table public.session_access_grants enable row level security;
create policy session_access_grants_read on public.session_access_grants for select to authenticated
  using (public.current_user_role() in ('admin', 'manager')
    or (user_id = auth.uid() and public.current_user_role() in ('trainer', 'nutrition_coach')));
revoke all on public.session_access_grants from anon, authenticated;
grant select on public.session_access_grants to authenticated;

create or replace function public.fxa_can_conduct_session(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.fxa_can_coach_client(p_client_id) or (
    public.current_user_role() in ('trainer', 'nutrition_coach')
    and exists (
      select 1 from public.session_access_grants g
      where g.client_id = p_client_id and g.user_id = auth.uid() and g.revoked_at is null
        and now() >= g.starts_at and now() < g.ends_at
    )
  );
$$;

create or replace function public.fxa_grant_session_access(p_client_id uuid, p_user_id uuid, p_starts_at timestamptz, p_ends_at timestamptz, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fxa_private.require_role(array['admin', 'manager']);
  v_id uuid;
begin
  if not exists (select 1 from public.profiles where id = p_user_id and role in ('trainer', 'nutrition_coach')) then
    raise exception 'Choose an active PT or nutrition coach.';
  end if;
  if not exists (select 1 from public.clients where id = p_client_id and status = 'active') then
    raise exception 'Choose an active client.';
  end if;
  if p_starts_at is null or p_ends_at is null or p_ends_at <= now() or p_ends_at <= p_starts_at or p_ends_at > p_starts_at + interval '24 hours' then
    raise exception 'The access must end in the future and last at most 24 hours.';
  end if;
  insert into public.session_access_grants (client_id, user_id, starts_at, ends_at, note, granted_by)
  values (p_client_id, p_user_id, p_starts_at, p_ends_at, nullif(btrim(p_note), ''), v_actor)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.fxa_revoke_session_access(p_grant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fxa_private.require_role(array['admin', 'manager']);
begin
  update public.session_access_grants set revoked_at = now(), revoked_by = v_actor where id = p_grant_id and revoked_at is null;
end;
$$;

-- Clients a coach may see in lists: assigned ones for the row policies of step 3.
create or replace function public.fxa_my_client_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.clients c
  where (public.current_user_role() = 'trainer' and c.assigned_trainer_id = auth.uid())
     or (public.current_user_role() = 'nutrition_coach' and c.assigned_nutrition_coach_id = auth.uid());
$$;

-- Owner decision 2026-12-24: PTs and nutrition coaches may VIEW every client (contact, packages,
-- sessions, workouts, meals, progress). Changing anything still needs the assignment, and
-- prices stay with management. A colleague's own fitness record is not included.
create or replace function public.fxa_viewable_client_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select c.id from public.clients c
  where public.current_user_role() in ('admin', 'manager')
     or c.id in (select public.fxa_my_client_ids())
     or (public.current_user_role() in ('trainer', 'nutrition_coach')
         and not exists (select 1 from public.profiles p where p.id = c.profile_id and p.role <> 'client'));
$$;

create or replace function public.fxa_can_view_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_client_id in (select public.fxa_viewable_client_ids());
$$;

drop policy if exists body_weight_select on public.body_weight_entries;
create policy body_weight_select on public.body_weight_entries for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists activity_select on public.activity_entries;
create policy activity_select on public.activity_entries for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists client_goals_select on public.client_goals;
create policy client_goals_select on public.client_goals for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists body_measurements_select on public.body_measurements;
create policy body_measurements_select on public.body_measurements for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists recovery_logs_select on public.recovery_logs;
create policy recovery_logs_select on public.recovery_logs for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists meals_select on public.meals;
create policy meals_select on public.meals for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists meal_items_select on public.meal_items;
create policy meal_items_select on public.meal_items for select to authenticated
  using (exists (select 1 from public.meals m where m.id = meal_id
    and (public.fxa_is_own_client(m.client_id) or m.client_id in (select public.fxa_viewable_client_ids()))));

do $do$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  execute $p$drop policy if exists "Clients and coaches read meal photos" on storage.objects$p$;
  execute $p$create policy "Clients and coaches read meal photos" on storage.objects for select to authenticated
    using (bucket_id = 'meal-photos' and (
      public.fxa_is_own_client(nullif((storage.foldername(name))[1], '')::uuid)
      or public.fxa_can_view_client(nullif((storage.foldername(name))[1], '')::uuid)))$p$;
end
$do$;

-- Clients a coach may start a session with: assigned, or being covered now.
create or replace function public.fxa_my_clients()
returns table (id uuid, full_name text, relation text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  v_all boolean := public.current_user_role() in ('admin', 'manager');
begin
  return query
    select c.id, c.full_name,
      case when v_all or c.id in (select public.fxa_my_client_ids()) then 'assigned' else 'substitute' end
    from public.clients c
    where c.status = 'active' and (v_all or public.fxa_can_conduct_session(c.id))
    order by c.full_name;
end;
$$;

create or replace function public.fxa_client_names(p_ids uuid[])
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
begin
  if coalesce(array_length(p_ids, 1), 0) > 1000 then
    raise exception 'Too many ids.';
  end if;
  return query
    select c.id, c.full_name from public.clients c
    where c.id = any (p_ids) and (
      public.fxa_can_view_client(c.id)
      or exists (select 1 from public.session_history sh where sh.client_id = c.id and sh.trainer_id = v_uid)
      or exists (select 1 from public.bookings b where b.client_id = c.id and b.trainer_id = v_uid)
    );
end;
$$;

-- 4c. Assignment conflicts and past bookings, for management ---------------------------------------
-- The follow-up list keeps its own coach field, which can differ from the client's assignment.
create or replace function public.fxa_coach_mismatches()
returns table (client_id uuid, full_name text, assigned_coach_id uuid, follow_up_coach_id uuid)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    select c.id, c.full_name, c.assigned_nutrition_coach_id, n.nutrition_coach_id
    from public.nutrition_client_status n join public.clients c on c.id = n.client_id
    where c.status = 'active' and n.nutrition_coach_id is not null
      and n.nutrition_coach_id is distinct from c.assigned_nutrition_coach_id
    order by c.full_name;
end;
$$;

-- From now on a changed assignment also changes the follow-up list. Existing differences are
-- left alone until someone decides them with fxa_set_nutrition_coach().
create or replace function fxa_private.sync_follow_up_coach()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.nutrition_client_status set nutrition_coach_id = new.assigned_nutrition_coach_id
   where client_id = new.id and nutrition_coach_id is distinct from new.assigned_nutrition_coach_id;
  return null;
end;
$$;
drop trigger if exists clients_sync_follow_up_coach on public.clients;
create trigger clients_sync_follow_up_coach after update on public.clients
  for each row when (old.assigned_nutrition_coach_id is distinct from new.assigned_nutrition_coach_id)
  execute function fxa_private.sync_follow_up_coach();

create or replace function public.fxa_set_nutrition_coach(p_client_id uuid, p_coach_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  if not exists (select 1 from public.profiles where id = p_coach_id and role = 'nutrition_coach') then
    raise exception 'Choose an active nutrition coach.';
  end if;
  update public.clients set assigned_nutrition_coach_id = p_coach_id where id = p_client_id;
  update public.nutrition_client_status set nutrition_coach_id = p_coach_id where client_id = p_client_id;
end;
$$;

-- Closes a past booking. "completed" needs an existing training record of the same client and
-- day, so attendance is never invented; "cancelled" needs a reason. Balances never change.
create or replace function public.fxa_resolve_past_booking(p_booking_id uuid, p_outcome text, p_session_id uuid default null, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := fxa_private.require_role(array['admin', 'manager']);
  v_booking public.bookings%rowtype;
  v_session public.session_history%rowtype;
begin
  select * into v_booking from public.bookings where id = p_booking_id for update;
  if v_booking.id is null or v_booking.status <> 'booked' or v_booking.ends_at >= now() then
    raise exception 'Only past bookings that are still open can be closed here.';
  end if;
  if p_outcome = 'completed' then
    select * into v_session from public.session_history where id = p_session_id for update;
    if v_session.id is null or v_session.client_id is distinct from v_booking.client_id
       or coalesce(v_session.session_type, 'training') <> 'training' or v_session.booking_id is not null
       or (v_session.created_at at time zone 'America/Toronto')::date <> (v_booking.starts_at at time zone 'America/Toronto')::date then
      raise exception 'Choose an unlinked training record of this client on the same day.';
    end if;
    update public.session_history set booking_id = v_booking.id where id = v_session.id;
    update public.bookings set status = 'completed', updated_at = now() where id = v_booking.id;
  elsif p_outcome = 'cancelled' then
    if btrim(coalesce(p_reason, '')) = '' then
      raise exception 'A reason is required.';
    end if;
    update public.bookings
       set status = 'cancelled', cancelled_by = v_actor, cancelled_at = now(), cancel_reason = left(btrim(p_reason), 1000), updated_at = now()
     where id = v_booking.id;
  else
    raise exception 'Invalid outcome.';
  end if;
end;
$$;

-- 5. Admin dashboard counts, without opening the nutrition tables --------------------------------
create or replace function public.fxa_nutrition_overview(p_month_start date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return jsonb_build_object(
    'tracked', (select count(*) from public.nutrition_client_status),
    'due', (select count(*) from public.nutrition_client_status where next_follow_at <= now()),
    'done_month', (select count(*) from public.nutrition_follow_logs where follow_date >= p_month_start)
  );
end;
$$;

-- 6. Progress entries: allow account removal, refuse future measurements --------------------------
create or replace function fxa_private.progress_entry_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Removing a staff account clears recorded_by through the foreign key (a nested trigger).
  if pg_trigger_depth() > 1 and new.recorded_by is null and old.recorded_by is not null
     and (to_jsonb(new) - 'recorded_by') = (to_jsonb(old) - 'recorded_by') then
    return new;
  end if;
  -- set_daily_steps() replaces the day's total and records who typed it.
  if current_user <> 'authenticated' and tg_table_name = 'activity_entries' and new.client_id = old.client_id then
    new.updated_at := now();
    return new;
  end if;
  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by then
    raise exception 'Client, source and author of an entry cannot change.';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

-- Actual measurements belong to the past. Ten minutes allow for device clocks.
create or replace function fxa_private.reject_future_entry()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_new text := to_jsonb(new) ->> tg_argv[0];
  v_future boolean;
begin
  if tg_op = 'UPDATE' and v_new is not distinct from (to_jsonb(old) ->> tg_argv[0]) then
    return new;
  end if;
  if tg_argv[1] = 'date' then
    v_future := v_new::date > (now() at time zone 'America/Toronto')::date;
  else
    v_future := v_new::timestamptz > now() + interval '10 minutes';
  end if;
  if v_future then
    raise exception 'The date cannot be in the future.' using errcode = '22007';
  end if;
  return new;
end;
$$;

drop trigger if exists body_weight_not_future on public.body_weight_entries;
create trigger body_weight_not_future before insert or update on public.body_weight_entries
  for each row execute function fxa_private.reject_future_entry('measured_at', 'instant');
drop trigger if exists body_measurements_not_future on public.body_measurements;
create trigger body_measurements_not_future before insert or update on public.body_measurements
  for each row execute function fxa_private.reject_future_entry('measured_at', 'instant');
drop trigger if exists activity_not_future on public.activity_entries;
create trigger activity_not_future before insert or update on public.activity_entries
  for each row execute function fxa_private.reject_future_entry('activity_date', 'date');
drop trigger if exists recovery_not_future on public.recovery_logs;
create trigger recovery_not_future before insert or update on public.recovery_logs
  for each row execute function fxa_private.reject_future_entry('log_date', 'date');
drop trigger if exists meals_not_future on public.meals;
create trigger meals_not_future before insert or update on public.meals
  for each row execute function fxa_private.reject_future_entry('eaten_at', 'instant');

-- One manual step total per client and day, whoever typed it last. A connected device could
-- later add its own row; totals are chosen by source, never added together.
create unique index if not exists activity_entries_manual_steps_unique
  on public.activity_entries (client_id, activity_date) where kind = 'steps' and source in ('client', 'coach');

create or replace function public.set_daily_steps(p_client_id uuid, p_date date, p_steps integer, p_notes text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_source text;
  v_id uuid;
begin
  if public.fxa_is_own_client(p_client_id) then
    v_source := 'client';
  elsif public.current_user_role() in ('admin', 'trainer', 'nutrition_coach') and public.fxa_can_coach_client(p_client_id) then
    v_source := 'coach';
  else
    raise exception 'new row violates row-level security: access denied' using errcode = '42501';
  end if;
  if p_steps is null or p_steps < 0 or p_steps > 200000 then
    raise exception 'Steps must be between 0 and 200000.';
  end if;
  if p_date is null or p_date > (now() at time zone 'America/Toronto')::date then
    raise exception 'The date cannot be in the future.' using errcode = '22007';
  end if;
  insert into public.activity_entries (client_id, activity_date, kind, steps, notes, source, recorded_by)
  values (p_client_id, p_date, 'steps', p_steps, nullif(btrim(p_notes), ''), v_source, v_uid)
  on conflict (client_id, activity_date) where kind = 'steps' and source in ('client', 'coach')
  do update set steps = excluded.steps, notes = excluded.notes, source = excluded.source, recorded_by = excluded.recorded_by
  returning id into v_id;
  return v_id;
end;
$$;

-- 7. Meals: atomic save, version-checked review, protected review fields ---------------------------
alter table public.meals add column if not exists request_id uuid;
create unique index if not exists meals_request_id_unique on public.meals (request_id) where request_id is not null;

create or replace function fxa_private.meal_insert_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user = 'authenticated' then
    new.review_status := 'pending';
    new.coach_feedback := null;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.reviewed_version := null;
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
  end if;
  return new;
end;
$$;
-- Named to run before the not-future check so created_at cannot be forged either.
drop trigger if exists meals_insert_guard on public.meals;
create trigger meals_insert_guard before insert on public.meals
  for each row execute function fxa_private.meal_insert_guard();

create or replace function fxa_private.meal_update_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_is_client boolean;
  v_content_changed boolean;
begin
  -- save_meal() and review_meal() run as the owner and do their own checks;
  -- nested updates come from meal_items_touch().
  if current_user <> 'authenticated' or pg_trigger_depth() > 1 then
    new.updated_at := now();
    return new;
  end if;

  v_is_client := public.fxa_is_own_client(old.client_id);
  v_content_changed :=
    new.eaten_at is distinct from old.eaten_at or new.meal_type is distinct from old.meal_type
    or new.mode is distinct from old.mode or new.photo_path is distinct from old.photo_path
    or new.notes is distinct from old.notes;

  if new.client_id <> old.client_id or new.source <> old.source or new.recorded_by is distinct from old.recorded_by
     or new.created_at <> old.created_at or new.copied_from is distinct from old.copied_from
     or new.request_id is distinct from old.request_id then
    raise exception 'Client, source and author of a meal cannot change.';
  end if;

  if v_is_client then
    new.review_status := old.review_status;
    new.coach_feedback := old.coach_feedback;
    new.reviewed_by := old.reviewed_by;
    new.reviewed_at := old.reviewed_at;
    new.reviewed_version := old.reviewed_version;
    new.version := old.version;
    if v_content_changed then
      new.version := old.version + 1;
      new.review_status := 'pending';
    end if;
  else
    if v_content_changed or new.version <> old.version then
      raise exception 'Coaching staff can review a meal but not change it.';
    end if;
    if new.review_status is distinct from old.review_status or new.coach_feedback is distinct from old.coach_feedback then
      new.reviewed_by := auth.uid();
      new.reviewed_at := now();
      new.reviewed_version := old.version;
    end if;
  end if;

  new.updated_at := now();
  return new;
end;
$$;

-- One transaction for a meal and its foods. A new meal needs p_request_id: repeating the
-- same request updates that meal instead of adding a second one. Editing needs the version
-- the client opened.
create or replace function public.save_meal(
  p_meal_id uuid,
  p_request_id uuid,
  p_expected_version integer,
  p_meal jsonb,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_client uuid;
  v_meal public.meals%rowtype;
  v_eaten timestamptz := (p_meal ->> 'eaten_at')::timestamptz;
  v_mode text := coalesce(p_meal ->> 'mode', 'detailed');
  v_photo text := nullif(p_meal ->> 'photo_path', '');
  v_notes text := nullif(btrim(p_meal ->> 'notes'), '');
  v_items jsonb := coalesce(p_items, '[]'::jsonb);
  v_old_items jsonb;
  v_new_items jsonb;
begin
  select id into v_client from public.clients where profile_id = v_uid;
  if v_uid is null or v_client is null then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  if v_eaten is null then
    raise exception 'The meal time is required.';
  end if;
  if jsonb_typeof(v_items) <> 'array' or jsonb_array_length(v_items) > 50 then
    raise exception 'A meal can have at most 50 foods.';
  end if;
  if v_mode = 'photo_only' then
    v_items := '[]'::jsonb;
  elsif jsonb_array_length(v_items) = 0 then
    raise exception 'Add at least one food.';
  end if;
  if v_photo is not null and split_part(v_photo, '/', 1) <> v_client::text then
    raise exception 'The photo does not belong to this client.' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
      'name', btrim(i.name), 'amount', i.amount, 'unit', case when i.amount is null then null else i.unit end,
      'food_state', i.food_state, 'kcal', i.kcal, 'protein_g', i.protein_g, 'carbs_g', i.carbs_g, 'fat_g', i.fat_g
    ) order by i.ord), '[]'::jsonb)
  into v_new_items
  from rows from (jsonb_to_recordset(v_items) as (
    name text, amount numeric(7, 1), unit text, food_state text, kcal numeric(6, 1),
    protein_g numeric(6, 1), carbs_g numeric(6, 1), fat_g numeric(6, 1)
  )) with ordinality as i(name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g, ord);

  if p_meal_id is not null then
    select * into v_meal from public.meals where id = p_meal_id and client_id = v_client for update;
    if v_meal.id is null then
      raise exception 'Meal not found.' using errcode = '42501';
    end if;
    if p_expected_version is distinct from v_meal.version then
      raise exception 'MEAL_CHANGED' using errcode = 'P0001';
    end if;
  else
    if p_request_id is null then
      raise exception 'Request id required.';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 41));
    select * into v_meal from public.meals where request_id = p_request_id for update;
    if v_meal.id is not null and v_meal.client_id <> v_client then
      raise exception 'Access denied.' using errcode = '42501';
    end if;
  end if;

  if v_meal.id is null then
    insert into public.meals (client_id, eaten_at, meal_type, mode, photo_path, notes, source, recorded_by, copied_from, request_id)
    values (
      v_client, v_eaten, p_meal ->> 'meal_type', v_mode, v_photo, v_notes, 'client', v_uid,
      (select m.id from public.meals m where m.id = nullif(p_meal ->> 'copied_from', '')::uuid and m.client_id = v_client),
      p_request_id
    )
    returning * into v_meal;
  else
    select coalesce(jsonb_agg(jsonb_build_object(
        'name', i.name, 'amount', i.amount, 'unit', i.unit, 'food_state', i.food_state,
        'kcal', i.kcal, 'protein_g', i.protein_g, 'carbs_g', i.carbs_g, 'fat_g', i.fat_g
      ) order by i.position), '[]'::jsonb)
    into v_old_items from public.meal_items i where i.meal_id = v_meal.id;

    -- Saving without a change keeps the review.
    if v_old_items = v_new_items and v_meal.eaten_at = v_eaten and v_meal.meal_type = p_meal ->> 'meal_type'
       and v_meal.mode = v_mode and v_meal.photo_path is not distinct from v_photo and v_meal.notes is not distinct from v_notes then
      return jsonb_build_object('id', v_meal.id, 'version', v_meal.version);
    end if;

    update public.meals
       set eaten_at = v_eaten, meal_type = p_meal ->> 'meal_type', mode = v_mode, photo_path = v_photo, notes = v_notes,
           version = version + 1, review_status = 'pending'
     where id = v_meal.id
    returning * into v_meal;
    delete from public.meal_items where meal_id = v_meal.id;
  end if;

  insert into public.meal_items (meal_id, position, name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g)
  select v_meal.id, i.ord - 1, i.name, i.amount, i.unit, i.food_state, i.kcal, i.protein_g, i.carbs_g, i.fat_g
  from rows from (jsonb_to_recordset(v_new_items) as (
    name text, amount numeric, unit text, food_state text, kcal numeric, protein_g numeric, carbs_g numeric, fat_g numeric
  )) with ordinality as i(name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g, ord);

  return jsonb_build_object('id', v_meal.id, 'version', v_meal.version);
end;
$$;

-- Nutrition coach (or admin) reviews exactly the version they are looking at.
create or replace function public.review_meal(p_meal_id uuid, p_expected_version integer, p_status text, p_feedback text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'nutrition_coach']);
  v_meal public.meals%rowtype;
  v_feedback text := nullif(btrim(p_feedback), '');
begin
  select * into v_meal from public.meals where id = p_meal_id for update;
  if v_meal.id is null or not public.fxa_can_coach_client(v_meal.client_id) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  if coalesce(p_status, '') not in ('reviewed', 'needs_changes') then
    raise exception 'Invalid review status.';
  end if;
  if p_status = 'needs_changes' and v_feedback is null then
    raise exception 'Feedback is required when asking for changes.';
  end if;
  if p_expected_version is distinct from v_meal.version then
    raise exception 'MEAL_CHANGED' using errcode = 'P0001';
  end if;
  update public.meals
     set review_status = p_status, coach_feedback = v_feedback, reviewed_by = v_uid, reviewed_at = now(), reviewed_version = v_meal.version
   where id = v_meal.id;
  return v_meal.version;
end;
$$;

-- 8. Workouts: same access rule as nutrition and progress ------------------------------------------
-- Before: every trainer could read and edit every client's workouts.

drop policy if exists client_workouts_staff_all on public.client_workouts;
drop policy if exists client_workout_items_staff_all on public.client_workout_items;
drop policy if exists workout_sessions_staff_read on public.workout_sessions;
drop policy if exists workout_set_logs_staff_read on public.workout_set_logs;

create policy client_workouts_coach_read on public.client_workouts for select to authenticated
  using (client_id in (select public.fxa_viewable_client_ids()));
create policy client_workouts_coach_update on public.client_workouts for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id));
create policy client_workout_items_coach_read on public.client_workout_items for select to authenticated
  using (exists (select 1 from public.client_workouts w where w.id = client_workout_id
    and w.client_id in (select public.fxa_viewable_client_ids())));
-- The app version before Milestone 1 edits a client's exercises directly; step 3 removes this.
create policy client_workout_items_coach_write on public.client_workout_items for all to authenticated
  using (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)))
  with check (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)));
create policy workout_sessions_coach_read on public.workout_sessions for select to authenticated
  using (client_id in (select public.fxa_viewable_client_ids()));
create policy workout_set_logs_coach_read on public.workout_set_logs for select to authenticated
  using (exists (select 1 from public.workout_sessions s where s.id = session_id
    and s.client_id in (select public.fxa_viewable_client_ids())));

create or replace function fxa_private.client_workout_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.client_id <> old.client_id then
    raise exception 'A workout cannot move to another client.';
  end if;
  return new;
end;
$$;
drop trigger if exists client_workout_guard on public.client_workouts;
create trigger client_workout_guard before update on public.client_workouts
  for each row execute function fxa_private.client_workout_guard();

-- English names travel with the client's copy and with the log, so old records keep
-- their wording in both languages even if the library entry changes.
alter table public.client_workout_items add column if not exists exercise_name_en text
  check (exercise_name_en is null or char_length(exercise_name_en) <= 120);
alter table public.workout_set_logs add column if not exists exercise_name_en text;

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
  v_user uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_template public.workout_templates%rowtype;
  v_workout_id uuid;
begin
  if not public.fxa_can_coach_client(p_client_id) then
    raise exception 'You are not assigned to this client.' using errcode = '42501';
  end if;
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

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, notes)
  select v_workout_id, i.position, e.id, e.name, e.name_en, e.video_url, i.sets, i.reps, i.rest_seconds, i.notes
  from public.workout_template_items i
  join public.workout_exercises e on e.id = i.exercise_id
  where i.template_id = v_template.id
  order by i.position;

  return v_workout_id;
end;
$$;

-- Shared validation for a list of exercises, before anything is written.
create or replace function fxa_private.check_workout_items(p_items jsonb)
returns void
language plpgsql
stable
set search_path = ''
as $$
declare
  v_item jsonb;
begin
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 60 then
    raise exception 'A workout needs between 1 and 60 exercises.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    if coalesce((v_item ->> 'sets')::integer, 0) not between 1 and 20 then
      raise exception 'Sets must be between 1 and 20.';
    end if;
    if char_length(btrim(coalesce(v_item ->> 'reps', ''))) not between 1 and 20 then
      raise exception 'Reps are required (up to 20 characters).';
    end if;
    if (v_item ->> 'rest_seconds') is not null and (v_item ->> 'rest_seconds')::integer not between 0 and 900 then
      raise exception 'Rest must be between 0 and 900 seconds.';
    end if;
  end loop;
end;
$$;

-- Creates or replaces a template in one transaction. p_expected_updated_at is the value the
-- coach opened; a newer save by someone else is refused instead of overwritten.
create or replace function public.save_workout_template(p_template_id uuid, p_expected_updated_at timestamptz, p_template jsonb, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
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

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;

-- Same for one client's copy. Existing rows are updated in place so earlier logs stay linked.
create or replace function public.save_client_workout_items(p_workout_id uuid, p_expected_updated_at timestamptz, p_items jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workout public.client_workouts%rowtype;
  v_keep uuid[];
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  select * into v_workout from public.client_workouts where id = p_workout_id for update;
  if v_workout.id is null or not public.fxa_can_coach_client(v_workout.client_id) then
    raise exception 'You are not assigned to this client.' using errcode = '42501';
  end if;
  if p_expected_updated_at is distinct from v_workout.updated_at then
    raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
  end if;
  perform fxa_private.check_workout_items(p_items);
  if exists (select 1 from jsonb_array_elements(p_items) i where btrim(coalesce(i ->> 'exercise_name', '')) = '') then
    raise exception 'Every exercise needs a name.';
  end if;

  select coalesce(array_agg((i ->> 'id')::uuid), '{}') into v_keep
  from jsonb_array_elements(p_items) i where nullif(i ->> 'id', '') is not null;
  if exists (
    select 1 from unnest(v_keep) k
    where not exists (select 1 from public.client_workout_items x where x.id = k and x.client_workout_id = v_workout.id)
  ) then
    raise exception 'Exercise does not belong to this workout.';
  end if;

  delete from public.client_workout_items where client_workout_id = v_workout.id and not (id = any (v_keep));

  update public.client_workout_items x
     set position = i.ord - 1, exercise_id = nullif(i.v ->> 'exercise_id', '')::uuid, exercise_name = btrim(i.v ->> 'exercise_name'),
         exercise_name_en = nullif(btrim(i.v ->> 'exercise_name_en'), ''), video_url = nullif(i.v ->> 'video_url', ''),
         sets = (i.v ->> 'sets')::integer, reps = btrim(i.v ->> 'reps'), rest_seconds = (i.v ->> 'rest_seconds')::integer,
         target_kg = (i.v ->> 'target_kg')::numeric, notes = nullif(btrim(i.v ->> 'notes'), '')
    from jsonb_array_elements(p_items) with ordinality as i(v, ord)
   where x.id = nullif(i.v ->> 'id', '')::uuid;

  insert into public.client_workout_items (client_workout_id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, target_kg, notes)
  select v_workout.id, i.ord - 1, nullif(i.v ->> 'exercise_id', '')::uuid, btrim(i.v ->> 'exercise_name'),
         nullif(btrim(i.v ->> 'exercise_name_en'), ''), nullif(i.v ->> 'video_url', ''), (i.v ->> 'sets')::integer,
         btrim(i.v ->> 'reps'), (i.v ->> 'rest_seconds')::integer, (i.v ->> 'target_kg')::numeric, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord)
  where nullif(i.v ->> 'id', '') is null;

  update public.client_workouts set updated_at = clock_timestamp() where id = v_workout.id;
end;
$$;

-- 9. Workout drafts: typed numbers survive reload, exit and a lost connection ------------------------
create table if not exists public.workout_drafts (
  id uuid primary key default gen_random_uuid(),
  client_workout_id uuid not null references public.client_workouts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id uuid not null,
  payload jsonb not null check (pg_column_size(payload) < 100000),
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (client_workout_id, user_id)
);
alter table public.workout_drafts enable row level security;
create policy workout_drafts_own_read on public.workout_drafts for select to authenticated using (user_id = auth.uid());
create policy workout_drafts_own_delete on public.workout_drafts for delete to authenticated using (user_id = auth.uid());
revoke all on public.workout_drafts from anon, authenticated;
grant select, delete on public.workout_drafts to authenticated;

-- Who may record this workout: the client for self-training, assigned coaching staff otherwise.
create or replace function fxa_private.require_workout_recorder(p_workout public.client_workouts)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text := public.current_user_role();
begin
  if auth.uid() is null or v_role is null then
    raise exception 'Sign in required.' using errcode = '42501';
  end if;
  if p_workout.id is null or p_workout.status <> 'active' then
    raise exception 'Workout not found.';
  end if;
  if v_role = 'client' then
    if not public.fxa_is_own_client(p_workout.client_id) then
      raise exception 'Workout not found.';
    end if;
    if p_workout.mode <> 'self' then
      raise exception 'This workout is recorded by your trainer.';
    end if;
  elsif v_role not in ('admin', 'trainer', 'nutrition_coach')
     or not (public.fxa_can_coach_client(p_workout.client_id) or (p_workout.mode = 'pt' and public.fxa_can_conduct_session(p_workout.client_id))) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Returns the new version. p_expected_version is 0 for a new draft; a draft changed on another
-- device is refused. A request already recorded as a session cannot come back as a draft.
create or replace function public.save_workout_draft(p_client_workout_id uuid, p_request_id uuid, p_expected_version integer, p_payload jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_workout public.client_workouts%rowtype;
  v_user uuid;
  v_draft public.workout_drafts%rowtype;
begin
  select * into v_workout from public.client_workouts where id = p_client_workout_id;
  v_user := fxa_private.require_workout_recorder(v_workout);
  if p_request_id is null or p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'Invalid draft.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 43));
  if exists (select 1 from public.workout_sessions where request_id = p_request_id) then
    raise exception 'DRAFT_FINISHED' using errcode = 'P0001';
  end if;
  select * into v_draft from public.workout_drafts where client_workout_id = v_workout.id and user_id = v_user for update;
  if v_draft.id is null then
    insert into public.workout_drafts (client_workout_id, user_id, request_id, payload)
    values (v_workout.id, v_user, p_request_id, p_payload);
    return 1;
  end if;
  if v_draft.request_id <> p_request_id or p_expected_version is distinct from v_draft.version then
    raise exception 'DRAFT_CHANGED' using errcode = 'P0001';
  end if;
  update public.workout_drafts set payload = p_payload, version = version + 1, updated_at = now() where id = v_draft.id;
  return v_draft.version + 1;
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
    insert into public.workout_set_logs (session_id, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps)
    values (v_session_id, v_item.id, v_item.exercise_name, v_item.exercise_name_en, v_set_no, v_weight, v_reps);
  end loop;

  delete from public.workout_drafts where client_workout_id = v_workout.id and user_id = v_user and request_id = p_request_id;
  return v_session_id;
end;
$$;

-- 10. Execution rights ------------------------------------------------------------------------------
do $do$
declare
  f text;
begin
  foreach f in array array[
    'public.fxa_can_conduct_session(uuid)', 'public.fxa_grant_session_access(uuid, uuid, timestamptz, timestamptz, text)',
    'public.fxa_revoke_session_access(uuid)', 'public.fxa_my_client_ids()', 'public.fxa_viewable_client_ids()', 'public.fxa_can_view_client(uuid)', 'public.fxa_my_clients()', 'public.fxa_client_names(uuid[])',
    'public.fxa_coach_mismatches()', 'public.fxa_set_nutrition_coach(uuid, uuid)', 'public.fxa_resolve_past_booking(uuid, text, uuid, text)', 'public.set_daily_steps(uuid, date, integer, text)',
    'public.fxa_staff_names(uuid[])', 'public.fxa_staff_directory()',
    'public.fxa_nutrition_overview(date)', 'public.save_meal(uuid, uuid, integer, jsonb, jsonb)',
    'public.review_meal(uuid, integer, text, text)', 'public.save_workout_template(uuid, timestamptz, jsonb, jsonb)',
    'public.save_client_workout_items(uuid, timestamptz, jsonb)', 'public.save_workout_draft(uuid, uuid, integer, jsonb)',
    'public.assign_workout_template(uuid, uuid, text, text)', 'public.log_workout_session(uuid, jsonb, text, uuid, timestamptz)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end
$do$;
revoke execute on function public.fxa_set_staff_active(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.fxa_set_staff_active(uuid, uuid, boolean) to service_role;
revoke execute on function fxa_private.require_workout_recorder(public.client_workouts) from public;
