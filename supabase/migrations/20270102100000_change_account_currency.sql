-- Change the currency of an existing finance account (CAD, VND, USD). Needs 20261207090000.
--
-- Nothing recorded is converted or relabelled. An account without transactions just changes. An
-- account with history is closed at zero by a cash adjustment (not income or expense) and renamed
-- "<name> · <old currency>"; a new account takes over its name, with the balance the admin entered.
begin;
create or replace function public.change_finance_account_currency(p_account_id uuid, p_currency text, p_new_balance numeric, p_expected_balance numeric)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := public.fxa_require_admin();
  a public.finance_accounts%rowtype;
  v_balance numeric;
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_id uuid;
begin
  if p_currency is null or p_currency not in ('CAD', 'VND', 'USD') then raise exception 'Choose CAD, VND or USD.'; end if;
  if p_new_balance is null or p_new_balance <> round(p_new_balance, case when p_currency = 'VND' then 0 else 2 end) then
    raise exception 'Enter the balance in the new currency. VND has no decimals.';
  end if;
  -- One change at a time, so two admins cannot take away the last CAD account together.
  perform pg_advisory_xact_lock(hashtextextended('fxa-account-currency', 0));
  select * into a from public.finance_accounts where id = p_account_id for update;
  if a.id is null or not a.is_active then raise exception 'Account not found or no longer in use.'; end if;
  if a.currency = p_currency then raise exception 'The account already uses %.', p_currency; end if;
  if p_new_balance < 0 and not a.allow_negative then raise exception 'This account cannot have a negative balance.'; end if;
  if a.currency = 'CAD' and not exists (select 1 from public.finance_accounts x where x.id <> a.id and x.is_active and x.currency = 'CAD') then
    raise exception 'Keep at least one CAD account: client payments need it.';
  end if;
  v_balance := public.get_finance_account_balance(a.id);
  -- Someone recorded money after this screen was opened.
  if v_balance is distinct from p_expected_balance then raise exception 'BALANCE_CHANGED' using errcode = 'P0001'; end if;

  if not exists (select 1 from public.business_transactions where account_id = a.id)
     and not exists (select 1 from public.finance_transfers where a.id in (from_account_id, to_account_id)) then
    update public.finance_accounts set currency = p_currency, opening_balance = p_new_balance where id = a.id;
    v_id := a.id;
  else
    if v_balance <> 0 then
      insert into public.business_transactions (transaction_type, source, title, amount, notes, created_by, transaction_date, accounting_month, report_group, account_id)
      values ('cash_adjustment', 'balance_adjustment', 'Đổi tiền tệ - ' || a.name, -v_balance,
        format('Đổi %s sang %s. Số dư mới: %s %s.', a.currency, p_currency, p_new_balance, p_currency),
        v_admin, v_today, date_trunc('month', v_today)::date, 'cash_only', a.id);
    end if;
    -- The old name may be taken from an earlier change.
    update public.finance_accounts set is_active = false,
      name = a.name || ' · ' || a.currency || case when exists (select 1 from public.finance_accounts x where lower(x.name) = lower(a.name || ' · ' || a.currency))
        then ' ' || to_char(now() at time zone 'America/Toronto', 'YYYY-MM-DD HH24:MI:SS') else '' end
      where id = a.id;
    insert into public.finance_accounts (name, account_type, currency, opening_balance, allow_negative, is_active, notes, created_by)
    values (a.name, a.account_type, p_currency, p_new_balance, a.allow_negative, true, a.notes, v_admin)
    returning id into v_id;
  end if;
  insert into public.finance_edit_audit (table_name, record_id, field_name, old_value, new_value, reason, edited_by, old_text_value, new_text_value)
  values ('finance_accounts', a.id, 'currency', v_balance, p_new_balance, 'Đổi tiền tệ nguồn tiền', v_admin, a.currency, p_currency);
  return v_id;
end;
$$;
revoke all on function public.change_finance_account_currency(uuid, text, numeric, numeric) from public, anon;
grant execute on function public.change_finance_account_currency(uuid, text, numeric, numeric) to authenticated, service_role;
commit;
