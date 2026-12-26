-- Clear names, goals and instructions for the workout library.
--
-- Additive. Needs 20261227110000_workout_program_import. Exercises, sets, reps and rest of the
-- 21 imported workouts are not touched; each original title is kept in source.original_title.
-- A workout that staff already renamed keeps its title. Clients' own copies do not change.

begin;

create table if not exists public.workout_programs (
  name text primary key check (char_length(btrim(name)) between 1 and 60),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  title_en text check (title_en is null or char_length(title_en) <= 120),
  goal text check (goal is null or char_length(goal) <= 200),
  goal_en text check (goal_en is null or char_length(goal_en) <= 200),
  how_to text check (how_to is null or char_length(how_to) <= 1000),
  how_to_en text check (how_to_en is null or char_length(how_to_en) <= 1000),
  position integer not null default 100,
  updated_at timestamptz not null default now()
);
alter table public.workout_programs enable row level security;
revoke all on public.workout_programs from public, anon, authenticated;
drop policy if exists workout_programs_staff_read on public.workout_programs;
drop policy if exists workout_programs_staff_insert on public.workout_programs;
drop policy if exists workout_programs_staff_update on public.workout_programs;
create policy workout_programs_staff_read on public.workout_programs for select to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_programs_staff_insert on public.workout_programs for insert to authenticated
  with check ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));
create policy workout_programs_staff_update on public.workout_programs for update to authenticated
  using ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'))
  with check ((select public.current_user_role()) in ('admin', 'manager', 'trainer', 'nutrition_coach'));
grant select, insert, update on public.workout_programs to authenticated;
grant all on public.workout_programs to service_role;

alter table public.workout_templates add column if not exists goal text;
alter table public.workout_templates add column if not exists goal_en text;
alter table public.workout_templates add column if not exists title_en text;
alter table public.workout_templates add column if not exists minutes smallint;
alter table public.workout_templates drop constraint if exists workout_templates_goal_en_check;
alter table public.workout_templates drop constraint if exists workout_templates_title_en_check;
alter table public.workout_templates drop constraint if exists workout_templates_minutes_check;
alter table public.workout_templates add constraint workout_templates_goal_en_check check (goal_en is null or char_length(goal_en) <= 60);
alter table public.workout_templates add constraint workout_templates_title_en_check check (title_en is null or char_length(title_en) <= 120);
alter table public.workout_templates add constraint workout_templates_minutes_check check (minutes is null or minutes between 1 and 300);

insert into public.workout_programs (name, position, title, title_en, goal, goal_en, how_to, how_to_en) values
  ('Day 1–6', 1, 'Mông, chân và thân trên', 'Glutes, legs and upper body', 'Tăng cơ mông và chân, có thêm 2 buổi thân trên', 'Build glutes and legs, with 2 upper-body days', 'Tập tại phòng gym, lần lượt từ Ngày 1 đến Ngày 6. Mỗi buổi khoảng 52–64 phút, bắt đầu bằng bài kích hoạt bụng.', 'At the gym, in order from Day 1 to Day 6. About 52–64 minutes each, starting with core activation.'),
  ('GM-01', 2, 'Toàn thân 2 buổi + cardio', 'Full body, 2 days + cardio', 'Sức mạnh toàn thân và sức bền tim mạch', 'Full-body strength and cardio base', 'Tập tại phòng gym. Mỗi tuần: buổi A, buổi B, và đi bộ dốc 30 phút vào thứ 3, 5, 7. Mỗi buổi khoảng 40 phút.', 'At the gym. Each week: session A, session B, and a 30-minute incline walk on Tue, Thu and Sat. About 40 minutes each.'),
  ('GM-02', 3, 'Toàn thân tại nhà', 'Full body at home', 'Tập đủ toàn thân tại nhà với tạ đơn và dây', 'Full-body training at home with dumbbells and a band', 'Tập tại nhà: buổi A và B khoảng 36 phút, buổi C 20 phút. Ngày không có buổi chính thì đi bộ nhẹ 20–30 phút.', 'At home: sessions A and B take about 36 minutes, session C 20. On other days, walk lightly for 20–30 minutes.'),
  ('GM-03', 4, 'Sức mạnh thân trên / thân dưới', 'Upper / lower strength', 'Tăng sức mạnh với tạ nặng, chia thân trên và thân dưới', 'Get stronger with heavy lifts, split upper and lower', 'Tập tại phòng gym, 4 buổi: Thân dưới A, Thân dưới B, Thân trên A, Thân trên B. Đi bộ dốc 30 phút vào thứ 4 và thứ 7.', 'At the gym, 4 sessions: Lower A, Lower B, Upper A, Upper B. A 30-minute incline walk on Wed and Sat.'),
  ('GM-04', 5, 'Toàn thân nhẹ nhàng, không kiệt sức', 'Gentle full body, never exhausting', 'Khỏe hơn và còn sức sau buổi tập', 'Get fitter and still have energy after training', '2 buổi chính 45 phút, luôn chừa 3–4 lần. Buổi Mini 20 phút tại nhà chỉ dùng cho tuần 5–8. Tăng dần số bước mỗi ngày.', '2 main sessions of 45 minutes, always 3–4 reps in reserve. The 20-minute home Mini is for weeks 5–8 only. Build daily steps gradually.')
