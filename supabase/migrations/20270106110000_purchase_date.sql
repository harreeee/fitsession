-- The purchase date typed in the new-client and renewal forms. It dates the purchase and the payment
-- received for it. Without one (an older app version) it stays the moment of saving.
begin;
create or replace function fxa_private.purchase_day(p_package jsonb) returns date
language plpgsql stable set search_path = '' as $$
declare
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_day date := coalesce(nullif(p_package ->> 'purchased_on', '')::date, v_today);
begin
  if v_day > v_today or v_day < v_today - 731 then raise exception 'The purchase date must be today or earlier, within the last two years.'; end if;
  return v_day;
end;
$$;
-- Noon in Toronto for an earlier day, so it shows as that day in every time zone the team works in.
create or replace function fxa_private.purchase_time(p_package jsonb) returns timestamptz
language sql stable set search_path = '' as $$
  select case when d = (now() at time zone 'America/Toronto')::date then now() else (d + time '12:00') at time zone 'America/Toronto' end from fxa_private.purchase_day(p_package) d;
$$;
revoke all on function fxa_private.purchase_day(jsonb), fxa_private.purchase_time(jsonb) from public, anon, authenticated;

create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_to) > 0 then return;
  elsif strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  else raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;
select pg_temp.patch_function('public', f, 'confirmed_by,confirmed_at)', 'confirmed_by,confirmed_at,created_at)'),
  pg_temp.patch_function('public', f, 'state,u,now()) returning id into cp;', 'state,u,now(),fxa_private.purchase_time(p_package)) returning id into cp;'),
  pg_temp.patch_function('public', f, $a$(now() at time zone 'America/Toronto')::date,date_trunc('month',now() at time zone 'America/Toronto')::date,'sales_revenue')$a$,
    $b$fxa_private.purchase_day(p_package),date_trunc('month',fxa_private.purchase_day(p_package))::date,'sales_revenue')$b$)
from unnest(array['fxa_renew_package', 'fxa_create_client']) f;
commit;
