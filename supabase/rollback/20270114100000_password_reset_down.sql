-- Undo of 20270114100000_password_reset.sql. Deploy the earlier app version first.
-- The cleared activation codes are not restored; an admin creates a new one when needed.
begin;
drop function if exists public.password_ask(text, text, text, boolean);
drop function if exists public.password_emailed(uuid);
drop function if exists public.password_issue_code(uuid, uuid, text);
drop function if exists public.password_take_code(text, text, text);
drop function if exists public.password_finish(uuid, boolean);
drop function if exists public.password_help_list();
drop function if exists fxa_private.account_by(text, uuid);
drop table if exists fxa_private.password_log;
drop table if exists fxa_private.password_requests;
drop table if exists fxa_private.password_codes;
commit;
