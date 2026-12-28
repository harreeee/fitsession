-- One QR code per client per day (Toronto). The coach scans it once; nothing is scanned back.
-- Yesterday's code and the permanent code of a client who uses the app are refused by the scanner,
-- so a saved photo is useless the next day. Clients without an app login keep their permanent code.
begin;
create table if not exists fxa_private.daily_codes (
  client_id uuid primary key references public.clients(id) on delete cascade,
  day date not null,
  token text not null unique
);
revoke all on fxa_private.daily_codes from public, anon, authenticated;

-- The client's code of today; admins and managers may open a client's code when the phone is not there.
create or replace function public.client_daily_code(p_client_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid;
  v_day date := (now() at time zone 'America/Toronto')::date;
  v_token text;
begin
  if p_client_id is null then
    v_client := fxa_private.require_client();
  else
    perform fxa_private.require_role(array['admin', 'manager']);
    v_client := p_client_id;
  end if;
  perform 1 from public.clients where id = v_client and status = 'active' and profile_id is not null;
  if not found then return null; end if;
  -- Two screens opened together get the same code.
  insert into fxa_private.daily_codes as d (client_id, day, token) values (v_client, v_day, fxa_private.new_code('FXAD1.'))
  on conflict (client_id) do update set day = excluded.day, token = excluded.token where d.day <> excluded.day;
  select token into v_token from fxa_private.daily_codes where client_id = v_client;
  return jsonb_build_object('token', v_token, 'day', v_day);
end;
$$;
-- What the camera read, turned into the client's own token for the session record.
create or replace function public.scan_client_code(p_code text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_qr text;
  v_client uuid;
  v_app boolean;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if v_code like 'FXAD1.%' then
    select c.qr_token, c.id into v_qr, v_client from fxa_private.daily_codes d join public.clients c on c.id = d.client_id
      where d.token = v_code and d.day = (now() at time zone 'America/Toronto')::date;
    if v_client is null then raise exception 'This is not today''s code. Ask the client to open the app.' using hint = 'code_old'; end if;
  else
    select c.qr_token, c.id, c.profile_id is not null into v_qr, v_client, v_app from public.clients c where c.qr_token = v_code;
    if v_client is null then raise exception 'Invalid client QR code.' using hint = 'wrong_code'; end if;
    if v_app then raise exception 'This is not today''s code. Ask the client to open the app.' using hint = 'code_old'; end if;
  end if;
  perform fxa_private.require_scan(v_client, 'training');
  return v_qr;
end;
$$;
revoke all on function public.client_daily_code(uuid), public.scan_client_code(text) from public, anon;
grant execute on function public.client_daily_code(uuid), public.scan_client_code(text) to authenticated, service_role;
commit;
