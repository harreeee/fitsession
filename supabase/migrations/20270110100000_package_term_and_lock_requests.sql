-- Package terms, and what happens after a package expires.
--   * A package has an expiry date, no time limit (no_expiry), or a term to be set later (both empty).
--   * An expired package no longer blocks the client's QR code or the session record. Instead the
--     client shows up in package_lock_requests() and an admin extends, keeps or locks the account.
--   * Coaches always write a note with a workout; which sets were done is up to them.
-- Booking still needs a package that is valid on that day. Needs 20270104100000, 20270104120000 and 20270108100000.
begin;
alter table public.session_packages add column if not exists no_expiry boolean not null default false;
alter table public.fxa_package_expiry_audit add column if not exists no_expiry boolean not null default false;
alter table public.fxa_package_expiry_audit alter column new_expires_at drop not null;
-- A date always wins over "no time limit", whoever writes it.
create or replace function fxa_private.package_term_guard() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.expires_at is not null then new.no_expiry := false; end if;
  return new;
end;
$$;
drop trigger if exists session_packages_term on public.session_packages;
create trigger session_packages_term before insert or update of expires_at, no_expiry on public.session_packages for each row execute function fxa_private.package_term_guard();

-- The term chosen with a new or renewed package. Without one (older screens) nothing changes.
create or replace function fxa_private.apply_term(p_client_id uuid, p_package jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_term text := nullif(p_package ->> 'term', '');
begin
  if v_term is null then return; end if;
  if v_term not in ('date', 'none', 'later') or (v_term = 'date') is distinct from (nullif(p_package ->> 'expires_at', '') is not null) then
    raise exception 'Chọn ngày hết hạn, không thời hạn, hoặc cài sau. / Choose an expiry date, no time limit, or set it later.';
  end if;
  if v_term <> 'date' then
    update public.session_packages set expires_at = null, no_expiry = v_term = 'none' where id = fxa_private.current_package(p_client_id);
  end if;
end;
$$;
create or replace function public.set_package_term(p_package_id uuid, p_expected date, p_expires_at date, p_no_expiry boolean, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  v_reason text := btrim(coalesce(p_reason, ''));
  sp public.session_packages%rowtype;
begin
  if char_length(v_reason) not between 3 and 500 then raise exception 'REASON_REQUIRED' using errcode = 'P0001'; end if;
  if p_expires_at is not null and coalesce(p_no_expiry, false) then raise exception 'Choose a date or no time limit, not both.'; end if;
  select * into sp from public.session_packages where id = p_package_id for update;
  if sp.id is null then raise exception 'Package not found.'; end if;
  if sp.expires_at is distinct from p_expected then raise exception 'TERM_CHANGED' using errcode = 'P0001'; end if;
  if p_expires_at < (sp.starts_at at time zone 'America/Toronto')::date then raise exception 'TERM_BEFORE_START' using errcode = 'P0001'; end if;
  if sp.expires_at is not distinct from p_expires_at and sp.no_expiry = coalesce(p_no_expiry, false) then return; end if;
  update public.session_packages set expires_at = p_expires_at, no_expiry = coalesce(p_no_expiry, false) where id = sp.id;
  insert into public.fxa_package_expiry_audit (package_id, client_id, old_expires_at, new_expires_at, no_expiry, reason, changed_by)
  values (sp.id, sp.client_id, sp.expires_at, p_expires_at, coalesce(p_no_expiry, false), v_reason, v_uid);
end;
$$;

-- Requests to lock: worked out from the packages, so none is missed or left behind. Only decisions are stored.
create table if not exists public.package_lock_decisions (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  package_id uuid not null references public.session_packages(id) on delete cascade,
  expires_at date not null,
  decision text not null check (decision in ('keep', 'lock')),
  keep_until date,
  reason text check (char_length(reason) <= 500),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz not null default now(),
  check ((decision = 'keep') = (keep_until is not null))
);
create index if not exists package_lock_decisions_client_idx on public.package_lock_decisions (client_id, decided_at desc);
alter table public.package_lock_decisions enable row level security;
drop policy if exists package_lock_decisions_select on public.package_lock_decisions;
create policy package_lock_decisions_select on public.package_lock_decisions for select to authenticated using ((select public.current_user_role()) in ('admin', 'manager'));
revoke all on public.package_lock_decisions from public, anon, authenticated;
grant select on public.package_lock_decisions to authenticated;
grant all on public.package_lock_decisions to service_role;

create or replace function public.package_lock_requests()
returns table (client_id uuid, full_name text, package_id uuid, package_name text, expires_at date, no_expiry boolean, starts_at timestamptz, days_over integer, remaining integer, last_session_at timestamptz, sessions_after integer, kept_until date)
language plpgsql stable security definer set search_path = '' as $$
declare v_today date := (now() at time zone 'America/Toronto')::date;
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    select c.id, c.full_name, sp.id, sp.package_name, sp.expires_at, sp.no_expiry, sp.starts_at, v_today - sp.expires_at, coalesce(sp.remaining_sessions, 0), h.last_at, h.after::integer, k.keep_until
    from public.clients c
    join public.session_packages sp on sp.id = fxa_private.current_package(c.id)
    left join lateral (
      select max(x.created_at) last_at, count(*) filter (where (x.created_at at time zone 'America/Toronto')::date > sp.expires_at) after
      from public.session_history x where x.client_id = c.id and coalesce(x.session_type, 'training') = 'training' and x.status in ('success', 'completed', 'no_show', 'late_cancel')) h on true
    left join lateral (
      select d.keep_until from public.package_lock_decisions d where d.package_id = sp.id and d.expires_at = sp.expires_at order by d.decided_at desc limit 1) k on true
    where c.status = 'active' and sp.expires_at < v_today and (k.keep_until is null or k.keep_until < v_today)
      and not exists (select 1 from public.package_holds p where p.client_id = c.id and p.ended_on is null)
    order by sp.expires_at, c.full_name;
end;
$$;
-- p_expected: the expiry on screen, so a package renewed a moment ago is never locked.
create or replace function public.decide_package_lock(p_client_id uuid, p_expected date, p_decision text, p_keep_until date default null, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin']);
  v_today date := (now() at time zone 'America/Toronto')::date;
  sp public.session_packages%rowtype;
begin
  if p_decision is null or p_decision not in ('keep', 'lock') then raise exception 'Choose keep or lock.'; end if;
  perform 1 from public.clients where id = p_client_id and status = 'active' for update;
  if not found then raise exception 'TERM_CHANGED' using errcode = 'P0001'; end if;
  select * into sp from public.session_packages where id = fxa_private.current_package(p_client_id) for update;
  if sp.id is null or sp.expires_at is null or sp.expires_at is distinct from p_expected or sp.expires_at >= v_today then raise exception 'TERM_CHANGED' using errcode = 'P0001'; end if;
  if p_decision = 'keep' and (p_keep_until is null or p_keep_until not between v_today and v_today + 90) then raise exception 'Choose a date within 90 days.'; end if;
  insert into public.package_lock_decisions (client_id, package_id, expires_at, decision, keep_until, reason, decided_by)
  values (p_client_id, sp.id, sp.expires_at, p_decision, case when p_decision = 'keep' then p_keep_until end, nullif(left(btrim(coalesce(p_reason, '')), 500), ''), v_uid);
  if p_decision = 'lock' then
    perform public.set_client_status(p_client_id, 'inactive', concat_ws(' · ', format('Gói hết hạn %s', to_char(sp.expires_at, 'DD/MM/YYYY')), nullif(btrim(coalesce(p_reason, '')), '')));
  end if;
end;
$$;
revoke all on function fxa_private.package_term_guard(), fxa_private.apply_term(uuid, jsonb) from public, anon, authenticated;
do $do$
declare f text;
begin
  foreach f in array array['set_package_term(uuid, date, date, boolean, text)', 'package_lock_requests()', 'decide_package_lock(uuid, date, text, date, text)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end
$do$;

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
select pg_temp.patch_function('public', 'fxa_renew_package', $a$perform fxa_private.remember(p_request_id,'renew',p,$a$, $b$perform fxa_private.apply_term(p_client_id,p_package); perform fxa_private.remember(p_request_id,'renew',p,$b$);
select pg_temp.patch_function('public', 'fxa_create_client', $a$perform fxa_private.remember(p_request_id,'create_client',p,$a$, $b$perform fxa_private.apply_term(c,p_package); perform fxa_private.remember(p_request_id,'create_client',p,$b$);
-- An expired package may still be used until an admin decides.
select pg_temp.patch_function('public', 'fxa_preview_session', 'if sp.expires_at is not null and sp.expires_at < today_toronto then', 'if false /* expired: see package_lock_requests */ then');
-- A note is required from coaches; with a note, a workout may have no sets.
select pg_temp.patch_function('public', 'log_workout_session', $a$if p_sets is null or jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then$a$,
  $b$if public.current_user_role() <> 'client' and nullif(btrim(p_notes), '') is null then
    raise exception 'Write a note for this session first.' using hint = 'note_required';
  end if;
  if p_sets is null or jsonb_typeof(p_sets) <> 'array' or (jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client') or jsonb_array_length(p_sets) > 200 then$b$);
select pg_temp.patch_function('public', 'finish_online_workout', $a$'success', w.title, v_content,$a$, $b$'success', w.title, coalesce(v_content, btrim(p_notes)),$b$);
commit;
