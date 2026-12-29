-- One way to scan: the client's code finishes what the coach saved. It can wait 7 days, and every saved day counts as its own session.
-- The order the coach gives the exercises is kept.
begin;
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

-- 1. Order of the exercises in a recorded session.
alter table public.workout_set_logs add column if not exists sort integer;
select pg_temp.patch_function('public', 'log_workout_session', 'for v_set in select * from jsonb_array_elements(p_sets) loop',
  $b$for v_set in select x.value || jsonb_build_object('_n', x.ordinality) from jsonb_array_elements(p_sets) with ordinality x loop$b$);
select pg_temp.patch_function('public', 'log_workout_session', 'exercise_name_en, set_no, weight_kg, reps)', 'exercise_name_en, set_no, weight_kg, reps, sort)');
select pg_temp.patch_function('public', 'log_workout_session', 'v_set_no, v_weight, v_reps);', $b$v_set_no, v_weight, v_reps, (v_set ->> '_n')::integer);$b$);

create or replace function fxa_private.session_lines(p_session_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(x.line, E'\n' order by x.sort nulls last, x.position, x.name) from (
    select min(l.sort) as sort, coalesce(i.position, 1000) as position, l.exercise_name as name, '- ' || l.exercise_name || ': ' || string_agg(
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
    from public.workout_set_logs l left join public.client_workout_items i on i.id = l.item_id
    where l.session_id = p_session_id group by i.id, i.position, i.plan, l.exercise_name) x;
$$;

-- 2. Which session a saved note became, and what a coach took off the list (kept, so it can be traced).
alter table fxa_private.saved_notes add column if not exists session_history_id uuid references public.session_history(id) on delete set null;
create table if not exists fxa_private.skipped_sessions (
  id uuid primary key,
  staff_id uuid not null,
  skipped_at timestamptz not null default now()
);
revoke all on fxa_private.skipped_sessions from public, anon, authenticated;
update fxa_private.saved_notes n set session_history_id = (
    select h.id from public.session_history h where h.client_id = n.client_id and h.trainer_id = n.staff_id and h.status = 'success' and coalesce(h.session_type, 'training') = 'training'
      and h.created_at between n.created_at and n.created_at + interval '12 hours' order by h.created_at limit 1)
  where n.session_history_id is null;

-- 3. Saved in the last 7 days and not charged yet. A session recorded with the earlier form after saving counts as charged.
create or replace function fxa_private.unscanned(p_client_id uuid, p_staff_id uuid)
returns table (kind text, id uuid, title text, note text, saved_at timestamptz, day date)
language sql stable security definer set search_path = '' as $$
  select x.kind, x.id, x.title, x.note, x.saved_at, (x.saved_at at time zone 'America/Toronto')::date
  from (
    select 'workout' as kind, s.id, coalesce(nullif(btrim(w.title), ''), nullif(btrim(s.title), ''), 'Workout') as title, nullif(btrim(s.notes), '') as note, s.created_at as saved_at
      from public.workout_sessions s left join public.client_workouts w on w.id = s.client_workout_id
      where s.client_id = p_client_id and s.logged_by = p_staff_id and s.session_history_id is null and s.created_at > now() - interval '7 days'
    union all
    select 'note', n.id, n.topic, n.note, n.created_at from fxa_private.saved_notes n
      where n.client_id = p_client_id and n.staff_id = p_staff_id and n.session_history_id is null and n.created_at > now() - interval '7 days'
  ) x
  where not exists (select 1 from fxa_private.skipped_sessions k where k.id = x.id)
    and not exists (
      select 1 from public.session_history h where h.client_id = p_client_id and h.trainer_id = p_staff_id and h.status = 'success'
        and coalesce(h.session_type, 'training') = 'training' and h.session_mode is distinct from 'online'
        and h.created_at between x.saved_at and x.saved_at + interval '12 hours'
        and not exists (select 1 from public.workout_sessions s where s.session_history_id = h.id)
        and not exists (select 1 from fxa_private.saved_notes n where n.session_history_id = h.id));
$$;
revoke all on function fxa_private.unscanned(uuid, uuid) from public, anon, authenticated;

create or replace function public.save_session_note(p_id uuid, p_client_id uuid, p_topic text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_same uuid;
  v_topic text := left(coalesce(nullif(btrim(p_topic), ''), 'Session'), 120);
begin
  perform fxa_private.require_scan(p_client_id, 'training');
  if nullif(btrim(p_note), '') is null then raise exception 'Write a note for this session first.' using hint = 'note_required'; end if;
  if char_length(p_note) > 2000 then raise exception 'Notes are too long.'; end if;
  perform 1 from public.clients where id = p_client_id and status = 'active' and session_mode is distinct from 'online';
  if not found then raise exception 'This client does not train at the studio.' using hint = 'client_unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 0));
  -- Saved again the same day before the scan: still one session.
  select u.id into v_same from fxa_private.unscanned(p_client_id, v_uid) u where u.kind = 'note' and u.day = (now() at time zone 'America/Toronto')::date order by u.saved_at desc limit 1;
  if v_same is not null then
    update fxa_private.saved_notes set topic = v_topic, note = btrim(p_note) where id = v_same;
  else
    insert into fxa_private.saved_notes (id, client_id, staff_id, topic, note) values (p_id, p_client_id, v_uid, v_topic, btrim(p_note)) on conflict (id) do nothing;
  end if;
end;
$$;

-- This coach's saved days that still wait for the client's code, the oldest first.
drop function if exists public.sessions_to_scan();
create function public.sessions_to_scan() returns table (client_id uuid, full_name text, title text, saved_at timestamptz, day date)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  return query
    select x.* from (
      select distinct on (c.id, u.day) c.id, c.full_name, u.title, u.saved_at, u.day
      from public.clients c cross join lateral fxa_private.unscanned(c.id, v_uid) u
      where c.status = 'active' and c.session_mode is distinct from 'online'
        and c.id in (select s.client_id from public.workout_sessions s where s.logged_by = v_uid and s.created_at > now() - interval '7 days'
          union select n.client_id from fxa_private.saved_notes n where n.staff_id = v_uid and n.created_at > now() - interval '7 days')
      order by c.id, u.day, u.saved_at desc) x
    order by x.saved_at;
end;
$$;

-- Saved by mistake, or only a record: off the list, nothing is charged.
create or replace function public.skip_saved_session(p_client_id uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  insert into fxa_private.skipped_sessions (id, staff_id) select u.id, v_uid from fxa_private.unscanned(p_client_id, v_uid) u where u.day = p_day on conflict do nothing;
end;
$$;

-- 4. The scan. state: 'done' (charged now, one session per saved day), 'already' (recorded a moment ago), 'none' (nothing saved).
create or replace function public.finish_saved_session(p_code text, p_booking_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_qr text := public.scan_client_code(p_code);
  v_today date := (now() at time zone 'America/Toronto')::date;
  c public.clients%rowtype;
  v record;
  v_result jsonb;
  v_history uuid;
  v_days jsonb := '[]';
  v_at timestamptz;
begin
  select * into c from public.clients where qr_token = v_qr;
  -- Two scans at once: the second one waits and then finds the session charged.
  perform pg_advisory_xact_lock(hashtextextended(c.id::text, 0));
  if c.session_mode is distinct from 'online' then
    -- Everything saved on one day is one session; the newest gives its text.
    for v in select distinct on (u.day) u.*, array_agg(u.id) over (partition by u.day) as ids from fxa_private.unscanned(c.id, v_uid) u order by u.day, u.saved_at desc loop
      begin
        v_result := public.finalize_session(v.id, v_qr, 'training', 'success', v.title,
          case v.kind when 'note' then v.note else coalesce(fxa_private.session_lines(v.id), v.note, v.title) end,
          case v.kind when 'note' then null else v.note end, null, case when v.day = v_today then p_booking_id end, 'offline');
      exception when others then
        -- The days before this one stay charged; this one stays on the list.
        if jsonb_array_length(v_days) = 0 then raise; end if;
        exit;
      end;
      v_history := (v_result ->> 'history_id')::uuid;
      -- Recorded on the day the session took place.
      if v.day < v_today then update public.session_history set created_at = v.saved_at where id = v_history; end if;
      update public.workout_sessions s set session_history_id = v_history where s.id = any (v.ids);
      update fxa_private.saved_notes n set session_history_id = v_history where n.id = any (v.ids);
      v_days := v_days || to_jsonb(v.day);
    end loop;
  end if;
  if jsonb_array_length(v_days) > 0 then
    return jsonb_build_object('state', 'done', 'client_id', c.id, 'client_name', c.full_name, 'title', v_result ->> 'session_topic', 'history_id', v_history,
      'remaining', v_result -> 'remaining_after', 'days', v_days, 'waiting', (select count(distinct u.day) from fxa_private.unscanned(c.id, v_uid) u));
  end if;
  select max(h.created_at) into v_at from public.session_history h where h.client_id = c.id and h.trainer_id = v_uid and h.status = 'success'
    and coalesce(h.session_type, 'training') = 'training' and h.created_at > now() - interval '12 hours';
  if v_at is not null then return jsonb_build_object('state', 'already', 'client_id', c.id, 'client_name', c.full_name, 'at', v_at); end if;
  return jsonb_build_object('state', 'none', 'qr', v_qr, 'client_id', c.id, 'client_name', c.full_name, 'online', c.session_mode is not distinct from 'online');
end;
$$;
drop function if exists fxa_private.last_saved(uuid, uuid);
revoke all on function public.sessions_to_scan(), public.skip_saved_session(uuid, date) from public, anon;
grant execute on function public.sessions_to_scan(), public.skip_saved_session(uuid, date) to authenticated, service_role;
commit;
