#!/usr/bin/env python3
"""Basic Hyper: source data, owner decisions of 2026-12-29, and the import migration made from them.
Run: python3 scripts/basic-hyper-import/build.py   (writes program.json and the migration)"""
import json, os
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, '../../supabase/migrations/20270117110000_basic_hyper_import.sql')

# key: (label in the source, library exercise, how vi, how en). A library exercise is either the name of an
# existing one, or a new one: (name vi, name en, category, equipment, video).
R = lambda name: {'existing': name}
N = lambda vi, en, cat, eq=None, video=None: {'name': vi, 'name_en': en, 'category': cat, 'equipment': eq, 'video_url': video}
YT = 'https://www.youtube.com/watch?v='
X = {
 'cable-fly': ('Cable Fly', R('Standing Cable Fly'), 'Đứng giữa hai cáp, khép tay vòng cung trước ngực rồi mở ra chậm.', 'Stand between the cables, bring the hands together in an arc, then open slowly.'),
 'hammer-bench-press': ('Hammer Bench Press', N('Đẩy ngực máy Hammer', 'Hammer Bench Press', 'chest', 'machine'), 'Tựa lưng chắc vào ghế, đẩy tay cầm ra trước rồi hạ về có kiểm soát.', 'Back firm on the pad, press the handles away, lower with control.'),
 'incline-smith-bench-press': ('Incline Smith/Machine Bench Press', N('Đẩy ngực dốc lên máy Smith', 'Incline Smith Bench Press', 'chest', 'machine'), 'Ghế dốc lên, hạ thanh xuống ngực trên rồi đẩy lên.', 'Incline bench, lower the bar to the upper chest, press up.'),
 'db-pec-fly': ('DB Pec Fly', R('Dumbbell Chest Fly'), 'Nằm ghế, mở tay hơi cong khuỷu tới khi ngực căng rồi khép lại.', 'Lying down, open the arms with soft elbows until the chest stretches, then close.'),
 'close-grip-cable-row': ('Close Grip Cable Row', N('Chèo cáp nắm hẹp', 'Close Grip Cable Row', 'back', 'cable'), 'Nắm hẹp, kéo tay cầm về bụng, khuỷu sát người.', 'Narrow grip, pull to the stomach, elbows close to the body.'),
 'wide-grip-cable-row': ('Wide Grip Cable Row', N('Chèo cáp nắm rộng', 'Wide Grip Cable Row', 'back', 'cable'), 'Nắm rộng, kéo thanh về bụng trên, ép hai bả vai.', 'Wide grip, pull to the upper stomach, squeeze the shoulder blades.'),
 'db-shrug': ('DB Shrug', R('Dumbbell Shrug'), 'Tay thẳng, nâng vai về phía tai rồi hạ chậm.', 'Arms straight, lift the shoulders toward the ears, lower slowly.'),
 'front-raise': ('Front Raise', N('Nâng tạ trước mặt', 'Front Raise', 'shoulders'), 'Nâng tay ra trước tới ngang vai, không vung người.', 'Raise the arms in front to shoulder height without swinging.'),
 'machine-ohp': ('Machine OHP', R('Machine Shoulder Press'), 'Tựa lưng vào ghế, đẩy tay cầm qua đầu rồi hạ chậm.', 'Back on the pad, press the handles overhead, lower slowly.'),
 'dip-machine': ('Dip Machine', R('Machine Seated Dip'), 'Ngồi thẳng, đẩy tay cầm xuống tới khi tay gần thẳng.', 'Sit tall, push the handles down until the arms are almost straight.'),
 'straight-arm-pulldown': ('Straight Arm Pulldown', N('Kéo cáp xuống tay thẳng', 'Straight Arm Pulldown', 'back', 'cable', YT + '16HCKreYpcA'), 'Tay gần thẳng, kéo thanh từ ngang mặt xuống đùi bằng cơ xô.', 'Arms almost straight, pull the bar from face height to the thighs with the lats.'),
 'wide-grip-lat-pulldown': ('Wide Grip Lat Pulldown', N('Kéo cáp xuống nắm rộng', 'Wide Grip Lat Pulldown', 'back', 'machine'), 'Nắm rộng hơn vai, kéo thanh xuống ngực trên.', 'Grip wider than the shoulders, pull the bar to the upper chest.'),
 'close-grip-lat-pulldown': ('Close Grip Lat Pulldown', N('Kéo cáp xuống nắm hẹp', 'Close Grip Lat Pulldown', 'back', 'machine', YT + 'SOmd683e2Y8'), 'Nắm hẹp, kéo xuống ngực trên, khuỷu đi sát người.', 'Narrow grip, pull to the upper chest, elbows close to the body.'),
 'face-pull': ('Face Pull', R('Cable Rope Face Pull'), 'Kéo dây thừng về phía mặt, khuỷu cao, mở vai ra sau.', 'Pull the rope toward the face, elbows high, shoulders open.'),
 'leg-curl': ('Leg Curl', R('Seated Leg Curl'), 'Ngồi máy, gập gối kéo đệm xuống rồi trả về chậm.', 'Seated on the machine, curl the pad down, return slowly.'),
 'block-pull-7cm': ('Block Pull 7cm', N('Deadlift kê bục 7 cm', 'Block Pull 7cm', 'posterior chain', 'barbell'), 'Kê tạ cao 7 cm, giữ lưng thẳng, đẩy sàn và đứng lên.', 'Bar raised 7 cm on blocks, flat back, push the floor away and stand up.'),
 'good-morning-variation': ('Good Morning Variation', R('Good morning'), 'Gối hơi cong, đẩy hông ra sau, lưng thẳng, rồi đứng lên.', 'Soft knees, push the hips back with a flat back, stand up.'),
 'pull-up-negative': ('Pull-up Negative', N('Hạ xà chậm nắm sấp', 'Pull-up Negative', 'back', 'bodyweight'), 'Bắt đầu ở trên xà, lòng bàn tay hướng ra trước, hạ người thật chậm.', 'Start above the bar, palms facing away, lower as slowly as you can.'),
 'db-curl': ('DB Curl', R('Biceps curl'), 'Khuỷu sát người, cuốn tạ lên rồi hạ chậm.', 'Elbows close to the body, curl up, lower slowly.'),
 'triceps-extension': ('Triceps Extension', N('Duỗi tay sau', 'Triceps Extension', 'arms'), 'Giữ yên bắp tay, chỉ duỗi khuỷu tới khi tay thẳng.', 'Keep the upper arm still, straighten only the elbow.'),
 'abs-roller': ('Abs Roller', N('Lăn bánh xe bụng', 'Abs Roller', 'core', 'ab wheel'), 'Gồng bụng, lăn ra tới khi còn giữ được lưng rồi kéo về.', 'Brace, roll out as far as the back stays flat, pull back.'),
 'db-pullover': ('DB Pullover', R('Dumbbell Pullover'), 'Nằm ghế, đưa tạ qua đầu tới khi căng rồi kéo về trên ngực.', 'Lying down, take the dumbbell overhead until it stretches, pull back over the chest.'),
 'machine-lat-pulldown': ('Machine/Hammer Lat Pulldown', N('Kéo xuống máy', 'Machine Lat Pulldown', 'back', 'machine'), 'Ngồi chắc dưới đệm đùi, kéo tay cầm xuống ngang ngực trên.', 'Thighs under the pad, pull the handles down to the upper chest.'),
 'cable-chest-fly': ('Cable Chest Fly', N('Ép ngực cáp', 'Cable Chest Fly', 'chest', 'cable'), 'Khuỷu hơi cong, khép tay trước ngực, giữ một nhịp rồi mở ra.', 'Soft elbows, bring the hands together in front of the chest, hold, then open.'),
 'chin-up-negative': ('Chin-up Negative', N('Hạ xà chậm nắm ngửa', 'Chin-up Negative', 'back', 'bodyweight', YT + 'F9DG12Yz4H4'), 'Bắt đầu ở trên xà, lòng bàn tay hướng vào mặt, hạ người thật chậm.', 'Start above the bar, palms facing you, lower as slowly as you can.'),
 'db-flat-bench-press': ('DB Flat Bench Press', R('Dumbbell bench press'), 'Nằm ghế phẳng, hạ tạ ngang ngực rồi đẩy lên.', 'Flat bench, lower the dumbbells to chest level, press up.'),
 'db-incline-bench-press': ('DB Incline Bench Press', R('Dumbbell Incline Bench Press'), 'Ghế dốc lên, hạ tạ ngang ngực trên rồi đẩy lên.', 'Incline bench, lower to the upper chest, press up.'),
 'cable-pull-apart': ('Cable Pull Apart', N('Kéo cáp ngang ngực', 'Cable Pull Apart', 'shoulders', 'cable'), 'Tay gần thẳng, kéo hai cáp ra hai bên tới khi vai sau siết.', 'Arms almost straight, pull the cables apart until the rear delts squeeze.'),
 't-bar-row': ('T-Bar Row/Machine T-Bar (if available)', R('T-Bar Row'), 'Gập hông, lưng thẳng, kéo tạ về bụng.', 'Hinge with a flat back, pull the weight to the stomach.'),
 'db-row': ('DB Row', R('One-arm dumbbell row'), 'Tựa một tay, kéo tạ về hông, khuỷu sát người.', 'Support with one hand, pull the dumbbell to the hip, elbow close.'),
 'lateral-raise': ('Lateral Raise', R('Lateral raise'), 'Nâng tay sang hai bên tới ngang vai rồi hạ chậm.', 'Raise the arms to the sides to shoulder height, lower slowly.'),
 'db-arnold-press': ('DB Arnold Press', N('Đẩy vai Arnold tạ đơn', 'DB Arnold Press', 'shoulders', 'dumbbell'), 'Bắt đầu lòng bàn tay hướng vào mặt, vừa đẩy lên vừa xoay ra trước.', 'Start with palms facing you, turn them forward as you press up.'),
 'plate-front-raise': ('Plate Front Raise', N('Nâng bánh tạ trước mặt', 'Plate Front Raise', 'shoulders', 'weight plate'), 'Cầm bánh tạ hai tay, nâng ra trước tới ngang vai.', 'Hold a plate with both hands, raise it in front to shoulder height.'),
 'rear-delt-raise': ('Rear Delt Raise', R('Dumbbell Bent Over Reverse Fly'), 'Gập người, nâng tay sang hai bên bằng vai sau.', 'Bend over, raise the arms to the sides with the rear delts.'),
 'leg-extension': ('Leg Extension', R('Machine Leg Extension'), 'Ngồi máy, duỗi gối tới gần thẳng rồi hạ chậm.', 'Seated on the machine, straighten the knees, lower slowly.'),
 'hack-squat': ('Hack Squat/Smith Squat Reverse Band', R('Hack Squat'), 'Lưng áp đệm, hạ xuống sâu có kiểm soát rồi đẩy lên.', 'Back on the pad, go down deep with control, drive up.'),
 'leg-press-wide': ('Leg Press Wide Stance', R('Leg press'), 'Đặt chân rộng hơn vai, mũi chân hơi mở, đẩy bằng cả bàn chân.', 'Feet wider than the shoulders, toes slightly out, push through the whole foot.'),
 'hip-thrust': ('Hip Thrust', R('Hip thrust'), 'Lưng trên tựa ghế, đẩy hông lên thẳng rồi siết mông.', 'Upper back on the bench, drive the hips up, squeeze the glutes.'),
 'reverse-lunge': ('Reverse Lunge', N('Lunge lùi', 'Reverse Lunge', 'legs'), 'Bước lùi một chân, hạ gối gần sàn rồi đẩy về.', 'Step back, lower the knee close to the floor, push back up.'),
 'glute-kickback': ('Glute Kickback', N('Đá mông ra sau', 'Glute Kickback', 'glutes'), 'Giữ người yên, đá một chân ra sau bằng mông.', 'Keep the body still, kick one leg back with the glute.'),
 'hanging-leg-raise': ('Hanging Leg Raise', R('Hanging Leg Raise'), 'Treo người, nâng chân lên bằng bụng, không đung đưa.', 'Hang, raise the legs with the abs, no swinging.'),
 'lat-pulldown': ('Lat Pulldown', R('Lat pulldown'), 'Kéo thanh xuống ngực trên, ngực mở.', 'Pull the bar to the upper chest, chest open.'),
 'cable-crunch': ('Cable Crunch', R('Cable Kneeling Crunch'), 'Quỳ, cuộn người xuống bằng bụng, hông giữ yên.', 'Kneel, curl down with the abs, hips still.'),
 'weighted-plank': ('Weighted Plank', N('Plank có tạ', 'Weighted Plank', 'core', 'weight plate'), 'Đặt tạ trên lưng, giữ người thẳng, gồng bụng.', 'Weight on the back, body straight, abs tight.'),
 'biceps-curl': ('Biceps Curl', R('Biceps curl'), 'Khuỷu sát người, cuốn lên rồi hạ chậm.', 'Elbows close to the body, curl up, lower slowly.'),
}
# The other machine of a combined source name; a coach swaps it in the session.
ALT = {
 'incline-smith-bench-press': N('Đẩy ngực dốc lên máy', 'Incline Machine Bench Press', 'chest', 'machine'),
 'machine-lat-pulldown': N('Kéo xuống máy Hammer', 'Hammer Lat Pulldown', 'back', 'machine'),
 't-bar-row': N('Chèo T-bar máy', 'Machine T-Bar Row', 'back', 'machine'),
 'hack-squat': N('Squat máy Smith dây kháng lực ngược', 'Smith Squat Reverse Band', 'legs', 'machine'),
}
# Suggestions for a swap, by library name. Asked for by the owner; the source itself names only those in ALT, which come first.
SWAP = {
 'cable-fly': ['Machine Chest Fly', 'Dumbbell Chest Fly'], 'hammer-bench-press': ['Machine Chest Press', 'Dumbbell bench press'], 'incline-smith-bench-press': ['Dumbbell Incline Bench Press'],
 'db-pec-fly': ['Machine Chest Fly', 'Standing Cable Fly'], 'close-grip-cable-row': ['Seated cable row', 'Chest Supported Row'], 'wide-grip-cable-row': ['Seated cable row', 'Chest Supported Row'], 'db-shrug': ['Farmer carry'],
 'front-raise': ['Plate Front Raise', 'Barbell Front Raise'], 'machine-ohp': ['Dumbbell Seated Shoulder Press', 'Barbell Seated Shoulder Press'], 'dip-machine': ['Dips', 'Triceps pushdown'],
 'straight-arm-pulldown': ['Dumbbell Pullover', 'Lat pulldown'], 'wide-grip-lat-pulldown': ['Lat Pull Down Pronated Grip', 'Machine Lat Pulldown'], 'close-grip-lat-pulldown': ['V-Bar Lat Pulldown', 'Neutral Grip Lat Pulldown'],
 'face-pull': ['Band Face Pulls', 'Machine Reverse Fly'], 'leg-curl': ['Machine Lying Leg Curl'], 'block-pull-7cm': ['Rack Pull', 'Deadlift'], 'good-morning-variation': ['Romanian deadlift', 'Good Morning With Band'],
 'pull-up-negative': ['Assisted Pull Up Machine', 'Chin-up Negative'], 'db-curl': ['Cable Curl', 'EZ Bar Curl'], 'triceps-extension': ['Cable Rope Tricep Extension', 'Dumbbell Overhead Tricep Extension'], 'abs-roller': ['Dead bug', 'Cable Kneeling Crunch'],
 'db-pullover': ['Straight Arm Pulldown'], 'machine-lat-pulldown': ['Lat pulldown'], 'cable-chest-fly': ['Machine Chest Fly', 'Dumbbell Chest Fly'], 'chin-up-negative': ['Assisted Pull Up Machine', 'Reverse Grip Lat Pulldown'],
 'db-flat-bench-press': ['Barbell bench press', 'Machine Chest Press'], 'db-incline-bench-press': ['Barbell Incline Bench Press', 'Incline Smith Bench Press'], 'cable-pull-apart': ['Band Pull Aparts', 'Machine Reverse Fly'],
 't-bar-row': ['Chest Supported Row'], 'db-row': ['Machine Single Arm Row', 'One-Arm Cable Row'], 'lateral-raise': ['Cable Lateral Raise'], 'db-arnold-press': ['Dumbbell Seated Shoulder Press', 'Machine Shoulder Press'],
 'plate-front-raise': ['Front Raise', 'Barbell Front Raise'], 'rear-delt-raise': ['Machine Reverse Fly', 'Cable Rope Face Pull'], 'leg-extension': ['Split Squat', 'Goblet squat'], 'hack-squat': ['Leg press'], 'leg-press-wide': ['Hack Squat', 'Goblet squat'],
 'hip-thrust': ['Dumbbell Hip Thrust', 'Glute Bridge'], 'reverse-lunge': ['Walking lunge', 'Smith Machine Lunge'], 'glute-kickback': ['Cable Pull Through', 'Cable Hip Abduction'], 'hanging-leg-raise': ['Hanging Knee Raise', 'Active Straight Leg Drop'],
 'lat-pulldown': ['Neutral Grip Lat Pulldown', 'Assisted Pull Up Machine'], 'cable-crunch': ['Machine Crunch', 'Floor Crunch'], 'weighted-plank': ['Plank', 'Side Plank'], 'biceps-curl': ['Cable Curl', 'Barbell Curl'],
}
swaps = lambda key: ([ALT[key]['name_en']] if key in ALT else []) + SWAP.get(key, [])
VIDEO = {'db-shrug': YT + 'kfbS8bJmnN0'}  # The library exercise is not changed; the video belongs to this program.
DAYS = [
 ['cable-fly', 'hammer-bench-press', 'incline-smith-bench-press', 'db-pec-fly', 'close-grip-cable-row', 'wide-grip-cable-row', 'db-shrug'],
 ['front-raise', 'machine-ohp', 'dip-machine', 'straight-arm-pulldown', 'wide-grip-lat-pulldown', 'close-grip-lat-pulldown', 'face-pull'],
 ['leg-curl', 'block-pull-7cm', 'good-morning-variation', 'pull-up-negative', 'db-curl', 'triceps-extension', 'abs-roller'],
 ['db-pullover', 'machine-lat-pulldown', 'cable-chest-fly', 'chin-up-negative', 'db-flat-bench-press', 'db-incline-bench-press', 'cable-pull-apart'],
 ['face-pull', 't-bar-row', 'db-row', 'lateral-raise', 'db-arnold-press', 'plate-front-raise', 'rear-delt-raise'],
 ['leg-extension', 'hack-squat', 'leg-press-wide', 'hip-thrust', 'reverse-lunge', 'glute-kickback', 'hanging-leg-raise'],
]
MAIN = [
 ['3×20', '1×6-8-10-12-10-8-6', '4×8', '4×8', '3×10', '3×10', '4×8'],
 ['3×25', '1×8-10-12-14-12-10-8', '4×10', '4×10', '3×12', '3×12', '4×10'],
 ['3×30', '1×4-6-8-10-8-6-4', '4×12', '4×12', '3×15', '3×15', '4×12'],
 ['2×30', '1×6RM', '3×8', '3×8', '2×10', '2×10', '3×8'],
]
EXCEPTIONS = {(2, 1, 2): '2×8-10-12-14-12-10-8', (2, 2, 2): '2×8-10-12-14-12-10-8'}
GUIDE = {
 1: ('Làm fatigue cơ.', 'Pre-fatigue the target muscles.'),
 2: ('Chơi kiểu pyramid giữa mỗi set nghỉ 60–90s.', 'Perform the prescribed Pyramid. Rest 60–90 seconds between sets.'),
 3: ('Sau khi hoàn thành set thứ 4 drop set 3 lần mỗi lần hạ 5% tạ.', 'After completing set 4, perform three consecutive drops, reducing the weight by 5% each time.'),
 4: ('Pause 1s ở điểm căng nhất.', 'Pause for one second at the position of maximum muscle stretch.'),
}
TWO = (' 2× là tập trọn Pyramid hai vòng.', ' 2× means the whole Pyramid twice.')  # Confirmed by the owner.
GPP = [
 ('GPP A', 4, 'straight_set', ['lat-pulldown', 'db-row', 'face-pull', 'lateral-raise', 'rear-delt-raise', 'cable-fly'], ['4×6', '4×8', '4×10', '2×8'], 9),
 ('GPP B', 1, 'straight_set', ['cable-crunch', 'hanging-leg-raise', 'weighted-plank'], ['3×90s', '3×90s', '3×90s', '2×90s'], None),
 ('GPP C', 2, 'superset', ['triceps-extension', 'biceps-curl'], ['4×8', '4×10', '4×12', '2×12'], None),
]

