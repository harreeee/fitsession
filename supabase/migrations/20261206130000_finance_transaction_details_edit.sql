-- Let admins correct the title and date of an existing income/expense transaction.
-- (Amount keeps using admin_edit_finance_transaction_amount.)
--
-- finance_edit_audit only stored numeric old/new values, so add text columns
-- for non-numeric fields (title, ISO date) and keep every change audited.

alter table public.finance_edit_audit
  add column if not exists old_text_value text,
  add column if not exists new_text_value text;

create or replace function public.admin_edit_finance_transaction_details(
  p_transaction_id uuid,
  p_new_title text,
  p_new_date date,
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

  if v_row.title is distinct from v_title then
    update public.business_transactions
    set title = v_title
    where id = p_transaction_id;

    insert into public.finance_edit_audit(
      table_name, record_id, field_name, old_text_value, new_text_value, reason, edited_by
    ) values (
      'business_transactions', p_transaction_id, 'title', v_row.title, v_title, v_reason, v_admin_id
    );
  end if;

  if v_row.transaction_date is distinct from p_new_date then
    -- The accounting month follows the date only when it matched the old date's
    -- month; a deliberately different accounting month is left untouched.
    v_new_month := case
      when v_row.accounting_month is null
        or v_row.accounting_month = date_trunc('month', v_row.transaction_date)::date
      then date_trunc('month', p_new_date)::date
      else v_row.accounting_month
    end;

    update public.business_transactions
    set transaction_date = p_new_date,
        accounting_month = v_new_month
    where id = p_transaction_id;

    insert into public.finance_edit_audit(
      table_name, record_id, field_name, old_text_value, new_text_value, reason, edited_by
    ) values (
      'business_transactions', p_transaction_id, 'transaction_date',
      v_row.transaction_date::text, p_new_date::text, v_reason, v_admin_id
    );
  end if;
end;
$$;

revoke all on function public.admin_edit_finance_transaction_details(uuid, text, date, text) from public, anon;
grant execute on function public.admin_edit_finance_transaction_details(uuid, text, date, text) to authenticated, service_role;
