-- Some clients hardly open the app. An admin marks them; their coach then finishes a session without scanning a code,
-- but only when a workout with its recorded exercises is saved for it: a note alone still needs the scan.
begin;
create table fxa_private.clients_without_code (
  client_id uuid primary key references public.clients(id) on delete cascade,
  marked_by uuid references public.profiles(id) on delete set null,
  marked_at timestamptz not null default now()
);
-- Which sessions were finished this way, by whom.
create table fxa_private.finished_without_code (
  session_history_id uuid primary key references public.session_history(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid references public.profiles(id) on delete set null,
  finished_at timestamptz not null default now()
);
create index finished_without_code_client on fxa_private.finished_without_code (client_id, finished_at desc);
revoke all on fxa_private.clients_without_code, fxa_private.finished_without_code from public, anon, authenticated;

create function public.set_client_without_code(p_client_id uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin']);
begin
  if p_on is null then raise exception 'Choose on or off.'; end if;
  perform 1 from public.clients where id = p_client_id;
  if not found then raise exception 'Client not found.'; end if;
  if p_on then insert into fxa_private.clients_without_code (client_id, marked_by) values (p_client_id, v_uid) on conflict do nothing;
  else delete from fxa_private.clients_without_code where client_id = p_client_id; end if;
end;
$$;

-- The marked clients this person works with, and how often a session was finished without the code.
create function public.clients_without_code() returns table (client_id uuid, finished integer, last_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_all boolean := public.current_user_role() in ('admin', 'manager');
begin
  perform fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  return query select k.client_id, count(f.session_history_id)::integer, max(f.finished_at)
    from fxa_private.clients_without_code k left join fxa_private.finished_without_code f on f.client_id = k.client_id
    where v_all or public.fxa_can_scan_client(k.client_id) group by k.client_id;
end;
$$;

-- The same finish as a scan, for a marked client: same package rules, same one session a day.
create function public.finish_without_code(p_client_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  c public.clients%rowtype;
  v_today date := (now() at time zone 'America/Toronto')::date;
  v_code text;
  v_ids uuid[];
  v_result jsonb;
begin
  perform fxa_private.require_scan(p_client_id, 'training');
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 0));
  select * into c from public.clients where id = p_client_id;
  perform 1 from fxa_private.clients_without_code where client_id = p_client_id for share;
  if c.id is null or not found then raise exception 'Scan the code of this client. Nothing was deducted.' using hint = 'code_needed'; end if;
  if exists (select 1 from fxa_private.unscanned(p_client_id, v_uid) u group by u.day having not coalesce(bool_or(u.kind = 'workout' and (
      exists (select 1 from public.workout_set_logs l where l.session_id = u.id and (l.reps is not null or l.weight_kg is not null or l.amount is not null))
      or exists (select 1 from public.workout_sessions s where s.id = u.id and jsonb_typeof(s.results) = 'array'))), false)) then
    raise exception 'Record the exercises of this session first. Nothing was deducted.' using hint = 'content_needed';
  end if;
  select coalesce(array_agg(u.id), '{}') into v_ids from fxa_private.unscanned(p_client_id, v_uid) u;
  if c.profile_id is null then v_code := c.qr_token;
  else
    insert into fxa_private.daily_codes as d (client_id, day, token) values (c.id, v_today, fxa_private.new_code('FXAD1.'))
      on conflict (client_id) do update set day = excluded.day, token = excluded.token where d.day <> excluded.day;
    select token into v_code from fxa_private.daily_codes where client_id = c.id;
  end if;
  v_result := public.finish_saved_session(v_code, null);
  insert into fxa_private.finished_without_code (session_history_id, client_id, staff_id)
    select distinct s.session_history_id, c.id, v_uid from public.workout_sessions s where s.id = any (v_ids) and s.session_history_id is not null on conflict do nothing;
  -- The code itself never leaves the database this way.
  return v_result - 'qr';
end;
$$;
revoke all on function public.set_client_without_code(uuid, boolean), public.clients_without_code(), public.finish_without_code(uuid) from public, anon;
grant execute on function public.set_client_without_code(uuid, boolean), public.clients_without_code(), public.finish_without_code(uuid) to authenticated;
commit;
notify pgrst, 'reload schema';
