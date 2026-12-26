-- Two-way QR check-in for training sessions, and session notices for clients.
--
-- Additive; needs 20260907202306 (session functions) and 20261225100000 (view and edit rights).
-- Everything is off until an admin turns it on, and turning it off brings the old way back.
--
-- The session engine is not touched: fxa_finalize_session and record_staff_session still pick
-- the package, charge it and write the history. A check-in is only the permission to call them:
--   client shows a code (1 h) -> staff scan it -> client scans the staff code (1 h) -> verified
--   -> staff write the session record within 3 h -> the existing function charges once.
-- No record in time: the check-in lapses, nothing is charged and nothing counts.

create table if not exists public.app_policies (
  feature text primary key check (feature in ('dual_qr', 'session_notices', 'session_evaluations')),
  -- off: nobody. group: the clients in app_policy_clients. all: every client with an app login.
  mode text not null default 'off' check (mode in ('off', 'group', 'all')),
  effective_from timestamptz,
  code_minutes integer not null default 60 check (code_minutes between 1 and 240),
  record_minutes integer not null default 180 check (record_minutes between 15 and 1440),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  check (mode = 'off' or effective_from is not null)
);
insert into public.app_policies (feature) values ('dual_qr'), ('session_notices'), ('session_evaluations') on conflict do nothing;

create table if not exists public.app_policy_clients (
  client_id uuid primary key references public.clients(id) on delete cascade,
  added_by uuid default auth.uid() references public.profiles(id) on delete set null,
  added_at timestamptz not null default now()
);

create or replace function fxa_private.app_policy_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Sessions from before the switch are never asked for anything.
  if new.mode = 'off' then new.effective_from := null;
  elsif old.mode = 'off' then new.effective_from := clock_timestamp();
  else new.effective_from := old.effective_from;
  end if;
  new.feature := old.feature;
  new.updated_by := auth.uid();
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
drop trigger if exists app_policy_guard on public.app_policies;
create trigger app_policy_guard before update on public.app_policies for each row execute function fxa_private.app_policy_guard();

create or replace function fxa_private.feature_on(p_feature text, p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_policies p join public.clients c on c.id = p_client_id
    where p.feature = p_feature and c.profile_id is not null
      and (p.mode = 'all' or (p.mode = 'group' and exists (select 1 from public.app_policy_clients g where g.client_id = c.id))));
$$;

-- Codes shown by the client. Only the hash is kept.
create table if not exists fxa_private.client_codes (
  token_hash bytea primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  checkin_id uuid
);
create index if not exists client_codes_client_idx on fxa_private.client_codes (client_id, created_at desc);

create table if not exists public.session_checkins (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid references public.profiles(id) on delete set null,
  -- Expired is worked out from the times below, so no job has to run for it.
  status text not null default 'pending' check (status in ('pending', 'verified', 'recorded', 'cancelled')),
  -- False when the staff member was neither assigned nor covering; management sees it.
  staff_assigned boolean not null default true,
  booking_id uuid references public.bookings(id) on delete set null,
  staff_token_hash bytea unique,
  created_at timestamptz not null default now(),
  code_expires_at timestamptz not null,
  verified_at timestamptz,
  record_due_at timestamptz,
  recorded_at timestamptz,
  session_history_id uuid unique references public.session_history(id) on delete set null,
  draft jsonb,
  -- Opened by an admin without the client's scan.
  exception_by uuid references public.profiles(id) on delete set null,
  exception_reason text check (exception_reason is null or char_length(btrim(exception_reason)) between 3 and 500),
  check (status <> 'verified' or (verified_at is not null and record_due_at is not null)),
  check ((exception_by is null) or exception_reason is not null)
);
create index if not exists session_checkins_staff_idx on public.session_checkins (staff_id, created_at desc);
create index if not exists session_checkins_client_idx on public.session_checkins (client_id, created_at desc);
create index if not exists session_checkins_created_idx on public.session_checkins (created_at desc);

-- When the client last looked at their session notices. The notices themselves are the session
-- records, so none can be lost, sent twice or disagree with the balance.
create table if not exists public.client_notice_reads (
  client_id uuid primary key references public.clients(id) on delete cascade,
  seen_at timestamptz not null
);

