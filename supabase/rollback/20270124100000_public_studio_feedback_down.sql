-- Undo of 20270124100000_public_studio_feedback. Anonymous messages cannot be given a client again: export and empty studio_feedback first.
begin;
do $$ begin
  if exists (select 1 from public.studio_feedback) then raise exception 'studio_feedback is not empty. Nothing was changed.'; end if;
end $$;
drop function public.send_studio_feedback(uuid, text, text, integer, text, text);
alter table public.studio_feedback drop column contact;
alter table public.studio_feedback add column client_id uuid not null references public.clients(id) on delete cascade;
create index studio_feedback_client on public.studio_feedback (client_id, created_at desc);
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

revoke all on function public.studio_code_works(text), public.send_studio_feedback(uuid, text, text, integer, text) from public, anon;
grant execute on function public.studio_code_works(text), public.send_studio_feedback(uuid, text, text, integer, text) to authenticated;
commit;
notify pgrst, 'reload schema';
