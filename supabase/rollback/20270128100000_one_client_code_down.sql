-- Undo of 20270128100000_one_client_code. Codes change every day again for clients with the app; the others go back to the code on their file.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
select pg_temp.patch_function('public', 'finish_without_code', $q$on conflict (client_id) do nothing;$q$, $q$on conflict (client_id) do update set day = excluded.day, token = excluded.token where d.day <> excluded.day;$q$);
select pg_temp.patch_function('public', 'finish_without_code', $q$select coalesce((select d.token from fxa_private.daily_codes d where d.client_id = c.id), c.qr_token) into v_code;$q$, $q$v_code := c.qr_token;$q$);
drop function public.renew_client_code(uuid);
drop trigger clients_first_code on public.clients;
drop function fxa_private.first_client_code();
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
delete from fxa_private.daily_codes d using public.clients c where c.id = d.client_id and c.profile_id is null;
commit;
notify pgrst, 'reload schema';
