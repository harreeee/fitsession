-- The coach saves the workout first; the client's code at the end finishes it: recorded and charged by the scan itself.
begin;
-- state: 'done' (charged now), 'already' (that workout was charged before, nothing happens), 'none' (no saved workout: `qr` opens the form).
create or replace function public.finish_saved_session(p_code text, p_booking_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_qr text := public.scan_client_code(p_code);
  c public.clients%rowtype;
  s public.workout_sessions%rowtype;
  v_title text;
  v_content text;
  v_at timestamptz;
  v_result jsonb;
begin
  select * into c from public.clients where qr_token = v_qr;
  -- Two scans at once: the second one waits and then finds the session charged.
  perform pg_advisory_xact_lock(hashtextextended(c.id::text, 0));
  if c.session_mode is distinct from 'online' then
    select * into s from public.workout_sessions
      where client_id = c.id and logged_by = v_uid and created_at > now() - interval '12 hours'
      order by created_at desc limit 1;
  end if;
  if s.id is null then return jsonb_build_object('state', 'none', 'qr', v_qr); end if;

  -- Charged by an earlier scan, or by the form after this workout was saved.
  select h.created_at into v_at from public.session_history h
    where h.client_id = c.id and coalesce(h.session_type, 'training') = 'training'
      and (h.id = s.session_history_id or (h.trainer_id = v_uid and h.created_at >= s.created_at))
    order by h.created_at desc limit 1;
  if v_at is not null then
    return jsonb_build_object('state', 'already', 'client_id', c.id, 'client_name', c.full_name, 'at', v_at);
  end if;

  select w.title into v_title from public.client_workouts w where w.id = s.client_workout_id;
  select string_agg(x.line, E'\n' order by x.position) into v_content from (
    select i.position, '- ' || i.exercise_name || ': ' || string_agg(
        concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
    from public.workout_set_logs l join public.client_workout_items i on i.id = l.item_id
    where l.session_id = s.id group by i.id, i.position, i.exercise_name, i.plan) x;
  v_title := coalesce(nullif(btrim(v_title), ''), nullif(btrim(s.title), ''), 'Workout');
  v_content := coalesce(v_content, nullif(btrim(s.notes), ''), v_title);
  v_result := public.finalize_session(s.id, v_qr, 'training', 'success', v_title, v_content, nullif(btrim(s.notes), ''), null, p_booking_id, 'offline');
  update public.workout_sessions set session_history_id = (v_result ->> 'history_id')::uuid where id = s.id;
  return jsonb_build_object('state', 'done', 'client_id', c.id, 'client_name', c.full_name, 'title', v_title, 'history_id', v_result ->> 'history_id', 'remaining', v_result -> 'remaining_after');
end;
$$;

-- Sessions left, for the lists where staff choose a client. Only clients whose name the person may see.
create or replace function public.client_sessions_left(p_ids uuid[]) returns table (id uuid, remaining integer)
language sql stable security definer set search_path = '' as $$
  select n.id, coalesce(sp.remaining_sessions, 0)::integer
  from public.fxa_client_names(p_ids) n
  left join public.session_packages sp on sp.id = fxa_private.current_package(n.id);
$$;
revoke all on function public.finish_saved_session(text, uuid), public.client_sessions_left(uuid[]) from public, anon;
grant execute on function public.finish_saved_session(text, uuid), public.client_sessions_left(uuid[]) to authenticated, service_role;
commit;