on conflict (name) do nothing;

update public.workout_templates t
   set source = coalesce(t.source, '{}'::jsonb) || jsonb_build_object('original_title', v.original),
       title = v.title, title_en = v.title_en, goal = v.goal, goal_en = v.goal_en, minutes = v.minutes, updated_at = clock_timestamp()
  from (values
    ('fxa-21/01', 'Day 1 (Lower A: Glute & Hamstring, Heavy)', 'Ngày 1 · Mông và đùi sau (tạ nặng)', 'Day 1 · Glutes and hamstrings (heavy)', 'Tăng sức mạnh mông và đùi sau', 'Stronger glutes and hamstrings', 56::integer),
    ('fxa-21/02', 'Day 2 (Upper A: Push - Chest/Shoulders/Triceps)', 'Ngày 2 · Ngực, vai, tay sau', 'Day 2 · Chest, shoulders, triceps', 'Phát triển nhóm cơ đẩy thân trên', 'Build the upper-body push muscles', 52::integer),
    ('fxa-21/03', 'Day 3-4', 'Ngày 3–4 · Đùi trước và mông', 'Day 3–4 · Quads and glutes', 'Phát triển đùi trước và mông', 'Build quads and glutes', 59::integer),
    ('fxa-21/04', 'Day 5', 'Ngày 5 · Lưng, tay trước, vai sau', 'Day 5 · Back, biceps, rear shoulders', 'Phát triển lưng và tay trước', 'Build the back and biceps', 52::integer),
    ('fxa-21/05', 'Day 6', 'Ngày 6 · Mông và bụng với tạ', 'Day 6 · Glutes and weighted abs', 'Tăng cơ mông, bụng khỏe hơn', 'Grow glutes, stronger abs', 64::integer),
    ('fxa-21/06', 'GM-01 Buổi A — Squat + Push', 'GM-01 A · Toàn thân, trọng tâm squat và đẩy', 'GM-01 A · Full body, squat and push focus', 'Sức mạnh chân và nhóm cơ đẩy', 'Leg and push strength', 41::integer),
    ('fxa-21/07', 'GM-01 Buổi B — Hinge + Pull', 'GM-01 B · Toàn thân, trọng tâm deadlift và kéo', 'GM-01 B · Full body, deadlift and pull focus', 'Sức mạnh mông, đùi sau và lưng', 'Glute, hamstring and back strength', 39::integer),
    ('fxa-21/08', 'GM-01 Cardio — Zone 2 + Bước đi', 'GM-01 Cardio · Đi bộ dốc 30 phút (thứ 3, 5, 7)', 'GM-01 Cardio · 30-minute incline walk (Tue, Thu, Sat)', 'Sức bền tim mạch, vùng nhịp tim 2', 'Cardio base, heart-rate zone 2', 34::integer),
    ('fxa-21/09', 'GM-02 Bước đi — Mục tiêu 7.000–9.000 bước', 'GM-02 Mỗi ngày · Đi 7.000–9.000 bước', 'GM-02 Daily · Walk 7,000–9,000 steps', 'Vận động đều mỗi ngày', 'Move every day', null::integer),
    ('fxa-21/10', 'GM-02 Buổi A — Full-body tại nhà', 'GM-02 A · Toàn thân tại nhà: squat và chèo tạ', 'GM-02 A · Full body at home: squat and row', 'Toàn thân với tạ đơn', 'Full body with dumbbells', 36::integer),
    ('fxa-21/11', 'GM-02 Buổi B — Full-body tại nhà', 'GM-02 B · Toàn thân tại nhà: tập từng bên chân', 'GM-02 B · Full body at home: single-leg work', 'Cân bằng hai bên, bên yếu tập trước', 'Balance both sides, weaker side first', 36::integer),
    ('fxa-21/12', 'GM-02 Buổi C — Conditioning 20 phút', 'GM-02 C · Tập xoay vòng 20 phút tại nhà', 'GM-02 C · 20-minute home circuit', 'Tăng thể lực trong thời gian ngắn', 'Conditioning in a short time', 20::integer),
    ('fxa-21/13', 'GM-03 Cardio — Zone 2 + Bước đi', 'GM-03 Cardio · Đi bộ dốc 30 phút (thứ 4, 7)', 'GM-03 Cardio · 30-minute incline walk (Wed, Sat)', 'Sức bền tim mạch, vùng nhịp tim 2', 'Cardio base, heart-rate zone 2', 34::integer),
    ('fxa-21/14', 'GM-03 Lower A', 'GM-03 Thân dưới A · Squat tạ nặng', 'GM-03 Lower A · Heavy squat', 'Sức mạnh chân, trọng tâm squat', 'Leg strength, squat focus', 43::integer),
    ('fxa-21/15', 'GM-03 Lower B', 'GM-03 Thân dưới B · Deadlift tạ nặng', 'GM-03 Lower B · Heavy deadlift', 'Sức mạnh mông và đùi sau, trọng tâm deadlift', 'Glute and hamstring strength, deadlift focus', 57::integer),
    ('fxa-21/16', 'GM-03 Upper A', 'GM-03 Thân trên A · Đẩy ngực, đẩy vai và lưng', 'GM-03 Upper A · Bench, overhead press and back', 'Sức mạnh ngực, vai và lưng', 'Chest, shoulder and back strength', 47::integer),
    ('fxa-21/17', 'GM-03 Upper B', 'GM-03 Thân trên B · Đẩy ngực tạ nặng và lưng', 'GM-03 Upper B · Heavy bench and back', 'Sức mạnh đẩy ngực và kéo lưng', 'Bench and pulling strength', 45::integer),
    ('fxa-21/18', 'GM-04 Bước đi — Mục tiêu bước đi hằng ngày', 'GM-04 Mỗi ngày · Tăng dần tới 7.000–9.000 bước', 'GM-04 Daily · Build up to 7,000–9,000 steps', 'Vận động đều, tăng theo sức', 'Move daily, build up gradually', null::integer),
    ('fxa-21/19', 'GM-04 Buổi Chính 1 — Full-body 45 phút', 'GM-04 Buổi chính 1 · Toàn thân: squat và mông', 'GM-04 Main 1 · Full body: squat and glutes', 'Khỏe toàn thân, không tập kiệt sức', 'Full-body fitness, never to exhaustion', 45::integer),
    ('fxa-21/20', 'GM-04 Buổi Chính 2 — Full-body 45 phút', 'GM-04 Buổi chính 2 · Toàn thân: deadlift, lưng, tay', 'GM-04 Main 2 · Full body: deadlift, back, arms', 'Khỏe toàn thân, không tập kiệt sức', 'Full-body fitness, never to exhaustion', 45::integer),
    ('fxa-21/21', 'GM-04 Buổi Mini M — Tại nhà 20 phút', 'GM-04 Mini · 20 phút tại nhà (tuần 5–8)', 'GM-04 Mini · 20 minutes at home (weeks 5–8)', 'Giữ nhịp tập khi ít thời gian', 'Keep the habit when time is short', 20::integer)
  ) as v(key, original, title, title_en, goal, goal_en, minutes)
 where t.source_key = v.key and t.title = v.original;

