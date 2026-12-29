-- Trainers and clients choose a program or a workout from the library and train it on their own.
-- Clients see only approved workouts of a program, without notes meant for coaches. No package or session is touched.
begin;
create or replace function public.library_to_train() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['client', 'trainer']);
begin
  return jsonb_build_object(
    -- The client's current program: whether they chose it themselves decides who may replace it.
    'mine', (select jsonb_build_object('id', p.id, 'title', p.title, 'title_en', p.title_en, 'own', p.assigned_by is not distinct from v_uid)
      from public.client_programs p join public.clients c on c.id = p.client_id where c.profile_id = v_uid and p.status in ('active', 'paused') limit 1),
    'programs', coalesce((select jsonb_agg(x.v order by x.position, x.name) from (
      select p.position, p.name, jsonb_build_object('name', p.name, 'title', p.title, 'title_en', p.title_en, 'goal', p.goal, 'goal_en', p.goal_en, 'level', p.level, 'weeks', p.weeks, 'days_per_week', p.days_per_week,
        'workouts', jsonb_agg(jsonb_build_object('id', t.id, 'title', t.title, 'title_en', t.title_en, 'track', t.track_key, 'extra', t.program_extra,
          'exercises', (select count(*) from public.workout_template_items i where i.template_id = t.id and i.plan #> '{block,choose}' is null))
          order by t.track_key nulls first, t.program_extra, t.program_day nulls last, t.title)) as v
      from public.workout_programs p join public.workout_templates t on t.program = p.name and t.is_active and t.status = 'ready'
      group by p.name) x), '[]'));
end $$;

create or replace function public.library_workout(p_template_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_result jsonb;
begin
  perform fxa_private.require_role(array['client', 'trainer']);
  select jsonb_build_object('id', t.id, 'title', t.title, 'title_en', t.title_en, 'items',
      (select coalesce(jsonb_agg(case when jsonb_typeof(i -> 'plan') = 'object' then jsonb_set(i, '{plan}', (i -> 'plan') - 'coach_note' - 'method_options' #- '{block,coach_note}') else i end order by (i ->> 'position')::integer), '[]')
        from jsonb_array_elements(fxa_private.staff_library_items(t.id)) i))
    into v_result
    from public.workout_templates t join public.workout_programs p on p.name = t.program where t.id = p_template_id and t.is_active and t.status = 'ready';
  if v_result is null then raise exception 'This workout is not available.'; end if;
  return v_result;
end $$;

/* The client follows a library program alone. A program from a coach is never replaced this way. */
create or replace function public.start_library_program(p_request_id uuid, p_program text, p_track text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['client']);
  v_client uuid; v_id uuid; v_open public.client_programs%rowtype; v_info public.workout_programs%rowtype; d record;
begin
  if p_request_id is null then raise exception 'Request id required.'; end if;
  select c.id into v_client from public.clients c where c.profile_id = v_uid and c.status = 'active' order by c.created_at limit 1;
  if v_client is null then raise exception 'Client not found.'; end if;
  perform pg_advisory_xact_lock(hashtextextended('fxa-assign/' || v_client, 0));
  select id into v_id from public.client_programs where request_id = p_request_id and client_id = v_client;
  if v_id is not null then return v_id; end if;
  select * into v_info from public.workout_programs where name = p_program;
  if v_info.name is null or not exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready' and not t.program_extra) then
    raise exception 'This program is not available.';
  end if;
  if exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready' and t.track_key is not null)
    and not exists (select 1 from public.workout_templates t where t.program = p_program and t.is_active and t.status = 'ready' and t.track_key = p_track) then
    raise exception 'TRACK_REQUIRED';
  end if;
  select * into v_open from public.client_programs where client_id = v_client and status in ('active', 'paused') for update;
  if v_open.id is not null then
    if v_open.assigned_by is distinct from v_uid then raise exception 'COACH_PROGRAM'; end if;
    perform fxa_private.end_program(v_open.id, 'archived', 'replaced');
  end if;
  insert into public.client_programs (client_id, source_program, title, title_en, request_id, assigned_by)
    values (v_client, v_info.name, v_info.title, v_info.title_en, p_request_id, v_uid) returning id into v_id;
  for d in select t.id, t.program_extra, row_number() over (order by t.program_extra, t.program_day nulls last, t.title) as n from public.workout_templates t
      where t.program = p_program and t.is_active and t.status = 'ready' and (t.track_key is null or t.track_key = p_track) order by n loop
    perform fxa_private.copy_template(v_client, d.id, 'self', null, p_request_id, v_id, d.n::integer - 1, not d.program_extra);
  end loop;
  -- Notes for coaches stay with the coaches.
  update public.client_workout_items i set plan = i.plan - 'coach_note' - 'method_options' #- '{block,coach_note}'
    from public.client_workouts w where w.id = i.client_workout_id and w.client_program_id = v_id and i.plan is not null;
  perform fxa_private.program_event(v_id, 'assigned');
  return v_id;
end $$;

create or replace function public.stop_library_program(p_program_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := fxa_private.require_role(array['client']);
begin
  perform 1 from public.client_programs p join public.clients c on c.id = p.client_id
    where p.id = p_program_id and c.profile_id = v_uid and p.assigned_by = v_uid and p.status in ('active', 'paused') for update of p;
  if not found then raise exception 'Program not found.'; end if;
  perform fxa_private.end_program(p_program_id, 'archived', 'archived');
end $$;

revoke all on function public.library_to_train(), public.library_workout(uuid), public.start_library_program(uuid, text, text), public.stop_library_program(uuid) from public, anon;
grant execute on function public.library_to_train(), public.library_workout(uuid), public.start_library_program(uuid, text, text), public.stop_library_program(uuid) to authenticated;
commit;
notify pgrst, 'reload schema';
