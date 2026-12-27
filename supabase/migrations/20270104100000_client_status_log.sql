-- When a client was paused (inactive) and resumed (active), by whom and why.
-- A trigger writes the log, so every path that changes the status is covered. Earlier changes
-- were never recorded and are not invented here.
-- A paused client cannot use the app: their own row disappears for them, and with it every table
-- and function that starts from it. Resuming gives everything back.
begin;
create table if not exists public.client_status_log (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  old_status text,
  new_status text,
  reason text check (char_length(reason) <= 500),
  changed_by uuid references public.profiles(id) on delete set null,
  changed_at timestamptz not null default now()
);
create index if not exists client_status_log_client_idx on public.client_status_log (client_id, changed_at desc);
alter table public.client_status_log enable row level security;
revoke all on public.client_status_log from public, anon, authenticated;
grant select on public.client_status_log to authenticated;
grant all on public.client_status_log to service_role;
drop policy if exists client_status_log_read on public.client_status_log;
create policy client_status_log_read on public.client_status_log for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager') or (
    (select public.current_user_role()) in ('trainer', 'nutrition_coach') and client_id in (select public.fxa_viewable_client_ids())));

create or replace function fxa_private.log_client_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.client_status_log (client_id, old_status, new_status, reason, changed_by)
  values (new.id, old.status, new.status, nullif(current_setting('fxa.status_reason', true), ''),
    (select p.id from public.profiles p where p.id = auth.uid()));
  return new;
end;
$$;
revoke all on function fxa_private.log_client_status() from public, anon, authenticated;
drop trigger if exists clients_log_status on public.clients;
create trigger clients_log_status after update of status on public.clients
  for each row when (old.status is distinct from new.status) execute function fxa_private.log_client_status();

-- Same people who may already change the status: admin, manager, and PTs with manager access.
create or replace function public.set_client_status(p_client_id uuid, p_status text, p_reason text default null)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_ok boolean;
begin
  select p.role in ('admin', 'manager') or (p.role = 'trainer' and coalesce(p.has_manager_access, false)) into v_ok
    from public.profiles p where p.id = auth.uid();
  if not coalesce(v_ok, false) then raise exception 'You do not have permission to change the client status.' using errcode = '42501'; end if;
  if p_status is null or p_status not in ('active', 'inactive') then raise exception 'Choose active or inactive.'; end if;
  perform set_config('fxa.status_reason', left(btrim(coalesce(p_reason, '')), 500), true);
  update public.clients set status = p_status where id = p_client_id;
  if not found then raise exception 'Client not found.'; end if;
  perform set_config('fxa.status_reason', '', true);
  return now();
end;
$$;
revoke all on function public.set_client_status(uuid, text, text) from public, anon;
grant execute on function public.set_client_status(uuid, text, text) to authenticated, service_role;
-- Same as before, plus: not while paused. Every "own data" rule goes through one of these three.
create or replace function public.fxa_is_own_client(p_client_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clients where id = p_client_id and profile_id = auth.uid() and status is distinct from 'inactive');
$$;
create or replace function fxa_private.require_role(allowed text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); r text;
begin
  select role into r from public.profiles where id=u;
  if u is null or r is null or not (r=any(allowed)) then raise exception 'Access denied.' using errcode='42501'; end if;
  if r = 'client' and exists (select 1 from public.clients c where c.profile_id = u and c.status = 'inactive') then
    raise exception 'ACCOUNT_PAUSED' using errcode = '42501';
  end if;
  return u;
end $$;
do $do$
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'clients_select_own') then
    alter policy clients_select_own on public.clients using (profile_id = (select auth.uid()) and status is distinct from 'inactive');
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'clients_coach_scope') then
    alter policy clients_coach_scope on public.clients using ((select public.fxa_sees_all_clients())
      or (profile_id = (select auth.uid()) and status is distinct from 'inactive') or id in (select public.fxa_viewable_client_ids()));
  end if;
end
$do$;
-- save_meal and the session notices look the client up themselves.
do $do$
declare
  v_def text;
  f record;
begin
  for f in select * from (values
    ('save_meal', 'from public.clients where profile_id = v_uid;', 'from public.clients where profile_id = v_uid and status is distinct from ''inactive'';'),
    ('my_session_notices', 'where c.profile_id = auth.uid() and fxa_private', 'where c.profile_id = auth.uid() and c.status is distinct from ''inactive'' and fxa_private')) x(name, was, now) loop
    if not exists (select 1 from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.name) then continue; end if;
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f.name;
    if strpos(v_def, f.now) > 0 then continue; end if;
    if strpos(v_def, f.was) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', f.name; end if;
    execute replace(v_def, f.was, f.now);
  end loop;
end
$do$;
-- What the sign-in screen asks: is this account paused, and since when (null date = before the log existed).
create or replace function public.my_account_status()
returns table (paused boolean, since timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.status = 'inactive', (select max(l.changed_at) from public.client_status_log l where l.client_id = c.id and l.new_status = 'inactive')
  from public.clients c join public.profiles p on p.id = c.profile_id
  where c.profile_id = auth.uid() and p.role = 'client' order by (c.status = 'inactive') desc limit 1;
$$;
revoke all on function public.my_account_status() from public, anon;
grant execute on function public.my_account_status() to authenticated, service_role;
commit;