-- Same function as before, now also saving program, goal, English title and minutes.
-- A key the form does not send keeps its value, so an older open page loses nothing.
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
  update public.workout_templates
     set program = case when p_template ? 'program' then nullif(btrim(p_template ->> 'program'), '') else program end,
         title_en = case when p_template ? 'title_en' then nullif(btrim(p_template ->> 'title_en'), '') else title_en end,
         goal = case when p_template ? 'goal' then nullif(btrim(p_template ->> 'goal'), '') else goal end,
         goal_en = case when p_template ? 'goal_en' then nullif(btrim(p_template ->> 'goal_en'), '') else goal_en end,
         minutes = case when p_template ? 'minutes' then nullif(p_template ->> 'minutes', '')::integer else minutes end
   where id = v_template.id;

  insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, notes)
  select v_template.id, i.ord - 1, (i.v ->> 'exercise_id')::uuid, (i.v ->> 'sets')::integer, btrim(i.v ->> 'reps'),
         (i.v ->> 'rest_seconds')::integer, nullif(btrim(i.v ->> 'notes'), '')
  from jsonb_array_elements(p_items) with ordinality as i(v, ord);

  return v_template.id;
end;
$$;
revoke all on function public.save_workout_template(uuid, timestamptz, jsonb, jsonb) from public, anon;
grant execute on function public.save_workout_template(uuid, timestamptz, jsonb, jsonb) to authenticated, service_role;

commit;
