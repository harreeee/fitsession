-- Online and in-person (offline) training sessions, nutrition follow-ups scanned by PTs, and an
-- admin switch per coach: all clients (default) or only assigned and covered ones.
--
-- Additive; needs 20261225160000 (check-in). Run it before the app version that uses it.
-- The charge is not touched: both kinds of training cost one session, a nutrition follow-up none.
--   clients.session_mode          what management set for the client; null = not set
--   session_checkins.session_mode what staff chose for this visit
--   session_history.session_mode  how the session was held; null = nutrition, or recorded before this
-- Order: the staff choice, then the client's setting, then the role (coach online, others offline).
begin;

alter table public.clients add column if not exists session_mode text;
alter table public.session_checkins add column if not exists session_mode text;
alter table public.session_history add column if not exists session_mode text;
alter table public.clients drop constraint if exists clients_session_mode_check;
alter table public.clients add constraint clients_session_mode_check check (session_mode in ('offline', 'online'));
alter table public.session_checkins drop constraint if exists session_checkins_session_mode_check;
alter table public.session_checkins add constraint session_checkins_session_mode_check check (session_mode in ('offline', 'online'));
alter table public.session_history drop constraint if exists session_history_session_mode_check;
alter table public.session_history add constraint session_history_session_mode_check check (session_mode in ('offline', 'online'));
grant select (session_mode) on public.session_checkins to authenticated;

-- Fills the mode for every way a session can be written, old app versions included.
create or replace function fxa_private.set_session_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.session_type, 'training') <> 'training' or new.status not in ('success', 'completed', 'no_show', 'late_cancel') then
    new.session_mode := null;
    return new;
  end if;
  new.session_mode := coalesce(
    new.session_mode,
    nullif(current_setting('fxa.session_mode', true), ''),
    (select k.session_mode from public.session_checkins k where k.id = nullif(current_setting('fxa.checkin', true), '')::uuid),
    (select c.session_mode from public.clients c where c.id = new.client_id),
    (select case when p.role = 'nutrition_coach' then 'online' else 'offline' end from public.profiles p where p.id = new.trainer_id),
    'offline');
  return new;
end;
$$;
drop trigger if exists session_history_set_mode on public.session_history;
create trigger session_history_set_mode before insert on public.session_history for each row execute function fxa_private.set_session_mode();

-- The staff choice for an open check-in. Does nothing once it is recorded, so a retry is safe.
create or replace function public.set_checkin_mode(p_id uuid, p_mode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  if p_mode is null or p_mode not in ('offline', 'online') then raise exception 'Choose online or offline.'; end if;
  update public.session_checkins set session_mode = p_mode where id = p_id and staff_id = v_uid and status in ('pending', 'verified');
end;
$$;

-- The existing Save & Finish with the mode added, in one transaction.
create or replace function public.finalize_session(p_request_id uuid, p_qr_token text, p_session_type text, p_session_status text, p_topic text, p_content text,
  p_note text default null, p_photo_path text default null, p_booking_id uuid default null, p_session_mode text default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare v_result jsonb;
begin
  if p_session_mode not in ('offline', 'online') then raise exception 'Choose online or offline.'; end if;
  perform set_config('fxa.session_mode', coalesce(p_session_mode, ''), true);
  v_result := public.fxa_finalize_session(p_request_id, p_qr_token, p_session_type, p_session_status, p_topic, p_content, p_note, p_photo_path, p_booking_id);
  perform set_config('fxa.session_mode', '', true);
  return v_result;
end;
$$;

-- Owner decision 2026-12-26: PTs scan every client and see every client's workouts, unless an admin
-- limits them. Editing a client's program still needs the assignment.
alter table public.profiles add column if not exists all_clients_access boolean not null default true;

create or replace function public.fxa_guard_profile_access_fields()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  actor_role text;
begin
  -- Server/service-role maintenance has no authenticated end-user uid.
  if auth.uid() is null then return new; end if;
  if new.role is not distinct from old.role
    and new.has_manager_access is not distinct from old.has_manager_access
    and new.can_view_revenue is not distinct from old.can_view_revenue
    and new.can_view_clients is not distinct from old.can_view_clients
    and new.can_view_booked_calendar is not distinct from old.can_view_booked_calendar
    and new.all_clients_access is not distinct from old.all_clients_access then
    return new;
  end if;
  select p.role into actor_role from public.profiles p where p.id = auth.uid();
  if actor_role is distinct from 'admin' then
    raise exception 'Access fields can only be changed by an administrator.';
  end if;
  return new;
end;
$$;

-- False only for a PT or nutrition coach an admin has limited.
create or replace function public.fxa_sees_all_clients()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.role not in ('trainer', 'nutrition_coach') or p.all_clients_access from public.profiles p where p.id = auth.uid()), true);
$$;

