-- Undo of 20270112100000_daily_client_code.sql. Deploy the earlier app version first: it shows the permanent code again.
begin;
drop function if exists public.client_daily_code(uuid);
drop function if exists public.scan_client_code(text);
drop table if exists fxa_private.daily_codes;
commit;
