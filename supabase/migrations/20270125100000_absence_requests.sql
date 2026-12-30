-- A no-show or late cancel is asked for by the coach and decided by an admin. Only the approval records it and uses 1 session,
-- through the same function as before, on the day it happened and in the coach's name. A declined request changes nothing.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
create table public.absence_requests (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('no_show', 'late_cancel')),
  reason text not null check (char_length(reason) between 1 and 1000),
  absent_at timestamptz not null,
  booking_id uuid references public.bookings(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  admin_note text check (char_length(admin_note) <= 1000),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  session_history_id uuid references public.session_history(id) on delete set null,
  created_at timestamptz not null default now()
);
-- One client, one missed day: two coaches or two taps cannot use two sessions.
create unique index absence_requests_one_a_day on public.absence_requests (client_id, ((absent_at at time zone 'America/Toronto')::date)) where status in ('pending', 'approved');
create index absence_requests_staff on public.absence_requests (staff_id, created_at desc);
create index absence_requests_status on public.absence_requests (status, created_at desc);
-- Read and written through the functions below only.
alter table public.absence_requests enable row level security;
revoke all on public.absence_requests from public, anon, authenticated;

create function public.decide_absence(p_id uuid, p_approve boolean, p_note text default null) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  r public.absence_requests%rowtype;
  v_to text := case when p_approve then 'approved' else 'declined' end;
  v_client public.clients%rowtype;
  v_mode text := coalesce(current_setting('fxa.session_mode', true), '');
  v_booking uuid;
  v_history uuid;
begin
  if p_approve is null then raise exception 'Decision required.'; end if;
  select * into r from public.absence_requests where id = p_id for update;
  if r.id is null then raise exception 'Not found.'; end if;
  if r.status = v_to then return v_to; end if;
  if r.status <> 'pending' then raise exception 'This request was already decided or withdrawn.' using hint = 'absence_decided'; end if;
  if p_approve then
    select * into v_client from public.clients where id = r.client_id;
    -- Online or offline as if the coach had recorded it, not as the admin.
    perform set_config('fxa.session_mode', coalesce(nullif(v_client.session_mode, 'mix'), (select case when p.role = 'nutrition_coach' then 'online' else 'offline' end from public.profiles p where p.id = r.staff_id)), true);
    select b.id into v_booking from public.bookings b where b.id = r.booking_id and b.status = 'booked';
    v_history := (public.fxa_finalize_session(r.id, v_client.qr_token, 'training', r.kind, case r.kind when 'no_show' then 'No-show' else 'Late cancel' end, r.reason, null, null, v_booking) ->> 'history_id')::uuid;
    perform set_config('fxa.session_mode', v_mode, true);
    update public.session_history set trainer_id = r.staff_id, created_at = r.absent_at, check_in_time = r.absent_at where id = v_history;
  end if;
  update public.absence_requests set status = v_to, admin_note = nullif(btrim(p_note), ''), decided_by = v_uid, decided_at = now(), session_history_id = v_history where id = r.id;
  return v_to;
end;
$$;

create function public.request_absence(p_id uuid, p_client_id uuid, p_kind text, p_reason text, p_absent_at timestamptz) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_reason text := nullif(btrim(p_reason), '');
  v_status text;
  v_qr text;
  v_booking uuid;
begin
  if p_id is null then raise exception 'Request key required.'; end if;
  if p_kind is null or p_kind not in ('no_show', 'late_cancel') then raise exception 'Invalid session status.'; end if;
  if v_reason is null or char_length(v_reason) > 1000 then raise exception 'Write the reason first.' using hint = 'absence_reason'; end if;
  if p_absent_at is null or p_absent_at > now() + interval '15 minutes' or p_absent_at < now() - interval '7 days' then raise exception 'Choose a time in the last 7 days.' using hint = 'absence_time'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text || 'absence', 0));
  select status into v_status from public.absence_requests where id = p_id and staff_id = v_uid;
  if v_status is not null then return v_status; end if;
  select qr_token into v_qr from public.clients where id = p_client_id;
  -- The same questions as for recording: may this coach work with the client, and can the package be charged.
  perform public.fxa_preview_session(v_qr, 'training', p_kind);
  if exists (select 1 from public.absence_requests a where a.client_id = p_client_id and a.status in ('pending', 'approved')
    and (a.absent_at at time zone 'America/Toronto')::date = (p_absent_at at time zone 'America/Toronto')::date) then
    raise exception 'A request for this client and day already exists.' using hint = 'absence_exists';
  end if;
  select b.id into v_booking from public.bookings b where b.client_id = p_client_id and b.trainer_id = v_uid and b.status = 'booked' and b.starts_at <= now() + interval '15 minutes'
    and (b.starts_at at time zone 'America/Toronto')::date = (p_absent_at at time zone 'America/Toronto')::date order by abs(extract(epoch from b.starts_at - p_absent_at)) limit 1;
  insert into public.absence_requests (id, client_id, staff_id, kind, reason, absent_at, booking_id) values (p_id, p_client_id, v_uid, p_kind, v_reason, p_absent_at, v_booking);
  -- An admin does not wait for an admin.
  if public.current_user_role() = 'admin' then return public.decide_absence(p_id, true, null); end if;
  return 'pending';
