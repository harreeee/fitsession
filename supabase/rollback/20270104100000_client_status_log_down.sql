-- Undo of 20270104100000_client_status_log.sql. Deletes the recorded pause and resume times: export them first.
begin;
create or replace function public.fxa_is_own_client(p_client_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.clients where id = p_client_id and profile_id = auth.uid());
$$;
create or replace function fxa_private.require_role(allowed text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid := auth.uid(); r text;
begin
  select role into r from public.profiles where id=u;
  if u is null or r is null or not (r=any(allowed)) then raise exception 'Access denied.' using errcode='42501'; end if;
  return u;
end $$;
do $do$
begin
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'clients_select_own') then
    alter policy clients_select_own on public.clients using (profile_id = auth.uid());
  end if;
  if exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'clients' and policyname = 'clients_coach_scope') then
    alter policy clients_coach_scope on public.clients using ((select public.fxa_sees_all_clients()) or profile_id = (select auth.uid()) or id in (select public.fxa_viewable_client_ids()));
  end if;
end
$do$;
do $do$
declare v_def text; v_name text;
begin
  foreach v_name in array array['save_meal', 'my_session_notices'] loop
    select pg_get_functiondef(p.oid) into v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = v_name;
    if v_def is not null then execute replace(replace(v_def, ' and c.status is distinct from ''inactive''', ''), ' and status is distinct from ''inactive''', ''); end if;
  end loop;
end
$do$;
drop function if exists public.my_account_status();
drop trigger if exists clients_log_status on public.clients;
drop function if exists fxa_private.log_client_status();
drop function if exists public.set_client_status(uuid, text, text);
drop table if exists public.client_status_log;
commit;
