-- Basic Hyper: 1 program, 24 separate workouts, 168 main rows and the optional GPP rows, in the workout library.
-- Made by scripts/basic-hyper-import/build.py; change the data there, not here. program.json is the expected result.
--
-- Data only; needs 20270117100000. All or nothing, and safe to run again: what is already there is left alone.
-- Existing exercises are reused by name and never changed. Nothing is assigned to a client.
do $import$
declare
  v_exercises constant jsonb := $json$[
{"key":"cable-fly","label":"Cable Fly","vi":"Đứng giữa hai cáp, khép tay vòng cung trước ngực rồi mở ra chậm.","en":"Stand between the cables, bring the hands together in an arc, then open slowly.","existing":"Standing Cable Fly","swap":["Machine Chest Fly","Dumbbell Chest Fly"]},
{"key":"hammer-bench-press","label":"Hammer Bench Press","vi":"Tựa lưng chắc vào ghế, đẩy tay cầm ra trước rồi hạ về có kiểm soát.","en":"Back firm on the pad, press the handles away, lower with control.","name":"Đẩy ngực máy Hammer","name_en":"Hammer Bench Press","category":"chest","equipment":"machine","swap":["Machine Chest Press","Dumbbell bench press"]},
{"key":"incline-smith-bench-press","label":"Incline Smith/Machine Bench Press","vi":"Ghế dốc lên, hạ thanh xuống ngực trên rồi đẩy lên.","en":"Incline bench, lower the bar to the upper chest, press up.","name":"Đẩy ngực dốc lên máy Smith","name_en":"Incline Smith Bench Press","category":"chest","equipment":"machine","swap":["Incline Machine Bench Press","Dumbbell Incline Bench Press"]},
{"key":"db-pec-fly","label":"DB Pec Fly","vi":"Nằm ghế, mở tay hơi cong khuỷu tới khi ngực căng rồi khép lại.","en":"Lying down, open the arms with soft elbows until the chest stretches, then close.","existing":"Dumbbell Chest Fly","swap":["Machine Chest Fly","Standing Cable Fly"]},
{"key":"close-grip-cable-row","label":"Close Grip Cable Row","vi":"Nắm hẹp, kéo tay cầm về bụng, khuỷu sát người.","en":"Narrow grip, pull to the stomach, elbows close to the body.","name":"Chèo cáp nắm hẹp","name_en":"Close Grip Cable Row","category":"back","equipment":"cable","swap":["Seated cable row","Chest Supported Row"]},
{"key":"wide-grip-cable-row","label":"Wide Grip Cable Row","vi":"Nắm rộng, kéo thanh về bụng trên, ép hai bả vai.","en":"Wide grip, pull to the upper stomach, squeeze the shoulder blades.","name":"Chèo cáp nắm rộng","name_en":"Wide Grip Cable Row","category":"back","equipment":"cable","swap":["Seated cable row","Chest Supported Row"]},
{"key":"db-shrug","label":"DB Shrug","vi":"Tay thẳng, nâng vai về phía tai rồi hạ chậm.","en":"Arms straight, lift the shoulders toward the ears, lower slowly.","existing":"Dumbbell Shrug","swap":["Farmer carry"],"video":"https://www.youtube.com/watch?v=kfbS8bJmnN0"},
{"key":"front-raise","label":"Front Raise","vi":"Nâng tay ra trước tới ngang vai, không vung người.","en":"Raise the arms in front to shoulder height without swinging.","name":"Nâng tạ trước mặt","name_en":"Front Raise","category":"shoulders","swap":["Plate Front Raise","Barbell Front Raise"]},
{"key":"machine-ohp","label":"Machine OHP","vi":"Tựa lưng vào ghế, đẩy tay cầm qua đầu rồi hạ chậm.","en":"Back on the pad, press the handles overhead, lower slowly.","existing":"Machine Shoulder Press","swap":["Dumbbell Seated Shoulder Press","Barbell Seated Shoulder Press"]},
{"key":"dip-machine","label":"Dip Machine","vi":"Ngồi thẳng, đẩy tay cầm xuống tới khi tay gần thẳng.","en":"Sit tall, push the handles down until the arms are almost straight.","existing":"Machine Seated Dip","swap":["Dips","Triceps pushdown"]},
{"key":"straight-arm-pulldown","label":"Straight Arm Pulldown","vi":"Tay gần thẳng, kéo thanh từ ngang mặt xuống đùi bằng cơ xô.","en":"Arms almost straight, pull the bar from face height to the thighs with the lats.","name":"Kéo cáp xuống tay thẳng","name_en":"Straight Arm Pulldown","category":"back","equipment":"cable","video_url":"https://www.youtube.com/watch?v=16HCKreYpcA","swap":["Dumbbell Pullover","Lat pulldown"]},
{"key":"wide-grip-lat-pulldown","label":"Wide Grip Lat Pulldown","vi":"Nắm rộng hơn vai, kéo thanh xuống ngực trên.","en":"Grip wider than the shoulders, pull the bar to the upper chest.","name":"Kéo cáp xuống nắm rộng","name_en":"Wide Grip Lat Pulldown","category":"back","equipment":"machine","swap":["Lat Pull Down Pronated Grip","Machine Lat Pulldown"]},
{"key":"close-grip-lat-pulldown","label":"Close Grip Lat Pulldown","vi":"Nắm hẹp, kéo xuống ngực trên, khuỷu đi sát người.","en":"Narrow grip, pull to the upper chest, elbows close to the body.","name":"Kéo cáp xuống nắm hẹp","name_en":"Close Grip Lat Pulldown","category":"back","equipment":"machine","video_url":"https://www.youtube.com/watch?v=SOmd683e2Y8","swap":["V-Bar Lat Pulldown","Neutral Grip Lat Pulldown"]},
{"key":"face-pull","label":"Face Pull","vi":"Kéo dây thừng về phía mặt, khuỷu cao, mở vai ra sau.","en":"Pull the rope toward the face, elbows high, shoulders open.","existing":"Cable Rope Face Pull","swap":["Band Face Pulls","Machine Reverse Fly"]},
{"key":"leg-curl","label":"Leg Curl","vi":"Ngồi máy, gập gối kéo đệm xuống rồi trả về chậm.","en":"Seated on the machine, curl the pad down, return slowly.","existing":"Seated Leg Curl","swap":["Machine Lying Leg Curl"]},
{"key":"block-pull-7cm","label":"Block Pull 7cm","vi":"Kê tạ cao 7 cm, giữ lưng thẳng, đẩy sàn và đứng lên.","en":"Bar raised 7 cm on blocks, flat back, push the floor away and stand up.","name":"Deadlift kê bục 7 cm","name_en":"Block Pull 7cm","category":"posterior chain","equipment":"barbell","swap":["Rack Pull","Deadlift"]},
{"key":"good-morning-variation","label":"Good Morning Variation","vi":"Gối hơi cong, đẩy hông ra sau, lưng thẳng, rồi đứng lên.","en":"Soft knees, push the hips back with a flat back, stand up.","existing":"Good morning","swap":["Romanian deadlift","Good Morning With Band"]},
{"key":"pull-up-negative","label":"Pull-up Negative","vi":"Bắt đầu ở trên xà, lòng bàn tay hướng ra trước, hạ người thật chậm.","en":"Start above the bar, palms facing away, lower as slowly as you can.","name":"Hạ xà chậm nắm sấp","name_en":"Pull-up Negative","category":"back","equipment":"bodyweight","swap":["Assisted Pull Up Machine","Chin-up Negative"]},
{"key":"db-curl","label":"DB Curl","vi":"Khuỷu sát người, cuốn tạ lên rồi hạ chậm.","en":"Elbows close to the body, curl up, lower slowly.","existing":"Biceps curl","swap":["Cable Curl","EZ Bar Curl"]},
{"key":"triceps-extension","label":"Triceps Extension","vi":"Giữ yên bắp tay, chỉ duỗi khuỷu tới khi tay thẳng.","en":"Keep the upper arm still, straighten only the elbow.","name":"Duỗi tay sau","name_en":"Triceps Extension","category":"arms","swap":["Cable Rope Tricep Extension","Dumbbell Overhead Tricep Extension"]},
{"key":"abs-roller","label":"Abs Roller","vi":"Gồng bụng, lăn ra tới khi còn giữ được lưng rồi kéo về.","en":"Brace, roll out as far as the back stays flat, pull back.","name":"Lăn bánh xe bụng","name_en":"Abs Roller","category":"core","equipment":"ab wheel","swap":["Dead bug","Cable Kneeling Crunch"]},
{"key":"db-pullover","label":"DB Pullover","vi":"Nằm ghế, đưa tạ qua đầu tới khi căng rồi kéo về trên ngực.","en":"Lying down, take the dumbbell overhead until it stretches, pull back over the chest.","existing":"Dumbbell Pullover","swap":["Straight Arm Pulldown"]},
{"key":"machine-lat-pulldown","label":"Machine/Hammer Lat Pulldown","vi":"Ngồi chắc dưới đệm đùi, kéo tay cầm xuống ngang ngực trên.","en":"Thighs under the pad, pull the handles down to the upper chest.","name":"Kéo xuống máy","name_en":"Machine Lat Pulldown","category":"back","equipment":"machine","swap":["Hammer Lat Pulldown","Lat pulldown"]},
{"key":"cable-chest-fly","label":"Cable Chest Fly","vi":"Khuỷu hơi cong, khép tay trước ngực, giữ một nhịp rồi mở ra.","en":"Soft elbows, bring the hands together in front of the chest, hold, then open.","name":"Ép ngực cáp","name_en":"Cable Chest Fly","category":"chest","equipment":"cable","swap":["Machine Chest Fly","Dumbbell Chest Fly"]},
{"key":"chin-up-negative","label":"Chin-up Negative","vi":"Bắt đầu ở trên xà, lòng bàn tay hướng vào mặt, hạ người thật chậm.","en":"Start above the bar, palms facing you, lower as slowly as you can.","name":"Hạ xà chậm nắm ngửa","name_en":"Chin-up Negative","category":"back","equipment":"bodyweight","video_url":"https://www.youtube.com/watch?v=F9DG12Yz4H4","swap":["Assisted Pull Up Machine","Reverse Grip Lat Pulldown"]},
{"key":"db-flat-bench-press","label":"DB Flat Bench Press","vi":"Nằm ghế phẳng, hạ tạ ngang ngực rồi đẩy lên.","en":"Flat bench, lower the dumbbells to chest level, press up.","existing":"Dumbbell bench press","swap":["Barbell bench press","Machine Chest Press"]},
{"key":"db-incline-bench-press","label":"DB Incline Bench Press","vi":"Ghế dốc lên, hạ tạ ngang ngực trên rồi đẩy lên.","en":"Incline bench, lower to the upper chest, press up.","existing":"Dumbbell Incline Bench Press","swap":["Barbell Incline Bench Press","Incline Smith Bench Press"]},
{"key":"cable-pull-apart","label":"Cable Pull Apart","vi":"Tay gần thẳng, kéo hai cáp ra hai bên tới khi vai sau siết.","en":"Arms almost straight, pull the cables apart until the rear delts squeeze.","name":"Kéo cáp ngang ngực","name_en":"Cable Pull Apart","category":"shoulders","equipment":"cable","swap":["Band Pull Aparts","Machine Reverse Fly"]},
{"key":"t-bar-row","label":"T-Bar Row/Machine T-Bar (if available)","vi":"Gập hông, lưng thẳng, kéo tạ về bụng.","en":"Hinge with a flat back, pull the weight to the stomach.","existing":"T-Bar Row","swap":["Machine T-Bar Row","Chest Supported Row"]},
{"key":"db-row","label":"DB Row","vi":"Tựa một tay, kéo tạ về hông, khuỷu sát người.","en":"Support with one hand, pull the dumbbell to the hip, elbow close.","existing":"One-arm dumbbell row","swap":["Machine Single Arm Row","One-Arm Cable Row"]},
{"key":"lateral-raise","label":"Lateral Raise","vi":"Nâng tay sang hai bên tới ngang vai rồi hạ chậm.","en":"Raise the arms to the sides to shoulder height, lower slowly.","existing":"Lateral raise","swap":["Cable Lateral Raise"]},
{"key":"db-arnold-press","label":"DB Arnold Press","vi":"Bắt đầu lòng bàn tay hướng vào mặt, vừa đẩy lên vừa xoay ra trước.","en":"Start with palms facing you, turn them forward as you press up.","name":"Đẩy vai Arnold tạ đơn","name_en":"DB Arnold Press","category":"shoulders","equipment":"dumbbell","swap":["Dumbbell Seated Shoulder Press","Machine Shoulder Press"]},
{"key":"plate-front-raise","label":"Plate Front Raise","vi":"Cầm bánh tạ hai tay, nâng ra trước tới ngang vai.","en":"Hold a plate with both hands, raise it in front to shoulder height.","name":"Nâng bánh tạ trước mặt","name_en":"Plate Front Raise","category":"shoulders","equipment":"weight plate","swap":["Front Raise","Barbell Front Raise"]},
{"key":"rear-delt-raise","label":"Rear Delt Raise","vi":"Gập người, nâng tay sang hai bên bằng vai sau.","en":"Bend over, raise the arms to the sides with the rear delts.","existing":"Dumbbell Bent Over Reverse Fly","swap":["Machine Reverse Fly","Cable Rope Face Pull"]},
{"key":"leg-extension","label":"Leg Extension","vi":"Ngồi máy, duỗi gối tới gần thẳng rồi hạ chậm.","en":"Seated on the machine, straighten the knees, lower slowly.","existing":"Machine Leg Extension","swap":["Split Squat","Goblet squat"]},
{"key":"hack-squat","label":"Hack Squat/Smith Squat Reverse Band","vi":"Lưng áp đệm, hạ xuống sâu có kiểm soát rồi đẩy lên.","en":"Back on the pad, go down deep with control, drive up.","existing":"Hack Squat","swap":["Smith Squat Reverse Band","Leg press"]},
{"key":"leg-press-wide","label":"Leg Press Wide Stance","vi":"Đặt chân rộng hơn vai, mũi chân hơi mở, đẩy bằng cả bàn chân.","en":"Feet wider than the shoulders, toes slightly out, push through the whole foot.","existing":"Leg press","swap":["Hack Squat","Goblet squat"]},
{"key":"hip-thrust","label":"Hip Thrust","vi":"Lưng trên tựa ghế, đẩy hông lên thẳng rồi siết mông.","en":"Upper back on the bench, drive the hips up, squeeze the glutes.","existing":"Hip thrust","swap":["Dumbbell Hip Thrust","Glute Bridge"]},
{"key":"reverse-lunge","label":"Reverse Lunge","vi":"Bước lùi một chân, hạ gối gần sàn rồi đẩy về.","en":"Step back, lower the knee close to the floor, push back up.","name":"Lunge lùi","name_en":"Reverse Lunge","category":"legs","swap":["Walking lunge","Smith Machine Lunge"]},
{"key":"glute-kickback","label":"Glute Kickback","vi":"Giữ người yên, đá một chân ra sau bằng mông.","en":"Keep the body still, kick one leg back with the glute.","name":"Đá mông ra sau","name_en":"Glute Kickback","category":"glutes","swap":["Cable Pull Through","Cable Hip Abduction"]},
{"key":"hanging-leg-raise","label":"Hanging Leg Raise","vi":"Treo người, nâng chân lên bằng bụng, không đung đưa.","en":"Hang, raise the legs with the abs, no swinging.","existing":"Hanging Leg Raise","swap":["Hanging Knee Raise","Active Straight Leg Drop"]},
{"key":"lat-pulldown","label":"Lat Pulldown","vi":"Kéo thanh xuống ngực trên, ngực mở.","en":"Pull the bar to the upper chest, chest open.","existing":"Lat pulldown","swap":["Neutral Grip Lat Pulldown","Assisted Pull Up Machine"]},
{"key":"cable-crunch","label":"Cable Crunch","vi":"Quỳ, cuộn người xuống bằng bụng, hông giữ yên.","en":"Kneel, curl down with the abs, hips still.","existing":"Cable Kneeling Crunch","swap":["Machine Crunch","Floor Crunch"]},
{"key":"weighted-plank","label":"Weighted Plank","vi":"Đặt tạ trên lưng, giữ người thẳng, gồng bụng.","en":"Weight on the back, body straight, abs tight.","name":"Plank có tạ","name_en":"Weighted Plank","category":"core","equipment":"weight plate","swap":["Plank","Side Plank"]},
{"key":"biceps-curl","label":"Biceps Curl","vi":"Khuỷu sát người, cuốn lên rồi hạ chậm.","en":"Elbows close to the body, curl up, lower slowly.","existing":"Biceps curl","swap":["Cable Curl","Barbell Curl"]},
{"key":"alt/incline-smith-bench-press","name":"Đẩy ngực dốc lên máy","name_en":"Incline Machine Bench Press","category":"chest","equipment":"machine"},
{"key":"alt/machine-lat-pulldown","name":"Kéo xuống máy Hammer","name_en":"Hammer Lat Pulldown","category":"back","equipment":"machine"},
{"key":"alt/t-bar-row","name":"Chèo T-bar máy","name_en":"Machine T-Bar Row","category":"back","equipment":"machine"},
{"key":"alt/hack-squat","name":"Squat máy Smith dây kháng lực ngược","name_en":"Smith Squat Reverse Band","category":"legs","equipment":"machine"}
]$json$;
  -- Exercises 1 to 7 of each day; the same in all four weeks.
  v_days constant jsonb := $json$[
["cable-fly","hammer-bench-press","incline-smith-bench-press","db-pec-fly","close-grip-cable-row","wide-grip-cable-row","db-shrug"],
["front-raise","machine-ohp","dip-machine","straight-arm-pulldown","wide-grip-lat-pulldown","close-grip-lat-pulldown","face-pull"],
["leg-curl","block-pull-7cm","good-morning-variation","pull-up-negative","db-curl","triceps-extension","abs-roller"],
["db-pullover","machine-lat-pulldown","cable-chest-fly","chin-up-negative","db-flat-bench-press","db-incline-bench-press","cable-pull-apart"],
["face-pull","t-bar-row","db-row","lateral-raise","db-arnold-press","plate-front-raise","rear-delt-raise"],
["leg-extension","hack-squat","leg-press-wide","hip-thrust","reverse-lunge","glute-kickback","hanging-leg-raise"]
]$json$;
  -- Sets x reps by week and place, then what week 2 does differently (week/day/place).
  v_main constant jsonb := $json$[
["3×20","1×6-8-10-12-10-8-6","4×8","4×8","3×10","3×10","4×8"],
["3×25","1×8-10-12-14-12-10-8","4×10","4×10","3×12","3×12","4×10"],
["3×30","1×4-6-8-10-8-6-4","4×12","4×12","3×15","3×15","4×12"],
["2×30","1×6RM","3×8","3×8","2×10","2×10","3×8"]
]$json$;
  v_exceptions constant jsonb := $json${"2/1/2":"2×8-10-12-14-12-10-8","2/2/2":"2×8-10-12-14-12-10-8"}$json$;
  v_guide constant jsonb := $json$[
{"vi":"Làm fatigue cơ.","en":"Pre-fatigue the target muscles."},
{"vi":"Chơi kiểu pyramid giữa mỗi set nghỉ 60–90s.","en":"Perform the prescribed Pyramid. Rest 60–90 seconds between sets."},
{"vi":"Sau khi hoàn thành set thứ 4 drop set 3 lần mỗi lần hạ 5% tạ.","en":"After completing set 4, perform three consecutive drops, reducing the weight by 5% each time."},
{"vi":"Pause 1s ở điểm căng nhất.","en":"Pause for one second at the position of maximum muscle stretch."}
]$json$;
  v_twice constant jsonb := $json${"vi":" 2× là tập trọn Pyramid hai vòng.","en":" 2× means the whole Pyramid twice."}$json$;
  v_gpp constant jsonb := $json$[
{"name":"GPP A","choose":4,"type":"straight_set","exercises":["lat-pulldown","db-row","face-pull","lateral-raise","rear-delt-raise","cable-fly"],"weeks":["4×6","4×8","4×10","2×8"],"rpe":9},
{"name":"GPP B","choose":1,"type":"straight_set","exercises":["cable-crunch","hanging-leg-raise","weighted-plank"],"weeks":["3×90s","3×90s","3×90s","2×90s"],"rpe":null},
{"name":"GPP C","choose":2,"type":"superset","exercises":["triceps-extension","biceps-curl"],"weeks":["4×8","4×10","4×12","2×12"],"rpe":null}
]$json$;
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
        if e ? 'swap' then v_plan := v_plan || jsonb_build_object('substitution_candidates_en', e -> 'swap'); end if;
        if e ? 'video' then v_plan := v_plan || jsonb_build_object('source_video', e -> 'video'); end if;
        insert into public.workout_template_items (template_id, position, exercise_id, sets, reps, rest_seconds, plan) values (v_id, v_place, (v_ids ->> v_key)::uuid, v_sets, v_reps, v_rest, v_plan);
        v_place := v_place + 1;
      end loop;
    end loop;
  end loop; end loop;
end $import$;
