-- Undo of 20270117110000_basic_hyper_import. Copies already given to clients or trainers, and records, stay.
begin;
create temp table bh_exercises on commit drop as
  select distinct i.exercise_id as id from public.workout_template_items i join public.workout_templates t on t.id = i.template_id where t.source_key like 'fxa-bh/%';
delete from public.workout_templates where source_key like 'fxa-bh/%';
delete from public.workout_programs where program_key = 'fxa-basic-hyper-v1';
-- Only exercises this import made (their id says so) and nobody uses.
delete from public.workout_exercises e
  where e.id in (select md5('fxa-bh/' || k)::uuid from unnest(array['hammer-bench-press','incline-smith-bench-press','close-grip-cable-row','wide-grip-cable-row','front-raise','straight-arm-pulldown','wide-grip-lat-pulldown','close-grip-lat-pulldown','block-pull-7cm','pull-up-negative','triceps-extension','abs-roller','machine-lat-pulldown','cable-chest-fly','chin-up-negative','cable-pull-apart','db-arnold-press','plate-front-raise','reverse-lunge','glute-kickback','weighted-plank','alt/incline-smith-bench-press','alt/machine-lat-pulldown','alt/t-bar-row','alt/hack-squat']) k)
    and not exists (select 1 from public.workout_template_items i where i.exercise_id = e.id)
    and not exists (select 1 from public.client_workout_items i where i.exercise_id = e.id);
commit;
