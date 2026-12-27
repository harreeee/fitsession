-- An online session needs no scan back: the client is not in the room to scan. Studio sessions keep
-- the two-way check-in. To stop "online" from being a way around it, only the client's own (or
-- covering) coach or an admin may do this, and never for a client whom management set to offline.
begin;
create or replace function fxa_private.online_allowed(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.fxa_can_conduct_session(p_client_id)
    and exists (select 1 from public.clients c where c.id = p_client_id and c.session_mode is distinct from 'offline');
$$;
revoke all on function fxa_private.online_allowed(uuid) from public, anon, authenticated;

create or replace function public.online_session_allowed(p_client_id uuid) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  return fxa_private.online_allowed(p_client_id);
end;
$$;
-- Clients the caller may record online by name.
create or replace function public.my_online_clients() returns table (id uuid, full_name text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  return query select c.id, c.full_name from public.clients c where c.status = 'active' and fxa_private.online_allowed(c.id) order by c.full_name;
end;
$$;
revoke all on function public.online_session_allowed(uuid), public.my_online_clients() from public, anon;
grant execute on function public.online_session_allowed(uuid), public.my_online_clients() to authenticated, service_role;

create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_to) > 0 then return;
  elsif strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  else raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('fxa_private', 'require_checkin', $a$    elsif fxa_private.feature_on('dual_qr', new.client_id) then
      raise$a$, $b$    elsif new.session_mode = 'online' and fxa_private.online_allowed(new.client_id) then
      return null;
    elsif fxa_private.feature_on('dual_qr', new.client_id) then
      raise$b$);
commit;
