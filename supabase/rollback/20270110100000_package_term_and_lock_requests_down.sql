-- Undo of 20270110100000_package_term_and_lock_requests.sql. Expired packages block the QR code again;
-- "no time limit" packages keep an empty expiry, and the decisions are deleted.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'fxa_renew_package', 'perform fxa_private.apply_term(p_client_id,p_package); ', '');
select pg_temp.patch_function('public', 'fxa_create_client', 'perform fxa_private.apply_term(c,p_package); ', '');
select pg_temp.patch_function('public', 'fxa_preview_session', 'if false /* expired: see package_lock_requests */ then', 'if sp.expires_at is not null and sp.expires_at < today_toronto then');
select pg_temp.patch_function('public', 'log_workout_session', $b$if public.current_user_role() <> 'client' and nullif(btrim(p_notes), '') is null then
    raise exception 'Write a note for this session first.' using hint = 'note_required';
  end if;
  if p_sets is null or jsonb_typeof(p_sets) <> 'array' or (jsonb_array_length(p_sets) = 0 and public.current_user_role() = 'client') or jsonb_array_length(p_sets) > 200 then$b$,
  $a$if p_sets is null or jsonb_typeof(p_sets) <> 'array' or jsonb_array_length(p_sets) = 0 or jsonb_array_length(p_sets) > 200 then$a$);
select pg_temp.patch_function('public', 'finish_online_workout', 'coalesce(v_content, btrim(p_notes)),', 'v_content,');
drop function if exists public.set_package_term(uuid, date, date, boolean, text);
drop function if exists public.package_lock_requests();
drop function if exists public.decide_package_lock(uuid, date, text, date, text);
drop function if exists fxa_private.apply_term(uuid, jsonb);
drop table if exists public.package_lock_decisions;
drop trigger if exists session_packages_term on public.session_packages;
drop function if exists fxa_private.package_term_guard();
delete from public.fxa_package_expiry_audit where new_expires_at is null;
alter table public.fxa_package_expiry_audit alter column new_expires_at set not null;
alter table public.fxa_package_expiry_audit drop column if exists no_expiry;
alter table public.session_packages drop column if exists no_expiry;
commit;
