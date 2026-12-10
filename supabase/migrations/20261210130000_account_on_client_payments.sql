-- Record the receiving finance account (account_id) on client payment flows:
-- renew package (account_id inside p_package), debt payment and debt correction (new p_account_id).
-- account_id is optional at DB level for backwards compatibility; the UI requires it.
-- When given it must be an active CAD finance account.

create or replace function public.fxa_renew_package(p_request_id uuid,p_client_id uuid,p_package jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid:=fxa_private.require_role(array['admin']); p jsonb:=jsonb_build_object('client',p_client_id,'package',p_package); old jsonb; sp public.session_packages%rowtype; cp uuid; n int:=(p_package->>'sessions')::int; price numeric:=(p_package->>'value')::numeric; paid numeric:=(p_package->>'paid')::numeric; state text; acc uuid;
begin
 old:=fxa_private.replay(p_request_id,'renew',p); if old is not null then return (old->>'id')::uuid; end if;
 if n is null or n<=0 or n>10000 then raise exception 'Valid session count required.'; end if;
 state:=fxa_private.payment_state(price,paid);
 acc:=nullif(btrim(coalesce(p_package->>'account_id','')),'')::uuid;
 if acc is not null and not exists(select 1 from public.finance_accounts where id=acc and is_active and currency='CAD') then raise exception 'Select a valid active CAD account.'; end if;
 if nullif(p_package->>'expires_at','')::date < nullif(p_package->>'starts_at','')::date then raise exception 'Expiry precedes start date.'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_client_id::text,0));
 perform 1 from public.clients where id=p_client_id for update; if not found then raise exception 'Client not found.'; end if;
 select * into sp from public.session_packages where client_id=p_client_id order by (status='active') desc,created_at desc limit 1 for update;
 if sp.id is null then
  insert into public.session_packages(client_id,package_name,total_sessions,remaining_sessions,used_sessions,package_value,status,starts_at,expires_at)
  values(p_client_id,coalesce(nullif(p_package->>'name',''),'Renew Package'),n,n,0,price,'active',(nullif(p_package->>'starts_at','')::date)::timestamp at time zone 'America/Toronto',nullif(p_package->>'expires_at','')::date);
 else
  update public.session_packages set total_sessions=coalesce(total_sessions,0)+n,remaining_sessions=remaining_sessions+n,package_value=coalesce(package_value,0)+price,status='active',
  package_name=coalesce(nullif(p_package->>'name',''),package_name),starts_at=coalesce((nullif(p_package->>'starts_at','')::date)::timestamp at time zone 'America/Toronto',starts_at),expires_at=coalesce(nullif(p_package->>'expires_at','')::date,expires_at) where id=sp.id;
 end if;
 insert into public.client_purchases(client_id,plan_name,session_count,price,amount_paid,balance_due,debt_deadline,purchase_type,status,confirmed_by,confirmed_at)
 values(p_client_id,coalesce(nullif(p_package->>'name',''),'Renew Package'),n,price,paid,price-paid,case when price>paid then nullif(p_package->>'expires_at','')::date end,'renew',state,u,now()) returning id into cp;
 if paid>0 then insert into public.business_transactions(transaction_type,source,title,amount,client_id,purchase_id,account_id,created_by,transaction_date,accounting_month,report_group)
 values('income','package_payment','Renewal payment',paid,p_client_id,cp,acc,u,(now() at time zone 'America/Toronto')::date,date_trunc('month',now() at time zone 'America/Toronto')::date,'sales_revenue'); end if;
 perform fxa_private.remember(p_request_id,'renew',p,jsonb_build_object('id',cp)); return cp;
end $$;