alter table public.app_policies enable row level security;
alter table public.app_policy_clients enable row level security;
alter table public.session_checkins enable row level security;
alter table public.client_notice_reads enable row level security;
alter table fxa_private.client_codes enable row level security;
revoke all on public.app_policies, public.app_policy_clients, public.session_checkins, public.client_notice_reads from public, anon, authenticated;
revoke all on fxa_private.client_codes from public, anon, authenticated;

drop policy if exists app_policies_read on public.app_policies;
drop policy if exists app_policies_update on public.app_policies;
create policy app_policies_read on public.app_policies for select to authenticated using ((select public.current_user_role()) in ('admin', 'manager'));
create policy app_policies_update on public.app_policies for update to authenticated using ((select public.current_user_role()) = 'admin') with check ((select public.current_user_role()) = 'admin');
grant select on public.app_policies to authenticated;
grant update (mode, code_minutes, record_minutes) on public.app_policies to authenticated;

drop policy if exists app_policy_clients_read on public.app_policy_clients;
drop policy if exists app_policy_clients_add on public.app_policy_clients;
drop policy if exists app_policy_clients_remove on public.app_policy_clients;
create policy app_policy_clients_read on public.app_policy_clients for select to authenticated using ((select public.current_user_role()) in ('admin', 'manager'));
create policy app_policy_clients_add on public.app_policy_clients for insert to authenticated with check ((select public.current_user_role()) = 'admin');
create policy app_policy_clients_remove on public.app_policy_clients for delete to authenticated using ((select public.current_user_role()) = 'admin');
grant select, delete on public.app_policy_clients to authenticated;
grant insert (client_id) on public.app_policy_clients to authenticated;

-- Staff see their own check-ins, management all. Nobody writes the table directly, and the
-- code hash is not readable. Clients get theirs from client_checkin().
drop policy if exists session_checkins_read on public.session_checkins;
create policy session_checkins_read on public.session_checkins for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager')
    or (staff_id = auth.uid() and (select public.current_user_role()) in ('trainer', 'nutrition_coach')));
grant select (id, client_id, staff_id, status, staff_assigned, booking_id, created_at, code_expires_at, verified_at, record_due_at, recorded_at, session_history_id, draft, exception_by, exception_reason)
  on public.session_checkins to authenticated;
grant all on public.app_policies, public.app_policy_clients, public.session_checkins, public.client_notice_reads to service_role;

create or replace function fxa_private.code_hash(p_token text)
returns bytea language sql immutable set search_path = ''
as $$ select sha256(convert_to(btrim(p_token), 'UTF8')) $$;
-- 122 random bits; capitals and digits only, which makes a coarse QR code that scans quickly.
create or replace function fxa_private.new_code(p_prefix text)
returns text language sql volatile set search_path = ''
as $$ select p_prefix || upper(replace(gen_random_uuid()::text, '-', '')) $$;

-- The code an authenticated client shows. {dual:false} means: keep using the old one.
create or replace function public.issue_client_code()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v_token text := fxa_private.new_code('FXAC1.');
  v_until timestamptz;
begin
  select c.id into v_client from public.clients c where c.profile_id = auth.uid() and c.status = 'active' order by c.created_at limit 1;
  if v_client is null or public.current_user_role() is distinct from 'client' or not fxa_private.feature_on('dual_qr', v_client) then
    return jsonb_build_object('dual', false);
  end if;
  select now() + make_interval(mins => p.code_minutes) into v_until from public.app_policies p where p.feature = 'dual_qr';
  delete from fxa_private.client_codes k where k.client_id = v_client
    and (k.expires_at < now() - interval '1 day'
      or k.token_hash not in (select x.token_hash from fxa_private.client_codes x where x.client_id = v_client order by x.created_at desc limit 9));
  insert into fxa_private.client_codes (token_hash, client_id, expires_at) values (fxa_private.code_hash(v_token), v_client, v_until);
  return jsonb_build_object('dual', true, 'token', v_token, 'expires_at', v_until);
end;
$$;

