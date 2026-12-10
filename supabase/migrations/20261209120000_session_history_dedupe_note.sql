-- FXA: stop duplicating Session Content into Trainer Note.
-- Root cause: trg_fxa_session_history_legacy_note_compat (20260903) copied
-- session_content into trainer_note on every insert, so history pages showed
-- the same text twice. Readers now fall back to session_content, so the copy
-- is no longer needed.
--
-- DEPLOY ORDER: ship the app code that uses lib/sessionRecord.ts FIRST,
-- then run this migration.

drop trigger if exists trg_fxa_session_history_legacy_note_compat on public.session_history;
drop function if exists public.fxa_session_history_legacy_note_compat();

-- Guard: a note identical to the content is never stored.
create or replace function public.fxa_session_history_dedupe_note()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.trainer_note := nullif(btrim(coalesce(new.trainer_note, '')), '');
  if new.trainer_note is not null
     and new.trainer_note = nullif(btrim(coalesce(new.session_content, '')), '') then
    new.trainer_note := null;
  end if;
  return new;
end;
$$;

create trigger trg_fxa_session_history_dedupe_note
before insert or update of session_content, trainer_note
on public.session_history
for each row
execute function public.fxa_session_history_dedupe_note();

-- Clean existing duplicates. The nutrition sync trigger is paused so follow-up
-- reports edited by coaches are not overwritten by this cleanup.
alter table public.session_history disable trigger trg_sync_nutrition_scan_to_follow_report;

update public.session_history
set trainer_note = null
where nullif(btrim(coalesce(trainer_note, '')), '') is not null
  and btrim(trainer_note) = btrim(coalesce(session_content, ''));

alter table public.session_history enable trigger trg_sync_nutrition_scan_to_follow_report;
