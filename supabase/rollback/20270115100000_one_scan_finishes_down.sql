-- Undo of 20270115100000_one_scan_finishes.sql. Deploy the earlier app version first. Charged sessions stay.
-- The added columns stay too: they are not read by the earlier version.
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

select pg_temp.patch_function('public', 'log_workout_session', $a$(v_set ->> '_n')::integer);$a$, 'null);');
select pg_temp.patch_function('public', 'log_workout_session', $a$select x.value || jsonb_build_object('_n', x.ordinality) from jsonb_array_elements(p_sets) with ordinality x loop$a$, 'select * from jsonb_array_elements(p_sets) loop');
create or replace function fxa_private.session_lines(p_session_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select string_agg(x.line, E'\n' order by x.position, x.name) from (
    select coalesce(i.position, 1000) as position, l.exercise_name as name, '- ' || l.exercise_name || ': ' || string_agg(
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
    from public.workout_set_logs l left join public.client_workout_items i on i.id = l.item_id
    where l.session_id = p_session_id group by i.id, i.position, i.plan, l.exercise_name) x;
$$;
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

drop function if exists public.sessions_to_scan();
create function public.sessions_to_scan() returns table (client_id uuid, full_name text, title text, saved_at timestamptz)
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

drop function if exists public.skip_saved_session(uuid, date);
drop function if exists fxa_private.unscanned(uuid, uuid);
drop table if exists fxa_private.skipped_sessions;
revoke all on function public.sessions_to_scan() from public, anon;
grant execute on function public.sessions_to_scan() to authenticated, service_role;
commit;
