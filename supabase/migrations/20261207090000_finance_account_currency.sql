-- Per-account currency: each finance account stores and shows amounts in its own
-- currency (CAD, VND or USD). No conversion happens anywhere.
--
-- Guards:
--   * currency must be CAD, VND or USD;
--   * an account's currency cannot change once it has transactions or transfers;
--   * a transfer must move money between two accounts of the same currency;
--   * VND amounts are whole numbers;
--   * client debt payments and payable payments stay CAD-only, because purchases
--     and payables are recorded in CAD.

alter table public.finance_accounts
  drop constraint if exists finance_accounts_currency_check;

alter table public.finance_accounts
  add constraint finance_accounts_currency_check
  check (currency in ('CAD', 'VND', 'USD'));

create or replace function fxa_private.finance_account_currency_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.currency is distinct from old.currency then
    if exists (select 1 from public.business_transactions where account_id = old.id)
       or exists (
         select 1 from public.finance_transfers
         where from_account_id = old.id or to_account_id = old.id
       ) then
      raise exception 'Cannot change the currency of an account that already has transactions.';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists finance_accounts_currency_guard on public.finance_accounts;
create trigger finance_accounts_currency_guard
  before update of currency on public.finance_accounts
  for each row execute function fxa_private.finance_account_currency_guard();

create or replace function fxa_private.finance_transfer_currency_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_from text;
  v_to text;
begin
  select currency into v_from from public.finance_accounts where id = new.from_account_id;
  select currency into v_to from public.finance_accounts where id = new.to_account_id;
  if v_from is distinct from v_to then
    raise exception 'Transfers must be between accounts of the same currency (% to %).', v_from, v_to;
  end if;
  if v_from = 'VND' and new.amount <> trunc(new.amount) then
    raise exception 'VND amounts must be whole numbers.';
  end if;
  return new;
end;
$$;

drop trigger if exists finance_transfers_currency_guard on public.finance_transfers;
create trigger finance_transfers_currency_guard
  before insert or update of from_account_id, to_account_id, amount on public.finance_transfers
  for each row execute function fxa_private.finance_transfer_currency_guard();

create or replace function fxa_private.business_transaction_currency_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency text;
begin
  if new.account_id is null then
    return new;
  end if;

  select currency into v_currency from public.finance_accounts where id = new.account_id;

  if v_currency = 'VND' and new.amount <> trunc(new.amount) then
    raise exception 'VND amounts must be whole numbers.';
  end if;

  if v_currency is distinct from 'CAD'
     and (new.payable_id is not null or new.source = 'debt_payment') then
    raise exception 'Client debt and payable payments must use a CAD account.';
  end if;

  return new;
end;
$$;

drop trigger if exists business_transactions_currency_guard on public.business_transactions;
create trigger business_transactions_currency_guard
  before insert or update of account_id, amount, payable_id, source on public.business_transactions
  for each row execute function fxa_private.business_transaction_currency_guard();

-- Trigger functions only; nobody calls them directly.
revoke execute on function fxa_private.finance_account_currency_guard() from public;
revoke execute on function fxa_private.finance_transfer_currency_guard() from public;
revoke execute on function fxa_private.business_transaction_currency_guard() from public;
