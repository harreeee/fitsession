-- Hold ("bảo lưu") a client's training package. While held it cannot be booked or used; when the
-- client returns, the expiry moves forward by exactly the days held. The package itself, its
-- sessions and its payments are untouched. Needs 20270104100000.
begin;
create table if not exists public.package_holds (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  package_id uuid not null references public.session_packages(id) on delete cascade,
  starts_on date not null,
  planned_until date check (planned_until > starts_on),
  ended_on date check (ended_on >= starts_on),
  old_expires_at date,
  new_expires_at date,
  reason text check (char_length(reason) <= 500),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  ended_by uuid references public.profiles(id) on delete set null,
  ended_at timestamptz
);
create unique index if not exists package_holds_one_open_idx on public.package_holds (client_id) where ended_on is null;
create index if not exists package_holds_client_idx on public.package_holds (client_id, starts_on desc);
alter table public.package_holds enable row level security;
revoke all on public.package_holds from public, anon, authenticated;
grant select on public.package_holds to authenticated;
grant all on public.package_holds to service_role;
drop policy if exists package_holds_read on public.package_holds;
create policy package_holds_read on public.package_holds for select to authenticated
  using (public.fxa_is_own_client(client_id) or client_id in (select public.fxa_viewable_client_ids()));

create or replace function public.start_package_hold(p_client_id uuid, p_starts_on date, p_until date default null, p_reason text default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_from date := coalesce(p_starts_on, v_today);
  sp public.session_packages%rowtype;
  v_count integer;
  v_id uuid;
begin
  -- The same lock a scan and a booking take, so neither can slip in between.
  perform 1 from public.clients where id = p_client_id for update;
  select * into sp from public.session_packages where client_id = p_client_id order by (status = 'active') desc, created_at desc limit 1 for update;
  if sp.id is null or sp.status <> 'active' or sp.remaining_sessions <= 0 then raise exception 'HOLD_NO_PACKAGE' using errcode = 'P0001'; end if;
  if exists (select 1 from public.package_holds h where h.client_id = p_client_id and h.ended_on is null) then raise exception 'HOLD_ALREADY' using errcode = 'P0001'; end if;
  if v_from > v_today or v_from < v_today - 366 or (p_until is not null and p_until <= v_from) then raise exception 'HOLD_DATES' using errcode = 'P0001'; end if;
  if sp.starts_at is not null and v_from < (sp.starts_at at time zone 'America/Toronto')::date then raise exception 'HOLD_DATES' using errcode = 'P0001'; end if;
  if sp.expires_at is not null and sp.expires_at < v_from then raise exception 'HOLD_EXPIRED' using errcode = 'P0001'; end if;
  -- Days that were already held, or trained in, cannot be held again.
  if exists (select 1 from public.package_holds h where h.client_id = p_client_id and h.ended_on > v_from)
     or exists (select 1 from public.session_history s where s.client_id = p_client_id and coalesce(s.session_type, 'training') = 'training'
       and s.status in ('success', 'completed', 'no_show', 'late_cancel') and v_from < v_today and (s.created_at at time zone 'America/Toronto')::date >= v_from) then
    raise exception 'HOLD_USED' using errcode = 'P0001';
  end if;
  select count(*) into v_count from public.bookings b where b.client_id = p_client_id and b.status = 'booked' and b.ends_at > now();
  if v_count > 0 then raise exception 'HOLD_BOOKED:%', v_count using errcode = 'P0001'; end if;
  insert into public.package_holds (client_id, package_id, starts_on, planned_until, old_expires_at, reason, created_by)
  values (p_client_id, sp.id, v_from, p_until, sp.expires_at, nullif(left(btrim(coalesce(p_reason, '')), 500), ''), v_uid)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.end_package_hold(p_client_id uuid, p_ends_on date default null)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_to date := coalesce(p_ends_on, v_today);
  h public.package_holds%rowtype;
  v_old date;
  v_new date;
begin
  perform 1 from public.clients where id = p_client_id for update;
  select * into h from public.package_holds where client_id = p_client_id and ended_on is null for update;
  if h.id is null then raise exception 'HOLD_NONE' using errcode = 'P0001'; end if;
  if v_to < h.starts_on or v_to > v_today then raise exception 'HOLD_DATES' using errcode = 'P0001'; end if;
  select expires_at into v_old from public.session_packages where id = h.package_id for update;
  v_new := v_old + (v_to - h.starts_on);
  update public.package_holds set ended_on = v_to, ended_by = v_uid, ended_at = now(), old_expires_at = v_old, new_expires_at = v_new where id = h.id;
  if v_new is distinct from v_old then
    update public.session_packages set expires_at = v_new where id = h.package_id;
    insert into public.fxa_package_expiry_audit (package_id, client_id, old_expires_at, new_expires_at, reason, changed_by)
    values (h.package_id, p_client_id, v_old, v_new, format('Bảo lưu %s ngày (%s đến %s)', v_to - h.starts_on, h.starts_on, v_to), v_uid);
  end if;
  return jsonb_build_object('days', v_to - h.starts_on, 'old_expiry', v_old, 'new_expiry', v_new);
end;
$$;
revoke all on function public.start_package_hold(uuid, date, date, text), public.end_package_hold(uuid, date) from public, anon;
grant execute on function public.start_package_hold(uuid, date, date, text), public.end_package_hold(uuid, date) to authenticated, service_role;

-- No path may take a session from a held package or book one: scans, records, edits, calendar.
create or replace function fxa_private.block_held_package() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.package_holds h where h.client_id = new.client_id and h.ended_on is null) then
    raise exception 'This package is on hold (bảo lưu). An admin must end the hold first.' using errcode = 'P0001', hint = 'on_hold';
  end if;
  return new;
end;
$$;
revoke all on function fxa_private.block_held_package() from public, anon, authenticated;
drop trigger if exists package_hold_guard on public.session_packages;
create trigger package_hold_guard before update of remaining_sessions on public.session_packages
  for each row when (new.remaining_sessions < old.remaining_sessions) execute function fxa_private.block_held_package();
drop trigger if exists booking_hold_guard on public.bookings;
create trigger booking_hold_guard before insert on public.bookings
  for each row when (new.status = 'booked' and new.client_id is not null) execute function fxa_private.block_held_package();

-- Staff hear about the hold when scanning, not after writing the record.
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_to) > 0 then return;
  elsif strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  else raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('public', 'fxa_preview_session', $a$if sp.status <> 'active' then raise exception 'Training package is not active.'; end if;$a$,
  $b$if exists (select 1 from public.package_holds h where h.client_id = c.id and h.ended_on is null) then raise exception 'This package is on hold (bảo lưu). An admin must end the hold first.' using hint = 'on_hold'; end if;
    if sp.status <> 'active' then raise exception 'Training package is not active.'; end if;$b$);
commit;
