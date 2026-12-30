-- A code printed on the studio wall. A signed-in client scans it and sends a review, a report, a complaint or a compliment.
-- Only admins read what was sent: it can be about a coach or a manager.
begin;
create table public.studio_codes (
  token text primary key default replace(gen_random_uuid()::text, '-', ''),
  is_active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index studio_codes_one_active on public.studio_codes (is_active) where is_active;
create table public.studio_feedback (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  kind text not null check (kind in ('review', 'report', 'complaint', 'compliment')),
  rating smallint check (rating between 1 and 5),
  message text check (char_length(message) <= 2000),
  status text not null default 'new' check (status in ('new', 'handled')),
  admin_note text check (char_length(admin_note) <= 1000),
  handled_by uuid references public.profiles(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  check ((kind = 'review') = (rating is not null)),
  check (kind = 'review' or message is not null)
);
create index studio_feedback_newest on public.studio_feedback (created_at desc);
create index studio_feedback_client on public.studio_feedback (client_id, created_at desc);
alter table public.studio_codes enable row level security;
alter table public.studio_feedback enable row level security;
revoke all on public.studio_codes, public.studio_feedback from public, anon, authenticated;
grant select on public.studio_codes, public.studio_feedback to authenticated;
create policy studio_codes_admin on public.studio_codes for select to authenticated using (public.current_user_role() = 'admin');
create policy studio_feedback_admin on public.studio_feedback for select to authenticated using (public.current_user_role() = 'admin');

-- A new code; the one printed before stops working.
create function public.new_studio_code() returns text
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin']); v_token text;
begin
  perform pg_advisory_xact_lock(hashtextextended('studio_code', 0));
  update public.studio_codes set is_active = false where is_active;
  insert into public.studio_codes (created_by) values (v_uid) returning token into v_token;
  return v_token;
end;
$$;

create function public.studio_code_works(p_code text) returns boolean
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_client();
  return exists (select 1 from public.studio_codes where token = p_code and is_active);
end;
$$;

create function public.send_studio_feedback(p_id uuid, p_code text, p_kind text, p_rating integer, p_message text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_client uuid := fxa_private.require_client();
  v_message text := nullif(btrim(p_message), '');
begin
  if p_id is null then raise exception 'Request key required.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_client::text || 'studio_feedback', 0));
  -- Sent twice by a second tap or a retry: once is enough.
  if exists (select 1 from public.studio_feedback where id = p_id and client_id = v_client) then return; end if;
  if not exists (select 1 from public.studio_codes where token = p_code and is_active) then raise exception 'CODE_OLD'; end if;
  if p_kind is null or p_kind not in ('review', 'report', 'complaint', 'compliment') then raise exception 'KIND_INVALID'; end if;
  if p_kind = 'review' and (p_rating is null or p_rating not between 1 and 5) then raise exception 'RATING_NEEDED'; end if;
  if p_kind <> 'review' and v_message is null then raise exception 'MESSAGE_NEEDED'; end if;
  if char_length(v_message) > 2000 then raise exception 'MESSAGE_LONG'; end if;
  if (select count(*) from public.studio_feedback where client_id = v_client and created_at > now() - interval '1 day') >= 10 then raise exception 'TOO_MANY'; end if;
  insert into public.studio_feedback (id, client_id, kind, rating, message)
    values (p_id, v_client, p_kind, case when p_kind = 'review' then p_rating end, v_message);
end;
$$;

create function public.handle_studio_feedback(p_id uuid, p_handled boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin']);
begin
  update public.studio_feedback set status = case when p_handled then 'handled' else 'new' end,
    admin_note = coalesce(nullif(btrim(p_note), ''), admin_note),
    handled_by = case when p_handled then v_uid end, handled_at = case when p_handled then now() end where id = p_id;
  if not found then raise exception 'Not found.'; end if;
end;
$$;
revoke all on function public.new_studio_code(), public.studio_code_works(text), public.send_studio_feedback(uuid, text, text, integer, text), public.handle_studio_feedback(uuid, boolean, text) from public, anon;
grant execute on function public.new_studio_code(), public.studio_code_works(text), public.send_studio_feedback(uuid, text, text, integer, text), public.handle_studio_feedback(uuid, boolean, text) to authenticated;
commit;
notify pgrst, 'reload schema';
