-- Undo of 20270104120000_package_hold.sql. End open holds first: their days are not added otherwise.
-- Expiry dates already moved stay moved (recorded in fxa_package_expiry_audit).
begin;
do $do$
declare v_def text;
begin
  if exists (select 1 from public.package_holds where ended_on is null) then raise exception 'End the open package holds first.'; end if;
  select pg_get_functiondef('public.fxa_preview_session'::regproc) into v_def;
  execute replace(v_def, $b$if exists (select 1 from public.package_holds h where h.client_id = c.id and h.ended_on is null) then raise exception 'This package is on hold (bảo lưu). An admin must end the hold first.' using hint = 'on_hold'; end if;
    $b$, '');
end
$do$;
drop trigger if exists booking_hold_guard on public.bookings;
drop trigger if exists package_hold_guard on public.session_packages;
drop function if exists fxa_private.block_held_package();
drop function if exists public.end_package_hold(uuid, date);
drop function if exists public.start_package_hold(uuid, date, date, text);
drop table if exists public.package_holds;
commit;