-- What the client's screen shows: whether the code is still good, and the open check-in.
create or replace function public.client_checkin(p_token text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_client uuid;
  v jsonb;
begin
  select c.id into v_client from public.clients c where c.profile_id = auth.uid() and c.status = 'active' order by c.created_at limit 1;
  if v_client is null or public.current_user_role() is distinct from 'client' then return jsonb_build_object('dual', false); end if;
  select jsonb_build_object('id', k.id, 'status', k.status, 'coach', p.full_name, 'verified_at', k.verified_at, 'record_due_at', k.record_due_at, 'code_expires_at', k.code_expires_at)
    into v
    from public.session_checkins k left join public.profiles p on p.id = k.staff_id
    where k.client_id = v_client
      and ((k.status = 'pending' and k.code_expires_at > now()) or (k.status = 'verified' and k.record_due_at > now()))
    order by (k.status = 'pending') desc, k.created_at desc limit 1;
  return jsonb_build_object(
    'dual', fxa_private.feature_on('dual_qr', v_client),
    'code_ok', exists (select 1 from fxa_private.client_codes c where c.token_hash = fxa_private.code_hash(p_token) and c.client_id = v_client and c.checkin_id is null and c.expires_at > now()),
    'checkin', v);
end;
$$;

-- Everything the staff screen needs about one check-in.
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
    'remaining', (select sp.remaining_sessions from public.session_packages sp where sp.client_id = c.id order by (sp.status = 'active') desc, sp.created_at desc limit 1))
  from public.session_checkins k join public.clients c on c.id = k.client_id where k.id = p_id;
$$;

-- Staff scanned the client's code. Checks the package now, charges nothing, and returns the
-- code the client has to scan back.
create or replace function public.start_checkin(p_token text, p_booking_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_code fxa_private.client_codes%rowtype;
  v_open public.session_checkins%rowtype;
  v_qr text;
  v_minutes integer;
  v_booking uuid;
  v_id uuid;
  v_token text := fxa_private.new_code('FXAS1.');
begin
  select * into v_code from fxa_private.client_codes where token_hash = fxa_private.code_hash(p_token);
  if v_code.token_hash is null or v_code.expires_at <= now() then
    raise exception 'This client code has expired. Ask the client to open the app again.' using hint = 'code_expired';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_code.client_id::text, 0));
  select * into v_code from fxa_private.client_codes where token_hash = v_code.token_hash for update;
  if not fxa_private.feature_on('dual_qr', v_code.client_id) then
    raise exception 'Two-way check-in is off for this client. Ask them to reopen the app.' using hint = 'dual_off';
  end if;

  -- The same staff member already has this client open: carry on with that one.
  select * into v_open from public.session_checkins k
    where k.client_id = v_code.client_id and k.staff_id = v_uid
      and ((k.status = 'pending' and k.code_expires_at > now()) or (k.status = 'verified' and k.record_due_at > now()))
    order by (k.status = 'verified') desc, k.created_at desc limit 1 for update;
  if v_open.id is not null then
    if v_open.status = 'verified' then return fxa_private.checkin_json(v_open.id); end if;
    update public.session_checkins set staff_token_hash = fxa_private.code_hash(v_token) where id = v_open.id;
    update fxa_private.client_codes set checkin_id = v_open.id where token_hash = v_code.token_hash and checkin_id is null;
    return fxa_private.checkin_json(v_open.id, v_token);
  end if;
  if v_code.checkin_id is not null then
    raise exception 'This client code was already used. Ask the client to open the app again.' using hint = 'code_used';
  end if;

  select c.qr_token into v_qr from public.clients c where c.id = v_code.client_id;
  perform public.fxa_preview_session(v_qr, 'training', 'success');
  -- The booking of this visit is fixed now: the record may be written hours later.
  if p_booking_id is not null then
    select b.id into v_booking from public.bookings b where b.id = p_booking_id and b.client_id = v_code.client_id and b.status = 'booked'
      and (b.trainer_id = v_uid or public.current_user_role() = 'admin') and b.starts_at <= now() + interval '15 minutes';
    if v_booking is null then raise exception 'Invalid session booking.'; end if;
  else
    select b.id into v_booking from public.bookings b where b.client_id = v_code.client_id and b.trainer_id = v_uid and b.status = 'booked'
      and b.starts_at between now() - interval '2 hours' and now() + interval '15 minutes'
      order by abs(extract(epoch from b.starts_at - now())) limit 1;
  end if;
  select p.code_minutes into v_minutes from public.app_policies p where p.feature = 'dual_qr';
  insert into public.session_checkins (client_id, staff_id, staff_assigned, booking_id, staff_token_hash, code_expires_at)
    values (v_code.client_id, v_uid, public.fxa_can_conduct_session(v_code.client_id), v_booking, fxa_private.code_hash(v_token), now() + make_interval(mins => v_minutes))
    returning id into v_id;
  update fxa_private.client_codes set checkin_id = v_id where token_hash = v_code.token_hash;
  return fxa_private.checkin_json(v_id, v_token);
