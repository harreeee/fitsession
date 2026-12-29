-- Undo of 20270113100000_scan_finishes_saved_session.sql. Deploy the earlier app version first.
-- Sessions already charged stay; notes saved but not scanned yet are lost.
begin;
create or replace function pg_temp.patch_function(p_schema text, p_name text, p_from text, p_to text)
returns void language plpgsql as $$
declare v_def text;
begin
  select pg_get_functiondef(p.oid) into strict v_def from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = p_schema and p.proname = p_name;
  if strpos(v_def, p_to) > 0 then return;
  elsif strpos(v_def, p_from) > 0 then execute replace(v_def, p_from, p_to);
  else raise exception 'Unexpected text in %. Nothing was changed.', p_name;
  end if;
end;
$$;

select pg_temp.patch_function('public', 'save_client_workout_items', 'not public.fxa_can_scan_client(v_workout.client_id)', 'not public.fxa_can_coach_client(v_workout.client_id)');
select pg_temp.patch_function('fxa_private', 'require_program_coach', 'not public.fxa_can_scan_client(p_client)', 'not public.fxa_can_coach_client(p_client)');
select pg_temp.patch_function('fxa_private', 'require_workout_recorder', 'or not public.fxa_can_scan_client(p_workout.client_id) then', $b$or not (public.fxa_can_coach_client(p_workout.client_id) or (p_workout.mode = 'pt' and public.fxa_can_scan_client(p_workout.client_id))) then$b$);
select pg_temp.patch_function('public', 'finish_online_workout', 'coalesce(fxa_private.session_lines(v_session), btrim(p_notes))', 'coalesce(v_content, btrim(p_notes))');
select pg_temp.patch_function('public', 'log_workout_session', $a$    if v_item.id is null and v_set ->> 'item_id' is null and public.current_user_role() <> 'client' then
      select x.name, x.name_en into v_item.exercise_name, v_item.exercise_name_en from public.workout_exercises x where x.id = (v_set ->> 'exercise_id')::uuid;
    end if;
    if v_item.exercise_name is null then$a$, '    if v_item.id is null then');
drop policy if exists client_workouts_coach_update on public.client_workouts;
create policy client_workouts_coach_update on public.client_workouts for update to authenticated
  using (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id))
  with check (public.current_user_role() <> 'manager' and public.fxa_can_coach_client(client_id));
drop policy if exists client_workout_items_coach_write on public.client_workout_items;
create policy client_workout_items_coach_write on public.client_workout_items for all to authenticated
  using (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)))
  with check (public.current_user_role() <> 'manager' and exists (select 1 from public.client_workouts w where w.id = client_workout_id and public.fxa_can_coach_client(w.client_id)));
drop function if exists public.finish_saved_session(text, uuid);
drop function if exists public.client_sessions_left(uuid[]);
drop function if exists public.start_session_workout(uuid, uuid, text);
drop function if exists public.keep_client_workout(uuid, uuid, text, jsonb);
drop function if exists public.save_session_note(uuid, uuid, text, text);
drop function if exists public.sessions_to_scan();
drop function if exists fxa_private.last_saved(uuid, uuid);
drop function if exists fxa_private.session_lines(uuid);
drop table if exists fxa_private.saved_notes;
commit;