def row(key, text, block, order, guide=None, rpe=None):
    sets, reps = text.split('×'); sets = int(sets)
    timed = reps.endswith('s'); reps = reps[:-1] if timed else reps
    each = [int(x) for x in reps.replace('RM', '').split('-')]
    rx = {'quantity_unit': 'seconds' if timed else 'reps', 'quantity_range': {'min': min(each), 'max': max(each)}, 'per_side': False}
    rest = None
    if len(each) > 1 or 'RM' in reps: rx['text'] = reps
    if len(each) > 1:
        rx['reps_by_set'] = each * sets
        rx['rest_after_set_seconds_range'] = {'min': 60, 'max': 90}; rest = 60
    if rpe: rx['rpe'] = rpe
    label, _, vi, en = X[key]
    plan = {'block': block, 'order': order, 'source_name': label, 'how': {'vi': vi, 'en': en}, 'prescription': rx, 'start': {'sets': sets, 'reps': reps, 'rest_seconds': rest}}
    if guide: plan['guide'] = {'vi': guide[0], 'en': guide[1]}
    if swaps(key): plan['substitution_candidates_en'] = swaps(key)
    if key in VIDEO: plan['source_video'] = VIDEO[key]
    return {'exercise': key, 'sets': sets, 'reps': reps, 'rest_seconds': rest, 'plan': plan}

