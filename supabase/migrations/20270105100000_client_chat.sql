-- One group chat per client: the client, their nutrition coach, and admins. The client's PT takes
-- part only after choosing to. Meal photos the client logs appear in the chat by themselves and can
-- be replied to; progress ("transform") photos are sent in the chat.
-- Tables have no direct access: everything goes through the functions below.
begin;
create table if not exists public.chat_messages (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  sender_id uuid references public.profiles(id) on delete set null,
  sender_role text not null,
  body text check (char_length(body) between 1 and 4000),
  photo_path text,
  photo_kind text check (photo_kind in ('transform', 'other')),
  reply_to uuid references public.chat_messages(id) on delete set null,
  reply_meal uuid references public.meals(id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  check ((photo_path is null) = (photo_kind is null)),
  check (deleted_at is not null or body is not null or photo_path is not null),
  check (reply_to is null or reply_meal is null)
);
create index if not exists chat_messages_client_idx on public.chat_messages (client_id, created_at desc);
create table if not exists public.chat_joined (
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  joined_at timestamptz not null default now(),
  primary key (client_id, staff_id)
);
create table if not exists public.chat_reads (
  client_id uuid not null references public.clients(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (client_id, user_id)
);
alter table public.chat_messages enable row level security;
alter table public.chat_joined enable row level security;
alter table public.chat_reads enable row level security;
revoke all on public.chat_messages, public.chat_joined, public.chat_reads from public, anon, authenticated;
grant all on public.chat_messages, public.chat_joined, public.chat_reads to service_role;

-- Clients whose chat this person may open now. Losing the client closes the chat at once.
create or replace function fxa_private.chat_client_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select c.id from public.clients c join public.profiles me on me.id = auth.uid()
  where (me.role = 'client' and c.profile_id = me.id and c.status is distinct from 'inactive')
     or me.role = 'admin'
     or (me.role = 'nutrition_coach' and c.assigned_nutrition_coach_id = me.id)
     or (me.role in ('trainer', 'nutrition_coach') and c.assigned_trainer_id = me.id
         and exists (select 1 from public.chat_joined j where j.client_id = c.id and j.staff_id = me.id));
$$;
create or replace function fxa_private.require_chat(p_client_id uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_client_id is null or not exists (select 1 from fxa_private.chat_client_ids() x where x = p_client_id) then
    raise exception 'CHAT_CLOSED' using errcode = '42501';
  end if;
  return auth.uid();
end;
$$;
-- Coaches taking part, not counting admins.
create or replace function fxa_private.chat_coaches(p_client_id uuid) returns table (id uuid, full_name text, part text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.full_name, 'coach' from public.clients c join public.profiles p on p.id = c.assigned_nutrition_coach_id
    where c.id = p_client_id and p.role = 'nutrition_coach'
  union
  select p.id, p.full_name, 'pt' from public.clients c join public.profiles p on p.id = c.assigned_trainer_id
    join public.chat_joined j on j.client_id = c.id and j.staff_id = p.id
    where c.id = p_client_id and p.role in ('trainer', 'nutrition_coach') and p.id is distinct from c.assigned_nutrition_coach_id;
$$;
revoke all on function fxa_private.chat_client_ids(), fxa_private.require_chat(uuid), fxa_private.chat_coaches(uuid) from public, anon, authenticated;

-- Photos: <client>/<sender>/<file>. A path that is not two ids and a file is never readable.
create or replace function public.chat_photo_allowed(p_path text, p_own boolean default false) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_path is null or p_path !~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$' then return false; end if;
  if p_own and split_part(p_path, '/', 2) <> coalesce(auth.uid()::text, '') then return false; end if;
  return split_part(p_path, '/', 1)::uuid in (select fxa_private.chat_client_ids());
exception when invalid_text_representation then return false;
end;
$$;

create or replace function public.chat_send(p_id uuid, p_client_id uuid, p_body text, p_photo_path text default null, p_photo_kind text default null, p_reply_to uuid default null, p_reply_meal uuid default null)
returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_chat(p_client_id);
  v_role text := (select role from public.profiles where id = v_uid);
  v_at timestamptz;
begin
  -- The same message sent twice (weak signal) is stored once.
  select created_at into v_at from public.chat_messages where id = p_id and sender_id = v_uid and client_id = p_client_id;
  if v_at is not null then return v_at; end if;
  if exists (select 1 from public.clients c where c.id = p_client_id and c.status = 'inactive') then raise exception 'CHAT_PAUSED' using errcode = 'P0001'; end if;
  if v_role = 'client' and not exists (select 1 from fxa_private.chat_coaches(p_client_id)) then raise exception 'CHAT_NO_COACH' using errcode = 'P0001'; end if;
  if p_photo_path is not null and (not public.chat_photo_allowed(p_photo_path, true) or split_part(p_photo_path, '/', 1) <> p_client_id::text) then raise exception 'Invalid photo.'; end if;
  if p_reply_to is not null and not exists (select 1 from public.chat_messages m where m.id = p_reply_to and m.client_id = p_client_id) then raise exception 'The message you reply to was not found.'; end if;
  if p_reply_meal is not null and not exists (select 1 from public.meals m where m.id = p_reply_meal and m.client_id = p_client_id) then raise exception 'The meal you reply to was not found.'; end if;
  if (select count(*) from public.chat_messages m where m.sender_id = v_uid and m.created_at > now() - interval '1 minute') >= 40 then raise exception 'CHAT_SLOW_DOWN' using errcode = 'P0001'; end if;
  insert into public.chat_messages (id, client_id, sender_id, sender_role, body, photo_path, photo_kind, reply_to, reply_meal)
  values (p_id, p_client_id, v_uid, v_role, nullif(btrim(coalesce(p_body, '')), ''), p_photo_path, p_photo_kind, p_reply_to, p_reply_meal)
  returning created_at into v_at;
  insert into public.chat_reads values (p_client_id, v_uid, v_at) on conflict (client_id, user_id) do update set read_at = greatest(public.chat_reads.read_at, excluded.read_at);
  return v_at;
end;
$$;

-- Only the sender removes a message. Returns the photo to delete from storage, if any.
create or replace function public.chat_delete(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare m public.chat_messages%rowtype;
begin
  select * into m from public.chat_messages where id = p_id and sender_id = auth.uid() and deleted_at is null for update;
  if m.id is null then raise exception 'Message not found.'; end if;
  perform fxa_private.require_chat(m.client_id);
  update public.chat_messages set body = null, photo_path = null, photo_kind = null, deleted_at = now() where id = p_id;
  return m.photo_path;
end;
$$;

-- Messages and logged meal photos, newest first. p_kind: null = everything, 'meal' or 'transform' = those photos only.
create or replace function public.chat_thread(p_client_id uuid, p_before timestamptz default null, p_kind text default null)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_chat(p_client_id);
begin
  return jsonb_build_object(
    'client', (select jsonb_build_object('id', c.id, 'name', c.full_name, 'paused', c.status = 'inactive') from public.clients c where c.id = p_client_id),
    'coaches', (select coalesce(jsonb_agg(to_jsonb(x)), '[]') from fxa_private.chat_coaches(p_client_id) x),
    'items', (select coalesce(jsonb_agg(to_jsonb(i) order by i.at desc), '[]') from (
      select * from (
        select m.id, 'message' as type, m.created_at as at, m.sender_id, m.sender_role, p.full_name as sender_name, m.sender_id = v_uid as mine,
          m.body, m.photo_path, m.photo_kind, null::text as meal_type, m.deleted_at is not null as deleted,
          case when m.reply_to is not null then (select jsonb_build_object('type', 'message', 'id', r.id, 'name', rp.full_name, 'body', left(r.body, 200), 'photo_path', r.photo_path, 'photo_kind', r.photo_kind, 'deleted', r.deleted_at is not null)
              from public.chat_messages r left join public.profiles rp on rp.id = r.sender_id where r.id = m.reply_to)
            when m.reply_meal is not null then (select jsonb_build_object('type', 'meal', 'id', r.id, 'meal_type', r.meal_type, 'body', left(r.notes, 200), 'photo_path', r.photo_path, 'at', r.eaten_at)
              from public.meals r where r.id = m.reply_meal) end as reply
        from public.chat_messages m left join public.profiles p on p.id = m.sender_id
        where m.client_id = p_client_id and (p_kind is null or (p_kind = 'transform' and m.photo_kind = 'transform'))
        union all
        select r.id, 'meal', r.created_at, c.profile_id, 'client', c.full_name, c.profile_id = v_uid,
          r.notes, r.photo_path, null, r.meal_type, false, null::jsonb
        from public.meals r join public.clients c on c.id = r.client_id
        where r.client_id = p_client_id and r.photo_path is not null and (p_kind is null or p_kind = 'meal')
      ) u where p_before is null or u.at < p_before
      order by u.at desc limit 50) i));
end;
$$;

create or replace function public.chat_mark_read(p_client_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_chat(p_client_id);
begin
  insert into public.chat_reads values (p_client_id, v_uid, clock_timestamp()) on conflict (client_id, user_id) do update set read_at = excluded.read_at;
end;
$$;

-- Unread messages from others. Admins see every chat but are not notified of all of them.
create or replace function public.chat_unread() returns integer
language sql stable security definer set search_path = '' as $$
  select count(*)::integer from public.chat_messages m
  left join public.chat_reads r on r.client_id = m.client_id and r.user_id = auth.uid()
  where m.client_id in (select fxa_private.chat_client_ids()) and m.sender_id is distinct from auth.uid() and m.deleted_at is null
    and (r.read_at is null or m.created_at > r.read_at)
    and ((select role from public.profiles where id = auth.uid()) <> 'admin' or not exists (select 1 from fxa_private.chat_coaches(m.client_id)));
$$;

-- Staff list: open chats, latest first, and for a PT also their clients whose chat they have not joined.
create or replace function public.chat_inbox()
returns table (client_id uuid, full_name text, joined boolean, last_at timestamptz, last_body text, last_photo text, last_mine boolean, unread integer)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  return query
    select c.id, c.full_name, c.id in (select fxa_private.chat_client_ids()), l.created_at, left(l.body, 120), l.photo_kind, l.sender_id = v_uid,
      (select count(*)::integer from public.chat_messages m left join public.chat_reads r on r.client_id = c.id and r.user_id = v_uid
        where m.client_id = c.id and m.sender_id is distinct from v_uid and m.deleted_at is null and (r.read_at is null or m.created_at > r.read_at))
    from public.clients c
    left join lateral (select * from public.chat_messages m where m.client_id = c.id and m.deleted_at is null
      and c.id in (select fxa_private.chat_client_ids()) order by m.created_at desc limit 1) l on true
    where coalesce(c.status, 'active') <> 'inactive' and c.profile_id is not null
      and (c.id in (select fxa_private.chat_client_ids()) or c.assigned_trainer_id = v_uid)
    order by l.created_at desc nulls last, c.full_name;
end;
$$;

-- A PT joins or leaves the chat of their own client.
create or replace function public.chat_set_joined(p_client_id uuid, p_joined boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['trainer', 'nutrition_coach']);
begin
  if p_joined then
    if not exists (select 1 from public.clients c where c.id = p_client_id and c.assigned_trainer_id = v_uid) then raise exception 'Only the client''s own PT may join.' using errcode = '42501'; end if;
    insert into public.chat_joined (client_id, staff_id) values (p_client_id, v_uid) on conflict do nothing;
  else
    delete from public.chat_joined where client_id = p_client_id and staff_id = v_uid;
  end if;
end;
$$;
do $do$
declare f text;
begin
  foreach f in array array['chat_photo_allowed(text, boolean)', 'chat_send(uuid, uuid, text, text, text, uuid, uuid)', 'chat_delete(uuid)', 'chat_thread(uuid, timestamptz, text)', 'chat_mark_read(uuid)', 'chat_unread()', 'chat_inbox()', 'chat_set_joined(uuid, boolean)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('chat-photos', 'chat-photos', false, 5242880, array['image/jpeg']) on conflict (id) do nothing;
  execute $p$drop policy if exists "Chat members read chat photos" on storage.objects$p$;
  execute $p$create policy "Chat members read chat photos" on storage.objects for select to authenticated using (bucket_id = 'chat-photos' and public.chat_photo_allowed(name))$p$;
  execute $p$drop policy if exists "Chat members send chat photos" on storage.objects$p$;
  execute $p$create policy "Chat members send chat photos" on storage.objects for insert to authenticated with check (bucket_id = 'chat-photos' and public.chat_photo_allowed(name, true))$p$;
  execute $p$drop policy if exists "Senders delete chat photos" on storage.objects$p$;
  execute $p$create policy "Senders delete chat photos" on storage.objects for delete to authenticated using (bucket_id = 'chat-photos' and public.chat_photo_allowed(name, true))$p$;
end
$do$;
commit;
