-- Undo of 20270107100000_online_list_and_mix_split.sql. The splits entered are lost; totals are untouched.
begin;
create or replace function fxa_private.online_allowed(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.fxa_can_conduct_session(p_client_id)
    and exists (select 1 from public.clients c where c.id = p_client_id and c.session_mode is distinct from 'offline');
$$;
do $do$
declare r record; v_def text;
begin
  for r in select * from (values
    ('public', 'fxa_renew_package', 'perform fxa_private.apply_split(p_client_id,p_package); ', ''),
    ('public', 'fxa_create_client', 'perform fxa_private.apply_split(c,p_package); ', ''),
    ('fxa_private', 'require_checkin', E'\n    and not (new.session_mode = ''online'' and fxa_private.online_allowed(new.client_id)) then', ' then')) x(s, f, a, b) loop
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = r.s and p.proname = r.f;
    execute replace(v_def, r.a, r.b);
  end loop;
end
$do$;
drop function if exists public.my_session_notices(integer);
create function public.my_session_notices(p_limit integer default 20)
returns table (id uuid, status text, recorded_at timestamptz, checked_in_at timestamptz, coach text, charged integer, remaining integer, package_name text, unread boolean)
language sql stable security definer set search_path = '' as $$
  select h.id, h.status, h.created_at, k.verified_at, p.full_name, coalesce(h.charge_units, 1), h.remaining_after, sp.package_name,
    h.created_at > coalesce(r.seen_at, a.effective_from)
  from public.clients c
  join public.app_policies a on a.feature = 'session_notices'
  join public.session_history h on h.client_id = c.id and h.created_at >= a.effective_from
  left join public.session_checkins k on k.session_history_id = h.id
  left join public.profiles p on p.id = h.trainer_id
  left join public.session_packages sp on sp.id = h.package_id
  left join public.client_notice_reads r on r.client_id = c.id
  where c.profile_id = auth.uid() and c.status is distinct from 'inactive' and fxa_private.feature_on('session_notices', c.id)
    and coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel')
  order by h.created_at desc limit least(greatest(coalesce(p_limit, 20), 1), 100);
$$;
revoke all on function public.my_session_notices(integer) from public, anon;
grant execute on function public.my_session_notices(integer) to authenticated, service_role;
drop function if exists public.online_session_report();
drop function if exists public.online_prefill(uuid);
drop function if exists public.online_session_clients();
drop function if exists public.set_package_split(uuid, integer);
drop function if exists public.package_split(uuid);
drop trigger if exists session_history_split on public.session_history;
drop function if exists fxa_private.check_split();
drop function if exists fxa_private.apply_split(uuid, jsonb);
drop function if exists fxa_private.online_left(uuid);
drop function if exists fxa_private.current_package(uuid);
alter table public.session_packages drop column if exists split_from, drop column if exists online_base;
commit;
