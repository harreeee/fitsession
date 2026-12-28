-- Undo of 20270113100000_scan_finishes_saved_session.sql. Deploy the earlier app version first.
begin;
drop function if exists public.finish_saved_session(text, uuid);
drop function if exists public.client_sessions_left(uuid[]);
commit;
