-- Client debt payments count as revenue in the month the client actually pays.
--
-- record_client_debt_payment_v2 previously booked the payment into the month the
-- debt was created (debt_month / purchase date), which changed already-closed
-- monthly reports. Owner decision (2026-12-06): use the payment date's month.
-- Only the accounting_month calculation changes; signature and checks are kept.

create or replace function public.record_client_debt_payment_v2(
  p_purchase_id uuid,
  p_amount numeric,
  p_payment_date date,
  p_account_id uuid,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin_id uuid;
  v_purchase public.client_purchases%rowtype;
  v_account public.finance_accounts%rowtype;
  v_category public.finance_categories%rowtype;
  v_client_name text;
  v_remaining numeric(14,2);
  v_transaction_id uuid;
  v_accounting_month date;
begin
  v_admin_id := public.fxa_require_admin();

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Payment amount must be a positive CAD amount with at most 2 decimals.';
  end if;
  if p_payment_date is null then
    raise exception 'Payment date is required.';
  end if;

  select * into v_purchase
  from public.client_purchases
  where id = p_purchase_id
  for update;

  if not found then
    raise exception 'Client purchase not found.';
  end if;

  v_remaining := greatest(coalesce(v_purchase.balance_due, 0), 0);
  if v_remaining <= 0 then
    raise exception 'This purchase has no open balance.';
  end if;
  if p_amount > v_remaining then
    raise exception 'Payment exceeds the remaining client debt.';
  end if;

  select * into v_account
  from public.finance_accounts
  where id = p_account_id
  for update;

  if not found or not v_account.is_active then
    raise exception 'Receiving account is missing or inactive.';
  end if;

  select * into v_category
  from public.finance_categories
  where system_key = 'sales_service_revenue'
    and category_kind = 'income'
    and is_active = true
  order by is_system desc, sort_order asc
  limit 1;

  if not found then
    raise exception 'Sales revenue category is missing or inactive.';
  end if;

  select coalesce(nullif(btrim(full_name), ''), client_code, 'Client')
    into v_client_name
  from public.clients
  where id = v_purchase.client_id;

  v_accounting_month := date_trunc('month', p_payment_date)::date;

  insert into public.business_transactions(
    transaction_type,
    source,
    title,
    amount,
    notes,
    client_id,
    purchase_id,
    created_by,
    transaction_date,
    accounting_month,
    report_group,
    counterparty,
    account_id,
    category_id
  ) values (
    'income',
    'debt_payment',
    'Thu công nợ - ' || coalesce(v_client_name, 'Client') || ' - ' || coalesce(v_purchase.plan_name, 'Package'),
    p_amount,
    nullif(btrim(coalesce(p_notes, '')), ''),
    v_purchase.client_id,
    v_purchase.id,
    v_admin_id,
    p_payment_date,
    v_accounting_month,
    v_category.report_group,
    v_client_name,
    v_account.id,
    v_category.id
  ) returning id into v_transaction_id;

  update public.client_purchases
  set amount_paid = coalesce(amount_paid, 0) + p_amount,
      balance_due = greatest(coalesce(balance_due, 0) - p_amount, 0),
      status = case
        when greatest(coalesce(balance_due, 0) - p_amount, 0) = 0 then 'paid'
        else 'partial'
      end
  where id = v_purchase.id;

  return v_transaction_id;
end;
$$;

revoke all on function public.record_client_debt_payment_v2(uuid, numeric, date, uuid, text) from public, anon;
grant execute on function public.record_client_debt_payment_v2(uuid, numeric, date, uuid, text) to authenticated, service_role;
