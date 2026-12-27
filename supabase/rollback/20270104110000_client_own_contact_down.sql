-- Undo of 20270104110000_client_own_contact.sql. Contact details already changed stay.
begin;
drop function if exists public.set_own_contact(text, text);
commit;
