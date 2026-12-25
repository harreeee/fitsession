-- Rollback of 20261225140000_document_center.sql.
-- Documents and the record of who received them are deleted: export them first.
-- The storage bucket and its files are kept, private and unreachable, for an admin to remove.
do $do$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  execute $p$drop policy if exists "Staff upload documents" on storage.objects$p$;
  execute $p$drop policy if exists "Readers open documents" on storage.objects$p$;
  execute $p$drop policy if exists "Staff remove unused documents" on storage.objects$p$;
end
$do$;
drop function if exists public.mark_document_opened(uuid);
drop function if exists public.send_document(uuid, uuid[], text);
drop table if exists public.documents, public.document_shares;
drop function if exists fxa_private.document_guard();
