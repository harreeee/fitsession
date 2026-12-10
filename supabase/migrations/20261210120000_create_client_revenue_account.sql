-- Optional account_id in p_package: validated and stored on the initial payment transaction.
-- Backwards compatible: old callers without account_id behave as before.
create or replace function public.fxa_create_client(p_request_id uuid,p_client jsonb,p_package jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare u uuid:=fxa_private.require_role(array['admin','manager']); p jsonb:=jsonb_build_object('client',p_client,'package',p_package); old jsonb; c uuid; cp uuid; n int:=coalesce((p_package->>'sessions')::int,0); price numeric:=coalesce((p_package->>'value')::numeric,0); paid numeric:=coalesce((p_package->>'paid')::numeric,0); state text; acc uuid;
begin
 old:=fxa_private.replay(p_request_id,'create_client',p); if old is not null then return (old->>'id')::uuid; end if;
 if btrim(coalesce(p_client->>'full_name',''))='' or n<0 or n>10000 then raise exception 'Valid client name and sessions required.'; end if;
 state:=fxa_private.payment_state(price,paid);
 acc:=nullif(btrim(coalesce(p_package->>'account_id','')),'')::uuid;
 if acc is not null and not exists(select 1 from public.finance_accounts where id=acc and is_active and currency='CAD') then raise exception 'Select a valid active CAD account.'; end if;
 if n=0 and (price<>0 or paid<>0) then raise exception 'A package requires at least one session.'; end if;
 if nullif(p_package->>'expires_at','')::date < nullif(p_package->>'starts_at','')::date then raise exception 'Expiry precedes start date.'; end if;
 insert into public.clients(client_code,full_name,email,phone,gender,date_of_birth,client_source,client_source_other,qr_token,status)
 values(nullif(btrim(p_client->>'client_code'),''),btrim(p_client->>'full_name'),nullif(lower(btrim(p_client->>'email')),''),nullif(btrim(p_client->>'phone'),''),nullif(p_client->>'gender',''),nullif(p_client->>'date_of_birth','')::date,nullif(p_client->>'client_source',''),nullif(p_client->>'client_source_other',''),gen_random_uuid()::text,'active') returning id into c;
 if n>0 then
  insert into public.session_packages(client_id,package_name,total_sessions,used_sessions,remaining_sessions,package_value,starts_at,expires_at,status)
  values(c,coalesce(nullif(p_package->>'name',''),'New Package'),n,0,n,price,(nullif(p_package->>'starts_at','')::date)::timestamp at time zone 'America/Toronto',nullif(p_package->>'expires_at','')::date,'active');
  insert into public.client_purchases(client_id,plan_name,session_count,price,amount_paid,balance_due,debt_deadline,purchase_type,status,confirmed_by,confirmed_at)
  values(c,coalesce(nullif(p_package->>'name',''),'New Package'),n,price,paid,price-paid,case when price>paid then nullif(p_package->>'expires_at','')::date end,coalesce(nullif(p_package->>'purchase_type',''),'new'),state,u,now()) returning id into cp;
  if paid>0 then insert into public.business_transactions(transaction_type,source,title,amount,client_id,purchase_id,account_id,created_by,transaction_date,accounting_month,report_group)
   values('income','package_payment','Initial package payment',paid,c,cp,acc,u,(now() at time zone 'America/Toronto')::date,date_trunc('month',now() at time zone 'America/Toronto')::date,'sales_revenue'); end if;
 end if;
 perform fxa_private.remember(p_request_id,'create_client',p,jsonb_build_object('id',c)); return c;
end $$;
