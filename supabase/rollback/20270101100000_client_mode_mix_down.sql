-- Undo of 20270101100000_client_mode_mix.sql. Put the previous app version back first.
-- Clients set to 'mix' become "not set"; recorded sessions do not change.
begin;
update public.clients set session_mode = null where session_mode = 'mix';
alter table public.clients drop constraint if exists clients_session_mode_check;
alter table public.clients add constraint clients_session_mode_check check (session_mode in ('offline', 'online'));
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
    (select c.session_mode from public.clients c where c.id = new.client_id),
    (select case when p.role = 'nutrition_coach' then 'online' else 'offline' end from public.profiles p where p.id = new.trainer_id),
    'offline');
  return new;
end;
$$;
commit;
