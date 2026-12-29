-- Forgotten passwords. A client gets a six-digit code by email, or from an admin or manager. Staff get one from an admin.
-- Only the server (service role) calls these functions. A code is stored as a keyed hash, works once and closes after 5 wrong tries.
begin;
create table if not exists fxa_private.password_codes (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  code_hash text not null,
  source text not null check (source in ('email', 'staff')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  attempts integer not null default 0,
  used_at timestamptz
);
create index if not exists password_codes_profile on fxa_private.password_codes (profile_id, created_at desc);
-- People who asked and did not get an email: an admin helps them.
create table if not exists fxa_private.password_requests (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  requested_at timestamptz not null default now()
);
-- Who asked, tried, created a code or changed a password. Also the limits per network address.
create table if not exists fxa_private.password_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  event text not null check (event in ('asked', 'wrong', 'staff_code', 'reset')),
  profile_id uuid references public.profiles(id) on delete cascade,
  staff_id uuid,
  ip text
);
create index if not exists password_log_ip on fxa_private.password_log (ip, event, at desc);
revoke all on fxa_private.password_codes, fxa_private.password_requests, fxa_private.password_log from public, anon, authenticated;

-- The account that signs in with this email: an active client, or staff who still work here.
create or replace function fxa_private.account_by(p_email text, p_profile_id uuid default null)
returns table (profile_id uuid, client_id uuid, email text, full_name text, role text)
language sql stable security definer set search_path = '' as $$
  select p.id, c.id, u.email::text, coalesce(c.full_name, p.full_name), p.role::text
  from auth.users u join public.profiles p on p.id = u.id
    left join lateral (select x.id, x.full_name from public.clients x where p.role = 'client' and x.profile_id = p.id and x.status = 'active' order by x.created_at desc limit 1) c on true
  where (lower(u.email) = lower(btrim(p_email)) or p.id = p_profile_id) and p.deactivated_at is null
    and (c.id is not null or p.role in ('admin', 'manager', 'marketing_manager', 'trainer', 'nutrition_coach'))
  limit 1;
$$;
revoke all on function fxa_private.account_by(text, uuid) from public, anon, authenticated;

-- "Forgot password". Null when there is nobody to email; the caller answers the same either way.
create or replace function public.password_ask(p_email text, p_hash text, p_ip text, p_can_email boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v record;
begin
  if (select count(*) from fxa_private.password_log where ip = p_ip and event = 'asked' and at > now() - interval '1 hour') >= 20 then return null; end if;
  select * into v from fxa_private.account_by(p_email);
  insert into fxa_private.password_log (event, profile_id, ip) values ('asked', v.profile_id, p_ip);
  if v.profile_id is null then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.profile_id, 0));
  -- Asked too often: the last email is still good.
  if (select count(*) from fxa_private.password_codes where profile_id = v.profile_id and source = 'email' and created_at > now() - interval '1 hour') >= 3 then return null; end if;
  insert into fxa_private.password_requests (profile_id) values (v.profile_id) on conflict (profile_id) do update set requested_at = now();
  -- Staff do not reset by themselves: an admin gives them the code.
  if not p_can_email or v.role <> 'client' then return null; end if;
  update fxa_private.password_codes set expires_at = now() where profile_id = v.profile_id and source = 'email' and used_at is null and expires_at > now();
  insert into fxa_private.password_codes (profile_id, code_hash, source, expires_at) values (v.profile_id, p_hash, 'email', now() + interval '15 minutes');
  return jsonb_build_object('profile_id', v.profile_id, 'email', v.email, 'name', v.full_name);
end;
$$;

-- The email went out: staff do not have to help.
create or replace function public.password_emailed(p_profile_id uuid) returns void
language sql security definer set search_path = '' as $$ delete from fxa_private.password_requests where profile_id = p_profile_id; $$;

-- An admin creates a code for anyone, a manager only for clients. Valid for 24 hours.
create or replace function public.password_issue_code(p_by uuid, p_profile_id uuid, p_hash text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v record;
  v_role text := (select role from public.profiles where id = p_by and deactivated_at is null);
begin
  if coalesce(v_role, '') not in ('admin', 'manager') then raise exception 'Access denied.' using errcode = '42501'; end if;
  select * into v from fxa_private.account_by(null, p_profile_id);
  if v.profile_id is null then raise exception 'This person has no active account.' using hint = 'no_account'; end if;
  if v_role <> 'admin' and v.role <> 'client' then raise exception 'Access denied.' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.profile_id, 0));
  update fxa_private.password_codes set expires_at = now() where profile_id = v.profile_id and used_at is null and expires_at > now();
  insert into fxa_private.password_codes (profile_id, code_hash, source, expires_at) values (v.profile_id, p_hash, 'staff', now() + interval '24 hours');
  insert into fxa_private.password_log (event, profile_id, staff_id) values ('staff_code', v.profile_id, p_by);
  delete from fxa_private.password_requests where profile_id = v.profile_id;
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
  select * into v from fxa_private.account_by(p_email);
  if v.profile_id is not null then
    perform pg_advisory_xact_lock(hashtextextended('fxa-password/' || v.profile_id, 0));
    update fxa_private.password_codes set used_at = now() where id = (
      select k.id from fxa_private.password_codes k where k.profile_id = v.profile_id and k.code_hash = p_hash
        and k.used_at is null and k.expires_at > now() and k.attempts < 5 limit 1) returning id into v_code;
    if v_code is not null then return jsonb_build_object('state', 'ok', 'id', v_code, 'profile_id', v.profile_id); end if;
    update fxa_private.password_codes set attempts = attempts + 1 where profile_id = v.profile_id and used_at is null and expires_at > now();
  end if;
  insert into fxa_private.password_log (event, profile_id, ip) values ('wrong', v.profile_id, p_ip);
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
  update fxa_private.password_codes set expires_at = now() where profile_id = k.profile_id and used_at is null and expires_at > now();
  delete from fxa_private.password_requests where profile_id = k.profile_id;
  insert into fxa_private.password_log (event, profile_id) values ('reset', k.profile_id);
end;
$$;

-- Who still waits for a code. Managers only see clients.
create or replace function public.password_help_list() returns table (profile_id uuid, client_id uuid, full_name text, email text, role text, requested_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_admin boolean;
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  v_admin := public.current_user_role() = 'admin';
  return query select a.profile_id, a.client_id, a.full_name, a.email, a.role, r.requested_at
    from fxa_private.password_requests r cross join lateral fxa_private.account_by(null, r.profile_id) a
    where r.requested_at > now() - interval '7 days' and (v_admin or a.role = 'client') order by r.requested_at;
end;
$$;

revoke all on function public.password_ask(text, text, text, boolean), public.password_emailed(uuid), public.password_issue_code(uuid, uuid, text), public.password_take_code(text, text, text), public.password_finish(uuid, boolean), public.password_help_list() from public, anon, authenticated;
grant execute on function public.password_ask(text, text, text, boolean), public.password_emailed(uuid), public.password_issue_code(uuid, uuid, text), public.password_take_code(text, text, text), public.password_finish(uuid, boolean) to service_role;
grant execute on function public.password_help_list() to authenticated;

-- Old activation codes of clients who already have an account never expired and could change their password.
update public.clients set activation_code = null where profile_id is not null and activation_code is not null;
commit;
