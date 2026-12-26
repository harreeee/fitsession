-- Programs for library workouts, and where an imported workout came from.
-- Additive. program groups the workouts of one plan; source_key stops a second import.
begin;
alter table public.workout_templates add column if not exists program text;
alter table public.workout_templates add column if not exists source_key text;
alter table public.workout_templates add column if not exists source jsonb;
alter table public.workout_templates drop constraint if exists workout_templates_program_check;
alter table public.workout_templates add constraint workout_templates_program_check check (program is null or char_length(btrim(program)) between 1 and 60);
create unique index if not exists workout_templates_source_key on public.workout_templates (source_key);
commit;
