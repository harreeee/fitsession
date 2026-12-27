-- Online sessions: any coach records them alone, from a list, for clients set to online or mix.
-- Everyone else must be scanned. Mix packages hold x online and y offline sessions: each session
-- uses its own kind, and a kind that is used up is refused. Needs 20270106100000.
begin;
-- Replaces the rule of 20270106100000: the client's setting decides, not who is assigned.
create or replace function fxa_private.online_allowed(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.fxa_can_scan_client(p_client_id)
    and exists (select 1 from public.clients c where c.id = p_client_id and c.session_mode in ('online', 'mix'));
$$;

-- Online sessions left when the split was last set; later sessions are counted from the history, so
-- an edited or cancelled session corrects itself. Offline left = remaining - online left.
alter table public.session_packages add column if not exists online_base integer check (online_base >= 0);
alter table public.session_packages add column if not exists split_from timestamptz;
create or replace function fxa_private.online_left(p_package_id uuid) returns integer
language sql stable security definer set search_path = '' as $$
  select sp.online_base - coalesce((select sum(coalesce(h.charge_units, 1)) from public.session_history h
    where h.package_id = sp.id and h.session_mode = 'online' and coalesce(h.session_type, 'training') = 'training'
      and h.status in ('success', 'completed', 'no_show', 'late_cancel') and h.created_at > sp.split_from), 0)::integer
  from public.session_packages sp where sp.id = p_package_id and sp.online_base is not null;
$$;
create or replace function fxa_private.current_package(p_client_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.session_packages where client_id = p_client_id order by (status = 'active') desc, created_at desc limit 1;
$$;
create or replace function fxa_private.check_split() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_online integer; v_left integer;
begin
  v_online := fxa_private.online_left(new.package_id);
  if v_online is null then return null; end if;
  select remaining_sessions into v_left from public.session_packages where id = new.package_id;
  if new.session_mode = 'online' and v_online < 0 then
    raise exception 'No online sessions left in this mix package. No session was deducted.' using hint = 'split_online';
  elsif new.session_mode = 'offline' and v_left - v_online < 0 then
    raise exception 'No offline sessions left in this mix package. No session was deducted.' using hint = 'split_offline';
  end if;
  return null;
end;
$$;
drop trigger if exists session_history_split on public.session_history;
create trigger session_history_split after insert on public.session_history for each row
  when (new.package_id is not null and new.session_mode is not null) execute function fxa_private.check_split();

-- The split typed with a new or renewed mix package.
create or replace function fxa_private.apply_split(p_client_id uuid, p_package jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_added integer := (p_package ->> 'sessions')::integer;
  v_online integer := nullif(p_package ->> 'online_sessions', '')::integer;
  sp public.session_packages%rowtype;
begin
  if coalesce(v_added, 0) = 0 or not exists (select 1 from public.clients c where c.id = p_client_id and c.session_mode = 'mix') then return; end if;
  if v_online is null or v_online not between 0 and v_added then raise exception 'Gói mix: nhập số buổi online và offline. / Mix package: enter the online and offline sessions.'; end if;
  select * into sp from public.session_packages where id = fxa_private.current_package(p_client_id) for update;
  if sp.online_base is null and sp.remaining_sessions > v_added then
    raise exception 'Nhập số buổi online/offline còn lại của gói cũ trước khi gia hạn. / Set the split of the current sessions first.';
  end if;
  update public.session_packages set online_base = case when sp.online_base is null then v_online else sp.online_base + v_online end,
    split_from = coalesce(sp.split_from, now()) where id = sp.id;
end;
$$;
revoke all on function fxa_private.online_left(uuid), fxa_private.current_package(uuid), fxa_private.check_split(), fxa_private.apply_split(uuid, jsonb) from public, anon, authenticated;

-- What is left of each kind: for the client, their coaches and management. Nulls = no split entered.
create or replace function public.package_split(p_client_id uuid)
returns table (remaining integer, online_left integer, offline_left integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (public.fxa_is_own_client(p_client_id) or public.fxa_can_view_client(p_client_id)) then raise exception 'Access denied.' using errcode = '42501'; end if;
  return query select sp.remaining_sessions, x.n, sp.remaining_sessions - x.n
    from public.session_packages sp left join lateral (select least(greatest(l, 0), sp.remaining_sessions) n from fxa_private.online_left(sp.id) l where l is not null) x on true where sp.id = fxa_private.current_package(p_client_id);
end;
$$;
-- Admin sets or moves the split of what is left now.
create or replace function public.set_package_split(p_client_id uuid, p_online integer) returns void
language plpgsql security definer set search_path = '' as $$
declare sp public.session_packages%rowtype;
begin
  perform fxa_private.require_role(array['admin']);
  perform 1 from public.clients where id = p_client_id and session_mode = 'mix' for update;
  if not found then raise exception 'Only a mix client has a split.'; end if;
  select * into sp from public.session_packages where id = fxa_private.current_package(p_client_id) for update;
  if sp.id is null then raise exception 'No package found.'; end if;
  if p_online is null or p_online not between 0 and sp.remaining_sessions then raise exception 'Online sessions must be between 0 and %.', sp.remaining_sessions; end if;
  update public.session_packages set online_base = p_online, split_from = clock_timestamp() where id = sp.id;
end;
$$;

-- The list a coach records online sessions from. Coaches are named for information only.
create or replace function public.online_session_clients()
returns table (id uuid, full_name text, mode text, remaining integer, online_left integer, offline_left integer, pt text, nc text, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  return query
    select c.id, c.full_name, c.session_mode, coalesce(sp.remaining_sessions, 0),
      x.n, sp.remaining_sessions - x.n, p.full_name, n.full_name,
      (select max(h.created_at) from public.session_history h where h.client_id = c.id and h.trainer_id = v_uid and coalesce(h.session_type, 'training') = 'training')
    from public.clients c
    left join public.session_packages sp on sp.id = fxa_private.current_package(c.id)
    left join lateral (select least(greatest(l, 0), sp.remaining_sessions) n from fxa_private.online_left(sp.id) l where l is not null) x on true
    left join public.profiles p on p.id = c.assigned_trainer_id
    left join public.profiles n on n.id = c.assigned_nutrition_coach_id
    where c.status = 'active' and c.session_mode in ('online', 'mix') and public.fxa_can_scan_client(c.id)
    order by 9 desc nulls last, c.full_name;
end;
$$;
-- Topic and content of the client's last session, to start the new record from.
create or replace function public.online_prefill(p_client_id uuid) returns table (topic text, content text, at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if not fxa_private.online_allowed(p_client_id) then return; end if;
  return query select btrim(h.session_topic), btrim(h.session_content), h.created_at from public.session_history h
    where h.client_id = p_client_id and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed')
      and length(btrim(h.session_topic)) > 2 and length(btrim(h.session_content)) > 2
    order by h.created_at desc limit 1;
end;
$$;
-- For management: online sessions by coach and week, and what cannot be confirmed by a client.
create or replace function public.online_session_report()
returns table (week date, staff_id uuid, staff_name text, sessions integer, clients integer, without_app integer, copied integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    with s as (
      select h.*, h.session_content is not distinct from lag(h.session_content) over (partition by h.client_id order by h.created_at) same
      from public.session_history h
      where coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel') and h.created_at > now() - interval '180 days')
    select date_trunc('week', s.created_at at time zone 'America/Toronto')::date, s.trainer_id, p.full_name, count(*)::integer, count(distinct s.client_id)::integer,
      count(*) filter (where c.profile_id is null)::integer, count(*) filter (where s.same)::integer
    from s join public.clients c on c.id = s.client_id left join public.profiles p on p.id = s.trainer_id
    where s.session_mode = 'online' and s.created_at > now() - interval '35 days'
    group by 1, 2, 3 order by 1 desc, 4 desc;
end;
$$;

-- The client's notice also says online or offline, what is left of each, the expiry and the balance owed.
drop function if exists public.my_session_notices(integer);
create function public.my_session_notices(p_limit integer default 20)
returns table (id uuid, status text, recorded_at timestamptz, checked_in_at timestamptz, coach text, charged integer, remaining integer, package_name text, unread boolean,
  session_mode text, online_left integer, offline_left integer, expires_at date, balance_due numeric)
language sql stable security definer set search_path = '' as $$
  select h.id, h.status, h.created_at, k.verified_at, p.full_name, coalesce(h.charge_units, 1), h.remaining_after, sp.package_name,
    h.created_at > coalesce(r.seen_at, a.effective_from), h.session_mode, z.online_left, z.offline_left, cur.expires_at,
    (select coalesce(sum(greatest(cp.balance_due, 0)), 0) from public.client_purchases cp where cp.client_id = c.id and cp.status not in ('failed', 'cancelled'))
  from public.clients c
  join public.app_policies a on a.feature = 'session_notices'
  join public.session_history h on h.client_id = c.id and h.created_at >= a.effective_from
  left join public.session_checkins k on k.session_history_id = h.id
  left join public.profiles p on p.id = h.trainer_id
  left join public.session_packages sp on sp.id = h.package_id
  left join public.session_packages cur on cur.id = fxa_private.current_package(c.id)
  left join lateral public.package_split(c.id) z on true
  left join public.client_notice_reads r on r.client_id = c.id
  where c.profile_id = auth.uid() and c.status is distinct from 'inactive' and fxa_private.feature_on('session_notices', c.id)
    and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel')
  order by h.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
do $do$
declare f text;
begin
  foreach f in array array['package_split(uuid)', 'set_package_split(uuid, integer)', 'online_session_clients()', 'online_prefill(uuid)', 'online_session_report()', 'my_session_notices(integer)'] loop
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
select pg_temp.patch_function('public', 'fxa_renew_package', $a$perform fxa_private.remember(p_request_id,'renew',p,$a$, $b$perform fxa_private.apply_split(p_client_id,p_package); perform fxa_private.remember(p_request_id,'renew',p,$b$);
select pg_temp.patch_function('public', 'fxa_create_client', $a$perform fxa_private.remember(p_request_id,'create_client',p,$a$, $b$perform fxa_private.apply_split(c,p_package); perform fxa_private.remember(p_request_id,'create_client',p,$b$);
-- No-shows and late cancels of an online session follow the same rule.
select pg_temp.patch_function('fxa_private', 'require_checkin', 'and not public.fxa_can_conduct_session(new.client_id) then', $b$and not public.fxa_can_conduct_session(new.client_id)
    and not (new.session_mode = 'online' and fxa_private.online_allowed(new.client_id)) then$b$);
commit;
