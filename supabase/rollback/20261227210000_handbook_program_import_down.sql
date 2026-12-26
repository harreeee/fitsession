-- Undo of 20261227210000_handbook_program_import.sql. Removes the handbook programs, their library
-- workouts, and the exercises only they used. Copies already given to clients, and records, stay.
begin;
create temp table handbook_exercises on commit drop as
  select distinct i.exercise_id as id from public.workout_template_items i join public.workout_templates t on t.id = i.template_id where t.source_key like 'fxa-hb/%';
delete from public.workout_templates where source_key like 'fxa-hb/%';
delete from public.workout_programs where program_key like 'fxa-hb-%';
delete from public.workout_exercises e using handbook_exercises x
  where e.id = x.id and e.id = md5('fxa-exercise/' || e.name_en)::uuid
    and e.name_en in ('World''s Greatest Stretch', 'Band Scapular Retraction', 'Box Squat', 'Split Squat', 'Seated Leg Curl', 'Machine Chest Press',
      'Half-Kneeling Landmine Press', 'Suitcase Carry', 'Side Plank', 'Rack Pull', 'One-Arm Cable Row', 'Step-Up', 'Mountain Climber', 'Floor Crunch',
      'Battle Rope', 'Barbell Row', 'Leg Extension', 'Cable Hip Abduction', 'McGill Curl-Up', 'Band Scapular Depression', 'Wall Slide')
    and not exists (select 1 from public.workout_template_items i where i.exercise_id = e.id)
    and not exists (select 1 from public.client_workout_items i where i.exercise_id = e.id);
commit;
