-- Basic Hyper: 1 program, 24 separate workouts, 168 main rows and the optional GPP rows, in the workout library.
-- Made by scripts/basic-hyper-import/build.py; change the data there, not here. program.json is the expected result.
--
-- Data only; needs 20270117100000. All or nothing, and safe to run again: what is already there is left alone.
-- Existing exercises are reused by name and never changed. Nothing is assigned to a client.
do $import$
declare
  v_exercises constant jsonb := $json${{EXERCISES}}$json$;
  -- Exercises 1 to 7 of each day; the same in all four weeks.
  v_days constant jsonb := $json${{DAYS}}$json$;
  -- Sets x reps by week and place, then what week 2 does differently (week/day/place).
  v_main constant jsonb := $json${{MAIN}}$json$;
  v_exceptions constant jsonb := $json${{EXCEPTIONS}}$json$;
  v_guide constant jsonb := $json${{GUIDE}}$json$;
  v_twice constant jsonb := $json${{TWO}}$json$;
  v_gpp constant jsonb := $json${{GPP}}$json$;
  v_ids jsonb := '{}'; v_info jsonb := '{}'; e jsonb; g jsonb; b jsonb; v_plan jsonb; v_rx jsonb;
  v_id uuid; v_found integer; v_key text; v_text text; v_reps text; v_sets integer; v_steps integer[]; v_rest integer;
  w integer; d integer; n integer; k integer; v_place integer; v_source text;
