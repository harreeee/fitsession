-- Undo of 20270125100000_absence_requests. Coaches record a no-show directly again. Approved ones stay in session_history;
-- open requests are lost: decide them, or export absence_requests, first.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('fxa_private', 'require_checkin', $q$  elsif new.status in ('no_show', 'late_cancel') and public.current_user_role() in ('trainer', 'nutrition_coach') then
    raise exception 'An admin approves a no-show or late cancel first. Send a request. No session was deducted.' using hint = 'needs_approval';
$q$, $q$  elsif new.status in ('no_show', 'late_cancel') and public.current_user_role() in ('trainer', 'nutrition_coach')
    and fxa_private.feature_on('dual_qr', new.client_id) and not public.fxa_can_conduct_session(new.client_id)
    and not (new.session_mode = 'online' and fxa_private.online_allowed(new.client_id)) then
    raise exception 'Only the assigned or covering coach can record this. No session was deducted.' using hint = 'not_assigned';
$q$);
drop function public.absence_requests_to_review(), public.my_absence_requests(), public.cancel_absence_request(uuid), public.request_absence(uuid, uuid, text, text, timestamptz), public.decide_absence(uuid, boolean, text);
drop table public.absence_requests;
commit;
notify pgrst, 'reload schema';
