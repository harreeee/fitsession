-- Whoever follows a program alone changes one exercise of their own copy: another exercise, sets, reps, or leaves it out.
-- The library, recorded workouts and programs given by a coach stay as they are.
begin;
create or replace function fxa_private.other_exercise_plan(p_plan jsonb) returns jsonb language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_plan) = 'object' then p_plan - 'coach_note' - 'method_options' - 'substitution_candidates_en' - 'source_name' - 'how' - 'source_video' else p_plan end;
$$;

/* p_following: the same exercise is also replaced or left out in the later workouts. Their sets and reps stay. Returns how many workouts changed. */
create or replace function public.edit_my_program_exercise(p_day_id uuid, p_item_id text, p_exercise_id uuid default null, p_sets integer default null, p_reps text default null, p_remove boolean default false, p_following boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := fxa_private.require_role(array['client', 'trainer']);
  v_new public.workout_exercises%rowtype; v_day public.staff_fitness_routines%rowtype; v_program uuid; v_position integer; v_item jsonb; v_old uuid; v_optional boolean; v_swap boolean;
  v_row public.client_workout_items%rowtype; d record; v_items jsonb; v_count integer := 0; v_reps text := btrim(coalesce(p_reps, ''));
begin
  if not p_remove then
    if p_sets is null or p_sets not between 1 and 20 then raise exception 'Enter 1 to 20 sets for each exercise.'; end if;
    if char_length(v_reps) not between 1 and 20 then raise exception 'Enter the reps, up to 20 characters.'; end if;
    select * into v_new from public.workout_exercises where id = p_exercise_id;
    if v_new.id is null then raise exception 'Exercise not found.'; end if;
  end if;

  if public.current_user_role() = 'trainer' then
    perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 71));
    select r.* into v_day from public.staff_fitness_routines r left join public.staff_fitness_programs p on p.id = r.program_id
      where r.id = p_day_id and r.owner_id = v_uid and (r.program_id is null or p.status = 'active') for update of r;
    select i into v_item from jsonb_array_elements(v_day.items) i where i ->> 'id' = p_item_id;
    if v_item is null then raise exception 'Exercise not found.'; end if;
    v_old := nullif(v_item ->> 'exercise_id', '')::uuid;
    v_optional := v_item #> '{plan,block,choose}' is not null;
    v_swap := not p_remove and v_old is distinct from v_new.id;
    for d in select r.id, r.items from public.staff_fitness_routines r where r.id = v_day.id
        or (p_following and (p_remove or v_swap) and v_old is not null and r.owner_id = v_uid and r.program_id = v_day.program_id and r.position > v_day.position) for update loop
      select coalesce(jsonb_agg(case when not x.hit then x.i else
          case when v_swap then x.i || jsonb_build_object('exercise_id', v_new.id, 'exercise_name', v_new.name, 'exercise_name_en', v_new.name_en, 'video_url', v_new.video_url, 'notes', null, 'plan', fxa_private.other_exercise_plan(x.i -> 'plan')) else x.i end
          || case when d.id = v_day.id then jsonb_build_object('sets', p_sets, 'reps', v_reps) else '{}' end end order by x.n) filter (where not (x.hit and p_remove)), '[]')
        into v_items
        from (select i, n, case when d.id = v_day.id then i ->> 'id' = p_item_id else i ->> 'exercise_id' = v_old::text and (i #> '{plan,block,choose}' is not null) = v_optional end as hit
          from jsonb_array_elements(d.items) with ordinality e(i, n)) x;
      if jsonb_array_length(v_items) = 0 then
        if d.id = v_day.id then raise exception 'Keep at least one exercise.'; end if;
        continue;
      end if;
      if v_items is distinct from d.items then update public.staff_fitness_routines set items = v_items where id = d.id; v_count := v_count + 1; end if;
    end loop;
    return v_count;
  end if;

  select i.* into v_row from public.client_workout_items i join public.client_workouts w on w.id = i.client_workout_id
    join public.client_programs p on p.id = w.client_program_id join public.clients c on c.id = p.client_id
    where i.id::text = p_item_id and w.id = p_day_id and c.profile_id = v_uid and p.assigned_by = v_uid and p.status = 'active' for update of i, p;
  if v_row.id is null then raise exception 'Exercise not found.'; end if;
  select client_program_id, program_position into v_program, v_position from public.client_workouts where id = p_day_id;
  v_old := v_row.exercise_id;
  v_optional := v_row.plan #> '{block,choose}' is not null;
  v_swap := not p_remove and v_old is distinct from v_new.id;
  for d in select i.id, w.id as day from public.client_workout_items i join public.client_workouts w on w.id = i.client_workout_id
      where i.id = v_row.id or (p_following and (p_remove or v_swap) and w.client_program_id = v_program and w.program_position > v_position
        and i.exercise_id = v_old and (i.plan #> '{block,choose}' is not null) = v_optional) loop
    if p_remove then
      if (select count(*) from public.client_workout_items where client_workout_id = d.day) < 2 then
        if d.id = v_row.id then raise exception 'Keep at least one exercise.'; end if;
        continue;
      end if;
      delete from public.client_workout_items where id = d.id;
    else
      if v_swap then
        update public.client_workout_items set exercise_id = v_new.id, exercise_name = v_new.name, exercise_name_en = v_new.name_en, video_url = v_new.video_url, notes = null, target_kg = null,
          plan = fxa_private.other_exercise_plan(plan) where id = d.id;
      end if;
      if d.id = v_row.id then update public.client_workout_items set sets = p_sets, reps = v_reps where id = d.id; end if;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;
revoke all on function fxa_private.other_exercise_plan(jsonb) from public, anon, authenticated;
revoke all on function public.edit_my_program_exercise(uuid, text, uuid, integer, text, boolean, boolean) from public, anon;
grant execute on function public.edit_my_program_exercise(uuid, text, uuid, integer, text, boolean, boolean) to authenticated;
commit;
notify pgrst, 'reload schema';