begin
  for e in select value from jsonb_array_elements(v_exercises) loop
    select count(*), (array_agg(x.id order by x.is_active desc, x.created_at))[1] into v_found, v_id from public.workout_exercises x
      where lower(btrim(coalesce(e ->> 'existing', e ->> 'name_en'))) in (lower(btrim(x.name_en)), lower(btrim(x.name)));
    if e ? 'existing' and v_found <> 1 then raise exception 'Expected one library exercise named %, found %.', e ->> 'existing', v_found; end if;
    if v_id is null then
      v_id := md5('fxa-bh/' || (e ->> 'key'))::uuid;
      insert into public.workout_exercises (id, name, name_en, category, equipment, video_url)
        values (v_id, e ->> 'name', e ->> 'name_en', e ->> 'category', e ->> 'equipment', e ->> 'video_url');
    end if;
    v_ids := v_ids || jsonb_build_object(e ->> 'key', v_id);
    v_info := v_info || jsonb_build_object(e ->> 'key', e);
  end loop;

  insert into public.workout_programs (name, title, title_en, goal, goal_en, how_to, how_to_en, position, goals, days_per_week, weeks, program_key, revision)
  select 'BH-01', 'Basic Hyper', 'Basic Hyper', 'Tăng cơ (hypertrophy)', 'Hypertrophy',
    '4 tuần, mỗi tuần 6 ngày, tập lần lượt từng buổi. Bài 5 và 6 luôn là superset. Sau bài chính có phần GPP không bắt buộc: tick chọn 4 trong 6 bài nhóm A, 1 trong 3 bài nhóm B, và superset tay ở nhóm C.',
    '4 weeks, 6 days a week, one workout after another. Exercises 5 and 6 are always a superset. After the main work there is optional GPP: tick 4 of 6 in group A, 1 of 3 in group B, and the arms superset in group C.',
    (select coalesce(max(position), 0) + 1 from public.workout_programs), array['muscle'], 6, 4, 'fxa-basic-hyper-v1', 1
  where not exists (select 1 from public.workout_programs where program_key = 'fxa-basic-hyper-v1');

  for w in 1..4 loop for d in 1..6 loop
    v_source := format('fxa-bh/w%sd%s', w, d);
    continue when exists (select 1 from public.workout_templates where source_key = v_source);
    insert into public.workout_templates (title, title_en, program, program_day, program_extra, source_key, source, plan, status, is_active)
      values (format('Tuần %s · Ngày %s', w, d), format('Week %s · Day %s', w, d), (select name from public.workout_programs where program_key = 'fxa-basic-hyper-v1'), (w - 1) * 6 + d, false,
        v_source, '{"original_title": "Basic Hyper"}', jsonb_build_object('session_key', v_source, 'order', (w - 1) * 6 + d, 'program_key', 'fxa-basic-hyper-v1', 'week', w, 'day', d), 'ready', true)
      returning id into v_id;
    v_place := 0;
    -- Group 0 is the main work; 1 to 3 are GPP A, B and C.
    for k in 0..3 loop
      g := v_gpp -> (k - 1);
      for n in 1..case when k = 0 then 7 else jsonb_array_length(g -> 'exercises') end loop
        if k = 0 then
          v_key := v_days -> (d - 1) ->> (n - 1);
          v_text := coalesce(v_exceptions ->> format('%s/%s/%s', w, d, n), v_main -> (w - 1) ->> (n - 1));
          b := case when n < 5 then '{"block_name": "1–4", "block_type": "straight_set", "order": 1, "optional": false}'
            when n < 7 then '{"block_name": "5–6", "block_type": "superset", "order": 2, "optional": false}'
            else '{"block_name": "7", "block_type": "straight_set", "order": 3, "optional": false}' end::jsonb;
        else
          v_key := g -> 'exercises' ->> (n - 1);
          v_text := g -> 'weeks' ->> (w - 1);
          b := jsonb_build_object('block_name', g -> 'name', 'block_type', g -> 'type', 'order', 3 + k, 'optional', false, 'choose', g -> 'choose');
        end if;
        e := v_info -> v_key;
        v_sets := split_part(v_text, '×', 1)::integer;
        v_reps := regexp_replace(split_part(v_text, '×', 2), 's$', '');
        v_steps := string_to_array(replace(v_reps, 'RM', ''), '-')::integer[];
        v_rest := null;
        v_rx := jsonb_build_object('quantity_unit', case when v_text like '%s' then 'seconds' else 'reps' end, 'per_side', false,
          'quantity_range', (select jsonb_build_object('min', min(s), 'max', max(s)) from unnest(v_steps) s));
        if cardinality(v_steps) > 1 or v_reps like '%RM' then v_rx := v_rx || jsonb_build_object('text', v_reps); end if;
        if cardinality(v_steps) > 1 then
          v_rest := 60;
          v_rx := v_rx || jsonb_build_object('rest_after_set_seconds_range', '{"min": 60, "max": 90}'::jsonb,
            'reps_by_set', (select jsonb_agg(s order by round, place) from generate_series(1, v_sets) round, unnest(v_steps) with ordinality x(s, place)));
        end if;
        if g ->> 'rpe' is not null then v_rx := v_rx || jsonb_build_object('rpe', g -> 'rpe'); end if;
        v_plan := jsonb_build_object('block', b, 'order', n, 'source_name', e -> 'label', 'how', jsonb_build_object('vi', e -> 'vi', 'en', e -> 'en'), 'prescription', v_rx,
          'start', jsonb_build_object('sets', v_sets, 'reps', v_reps, 'rest_seconds', v_rest));
        -- Week 4 has no Pyramid, so exercise 2 has no instruction there.
        if k = 0 and n <= 4 and not (n = 2 and w = 4) then
          v_plan := v_plan || jsonb_build_object('guide', case when v_exceptions ? format('%s/%s/%s', w, d, n)
            then jsonb_build_object('vi', (v_guide -> (n - 1) ->> 'vi') || (v_twice ->> 'vi'), 'en', (v_guide -> (n - 1) ->> 'en') || (v_twice ->> 'en')) else v_guide -> (n - 1) end);
        end if;
        if e ? 'alt' then v_plan := v_plan || jsonb_build_object('substitution_candidates_en', jsonb_build_array(e -> 'alt')); end if;
        if e ? 'video' then v_plan := v_plan || jsonb_build_object('source_video', e -> 'video'); end if;
        insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, plan) values (v_id, v_place, (v_ids ->> v_key)::uuid, v_sets, v_reps, v_rest, v_plan);
        v_place := v_place + 1;
      end loop;
    end loop;
  end loop; end loop;
end $import$;
