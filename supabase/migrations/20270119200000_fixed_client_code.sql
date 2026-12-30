-- An admin can give a client a QR code that does not change every day. Everyone else keeps the daily code.
-- It is a code of its own, not the internal one: it can be replaced at once when it gets into the wrong hands,
-- and it stops working when the admin turns it off or the client is paused.
begin;
create table if not exists fxa_private.fixed_codes (
  client_id uuid primary key references public.clients(id) on delete cascade,
  token text not null unique,
  set_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
revoke all on fxa_private.fixed_codes from public, anon, authenticated;

create or replace function public.set_client_fixed_code(p_client_id uuid, p_on boolean, p_renew boolean default false) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin']);
begin
  if not exists (select 1 from public.clients where id = p_client_id) then raise exception 'Client not found.'; end if;
  if not coalesce(p_on, false) then
    delete from fxa_private.fixed_codes where client_id = p_client_id;
    return false;
  end if;
  if p_renew then delete from fxa_private.fixed_codes where client_id = p_client_id; end if;
  insert into fxa_private.fixed_codes (client_id, token, set_by) values (p_client_id, fxa_private.new_code('FXAF1.'), v_uid) on conflict (client_id) do nothing;
  return true;
end $$;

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
  select token into v_token from fxa_private.fixed_codes where client_id = v_client;
  if v_token is not null then return jsonb_build_object('token', v_token, 'day', v_day, 'fixed', true); end if;
  -- Two screens opened together get the same code.
  insert into fxa_private.daily_codes as d (client_id, day, token) values (v_client, v_day, fxa_private.new_code('FXAD1.'))
  on conflict (client_id) do update set day = excluded.day, token = excluded.token where d.day <> excluded.day;
  select token into v_token from fxa_private.daily_codes where client_id = v_client;
  return jsonb_build_object('token', v_token, 'day', v_day, 'fixed', false);
end;
$$;

create or replace function public.scan_client_code(p_code text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_code text := btrim(coalesce(p_code, ''));
  v_qr text;
  v_client uuid;
  v_app boolean;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if v_code like 'FXAF1.%' then
    select c.qr_token, c.id into v_qr, v_client from fxa_private.fixed_codes f join public.clients c on c.id = f.client_id where f.token = v_code and c.status = 'active';
    if v_client is null then raise exception 'This is not today''s code. Ask the client to open the app.' using hint = 'code_old'; end if;
  elsif v_code like 'FXAD1.%' then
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
revoke all on function public.set_client_fixed_code(uuid, boolean, boolean) from public, anon;
grant execute on function public.set_client_fixed_code(uuid, boolean, boolean) to authenticated, service_role;
commit;
notify pgrst, 'reload schema';
