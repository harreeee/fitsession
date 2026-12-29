-- The coach saves first (a workout or only a note); the client's code at the end finishes it: recorded and charged by the scan itself.
-- Every coach may use, change and assign workouts for every client they may scan. An admin can still limit a coach to their own clients.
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

-- 1. Workouts are open to every coach who may scan the client.
select pg_temp.patch_function('public', 'save_client_workout_items', 'not public.fxa_can_coach_client(v_workout.client_id)', 'not public.fxa_can_scan_client(v_workout.client_id)');
select pg_temp.patch_function('fxa_private', 'require_program_coach', 'not public.fxa_can_coach_client(p_client)', 'not public.fxa_can_scan_client(p_client)');
select pg_temp.patch_function('fxa_private', 'require_workout_recorder', $a$or not (public.fxa_can_coach_client(p_workout.client_id) or (p_workout.mode = 'pt' and public.fxa_can_scan_client(p_workout.client_id))) then$a$, 'or not public.fxa_can_scan_client(p_workout.client_id) then');
drop policy if exists client_workouts_coach_update on public.client_workouts;
create policy client_workouts_coach_update on public.client_workouts for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_scan_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_scan_client(client_id));
drop policy if exists client_workout_items_coach_write on public.client_workout_items;
create policy client_workout_items_coach_write on public.client_workout_items for all to authenticated
  using (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_scan_client(w.client_id)))
  with check (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_scan_client(w.client_id)));

