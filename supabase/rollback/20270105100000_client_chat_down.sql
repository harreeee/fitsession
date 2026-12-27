-- Undo of 20270105100000_client_chat.sql. Deletes every chat message: export them first.
-- The private "chat-photos" bucket and its files stay, unreadable, for the owner to remove.
begin;
do $do$
begin
  if to_regclass('storage.objects') is not null then
    execute 'drop policy if exists "Chat members read chat photos" on storage.objects';
    execute 'drop policy if exists "Chat members send chat photos" on storage.objects';
    execute 'drop policy if exists "Senders delete chat photos" on storage.objects';
  end if;
end
$do$;
drop function if exists public.chat_set_joined(uuid, boolean);
drop function if exists public.chat_inbox();
drop function if exists public.chat_unread();
drop function if exists public.chat_mark_read(uuid);
drop function if exists public.chat_thread(uuid, timestamptz, text);
drop function if exists public.chat_delete(uuid);
drop function if exists public.chat_send(uuid, uuid, text, text, text, uuid, uuid);
drop function if exists public.chat_photo_allowed(text, boolean);
drop function if exists fxa_private.chat_coaches(uuid);
drop function if exists fxa_private.require_chat(uuid);
drop function if exists fxa_private.chat_client_ids();
drop table if exists public.chat_reads, public.chat_joined, public.chat_messages;
commit;
