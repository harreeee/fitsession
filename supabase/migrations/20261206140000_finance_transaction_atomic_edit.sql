-- One atomic admin edit for an income/expense transaction: title, date and amount.
--
-- The Revenue editor used to call admin_edit_finance_transaction_amount and then
-- admin_edit_finance_transaction_details, so a failure in the second call left
-- the amount changed and the rest unchanged. This function validates everything
-- first and then applies all field changes and their audit rows in a single
-- transaction: either every change commits or nothing does.
--
-- admin_edit_finance_transaction_details (added earlier today, never used by
-- deployed code) is replaced by this function and dropped.

create or replace function public.admin_edit_finance_transaction(
  p_transaction_id uuid,
  p_new_title text,
  p_new_date date,
  p_new_amount numeric,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid;
  v_row public.business_transactions%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_title text := btrim(coalesce(p_new_title, ''));
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_new_month date;
  v_title_changed boolean;
  v_date_changed boolean;
  v_amount_changed boolean;
begin
  v_admin_id := public.fxa_require_admin();

  if v_reason = '' then
    raise exception 'Edit reason is required.';
  end if;

  if v_title = '' then
    raise exception 'Transaction title is required.';
  end if;

  if p_new_date is null or not isfinite(p_new_date) then
    raise exception 'Transaction date is required.';
  end if;

  -- Guard against typos such as year 12026.
  if p_new_date < date '2020-01-01' or p_new_date > v_today + interval '1 year' then
    raise exception 'Transaction date must be between 2020-01-01 and one year from today.';
  end if;

  if p_new_amount is null or p_new_amount <> round(p_new_amount, 2) then
    raise exception 'Amount must be a number with at most 2 decimals.';
  end if;

  select *
  into v_row
  from public.business_transactions
  where id = p_transaction_id
  for update;

  if not found then
    raise exception 'Transaction not found.';
  end if;

  if v_row.transfer_id is not null then
    raise exception 'This transaction belongs to a transfer. Edit the transfer instead.';
  end if;

  if v_row.payable_id is not null then
    raise exception 'This transaction belongs to a payable. Edit the payable instead.';
  end if;

  if v_row.transaction_type in ('income', 'expense') and p_new_amount <= 0 then
    raise exception 'Income and expense amounts must be greater than 0.';
  end if;

  v_title_changed := v_row.title is distinct from v_title;
  v_date_changed := v_row.transaction_date is distinct from p_new_date;
  v_amount_changed := v_row.amount is distinct from p_new_amount;

  if not (v_title_changed or v_date_changed or v_amount_changed) then
    raise exception 'No changes to save.';
  end if;

  -- The accounting month follows the date only when it matched the old date's
  -- month; a deliberately different accounting month is left untouched.
  v_new_month := case
    when not v_date_changed then v_row.accounting_month
    when v_row.accounting_month is null
      or v_row.accounting_month = date_trunc('month', v_row.transaction_date)::date
    then date_trunc('month', p_new_date)::date
    else v_row.accounting_month
  end;

  update public.business_transactions
  set title = v_title,
      transaction_date = p_new_date,
      accounting_month = v_new_month,
      amount = p_new_amount
  where id = p_transaction_id;

  if v_title_changed then
    insert into public.finance_edit_audit(
      table_name, record_id, field_name, old_text_value, new_text_value, reason, edited_by
    ) values (
      'business_transactions', p_transaction_id, 'title', v_row.title, v_title, v_reason, v_admin_id
    );
  end if;

  if v_date_changed then
    insert into public.finance_edit_audit(
      table_name, record_id, field_name, old_text_value, new_text_value, reason, edited_by
    ) values (
      'business_transactions', p_transaction_id, 'transaction_date',
      v_row.transaction_date::text, p_new_date::text, v_reason, v_admin_id
    );
  end if;

  if v_amount_changed then
    insert into public.finance_edit_audit(
      table_name, record_id, field_name, old_value, new_value, reason, edited_by
    ) values (
      'business_transactions', p_transaction_id, 'amount', v_row.amount, p_new_amount, v_reason, v_admin_id
    );
  end if;
end;
$$;

revoke all on function public.admin_edit_finance_transaction(uuid, text, date, numeric, text) from public, anon;
grant execute on function public.admin_edit_finance_transaction(uuid, text, date, numeric, text) to authenticated, service_role;

drop function if exists public.admin_edit_finance_transaction_details(uuid, text, date, text);