end;
$$;

-- Shows the staff code again, for example after the page was reloaded. The old one stops.
create or replace function public.show_checkin_code(p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_token text := fxa_private.new_code('FXAS1.');
begin
  update public.session_checkins set staff_token_hash = fxa_private.code_hash(v_token)
    where id = p_id and staff_id = v_uid and status = 'pending' and code_expires_at > now();
  if not found then
    if exists (select 1 from public.session_checkins where id = p_id and staff_id = v_uid and status = 'verified') then return fxa_private.checkin_json(p_id); end if;
    raise exception 'This check-in is no longer open.' using hint = 'closed';
  end if;
  return fxa_private.checkin_json(p_id, v_token);
end;
$$;

create or replace function public.cancel_checkin(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  update public.session_checkins set status = 'cancelled', staff_token_hash = null, draft = null
    where id = p_id and staff_id = v_uid and status = 'pending';
end;
$$;

-- The client scanned the staff code. Charges nothing. Scanning it twice gives the same answer.
create or replace function public.confirm_checkin(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v public.session_checkins%rowtype;
begin
  perform fxa_private.require_role(array['client']);
  select * into v from public.session_checkins where staff_token_hash = fxa_private.code_hash(p_token) for update;
  if v.id is null or not public.fxa_is_own_client(v.client_id) then
    raise exception 'This code is not for you. Ask your coach to scan your code first.' using hint = 'wrong_code';
  end if;
  if v.status = 'pending' then
    if v.code_expires_at <= now() then raise exception 'This code has expired. Ask your coach to scan your code again.' using hint = 'code_expired'; end if;
    update public.session_checkins set status = 'verified', verified_at = now(),
      record_due_at = now() + make_interval(mins => (select p.record_minutes from public.app_policies p where p.feature = 'dual_qr'))
      where id = v.id returning * into v;
  elsif v.status = 'cancelled' then
    raise exception 'This check-in was cancelled.' using hint = 'closed';
  end if;
  return jsonb_build_object('id', v.id, 'status', v.status, 'verified_at', v.verified_at, 'coach', (select p.full_name from public.profiles p where p.id = v.staff_id));
end;
$$;

-- "Finish later": keeps what was typed, on any device, until the deadline.
create or replace function public.save_checkin_draft(p_id uuid, p_topic text, p_content text, p_note text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_due timestamptz;
begin
  if length(coalesce(p_topic, '')) > 500 or length(coalesce(p_content, '')) > 20000 or length(coalesce(p_note, '')) > 10000 then
    raise exception 'The session record is too long.';
  end if;
  update public.session_checkins set draft = jsonb_build_object('topic', coalesce(p_topic, ''), 'content', coalesce(p_content, ''), 'note', coalesce(p_note, ''))
    where id = p_id and staff_id = v_uid and status = 'verified' and record_due_at > now() returning record_due_at into v_due;
  if v_due is null then raise exception 'The time to record this session is over. It was not counted.' using hint = 'record_late'; end if;
  return v_due;
end;
$$;

-- Save & Finish for a checked-in session. The check-in id is the request key of the existing
-- function: a lost answer, a reload or a second tap returns the session already saved.
create or replace function public.finalize_checkin(p_id uuid, p_topic text, p_content text, p_note text default null, p_photo_path text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v public.session_checkins%rowtype;
  v_qr text;
  v_booking uuid;
  v_result jsonb;
begin
  select * into v from public.session_checkins where id = p_id and staff_id = v_uid;
  if v.id is null then raise exception 'Access denied.' using errcode = '42501'; end if;
  -- Same lock as the session function, taken first, so both always lock in the same order.
  perform pg_advisory_xact_lock(hashtextextended(v.client_id::text, 0));
  select * into v from public.session_checkins where id = p_id for update;
  if v.status = 'recorded' then
    select o.result into v_result from fxa_private.operations o where o.actor_id = v_uid and o.request_id = p_id and o.action = 'session';
    if v_result is null then raise exception 'This session was already recorded.' using hint = 'closed'; end if;
    return v_result;
  end if;
  if v.status <> 'verified' then raise exception 'The client has not scanned your code yet.' using hint = 'not_verified'; end if;
  if v.record_due_at <= clock_timestamp() then
    raise exception 'The time to record this session is over. It was not counted.' using hint = 'record_late';
  end if;
  select c.qr_token into v_qr from public.clients c where c.id = v.client_id;
  select b.id into v_booking from public.bookings b where b.id = v.booking_id and b.client_id = v.client_id and b.status = 'booked'
    and (b.trainer_id = v_uid or public.current_user_role() = 'admin') and b.starts_at <= clock_timestamp() + interval '15 minutes';
  perform set_config('fxa.checkin', p_id::text, true);
  v_result := public.fxa_finalize_session(p_id, v_qr, 'training', 'success', p_topic, p_content, p_note, p_photo_path, v_booking);
  perform set_config('fxa.checkin', '', true);
  return v_result;
end;
$$;

-- The gate. Runs in the same transaction as the charge: refusing here undoes the charge too,
-- whichever function, API or old app version tried to write the session.
create or replace function fxa_private.require_checkin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare v_id uuid := nullif(current_setting('fxa.checkin', true), '')::uuid;
begin
  if coalesce(new.session_type, 'training') <> 'training' then return null; end if;
  if new.status in ('success', 'completed') then
    if v_id is not null then
      update public.session_checkins set status = 'recorded', recorded_at = now(), session_history_id = new.id, staff_token_hash = null, draft = null
        where id = v_id and client_id = new.client_id and staff_id = new.trainer_id and status = 'verified' and record_due_at > now();
      if not found then raise exception 'This check-in cannot be used for this session.' using hint = 'closed'; end if;
    elsif fxa_private.feature_on('dual_qr', new.client_id) then
      raise exception 'This client checks in with the app. Scan the code in their app, then let them scan yours. No session was deducted.' using hint = 'needs_checkin';
    end if;
  -- Nobody is there to scan for a no-show or late cancel: only their own coach records it.
  elsif new.status in ('no_show', 'late_cancel') and public.current_user_role() in ('trainer', 'nutrition_coach')
    and fxa_private.feature_on('dual_qr', new.client_id) and not public.fxa_can_conduct_session(new.client_id) then
    raise exception 'Only the assigned or covering coach can record this. No session was deducted.' using hint = 'not_assigned';
  end if;
  return null;
end;
$$;
drop trigger if exists session_history_require_checkin on public.session_history;
create trigger session_history_require_checkin after insert on public.session_history for each row execute function fxa_private.require_checkin();

-- Whether staff must use the new way for this client. Lets the scanner say so before typing.
create or replace function public.checkin_required(p_client_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  return fxa_private.feature_on('dual_qr', p_client_id);
end;
$$;

-- The caller's own clients on the new way: for a no-show nobody has a code to scan.
create or replace function public.my_checkin_clients()
returns table (id uuid, full_name text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  return query select c.id, c.full_name from public.clients c
    where c.status = 'active' and fxa_private.feature_on('dual_qr', c.id) and public.fxa_can_conduct_session(c.id) order by c.full_name;
end;
$$;

-- Nutrition follow-ups keep their own flow. Their scan of a new client code gives the code the
-- existing functions expect; staff can already read that one, and it no longer records training.
create or replace function public.resolve_client_code(p_token text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare v_qr text;
begin
  perform fxa_private.require_role(array['admin', 'nutrition_coach']);
  select c.qr_token into v_qr from fxa_private.client_codes k join public.clients c on c.id = k.client_id
    where k.token_hash = fxa_private.code_hash(p_token) and k.expires_at > now();
  if v_qr is null then raise exception 'This client code has expired. Ask the client to open the app again.' using hint = 'code_expired'; end if;
  return v_qr;
end;
$$;

-- A phone that is lost, empty or without a camera. Admin only, one session each, with a reason.
-- The coach still writes the record and the existing function still does the charging.
create or replace function public.open_checkin_exception(p_client_id uuid, p_staff_id uuid, p_reason text, p_even_if_recorded boolean default false)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  v_at timestamptz;
  v_id uuid;
begin
  if char_length(btrim(coalesce(p_reason, ''))) not between 3 and 500 then raise exception 'Write the reason.'; end if;
  if not exists (select 1 from public.profiles p where p.id = p_staff_id and p.role in ('admin', 'trainer', 'nutrition_coach')) then raise exception 'Choose a coach.'; end if;
  if not fxa_private.feature_on('dual_qr', p_client_id) then raise exception 'This client still uses the old code. No exception is needed.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 0));
  if exists (select 1 from public.session_checkins k where k.client_id = p_client_id and k.staff_id = p_staff_id and k.status = 'verified' and k.record_due_at > now()) then
    raise exception 'This coach already has an open check-in for this client.' using hint = 'already_open';
  end if;
  select max(h.created_at) into v_at from public.session_history h
    where h.client_id = p_client_id and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel') and h.created_at > now() - interval '12 hours';
  if v_at is not null and not p_even_if_recorded then
    raise exception 'A session was already recorded at %.', to_char(v_at at time zone 'America/Toronto', 'HH24:MI') using hint = 'already_recorded';
  end if;
  insert into public.session_checkins (client_id, staff_id, status, staff_assigned, code_expires_at, verified_at, record_due_at, exception_by, exception_reason)
    select p_client_id, p_staff_id, 'verified',
      exists (select 1 from public.clients c where c.id = p_client_id and p_staff_id in (c.assigned_trainer_id, c.assigned_nutrition_coach_id)),
      now(), now(), now() + make_interval(mins => p.record_minutes), v_uid, btrim(p_reason)
    from public.app_policies p where p.feature = 'dual_qr'
    returning id into v_id;
  return v_id;
end;
$$;

-- Session notices of the signed-in client, straight from the committed records.
create or replace function public.my_session_notices(p_limit integer default 20)
returns table (id uuid, status text, recorded_at timestamptz, checked_in_at timestamptz, coach text, charged integer, remaining integer, package_name text, unread boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select h.id, h.status, h.created_at, k.verified_at, p.full_name, coalesce(h.charge_units, 1), h.remaining_after, sp.package_name,
    h.created_at > coalesce(r.seen_at, a.effective_from)
  from public.clients c
  join public.app_policies a on a.feature = 'session_notices'
  join public.session_history h on h.client_id = c.id and h.created_at >= a.effective_from
  left join public.session_checkins k on k.session_history_id = h.id
  left join public.profiles p on p.id = h.trainer_id
  left join public.session_packages sp on sp.id = h.package_id
  left join public.client_notice_reads r on r.client_id = c.id
  where c.profile_id = auth.uid() and fxa_private.feature_on('session_notices', c.id)
    and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel')
  order by h.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;

-- Marks everything up to the newest notice the client has actually seen.
create or replace function public.mark_session_notices_seen(p_until timestamptz)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.client_notice_reads (client_id, seen_at)
    select c.id, least(p_until, now()) from public.clients c where c.profile_id = auth.uid() and p_until is not null
  on conflict (client_id) do update set seen_at = greatest(public.client_notice_reads.seen_at, excluded.seen_at);
$$;

revoke all on function fxa_private.app_policy_guard(), fxa_private.feature_on(text, uuid), fxa_private.code_hash(text), fxa_private.new_code(text),
  fxa_private.checkin_json(uuid, text), fxa_private.require_checkin() from public, anon, authenticated;
revoke all on function public.issue_client_code(), public.client_checkin(text), public.start_checkin(text, uuid), public.show_checkin_code(uuid), public.cancel_checkin(uuid),
  public.confirm_checkin(text), public.save_checkin_draft(uuid, text, text, text), public.finalize_checkin(uuid, text, text, text, text), public.checkin_required(uuid), public.my_checkin_clients(),
  public.resolve_client_code(text), public.open_checkin_exception(uuid, uuid, text, boolean), public.my_session_notices(integer), public.mark_session_notices_seen(timestamptz) from public, anon;
grant execute on function public.issue_client_code(), public.client_checkin(text), public.start_checkin(text, uuid), public.show_checkin_code(uuid), public.cancel_checkin(uuid),
  public.confirm_checkin(text), public.save_checkin_draft(uuid, text, text, text), public.finalize_checkin(uuid, text, text, text, text), public.checkin_required(uuid), public.my_checkin_clients(),
  public.resolve_client_code(text), public.open_checkin_exception(uuid, uuid, text, boolean), public.my_session_notices(integer), public.mark_session_notices_seen(timestamptz) to authenticated, service_role;