workouts = []
for w in range(1, 5):
    for d in range(1, 7):
        items = []
        for n, key in enumerate(DAYS[d - 1], 1):
            text = EXCEPTIONS.get((w, d, n), MAIN[w - 1][n - 1])
            block = ({'block_name': '1–4', 'block_type': 'straight_set', 'order': 1, 'optional': False} if n < 5
                     else {'block_name': '5–6', 'block_type': 'superset', 'order': 2, 'optional': False} if n < 7
                     else {'block_name': '7', 'block_type': 'straight_set', 'order': 3, 'optional': False})
            guide = GUIDE.get(n) if not (n == 2 and w == 4) else None
            if (w, d, n) in EXCEPTIONS: guide = (guide[0] + TWO[0], guide[1] + TWO[1])
            items.append(row(key, text, block, n, guide))
        for g, (name, choose, kind, keys, texts, rpe) in enumerate(GPP):
            block = {'block_name': name, 'block_type': kind, 'order': 4 + g, 'optional': False, 'choose': choose}
            items += [row(k, texts[w - 1], block, i, None, rpe) for i, k in enumerate(keys, 1)]
        workouts.append({'source_key': f'fxa-bh/w{w}d{d}', 'day': (w - 1) * 6 + d, 'title': f'Tuần {w} · Ngày {d}', 'title_en': f'Week {w} · Day {d}',
                         'plan': {'session_key': f'fxa-bh/w{w}d{d}', 'order': (w - 1) * 6 + d, 'program_key': 'fxa-basic-hyper-v1', 'week': w, 'day': d}, 'items': items})
