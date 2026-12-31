-- Each client has one QR code, and it stays the same. The code a client has now is the one they keep.
-- fxa_private.daily_codes keeps its name; its day is now the day the code was made.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text) returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_from) = 0 then raise exception 'Unexpected text in %. Nothing was changed.', p_name; end if;
  execute replace(v_def, p_from, p_to);
end;
$$;
-- Clients without an app login use the code on their file. It becomes their one code, also after they get the app.
insert into fxa_private.daily_codes (client_id, day, token)
  select c.id, (now() at time zone 'America/Toronto')::date, c.qr_token from public.clients c where c.profile_id is null and nullif(btrim(c.qr_token), '') is not null
  on conflict do nothing;
create function fxa_private.first_client_code() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.profile_id is null and nullif(btrim(new.qr_token), '') is not null then
    insert into fxa_private.daily_codes (client_id, day, token) values (new.id, (now() at time zone 'America/Toronto')::date, new.qr_token) on conflict do nothing;
  end if;
  return null;
end;
$$;
revoke all on function fxa_private.first_client_code() from public, anon, authenticated;
create trigger clients_first_code after insert on public.clients for each row execute function fxa_private.first_client_code();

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
  perform 1 from public.clients where id = v_client and status = 'active';
  if not found then return null; end if;
  -- Two screens opened together get the same code.
  insert into fxa_private.daily_codes as d (client_id, day, token) values (v_client, v_day, fxa_private.new_code('FXAD1.'))
  on conflict (client_id) do nothing;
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
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  select c.qr_token, c.id into v_qr, v_client from fxa_private.daily_codes d join public.clients c on c.id = d.client_id where d.token = v_code;
  if v_client is null then
    -- A code this client had before, or one an admin replaced.
    if v_code like 'FXAD1.%' or exists (select 1 from public.clients c where c.qr_token = v_code) then
      raise exception 'This code was replaced. Ask the client to open the app.' using hint = 'code_old';
    end if;
    raise exception 'Invalid client QR code.' using hint = 'wrong_code';
  end if;
  perform fxa_private.require_scan(v_client, 'training');
  return v_qr;
end;
$$;

-- Lost, or in the wrong hands: a new code, and the old one stops working at once.
create function public.renew_client_code(p_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin']);
  perform 1 from public.clients where id = p_client_id;
  if not found then raise exception 'Client not found.'; end if;
  insert into fxa_private.daily_codes as d (client_id, day, token) values (p_client_id, (now() at time zone 'America/Toronto')::date, fxa_private.new_code('FXAD1.'))
    on conflict (client_id) do update set day = excluded.day, token = excluded.token;
end;
$$;
revoke all on function public.renew_client_code(uuid) from public, anon;
grant execute on function public.renew_client_code(uuid) to authenticated;

select pg_temp.patch_function('public', 'finish_without_code', $q$v_code := c.qr_token;$q$, $q$select coalesce((select d.token from fxa_private.daily_codes d where d.client_id = c.id), c.qr_token) into v_code;$q$);
select pg_temp.patch_function('public', 'finish_without_code', $q$on conflict (client_id) do update set day = excluded.day, token = excluded.token where d.day <> excluded.day;$q$, $q$on conflict (client_id) do nothing;$q$);
commit;
notify pgrst, 'reload schema';
