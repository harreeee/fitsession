-- Teaching online from the library: any coach picks a workout for an online or mix client, records it
-- and finishes; that saves the sets and uses one online session together. A library workout taken
-- this way is for that session only and leaves the client's program alone.
-- Also: a PT replies to their client's meal in one step (reviews and goals stay with the nutrition
-- coach). Needs 20270107100000.
begin;
alter table public.client_workouts add column if not exists one_off boolean not null default false;
alter table public.workout_sessions add column if not exists session_history_id uuid references public.session_history(id) on delete set null;
create index if not exists workout_sessions_history_idx on public.workout_sessions (session_history_id) where session_history_id is not null;

-- A one-off workout leaves the client's list as soon as it is recorded.
create or replace function fxa_private.close_one_off() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.client_workouts set status = 'archived', updated_at = clock_timestamp() where id = new.client_workout_id and one_off and status = 'active';
  return null;
end;
$$;
drop trigger if exists workout_sessions_one_off on public.workout_sessions;
create trigger workout_sessions_one_off after insert on public.workout_sessions for each row execute function fxa_private.close_one_off();

create or replace function public.start_online_workout(p_client_id uuid, p_template_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  t public.workout_templates%rowtype;
  v_id uuid;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  if not fxa_private.online_allowed(p_client_id) then raise exception 'This client is not set to online or mix.' using errcode = '42501', hint = 'not_online'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-assign/' || p_client_id, 0));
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

-- Saves the sets and uses one online session: both or neither. The same request never counts twice.
create or replace function public.finish_online_workout(p_client_workout_id uuid, p_sets jsonb, p_notes text, p_request_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  w public.client_workouts%rowtype;
  v_session uuid;
  v_history uuid;
  v_content text;
  v_result jsonb;
begin
  perform fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  select * into w from public.client_workouts where id = p_client_workout_id;
  if w.id is null or not fxa_private.online_allowed(w.client_id) then raise exception 'This client is not set to online or mix.' using errcode = '42501', hint = 'not_online'; end if;
  v_session := public.log_workout_session(w.id, p_sets, p_notes, p_request_id);
  select session_history_id into v_history from public.workout_sessions where id = v_session and client_workout_id = w.id for update;
  if not found then raise exception 'This request was used for another workout.'; end if;
  if v_history is null then
    select string_agg(x.line, E'\n' order by x.position) into v_content from (
      select i.position, '- ' || i.exercise_name || ': ' || string_agg(
          concat_ws(' × ', trim_scale(l.weight_kg)::text || ' kg', l.reps::text || case when i.plan #>> '{prescription,quantity_unit}' = 'seconds' then 's' else '' end), ', ' order by l.set_no) as line
      from public.workout_set_logs l join public.client_workout_items i on i.id = l.item_id
      where l.session_id = v_session group by i.id, i.position, i.exercise_name, i.plan) x;
    v_result := public.finalize_session(p_request_id, (select c.qr_token from public.clients c where c.id = w.client_id), 'training', 'success', w.title, v_content, nullif(btrim(p_notes), ''), null, null, 'online');
    v_history := (v_result ->> 'history_id')::uuid;
    update public.workout_sessions set session_history_id = v_history where id = v_session;
  end if;
  return (select jsonb_build_object('workout_session_id', v_session, 'history_id', v_history, 'remaining', s.remaining, 'online_left', s.online_left, 'offline_left', s.offline_left)
    from (select 1) one left join public.package_split(w.client_id) s on true);
end;
$$;

-- A coach's reply to a meal, sent to the client's chat. The client's PT joins the chat by replying.
create or replace function public.reply_to_meal(p_id uuid, p_meal_id uuid, p_body text) returns timestamptz
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['admin', 'trainer', 'nutrition_coach']);
  v_client uuid;
begin
  select m.client_id into v_client from public.meals m join public.clients c on c.id = m.client_id
    where m.id = p_meal_id and (c.assigned_trainer_id = v_uid or m.client_id in (select fxa_private.chat_client_ids()));
  if v_client is null then raise exception 'Access denied.' using errcode = '42501'; end if;
  if nullif(btrim(p_body), '') is null then raise exception 'Write a reply first.'; end if;
  if v_client not in (select fxa_private.chat_client_ids()) then perform public.chat_set_joined(v_client, true); end if;
  return public.chat_send(p_id, v_client, p_body, null, null, null, p_meal_id);
end;
$$;

-- The weekly report also counts the sessions that have a recorded workout.
drop function if exists public.online_session_report();
create function public.online_session_report()
returns table (week date, staff_id uuid, staff_name text, sessions integer, clients integer, without_app integer, copied integer, with_workout integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform fxa_private.require_role(array['admin', 'manager']);
  return query
    with s as (
      select h.*, h.session_content is not distinct from lag(h.session_content) over (partition by h.client_id order by h.created_at) same,
        exists (select 1 from public.workout_sessions x where x.session_history_id = h.id) worked
      from public.session_history h
      where coalesce(h.session_type, 'training') = 'training' and h.status in ('success', 'completed', 'no_show', 'late_cancel') and h.created_at > now() - interval '180 days')
    select date_trunc('week', s.created_at at time zone 'America/Toronto')::date, s.trainer_id, p.full_name, count(*)::integer, count(distinct s.client_id)::integer,
      count(*) filter (where c.profile_id is null)::integer, count(*) filter (where s.same and not s.worked)::integer, count(*) filter (where s.worked)::integer
    from s join public.clients c on c.id = s.client_id left join public.profiles p on p.id = s.trainer_id
    where s.session_mode = 'online' and s.created_at > now() - interval '35 days'
    group by 1, 2, 3 order by 1 desc, 4 desc;
end;
$$;
revoke all on function fxa_private.close_one_off() from public, anon, authenticated;
do $do$
declare f text;
begin
  foreach f in array array['start_online_workout(uuid, uuid)', 'finish_online_workout(uuid, jsonb, text, uuid)', 'reply_to_meal(uuid, uuid, text)', 'online_session_report()'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated, service_role', f);
  end loop;
end
$do$;
commit;