end;
$$;

create function public.cancel_absence_request(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  update public.absence_requests set status = 'cancelled', decided_at = now() where id = p_id and staff_id = v_uid and status = 'pending';
  if not found then raise exception 'This request was already decided or withdrawn.' using hint = 'absence_decided'; end if;
end;
$$;

-- The coach's own: everything open, and what was decided in the last two weeks.
create function public.my_absence_requests() returns table (id uuid, full_name text, kind text, reason text, absent_at timestamptz, status text, admin_note text)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  return query select a.id, c.full_name, a.kind, a.reason, a.absent_at, a.status, a.admin_note
    from public.absence_requests a join public.clients c on c.id = a.client_id
    where a.staff_id = v_uid and (a.status = 'pending' or (a.status in ('approved', 'declined') and a.decided_at > now() - interval '14 days'))
    order by a.status = 'pending' desc, a.absent_at desc limit 50;
end;
$$;

-- For the admin: open requests first, oldest first, with what is needed to decide; then the last 30 decisions.
create function public.absence_requests_to_review() returns table (id uuid, client_id uuid, full_name text, coach text, kind text, reason text, absent_at timestamptz, created_at timestamptz, booked_at timestamptz, remaining integer, recorded_that_day integer, status text, admin_note text, decided_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin']);
  return query select a.id, c.id, c.full_name, p.full_name, a.kind, a.reason, a.absent_at, a.created_at, b.starts_at,
      (select sp.remaining_sessions from public.session_packages sp where sp.id = fxa_private.current_package(c.id)),
      (select count(*)::integer from public.session_history h where h.client_id = c.id and h.id is distinct from a.session_history_id and coalesce(h.session_type, 'training') = 'training'
        and h.status in ('success', 'completed', 'no_show', 'late_cancel') and (h.created_at at time zone 'America/Toronto')::date = (a.absent_at at time zone 'America/Toronto')::date),
      a.status, a.admin_note, a.decided_at
    from public.absence_requests a join public.clients c on c.id = a.client_id join public.profiles p on p.id = a.staff_id left join public.bookings b on b.id = a.booking_id
    where a.status = 'pending' or a.id in (select x.id from public.absence_requests x where x.status in ('approved', 'declined') order by x.decided_at desc limit 30)
    order by a.status = 'pending' desc, case when a.status = 'pending' then a.created_at end, a.decided_at desc;
end;
$$;
revoke all on function public.decide_absence(uuid, boolean, text), public.request_absence(uuid, uuid, text, text, timestamptz), public.cancel_absence_request(uuid), public.my_absence_requests(), public.absence_requests_to_review() from public, anon;
grant execute on function public.decide_absence(uuid, boolean, text), public.request_absence(uuid, uuid, text, text, timestamptz), public.cancel_absence_request(uuid), public.my_absence_requests(), public.absence_requests_to_review() to authenticated;

-- A coach can no longer record one directly, whichever screen or old app version asks.
select pg_temp.patch_function('fxa_private', 'require_checkin', $q$  elsif new.status in ('no_show', 'late_cancel') and public.current_user_role() in ('trainer', 'nutrition_coach')
    and fxa_private.feature_on('dual_qr', new.client_id) and not public.fxa_can_conduct_session(new.client_id)
    and not (new.session_mode = 'online' and fxa_private.online_allowed(new.client_id)) then
    raise exception 'Only the assigned or covering coach can record this. No session was deducted.' using hint = 'not_assigned';
$q$, $q$  elsif new.status in ('no_show', 'late_cancel') and public.current_user_role() in ('trainer', 'nutrition_coach') then
    raise exception 'An admin approves a no-show or late cancel first. Send a request. No session was deducted.' using hint = 'needs_approval';
$q$);
commit;
notify pgrst, 'reload schema';
