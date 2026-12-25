-- V3.2 Milestone 1, step 1 of 3: urgent security fixes.
--
-- Safe with the app version that is live today, so it does not wait for a deployment:
--   * signed-out callers can no longer run privileged functions or touch any table;
--   * nobody except the person, admin and manager reads a client's profile row
--     (names, emails and phones of clients were readable by every signed-in user);
--   * coaching data follows the active assignment only (the 90-day rule is gone);
--   * PTs no longer review meals;
--   * profile photos are private to the person, their coaches and management.
-- No row is changed.
--
-- There is deliberately no script that undoes this step: it would reopen known holes.
-- If something breaks, fix forward.

-- 1. Functions that skipped their role check for anonymous callers -------------------------
-- "null not in (...)" is null, not true, so a caller without a profile was not rejected.

create or replace function public.staff_update_client_note(p_client_id uuid, p_client_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if not public.fxa_can_coach_client(p_client_id) then
    raise exception 'Access denied.' using errcode = '42501';
  end if;
  if char_length(p_client_note) > 5000 then
    raise exception 'The note is too long.';
  end if;
  update public.clients set client_note = nullif(btrim(p_client_note), '') where id = p_client_id;
end;
$$;

do $do$
declare
  f record;
  v_def text;
  v_fixed text;
begin
  for f in
    select p.oid, p.proname from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('convert_lead_to_client', 'start_staff_task', 'submit_staff_work_report', 'record_staff_work_checkin', 'rotate_staff_checkin_code')
  loop
    v_def := pg_get_functiondef(f.oid);
    v_fixed := regexp_replace(v_def, '\mif\s+v_role\s+not\s+in\s*\(', 'if coalesce(v_role, '''') not in (', 'gi');
    v_fixed := regexp_replace(v_fixed, '\mif\s+v_role\s*<>\s*''admin''', 'if v_role is distinct from ''admin''', 'gi');
    if v_fixed = v_def and v_def !~* 'coalesce\(v_role|v_role is distinct from' then
      raise exception 'Expected role check not found in %.', f.proname;
    end if;
    execute v_fixed;
  end loop;
end
$do$;

-- 2. No anonymous execution of privileged functions ------------------------------------------
-- The three role lookups stay callable: policies use them and they return null when signed out.

do $do$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig, p.prorettype = 'trigger'::regtype as is_trigger,
           has_function_privilege('authenticated', p.oid, 'execute') as for_users
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and has_function_privilege('anon', p.oid, 'execute')
      and p.proname not in ('current_user_role', 'current_profile_role', 'fxa_work_role')
  loop
    execute format('revoke execute on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.is_trigger then
      execute format('revoke execute on function %s from authenticated', f.sig);
    elsif f.for_users then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end
$do$;

-- 3. Coaching access = active assignment ------------------------------------------------------
-- Before: anyone who had run a session with the client in the last 90 days also had access.

create or replace function public.fxa_can_coach_client(p_client_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case public.current_user_role()
    when 'admin' then true
    when 'manager' then true
    when 'trainer' then exists (select 1 from public.clients c where c.id = p_client_id and c.assigned_trainer_id = auth.uid())
    when 'nutrition_coach' then exists (select 1 from public.clients c where c.id = p_client_id and c.assigned_nutrition_coach_id = auth.uid())
    else false
  end;
$$;
revoke execute on function public.fxa_can_coach_client(uuid) from public, anon;
grant execute on function public.fxa_can_coach_client(uuid) to authenticated, service_role;

-- 3b. Meal reviews belong to the client's nutrition coach (and admin). PTs could review before.
drop policy if exists meals_coach_review on public.meals;
create policy meals_coach_review on public.meals for update to authenticated
  using (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() in ('admin', 'nutrition_coach') and public.fxa_can_coach_client(client_id));

-- 4. Client profile rows are private -----------------------------------------------------------
-- The live app still resolves staff names from this table, so staff rows stay readable until
-- step 3. Client rows (most of the exposed emails) close now.
drop policy if exists "Authenticated users can read basic profiles" on public.profiles;
drop policy if exists "Authenticated users can read profiles" on public.profiles;
drop policy if exists profiles_select_staff_clients on public.profiles;
drop policy if exists fxa_interim_staff_names on public.profiles;
create policy fxa_interim_staff_names on public.profiles for select to authenticated using (role <> 'client');

-- 5. Signed-out visitors have no table access ----------------------------------------------------
revoke all on all tables in schema public from anon;

-- 6. Profile photos --------------------------------------------------------------------------------
create or replace function public.fxa_can_view_profile_photo(p_path text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select split_part(p_path, '/', 1) = auth.uid()::text
    or public.current_user_role() in ('admin', 'manager')
    or exists (
      select 1 from public.clients c
      where c.profile_id::text = split_part(p_path, '/', 1) and public.fxa_can_coach_client(c.id)
    );
$$;
revoke execute on function public.fxa_can_view_profile_photo(text) from public, anon;
grant execute on function public.fxa_can_view_profile_photo(text) to authenticated, service_role;

do $do$
begin
  if to_regclass('storage.objects') is null then
    return;
  end if;
  execute $p$drop policy if exists "Authenticated read profile photos" on storage.objects$p$;
  execute $p$drop policy if exists "Own coaches and management read profile photos" on storage.objects$p$;
  execute $p$create policy "Own coaches and management read profile photos" on storage.objects for select to authenticated
    using (bucket_id = 'profile-photos' and public.fxa_can_view_profile_photo(name))$p$;
end
$do$;
