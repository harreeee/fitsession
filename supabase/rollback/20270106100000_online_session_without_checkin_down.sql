-- Undo of 20270106100000_online_session_without_checkin.sql. Online sessions need the scan back again.
begin;
do $do$
declare v_def text;
begin
  select pg_get_functiondef('fxa_private.require_checkin'::regproc) into v_def;
  execute replace(v_def, $b$    elsif new.session_mode = 'online' and fxa_private.online_allowed(new.client_id) then
      return null;
$b$, '');
end
$do$;
drop function if exists public.my_online_clients();
drop function if exists public.online_session_allowed(uuid);
drop function if exists fxa_private.online_allowed(uuid);
commit;
