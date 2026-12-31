-- Undo of 20270127100000_checkout_without_code. Every client needs the scan again. Sessions already finished stay; who was marked is lost.
begin;
drop function public.finish_without_code(uuid), public.clients_without_code(), public.set_client_without_code(uuid, boolean);
drop table fxa_private.finished_without_code, fxa_private.clients_without_code;
commit;
notify pgrst, 'reload schema';
