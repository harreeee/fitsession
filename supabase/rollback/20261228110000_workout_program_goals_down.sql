-- Undoes 20261228110000_workout_program_goals: the original titles come back, also where staff
-- renamed the workout since. Goals, English titles, minutes and program texts are deleted.
-- workout_templates.goal existed before that migration, so the column stays, emptied.
begin;
update public.workout_templates set title = source ->> 'original_title', source = source - 'original_title', updated_at = clock_timestamp()
  where source ? 'original_title' and title_en is not null;
create or replace function public.save_workout_template(p_template_id uuid, p_expected_updated_at timestamptz, p_template jsonb, p_items jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := fxa_private.require_role(array['admin', 'manager', 'trainer', 'nutrition_coach']);
  v_template public.workout_templates%rowtype;
begin
  perform fxa_private.check_workout_items(p_items);
  if char_length(btrim(coalesce(p_template ->> 'title', ''))) not between 1 and 120 then
    raise exception 'The template needs a title.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) i
    where not exists (select 1 from public.workout_exercises e where e.id = nullif(i ->> 'exercise_id', '')::uuid)
  ) then
    raise exception 'Exercise not found.';
  end if;

  if p_template_id is null then
    insert into public.workout_templates (title, description, level, created_by)
    values (btrim(p_template ->> 'title'), nullif(btrim(p_template ->> 'description'), ''), nullif(p_template ->> 'level', ''), v_user)
    returning * into v_template;
  else
    select * into v_template from public.workout_templates where id = p_template_id for update;
    if v_template.id is null then
      raise exception 'Workout template not found.';
    end if;
    if p_expected_updated_at is distinct from v_template.updated_at then
      raise exception 'WORKOUT_CHANGED' using errcode = 'P0001';
    end if;
    update public.workout_templates
       set title = btrim(p_template ->> 'title'), description = nullif(btrim(p_template ->> 'description'), ''),
           level = nullif(p_template ->> 'level', ''), updated_at = clock_timestamp()
     where id = v_template.id;
    delete from public.workout_template_items where template_id = v_template.id;
  end if;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;
update public.workout_templates set goal = null where goal is not null;
alter table public.workout_templates drop column if exists goal_en, drop column if exists title_en, drop column if exists minutes;
drop table if exists public.workout_programs;
commit;
