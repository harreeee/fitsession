-- Undo of 20270103100000_client_cards.sql. Screens then show names without email or photo.
begin;
drop function if exists public.fxa_client_cards(uuid[]);
commit;
