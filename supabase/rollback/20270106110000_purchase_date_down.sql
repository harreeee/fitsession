-- Undo of 20270106110000_purchase_date.sql. Purchases already dated keep their date.
begin;
do $do$
declare f text; v_def text;
begin
  foreach f in array array['fxa_renew_package', 'fxa_create_client'] loop
    select pg_get_functiondef(p.oid) into strict v_def from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = f;
    v_def := replace(v_def, 'confirmed_by,confirmed_at,created_at)', 'confirmed_by,confirmed_at)');
    v_def := replace(v_def, 'state,u,now(),fxa_private.purchase_time(p_package))', 'state,u,now())');
    execute replace(v_def, $b$fxa_private.purchase_day(p_package),date_trunc('month',fxa_private.purchase_day(p_package))::date$b$, $a$(now() at time zone 'America/Toronto')::date,date_trunc('month',now() at time zone 'America/Toronto')::date$a$);
  end loop;
end
$do$;
drop function if exists fxa_private.purchase_time(jsonb);
drop function if exists fxa_private.purchase_day(jsonb);
commit;