-- As before for everyone else; a limited coach sees assigned clients and those covered now.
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
     or (public.current_user_role() in ('trainer', 'nutrition_coach') and (
       (public.fxa_sees_all_clients() and not exists (select 1 from public.profiles p where p.id = c.profile_id and p.role <> 'client'))
       or exists (select 1 from public.session_access_grants g where g.client_id = c.id and g.user_id = auth.uid() and g.revoked_at is null
         and now() >= g.starts_at and now() < g.ends_at)));
$$;

create or replace function public.fxa_can_scan_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.fxa_can_conduct_session(p_client_id)
    or (public.current_user_role() in ('trainer', 'nutrition_coach') and public.fxa_sees_all_clients());
$$;

-- The older read policies on these tables let every coach read every row. These narrow them for
-- limited coaches only; sessions they held themselves stay readable.
drop policy if exists clients_coach_scope on public.clients;
create policy clients_coach_scope on public.clients as restrictive for select to authenticated
  using ((select public.fxa_sees_all_clients()) or profile_id = (select auth.uid()) or id in (select public.fxa_viewable_client_ids()));
drop policy if exists session_packages_coach_scope on public.session_packages;
create policy session_packages_coach_scope on public.session_packages as restrictive for select to authenticated
  using ((select public.fxa_sees_all_clients()) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists client_purchases_coach_scope on public.client_purchases;
create policy client_purchases_coach_scope on public.client_purchases as restrictive for select to authenticated
  using ((select public.fxa_sees_all_clients()) or client_id in (select public.fxa_viewable_client_ids()));
drop policy if exists session_history_coach_scope on public.session_history;
create policy session_history_coach_scope on public.session_history as restrictive for select to authenticated
  using ((select public.fxa_sees_all_clients()) or trainer_id = (select auth.uid()) or client_id in (select public.fxa_viewable_client_ids()));

-- The coach's client list: 'other' is a client they may scan and record, but do not coach.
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
      case when v_all or c.id in (select public.fxa_my_client_ids()) then 'assigned'
        when public.fxa_can_conduct_session(c.id) then 'substitute' else 'other' end
    from public.clients c
    where c.status = 'active' and (v_all or c.id in (select public.fxa_viewable_client_ids()))
    order by c.full_name;
end;
$$;

-- Same rule as before, but PT workouts may be recorded for every client the coach may scan.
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
     or not (public.fxa_can_coach_client(p_workout.client_id) or (p_workout.mode = 'pt' and public.fxa_can_scan_client(p_workout.client_id))) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;

-- Who may scan this client. A check-in that was already open is never refused later, so a limit
-- set in between cannot lose a session that took place.
create or replace function fxa_private.require_scan(p_client_id uuid, p_type text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if nullif(current_setting('fxa.checkin', true), '') is null and not public.fxa_can_scan_client(p_client_id) then
    raise exception 'Your account is limited to your own clients. Ask an admin to let you cover this client.' using hint = 'client_limited';
  end if;
end;
$$;

-- Same checks as before; only the rule on who may scan and client_mode are new.
create or replace function public.fxa_preview_session(p_qr_token text, p_session_type text default 'training', p_session_status text default 'success')
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  u uuid := fxa_private.require_role(array['admin','trainer','nutrition_coach']);
  c public.clients%rowtype;
  sp public.session_packages%rowtype;
  today_toronto date := (now() at time zone 'America/Toronto')::date;
begin
  if p_session_type is null
     or p_session_status is null
     or p_session_type not in ('training','nutrition_follow_up')
     or p_session_status not in ('success','no_show','late_cancel') then
    raise exception 'Invalid session type or status.';
  end if;

  select * into c from public.clients where qr_token = btrim(p_qr_token);
  if c.id is null or c.status <> 'active' then
    raise exception 'Invalid or inactive client QR code.';
  end if;

  perform fxa_private.require_scan(c.id, p_session_type);

  select * into sp from public.session_packages
   where client_id = c.id
   order by (status = 'active') desc, created_at desc
   limit 1;

  if p_session_type = 'training' then
    if sp.id is null then raise exception 'No training package found for this client.'; end if;
    if sp.status <> 'active' then raise exception 'Training package is not active.'; end if;
    if sp.remaining_sessions <= 0 then raise exception 'No training sessions remaining.'; end if;
    if sp.starts_at is not null and sp.starts_at > now() then
      raise exception 'Training package has not started yet. Start date: %.', (sp.starts_at at time zone 'America/Toronto')::date;
    end if;
    if sp.expires_at is not null and sp.expires_at < today_toronto then
      raise exception 'Training package expired on % with % session(s) remaining. Admin must update the package expiry date.', sp.expires_at, sp.remaining_sessions;
    end if;
  end if;

  return jsonb_build_object(
    'client_id', c.id,
    'client_name', c.full_name,
    'client_mode', c.session_mode,
    'remaining_after', coalesce(sp.remaining_sessions, 0),
    'session_type', p_session_type,
    'session_status', p_session_status
  );
end;
$$;

create or replace function public.resolve_client_code(p_token text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_qr text;
  v_client uuid;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  select c.qr_token, c.id into v_qr, v_client from fxa_private.client_codes k join public.clients c on c.id = k.client_id
    where k.token_hash = fxa_private.code_hash(p_token) and k.expires_at > now();
  if v_qr is null then raise exception 'This client code has expired. Ask the client to open the app again.' using hint = 'code_expired'; end if;
  perform fxa_private.require_scan(v_client, 'nutrition_follow_up');
  return v_qr;
end;
$$;

-- Everything the staff screen needs about one check-in, now with both modes.
create or replace function fxa_private.checkin_json(p_id uuid, p_token text default null)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('id', k.id, 'client_id', k.client_id, 'client_name', c.full_name, 'status', k.status,
    'code_expires_at', k.code_expires_at, 'verified_at', k.verified_at, 'record_due_at', k.record_due_at,
    'staff_assigned', k.staff_assigned, 'draft', k.draft, 'token', p_token,
    'session_mode', k.session_mode, 'client_mode', c.session_mode,
    'remaining', (select sp.remaining_sessions from public.session_packages sp where sp.client_id = c.id order by (sp.status = 'active') desc, sp.created_at desc limit 1))
  from public.session_checkins k join public.clients c on c.id = k.client_id where k.id = p_id;
$$;

-- Two long functions that charge or take money get one-word changes. Their live text is edited
-- in place, so nothing else in them can change; an unexpected text stops the whole migration.
create or replace function pg_temp.patch_function(p_name text, p_from text, p_to text)
returns void
language plpgsql
as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = p_name;
  if strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  elsif strpos(v_def, p_to) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('record_staff_session', 'v_role not in (''admin'', ''nutrition_coach'')', 'v_role not in (''admin'', ''trainer'', ''nutrition_coach'')');
select pg_temp.patch_function('fxa_create_client', 'client_source_other,qr_token,status)', 'client_source_other,session_mode,qr_token,status)');
select pg_temp.patch_function('fxa_create_client', 'nullif(p_client->>''client_source_other'',''''),gen_random_uuid()::text', 'nullif(p_client->>''client_source_other'',''''),nullif(p_client->>''session_mode'',''''),gen_random_uuid()::text');

revoke all on function fxa_private.set_session_mode(), fxa_private.require_scan(uuid, text), fxa_private.require_workout_recorder(public.client_workouts), fxa_private.checkin_json(uuid, text) from public, anon, authenticated;
revoke all on function public.fxa_sees_all_clients(), public.fxa_can_scan_client(uuid), public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.fxa_sees_all_clients(), public.fxa_can_scan_client(uuid), public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text) to authenticated, service_role;

commit;
