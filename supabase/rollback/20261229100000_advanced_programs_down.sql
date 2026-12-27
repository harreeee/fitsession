-- Undoes 20261229100000_advanced_programs: removes NC-01 to NC-07, the exercises only they used and
-- the filter columns. Copies already given to clients, and their records, stay.
begin;
create temp table advanced_exercises on commit drop as
  select distinct i.exercise_id as id from public.workout_template_items i join public.workout_templates t on t.id = i.template_id where t.source_key like 'fxa-adv/%';
delete from public.workout_templates where source_key like 'fxa-adv/%';
delete from public.workout_exercises e using advanced_exercises x
  where e.id = x.id and e.id = md5('fxa-exercise/' || e.name_en)::uuid
    and not exists (select 1 from public.workout_template_items i where i.exercise_id = e.id)
    and not exists (select 1 from public.client_workout_items i where i.exercise_id = e.id);
delete from public.workout_programs p where p.name like 'NC-0_' and not exists (select 1 from public.workout_templates t where t.program = p.name);
alter table public.workout_programs drop constraint if exists workout_programs_facts_check;
alter table public.workout_programs drop column if exists goals, drop column if exists level, drop column if exists days_per_week, drop column if exists weeks,
  drop column if exists place, drop column if exists best_for, drop column if exists best_for_en;
commit;
