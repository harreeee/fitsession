-- Undo of 20270102100000_change_account_currency.sql. Accounts already changed stay as they are.
begin;
drop function if exists public.change_finance_account_currency(uuid, text, numeric, numeric);
commit;
