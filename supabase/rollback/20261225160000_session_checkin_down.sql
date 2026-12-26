-- Undo of 20261225160000_session_checkin.sql.
-- First choice is not this file: set every mode to 'off' on /admin/check-in. The old way is back
-- at once and the check-in history stays.
-- This file only removes the gate and the functions. Tables stay, so no history is lost, and no
-- session or balance is touched.
begin;
drop trigger if exists session_history_require_checkin on public.session_history;
drop function if exists fxa_private.require_checkin();
drop function if exists public.issue_client_code(), public.client_checkin(text), public.start_checkin(text, uuid), public.show_checkin_code(uuid), public.cancel_checkin(uuid),
  public.confirm_checkin(text), public.save_checkin_draft(uuid, text, text, text), public.finalize_checkin(uuid, text, text, text, text), public.checkin_required(uuid), public.my_checkin_clients(),
  public.resolve_client_code(text), public.open_checkin_exception(uuid, uuid, text, boolean), public.my_session_notices(integer), public.mark_session_notices_seen(timestamptz);
drop function if exists fxa_private.checkin_json(uuid, text);
update public.app_policies set mode = 'off';
commit;
