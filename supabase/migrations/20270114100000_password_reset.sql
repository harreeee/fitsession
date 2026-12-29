-- Clients who forgot their password: a six-digit code by email, or one that an admin or manager creates for them.
-- Only the server (service role) calls these functions. A code is stored as a keyed hash, works once and closes after 5 wrong tries.
begin;
create table if not exists fxa_private.password_codes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  profile_id uuid not null,
  code_hash text not null,
  source text not null check (source in ('email', 'staff')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz
);
create index if not exists password_codes_client on fxa_private.password_codes (client_id, created_at desc);
-- Clients who asked and did not get an email yet: staff help them.
create table if not exists fxa_private.password_requests (
  client_id uuid primary key references public.clients(id) on delete cascade,
  requested_at timestamptz not null default now()
);
-- Who asked, tried, created a code or changed a password. Also the limits per network address.
create table if not exists fxa_private.password_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  event text not null check (event in ('asked', 'wrong', 'staff_code', 'reset')),
  client_id uuid references public.clients(id) on delete cascade,
  staff_id uuid,
  ip text
);
create index if not exists password_log_ip on fxa_private.password_log (ip, event, at desc);
revoke all on fxa_private.password_codes, fxa_private.password_requests, fxa_private.password_log from public, anon, authenticated;

-- The active client account that signs in with this email. Staff accounts are never found here.
create or replace function fxa_private.client_by_login(p_email text)
returns table (client_id uuid, profile_id uuid, email text, full_name text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.profile_id, u.email::text, c.full_name
  from auth.users u join public.profiles p on p.id = u.id join public.clients c on c.profile_id = u.id
  where lower(u.email) = lower(btrim(p_email)) and p.role = 'client' and c.status = 'active'
  order by c.created_at desc limit 1;
$$;
revoke all on function fxa_private.client_by_login(text) from public, anon, authenticated;

-- "Forgot password". Null when there is nobody to email; the caller answers the same either way.
create or replace function public.password_ask(p_email text, p_hash text, p_ip text, p_can_email boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if (select count(*) from fxa_private.password_log where ip = p_ip and event = 'asked' and at > now() - interval '1 hour') >= 20 then return null; end if;
  select * into v from fxa_private.client_by_login(p_email);
  insert into fxa_private.password_log (event, client_id, ip) values ('asked', v.client_id, p_ip);
  if v.client_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.client_id, 0));
  -- Asked too often: the last email is still good.
  if (select count(*) from fxa_private.password_codes where client_id = v.client_id and source = 'email' and created_at > now() - interval '1 hour') >= 3 then return null; end if;
  insert into fxa_private.password_requests (client_id) values (v.client_id) on conflict (client_id) do update set requested_at = now();
  if not p_can_email then return null; end if;
  update fxa_private.password_codes set expires_at = now() where client_id = v.client_id and source = 'email' and used_at is null and expires_at > now();
  insert into fxa_private.password_codes (client_id, profile_id, code_hash, source, expires_at) values (v.client_id, v.profile_id, p_hash, 'email', now() + interval '15 minutes');
  return jsonb_build_object('client_id', v.client_id, 'email', v.email, 'name', v.full_name);
end;
$$;

-- The email went out: staff do not have to help.
create or replace function public.password_emailed(p_client_id uuid) returns void
language sql security definer set search_path = '' as $$ delete from fxa_private.password_requests where client_id = p_client_id; $$;

-- An admin or manager creates a code for a client, valid for 24 hours.
create or replace function public.password_staff_code(p_staff_id uuid, p_client_id uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if not exists (select 1 from public.profiles where id = p_staff_id and role in ('admin', 'manager') and deactivated_at is null) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  select c.id, c.profile_id, c.full_name, u.email::text as email into v from public.clients c
    join public.profiles p on p.id = c.profile_id join auth.users u on u.id = c.profile_id
    where c.id = p_client_id and c.status = 'active' and p.role = 'client';
  if v.id is null then raise exception 'This client has no active app account.' using hint = 'no_account'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.id, 0));
  update fxa_private.password_codes set expires_at = now() where client_id = v.id and used_at is null and expires_at > now();
  insert into fxa_private.password_codes (client_id, profile_id, code_hash, source, expires_at) values (v.id, v.profile_id, p_hash, 'staff', now() + interval '24 hours');
  insert into fxa_private.password_log (event, client_id, staff_id) values ('staff_code', v.id, p_staff_id);
  delete from fxa_private.password_requests where client_id = v.id;
  return jsonb_build_object('email', v.email, 'name', v.full_name);
end;
$$;

-- Takes the code before the password is changed, so it can never be used twice. state: ok | wrong | locked.
create or replace function public.password_take_code(p_email text, p_hash text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_code uuid;
begin
  if (select count(*) from fxa_private.password_log where ip = p_ip and event = 'wrong' and at > now() - interval '1 hour') >= 20 then return jsonb_build_object('state', 'locked'); end if;
  select * into v from fxa_private.client_by_login(p_email);
  if v.client_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.client_id, 0));
    update fxa_private.password_codes set used_at = now() where id = (
      select k.id from fxa_private.password_codes k where k.client_id = v.client_id and k.profile_id = v.profile_id and k.code_hash = p_hash
        and k.used_at is null and k.expires_at > now() and k.attempts < 5 limit 1) returning id into v_code;
    if v_code is not null then return jsonb_build_object('state', 'ok', 'id', v_code, 'profile_id', v.profile_id); end if;
    update fxa_private.password_codes set attempts = attempts + 1 where client_id = v.client_id and used_at is null and expires_at > now();
  end if;
  insert into fxa_private.password_log (event, client_id, ip) values ('wrong', v.client_id, p_ip);
  return jsonb_build_object('state', 'wrong');
end;
$$;

-- After the change: signed out everywhere, other codes closed. When the change was refused, the code can be used again.
create or replace function public.password_finish(p_code_id uuid, p_changed boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare k fxa_private.password_codes%rowtype;
begin
  select * into k from fxa_private.password_codes where id = p_code_id and used_at > now() - interval '5 minutes';
  if k.id is null then return; end if;
  if not p_changed then update fxa_private.password_codes set used_at = null where id = k.id; return; end if;
  delete from auth.sessions where user_id = k.profile_id;
  update fxa_private.password_codes set expires_at = now() where client_id = k.client_id and used_at is null and expires_at > now();
  delete from fxa_private.password_requests where client_id = k.client_id;
  insert into fxa_private.password_log (event, client_id) values ('reset', k.client_id);
end;
$$;

-- For admins and managers: who still needs help.
create or replace function public.password_help_list() returns table (client_id uuid, full_name text, email text, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query select c.id, c.full_name, u.email::text, r.requested_at
    from fxa_private.password_requests r join public.clients c on c.id = r.client_id join auth.users u on u.id = c.profile_id
    where c.status = 'active' and r.requested_at > now() - interval '7 days' order by r.requested_at;
end;
$$;

revoke all on function public.password_ask(text, text, text, boolean), public.password_emailed(uuid), public.password_staff_code(uuid, uuid, text), public.password_take_code(text, text, text), public.password_finish(uuid, boolean), public.password_help_list() from public, anon, authenticated;
grant execute on function public.password_ask(text, text, text, boolean), public.password_emailed(uuid), public.password_staff_code(uuid, uuid, text), public.password_take_code(text, text, text), public.password_finish(uuid, boolean) to service_role;
grant execute on function public.password_help_list() to authenticated;

-- Old activation codes of clients who already have an account never expired and could change their password.
update public.clients set activation_code = null where profile_id is not null and activation_code is not null;
commit;