exercises = [{'key': k, **v[1]} for k, v in X.items()] + [{'key': 'alt/' + k, **v} for k, v in ALT.items()]
data = {'program_key': 'fxa-basic-hyper-v1', 'title': 'Basic Hyper', 'weeks': 4, 'days_per_week': 6, 'exercises': exercises, 'workouts': workouts}
json.dump(data, open(os.path.join(HERE, 'program.json'), 'w'), ensure_ascii=False, indent=1)

compact = lambda rows: '[\n' + ',\n'.join(json.dumps(r, ensure_ascii=False, separators=(',', ':')) for r in rows) + '\n]'
J = lambda v: json.dumps(v, ensure_ascii=False, separators=(',', ':'))
source = [{'key': k, 'label': v[0], 'vi': v[2], 'en': v[3], **{a: b for a, b in v[1].items() if b}, **({'swap': swaps(k)} if swaps(k) else {}), **({'video': VIDEO[k]} if k in VIDEO else {})} for k, v in X.items()]
source += [{'key': 'alt/' + k, **{a: b for a, b in v.items() if b}} for k, v in ALT.items()]
sql = open(os.path.join(HERE, 'import.template.sql')).read()
for name, value in {'EXERCISES': compact(source), 'DAYS': compact(DAYS), 'MAIN': compact(MAIN), 'EXCEPTIONS': J({f'{w}/{d}/{n}': t for (w, d, n), t in EXCEPTIONS.items()}),
                    'GUIDE': compact([{'vi': a, 'en': b} for a, b in GUIDE.values()]), 'TWO': J({'vi': TWO[0], 'en': TWO[1]}),
                    'GPP': compact([{'name': a, 'choose': b, 'type': c, 'exercises': d, 'weeks': e, 'rpe': f} for a, b, c, d, e, f in GPP])}.items():
    sql = sql.replace('{{' + name + '}}', value)
open(OUT, 'w').write(sql)
print(len(X), 'source names,', sum('existing' not in x for x in exercises), 'new exercises,', len(workouts), 'workouts,', sum(len(w['items']) for w in workouts), 'rows,', len(sql.encode()), 'bytes')
