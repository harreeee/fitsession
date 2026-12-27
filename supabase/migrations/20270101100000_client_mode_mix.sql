-- A client can train both ways: 'mix'. Needs 20261226200000; run it before the app version that uses it.
-- 'mix' belongs to the client only. Every session is still recorded as offline or online: the staff
-- choice, and without one the role default, as for a client with no setting.
begin;
alter table public.clients drop constraint if exists clients_session_mode_check;
alter table public.clients add constraint clients_session_mode_check check (session_mode in ('offline', 'online', 'mix'));
create or replace function fxa_private.set_session_mode()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.session_type, 'training') <> 'training' or new.status not in ('success', 'completed', 'no_show', 'late_cancel') then
    new.session_mode := null;
    return new;
  end if;
  new.session_mode := coalesce(
    new.session_mode,
    nullif(current_setting('fxa.session_mode', true), ''),
    (select k.session_mode from public.session_checkins k where k.id = nullif(current_setting('fxa.checkin', true), '')::uuid),
    (select nullif(c.session_mode, 'mix') from public.clients c where c.id = new.client_id),
    (select case when p.role = 'nutrition_coach' then 'online' else 'offline' end from public.profiles p where p.id = new.trainer_id),
    'offline');
  return new;
end;
$$;
commit;
