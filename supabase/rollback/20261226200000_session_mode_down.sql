-- Undo of 20261226200000_session_mode.sql. Put the previous app version back first.
-- PTs can no longer scan nutrition follow-ups. The columns stay, so no recorded mode is lost.
begin;
drop trigger if exists session_history_set_mode on public.session_history;
drop function if exists fxa_private.set_session_mode();
drop function if exists public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text);
-- Limits per coach end: everyone reads as before. Scanning: any client for training, nutrition
-- follow-ups by nutrition coaches and admins only, PT workouts by assigned or covering coaches.
drop policy if exists clients_coach_scope on public.clients;
drop policy if exists session_packages_coach_scope on public.session_packages;
drop policy if exists client_purchases_coach_scope on public.client_purchases;
drop policy if exists session_history_coach_scope on public.session_history;
create or replace function public.fxa_sees_all_clients() returns boolean language sql stable security definer set search_path = '' as $$ select true $$;
create or replace function public.fxa_can_scan_client(p_client_id uuid) returns boolean language sql stable security definer set search_path = ''
as $$ select public.fxa_can_conduct_session(p_client_id) $$;
create or replace function fxa_private.require_scan(p_client_id uuid, p_type text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_type = 'nutrition_follow_up' then perform fxa_private.require_role(array['admin', 'nutrition_coach']); end if;
end;
$$;
commit;
