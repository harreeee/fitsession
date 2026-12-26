-- Online and in-person (offline) training sessions, and nutrition follow-ups scanned by PTs.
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

-- PTs may record a nutrition follow-up for clients they are assigned to or cover.
create or replace function fxa_private.require_nutrition_follow(p_client_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if public.current_user_role() = 'trainer' and not public.fxa_can_conduct_session(p_client_id) then
    raise exception 'Only the assigned or covering PT can record a nutrition follow-up for this client.' using hint = 'nutrition_not_assigned';
  end if;
end;
$$;

-- Same checks as before; only the nutrition rule and client_mode are new.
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

  if p_session_type = 'nutrition_follow_up' then
    perform fxa_private.require_nutrition_follow(c.id);
  end if;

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
  perform fxa_private.require_nutrition_follow(v_client);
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

revoke all on function fxa_private.set_session_mode(), fxa_private.require_nutrition_follow(uuid), fxa_private.checkin_json(uuid, text) from public, anon, authenticated;
revoke all on function public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text) from public, anon;
grant execute on function public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text) to authenticated, service_role;

commit;
