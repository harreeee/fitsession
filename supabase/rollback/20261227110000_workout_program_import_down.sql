-- Undo of 20261227110000_workout_program_import.sql. Removes the imported library workouts and the
-- exercises only they used. Copies already given to clients, and their records, stay.
begin;
create temp table imported_exercises on commit drop as
  select distinct i.exercise_id as id from public.workout_template_items i join public.workout_templates t on t.id = i.template_id where t.source_key like 'fxa-21/%';
delete from public.workout_templates where source_key like 'fxa-21/%';
delete from public.workout_exercises e using imported_exercises x
  where e.id = x.id and e.id = md5('fxa-exercise/' || e.name_en)::uuid
    and not exists (select 1 from public.workout_template_items i where i.exercise_id = e.id)
    and not exists (select 1 from public.client_workout_items i where i.exercise_id = e.id);
commit;