-- 2. A library workout for this session only, for any client; the client's program stays as it is.
-- Without a template it starts empty and the coach adds the exercises.
create or replace function public.start_session_workout(p_client_id uuid, p_template_id uuid default null, p_title text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.workout_templates%rowtype;
  v_id uuid;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  perform fxa_private.require_scan(p_client_id, 'training');
  perform pg_advisory_xact_lock(hashtextextended('fxa-assign/' || p_client_id, 0));
  if p_template_id is null then
    select w.id into v_id from public.client_workouts w where w.client_id = p_client_id and w.one_off and w.template_id is null and w.status = 'active' and w.assigned_by = auth.uid() order by w.created_at desc limit 1;
    if v_id is null then
      insert into public.client_workouts (client_id, title, mode, assigned_by, one_off) values (p_client_id, left(coalesce(nullif(btrim(p_title), ''), 'Session'), 120), 'pt', auth.uid(), true) returning id into v_id;
    end if;
    return v_id;
  end if;
  select * into t from public.workout_templates where id = p_template_id and is_active;
  if t.id is null then raise exception 'Workout template not found.'; end if;
  if t.status <> 'ready' then raise exception 'TEMPLATE_DRAFT' using errcode = 'P0001'; end if;
  -- Started but never recorded, and nobody typed anything: out of the client's list.
  update public.client_workouts w set status = 'archived', updated_at = clock_timestamp()
    where w.client_id = p_client_id and w.one_off and w.status = 'active' and w.template_id is distinct from t.id and w.updated_at < now() - interval '12 hours'
      and not exists (select 1 from public.workout_drafts d where d.client_workout_id = w.id);
  -- The same copy is used again while the template is unchanged, so the last weights are shown.
  select w.id into v_id from public.client_workouts w
    where w.client_id = p_client_id and w.one_off and w.template_id = t.id and w.created_at >= t.updated_at
    order by w.created_at desc limit 1;
  if v_id is not null then
    update public.client_workouts set status = 'active', updated_at = clock_timestamp() where id = v_id;
    return v_id;
  end if;
  v_id := fxa_private.copy_template(p_client_id, t.id, 'pt', null, gen_random_uuid());
  update public.client_workouts set one_off = true where id = v_id;
  return v_id;
end;
$$;

-- Keeps what was done today as a workout of the client, for the next sessions.
create or replace function public.keep_client_workout(p_id uuid, p_client_id uuid, p_title text, p_items jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_updated timestamptz;
begin
  perform fxa_private.require_program_coach(p_client_id);
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 120 then raise exception 'The workout needs a title.'; end if;
  insert into public.client_workouts (id, client_id, title, mode, assigned_by) values (p_id, p_client_id, btrim(p_title), 'pt', auth.uid())
    on conflict (id) do nothing returning updated_at into v_updated;
  if v_updated is not null then perform public.save_client_workout_items(p_id, v_updated, p_items); end if;
  return p_id;
end;
$$;

-- 3. While recording, a coach may swap or add an exercise for this session: such a set names a library exercise, not a row of the workout.
select pg_temp.patch_function('public', 'log_workout_session', $a$    if v_item.id is null then
      raise exception 'Exercise does not belong to this workout.';$a$, $b$    if v_item.id is null and v_set ->> 'item_id' is null and public.current_user_role() <> 'client' then
      select x.name, x.name_en into v_item.exercise_name, v_item.exercise_name_en from public.workout_exercises x where x.id = (v_set ->> 'exercise_id')::uuid;
    end if;
    if v_item.exercise_name is null then
      raise exception 'Exercise does not belong to this workout.';$b$);

-- "- Squat: 40 kg × 10, 42.5 kg × 8" per exercise; swapped and added ones come last.
create or replace function fxa_private.session_lines(p_session_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(x.line, E'\n' order by x.position, x.name) from (
    select coalesce(i.position, 1000) as position, l.exercise_name as name, '- ' || l.exercise_name || ': ' || string_agg(
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
    from public.workout_set_logs l left join public.client_workout_items i on i.id = l.item_id
    where l.session_id = p_session_id group by i.id, i.position, i.plan, l.exercise_name) x;
$$;
revoke all on function fxa_private.session_lines(uuid) from public, anon, authenticated;
select pg_temp.patch_function('public', 'finish_online_workout', $a$'success', w.title, coalesce(v_content, btrim(p_notes)),$a$, $b$'success', w.title, coalesce(fxa_private.session_lines(v_session), btrim(p_notes)),$b$);

-- 4. A session without a workout: only the coach's note, kept until the scan.
create table if not exists fxa_private.saved_notes (
  id uuid primary key,
  client_id uuid not null references public.clients(id) on delete cascade,
  staff_id uuid not null references public.profiles(id) on delete cascade,
  topic text not null check (char_length(topic) between 1 and 120),
  note text not null check (char_length(note) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists saved_notes_open on fxa_private.saved_notes (staff_id, created_at desc);
revoke all on fxa_private.saved_notes from public, anon, authenticated;

-- What this coach saved last for the client in the past 12 hours, and when it was charged (by a scan, or by the form afterwards).
create or replace function fxa_private.last_saved(p_client_id uuid, p_staff_id uuid)
returns table (kind text, id uuid, title text, note text, saved_at timestamptz, charged_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select x.kind, x.id, x.title, x.note, x.saved_at,
    (select max(h.created_at) from public.session_history h where h.client_id = p_client_id and coalesce(h.session_type, 'training') = 'training'
      and (h.id = x.history_id or (h.trainer_id = p_staff_id and h.created_at >= x.saved_at)))
  from (
    select 'workout' as kind, s.id, coalesce(nullif(btrim(w.title), ''), nullif(btrim(s.title), ''), 'Workout') as title, nullif(btrim(s.notes), '') as note, s.created_at as saved_at, s.session_history_id as history_id
      from public.workout_sessions s left join public.client_workouts w on w.id = s.client_workout_id
      where s.client_id = p_client_id and s.logged_by = p_staff_id and s.created_at > now() - interval '12 hours'
    union all
    select 'note', n.id, n.topic, n.note, n.created_at, null
      from fxa_private.saved_notes n where n.client_id = p_client_id and n.staff_id = p_staff_id and n.created_at > now() - interval '12 hours'
  ) x order by x.saved_at desc limit 1;
$$;
revoke all on function fxa_private.last_saved(uuid, uuid) from public, anon, authenticated;

create or replace function public.save_session_note(p_id uuid, p_client_id uuid, p_topic text, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v record;
begin
  perform fxa_private.require_scan(p_client_id, 'training');
  if nullif(btrim(p_note), '') is null then raise exception 'Write a note for this session first.' using hint = 'note_required'; end if;
  if char_length(p_note) > 2000 then raise exception 'Notes are too long.'; end if;
  perform 1 from public.clients where id = p_client_id and status = 'active' and session_mode is distinct from 'online';
  if not found then raise exception 'This client does not train at the studio.' using hint = 'client_unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_id::text, 0));
  -- Saved again before the scan: still one session.
  select * into v from fxa_private.last_saved(p_client_id, v_uid);
  if v.kind = 'note' and v.charged_at is null then
    update fxa_private.saved_notes set topic = left(coalesce(nullif(btrim(p_topic), ''), 'Session'), 120), note = btrim(p_note) where id = v.id;
  else
    insert into fxa_private.saved_notes (id, client_id, staff_id, topic, note) values (p_id, p_client_id, v_uid, left(coalesce(nullif(btrim(p_topic), ''), 'Session'), 120), btrim(p_note)) on conflict (id) do nothing;
  end if;
end;
$$;

-- This coach's sessions that are saved and still wait for the client's code.
create or replace function public.sessions_to_scan() returns table (client_id uuid, full_name text, title text, saved_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
begin
  return query
    select c.id, c.full_name, l.title, l.saved_at
    from public.clients c cross join lateral fxa_private.last_saved(c.id, v_uid) l
    where c.status = 'active' and c.session_mode is distinct from 'online' and l.charged_at is null
      and c.id in (select s.client_id from public.workout_sessions s where s.logged_by = v_uid and s.created_at > now() - interval '12 hours'
        union select n.client_id from fxa_private.saved_notes n where n.staff_id = v_uid and n.created_at > now() - interval '12 hours')
    order by l.saved_at;
end;
$$;

-- 5. The scan. state: 'done' (charged now), 'already' (charged before, nothing happens), 'none' (nothing saved: `qr` opens the form).
create or replace function public.finish_saved_session(p_code text, p_booking_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_qr text := public.scan_client_code(p_code);
  c public.clients%rowtype;
  v record;
  v_result jsonb;
begin
  select * into c from public.clients where qr_token = v_qr;
  -- Two scans at once: the second one waits and then finds the session charged.
  perform pg_advisory_xact_lock(hashtextextended(c.id::text, 0));
  if c.session_mode = 'online' then return jsonb_build_object('state', 'none', 'qr', v_qr); end if;
  select * into v from fxa_private.last_saved(c.id, v_uid);
  if v.id is null then return jsonb_build_object('state', 'none', 'qr', v_qr); end if;
  if v.charged_at is not null then
    return jsonb_build_object('state', 'already', 'client_id', c.id, 'client_name', c.full_name, 'at', v.charged_at);
  end if;
  v_result := public.finalize_session(v.id, v_qr, 'training', 'success', v.title,
    case v.kind when 'note' then v.note else coalesce(fxa_private.session_lines(v.id), v.note, v.title) end,
    case v.kind when 'note' then null else v.note end, null, p_booking_id, 'offline');
  if v.kind = 'workout' then update public.workout_sessions set session_history_id = (v_result ->> 'history_id')::uuid where id = v.id; end if;
  return jsonb_build_object('state', 'done', 'client_id', c.id, 'client_name', c.full_name, 'title', v.title, 'history_id', v_result ->> 'history_id', 'remaining', v_result -> 'remaining_after');
end;
$$;

-- Sessions left, for the lists where staff choose a client. Only clients whose name the person may see.
create or replace function public.client_sessions_left(p_ids uuid[]) returns table (id uuid, remaining integer)
language sql stable security definer set search_path = '' as $$
  select n.id, coalesce(sp.remaining_sessions, 0)::integer
  from public.fxa_client_names(p_ids) n
  left join public.session_packages sp on sp.id = fxa_private.current_package(n.id);
$$;
revoke all on function public.finish_saved_session(text, uuid), public.client_sessions_left(uuid[]), public.start_session_workout(uuid, uuid, text), public.keep_client_workout(uuid, uuid, text, jsonb), public.save_session_note(uuid, uuid, text, text), public.sessions_to_scan() from public, anon;
grant execute on function public.finish_saved_session(text, uuid), public.client_sessions_left(uuid[]), public.start_session_workout(uuid, uuid, text), public.keep_client_workout(uuid, uuid, text, jsonb), public.save_session_note(uuid, uuid, text, text), public.sessions_to_scan() to authenticated, service_role;
commit;