drop function if exists public.fxa_record_debt_payment(uuid,uuid,numeric,date);
create or replace function public.fxa_record_debt_payment(p_request_id uuid,p_purchase_id uuid,p_amount numeric,p_date date,p_account_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid:=fxa_private.require_role(array['admin']); cp public.client_purchases%rowtype; p jsonb:=jsonb_build_object('purchase',p_purchase_id,'amount',p_amount,'date',p_date,'account',p_account_id); old jsonb;
begin
 old:=fxa_private.replay(p_request_id,'debt_payment',p); if old is not null then return old; end if;
 select * into cp from public.client_purchases where id=p_purchase_id for update;
 if cp.id is null then raise exception 'Purchase not found.'; end if;
 if p_amount is null or p_amount<=0 or p_amount>coalesce(cp.balance_due,0) or p_amount<>round(p_amount,2) or p_date is null or not isfinite(p_date) then raise exception 'Invalid payment amount or date.'; end if;
 if p_account_id is not null and not exists(select 1 from public.finance_accounts where id=p_account_id and is_active and currency='CAD') then raise exception 'Select a valid active CAD account.'; end if;
 update public.client_purchases set amount_paid=coalesce(amount_paid,0)+p_amount,balance_due=balance_due-p_amount,status=case when balance_due-p_amount=0 then 'paid' else 'partial' end where id=cp.id;
 insert into public.business_transactions(transaction_type,source,title,amount,client_id,purchase_id,account_id,created_by,transaction_date,accounting_month,report_group)
 values('income','debt_payment','Client debt payment',p_amount,cp.client_id,cp.id,p_account_id,u,p_date,date_trunc('month',p_date)::date,'sales_revenue');
 return fxa_private.remember(p_request_id,'debt_payment',p,jsonb_build_object('id',cp.id,'balance_due',cp.balance_due-p_amount));
end $$;

drop function if exists public.fxa_set_debt(uuid,uuid,uuid,numeric,date,boolean,date,numeric);
create or replace function public.fxa_set_debt(p_request_id uuid,p_client_id uuid,p_purchase_id uuid,p_new_balance numeric,p_deadline date,p_record_income boolean,p_income_date date,p_expected_balance numeric,p_account_id uuid default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare u uuid:=fxa_private.require_role(array['admin']);cp public.client_purchases%rowtype;delta numeric:=0;old jsonb;p jsonb:=jsonb_build_object('client',p_client_id,'purchase',p_purchase_id,'balance',p_new_balance,'deadline',p_deadline,'income',p_record_income,'date',p_income_date,'expected',p_expected_balance,'account',p_account_id);id uuid;
begin
 old:=fxa_private.replay(p_request_id,'debt_fix',p);if old is not null then return old;end if;
 if p_new_balance is null or p_new_balance<0 or p_new_balance::text in ('NaN','Infinity','-Infinity') or p_new_balance<>round(p_new_balance,2) or (p_new_balance>0 and p_deadline is null) then raise exception 'Invalid debt balance or deadline.';end if;
 if p_account_id is not null and not exists(select 1 from public.finance_accounts where id=p_account_id and is_active and currency='CAD') then raise exception 'Select a valid active CAD account.'; end if;
 if p_purchase_id is null then
 insert into public.client_purchases(client_id,plan_name,session_count,price,amount_paid,balance_due,debt_deadline,purchase_type,status)
 values(p_client_id,'Debt - Manual Debt',0,p_new_balance,0,p_new_balance,p_deadline,'debt',case when p_new_balance=0 then 'paid' else 'confirmed' end) returning public.client_purchases.id into id;
 else
 select * into cp from public.client_purchases where public.client_purchases.id=p_purchase_id and client_id=p_client_id for update;
 if cp.id is null then raise exception 'Purchase not found.';end if;
 if coalesce(cp.balance_due,0) is distinct from p_expected_balance then raise exception 'Debt changed. Refresh before editing.';end if;
 if p_record_income then delta:=greatest(coalesce(cp.balance_due,0)-p_new_balance,0);end if;
 if delta>0 and p_income_date is null then raise exception 'Income date required.';end if;
 update public.client_purchases set amount_paid=coalesce(amount_paid,0)+delta,balance_due=p_new_balance,debt_deadline=case when p_new_balance>0 then p_deadline end,status=case when p_new_balance=0 then 'paid' when coalesce(amount_paid,0)+delta>0 then 'partial' else 'confirmed' end where public.client_purchases.id=cp.id;
 id:=cp.id;
 if delta>0 then insert into public.business_transactions(transaction_type,source,title,amount,client_id,purchase_id,account_id,created_by,transaction_date,accounting_month,report_group)
 values('income','debt_payment','Debt correction payment',delta,p_client_id,id,p_account_id,u,p_income_date,date_trunc('month',p_income_date)::date,'sales_revenue');end if;
 end if;
 return fxa_private.remember(p_request_id,'debt_fix',p,jsonb_build_object('id',id,'old_balance',cp.balance_due,'balance_due',p_new_balance,'income_added',delta));
end $$;

revoke all on function public.fxa_record_debt_payment(uuid,uuid,numeric,date,uuid) from public,anon;
revoke all on function public.fxa_set_debt(uuid,uuid,uuid,numeric,date,boolean,date,numeric,uuid) from public,anon;
grant execute on function public.fxa_record_debt_payment(uuid,uuid,numeric,date,uuid) to authenticated;
grant execute on function public.fxa_set_debt(uuid,uuid,uuid,numeric,date,boolean,date,numeric,uuid) to authenticated;
