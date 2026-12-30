-- The wall code opens a public page: no app, no sign-in, and nothing about who sent it is kept unless they write it themselves.
begin;
do $$ begin
  if exists (select 1 from public.studio_feedback) then raise exception 'Feedback with a client name exists. Decide what to do with it first; nothing was changed.'; end if;
end $$;
drop function public.studio_code_works(text);
drop function public.send_studio_feedback(uuid, text, text, integer, text);
alter table public.studio_feedback drop column client_id;
alter table public.studio_feedback add column contact text check (char_length(contact) <= 200);
comment on column public.studio_feedback.contact is 'Only what the sender chose to write. Null: anonymous.';

create function public.send_studio_feedback(p_id uuid, p_code text, p_kind text, p_rating integer, p_message text, p_contact text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_message text := nullif(btrim(p_message), '');
  v_contact text := nullif(btrim(p_contact), '');
begin
  if p_id is null then raise exception 'Request key required.'; end if;
  if not exists (select 1 from public.studio_codes where token = p_code and is_active) then raise exception 'CODE_OLD'; end if;
  perform pg_advisory_xact_lock(hashtextextended('studio_feedback', 0));
  -- Sent twice by a second tap or a retry: once is enough.
  if exists (select 1 from public.studio_feedback where id = p_id) then return; end if;
  if p_kind is null or p_kind not in ('review', 'report', 'complaint', 'compliment') then raise exception 'KIND_INVALID'; end if;
  if p_kind = 'review' and (p_rating is null or p_rating not between 1 and 5) then raise exception 'RATING_NEEDED'; end if;
  if p_kind <> 'review' and v_message is null then raise exception 'MESSAGE_NEEDED'; end if;
  if char_length(v_message) > 2000 or char_length(v_contact) > 200 then raise exception 'MESSAGE_LONG'; end if;
  -- Senders are not told apart, so the limit is for the whole studio.
  if (select count(*) from public.studio_feedback where created_at > now() - interval '1 hour') >= 40 then raise exception 'TOO_MANY'; end if;
  insert into public.studio_feedback (id, kind, rating, message, contact)
    values (p_id, p_kind, case when p_kind = 'review' then p_rating end, v_message, v_contact);
end;
$$;
revoke all on function public.send_studio_feedback(uuid, text, text, integer, text, text) from public, authenticated;
-- Sent without a login, also by someone who is signed in to the app on the same phone.
grant execute on function public.send_studio_feedback(uuid, text, text, integer, text, text) to anon;
commit;
notify pgrst, 'reload schema';
