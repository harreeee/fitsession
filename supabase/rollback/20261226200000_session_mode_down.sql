-- Undo of 20261226200000_session_mode.sql. Put the previous app version back first.
-- PTs can no longer scan nutrition follow-ups. The columns stay, so no recorded mode is lost.
begin;
drop trigger if exists session_history_set_mode on public.session_history;
drop function if exists fxa_private.set_session_mode();
drop function if exists public.set_checkin_mode(uuid, text), public.finalize_session(uuid, text, text, text, text, text, text, text, uuid, text);
create or replace function fxa_private.require_nutrition_follow(p_client_id uuid)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'nutrition_coach']);
end;
$$;
commit;
