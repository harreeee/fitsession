"""Builds supabase/migrations/20261229100000_advanced_programs.sql from the data below.

Seven advanced programs from the owner's coaching sheets (three PDFs, four workbooks).
Sets and reps are as written there; notes are shortened. Run: python3 scripts/workout-import/advanced.py
"""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "supabase/migrations/20261229100000_advanced_programs.sql"

# English name (the key used below): Vietnamese name, category, equipment. Only exercises the library lacks.
NEW = {
    "Barbell Incline Bench Press": ("Đẩy ngực dốc lên tạ đòn", "chest", "barbell"),
    "Barbell Close Grip Bench Press": ("Đẩy ngực tay hẹp tạ đòn", "arms", "barbell"),
    "Dumbbell Chest Fly": ("Ép ngực nằm tạ đơn", "chest", "dumbbell"),
    "Machine Chest Fly": ("Ép ngực máy", "chest", "machine"),
    "Dumbbell Pullover": ("Pullover tạ đơn", "chest", "dumbbell"),
    "Dips": ("Dip xà kép", "chest", "bodyweight"),
    "Machine Seated Dip": ("Dip máy ngồi", "chest", "machine"),
    "Machine Shoulder Press": ("Đẩy vai máy", "shoulders", "machine"),
    "Barbell Seated Shoulder Press": ("Đẩy vai ngồi tạ đòn", "shoulders", "barbell"),
    "Dumbbell Bent Over Reverse Fly": ("Dang vai sau gập người tạ đơn", "shoulders", "dumbbell"),
    "Machine Reverse Fly": ("Dang vai sau máy", "shoulders", "machine"),
    "Barbell Front Raise": ("Nâng tạ đòn trước mặt", "shoulders", "barbell"),
    "Dumbbell Shrug": ("Nhún cầu vai tạ đơn", "back", "dumbbell"),
    "Barbell Bent Over Row": ("Chèo gập người tạ đòn", "back", "barbell"),
    "Pendlay Row": ("Pendlay row", "back", "barbell"),
    "T-Bar Row": ("Chèo T-bar", "back", "machine"),
    "Machine Single Arm Row": ("Chèo máy một tay", "back", "machine"),
    "Machine Single Arm Low Row": ("Chèo máy thấp một tay", "back", "machine"),
    "Reverse Grip Lat Pulldown": ("Kéo cáp xuống nắm ngửa", "back", "machine"),
    "V-Bar Lat Pulldown": ("Kéo cáp xuống tay cầm chữ V", "back", "machine"),
    "Machine Single Arm Reverse Pulldown": ("Kéo xuống nắm ngửa máy một tay", "back", "machine"),
    "Sumo Deadlift": ("Deadlift sumo", "posterior chain", "barbell"),
    "Barbell Stiff Leg Deadlift": ("Deadlift thẳng chân", "posterior chain", "barbell"),
    "Barbell Front Squat": ("Front squat", "legs", "barbell"),
    "Hack Squat": ("Hack squat", "legs", "machine"),
    "Smith Machine Lunge": ("Lunge máy Smith", "legs", "machine"),
    "Machine Leg Extension": ("Duỗi chân máy", "legs", "machine"),
    "Leg Press Calf Raise": ("Nhón bắp chân trên máy leg press", "legs", "machine"),
    "Back Extension": ("Duỗi lưng ghế La Mã", "posterior chain", "machine"),
    "Barbell Curl": ("Cuốn tay trước tạ đòn", "arms", "barbell"),
    "EZ Bar Curl": ("Cuốn tay trước thanh EZ", "arms", "barbell"),
    "Neutral Grip Bar Curl": ("Cuốn tay trước thanh H", "arms", "barbell"),
    "Cable Curl": ("Cuốn tay trước cáp", "arms", "cable"),
    "Preacher Curl": ("Cuốn tay trước ghế Scott", "arms", "barbell"),
    "Dumbbell Preacher Curl": ("Cuốn tay trước ghế Scott tạ đơn", "arms", "dumbbell"),
    "Skull Crusher": ("Duỗi tay sau nằm", "arms", "barbell"),
    "Dumbbell Skull Crusher": ("Duỗi tay sau nằm tạ đơn", "arms", "dumbbell"),
    "Barbell Overhead Tricep Extension": ("Duỗi tay sau qua đầu tạ đòn", "arms", "barbell"),
    "Dumbbell Overhead Tricep Extension": ("Duỗi tay sau qua đầu tạ đơn", "arms", "dumbbell"),
    "Dragon Flag": ("Dragon flag", "core", "bodyweight"),
    "Hanging Knee Raise": ("Treo người co gối", "core", "bodyweight"),
    "Russian Twist": ("Russian twist", "core", "weight plate"),
    "Machine Crunch": ("Gập bụng máy", "core", "machine"),
    "Decline Sit Up and Leg Raise": ("Gập bụng và nâng chân ghế dốc", "core", "bench"),
    "Oblique Side Crunch on Bench": ("Gập liên sườn trên ghế", "core", "bench"),
}
# Already in the library: English name -> Vietnamese name. The migration stops if one has changed.
OLD = {
    "Barbell back squat": "Squat với tạ đòn", "Leg press": "Leg press", "Machine Lying Leg Curl": "Cuốn chân nằm máy", "Standing Calf Raise": "Nâng bắp chân đứng",
    "Machine Seated Calf Raise": "Nâng bắp chân ngồi máy", "Walking lunge": "Lunge", "Romanian deadlift": "Romanian deadlift", "Dumbbell Romanian Deadlift": "Romanian deadlift tạ đơn",
    "Deadlift": "Deadlift", "Barbell bench press": "Đẩy ngực tạ đòn", "Dumbbell bench press": "Đẩy ngực tạ đơn", "Dumbbell Incline Bench Press": "Đẩy ngực dốc lên tạ đơn",
    "Dumbbell Incline Bench Chest Fly": "Ép ngực ghế dốc lên tạ đơn", "Barbell Overhead Press": "Đẩy vai tạ đòn", "Lateral raise": "Dang tay ngang", "Cable Rope Face Pull": "Face pull dây thừng cáp",
    "One-arm dumbbell row": "Chèo tạ đơn", "Seated cable row": "Chèo cáp ngồi", "Lat pulldown": "Kéo cáp xuống", "Pull-up": "Kéo xà", "Biceps curl": "Cuốn tay trước",
    "Dumbbell Hammer Curl": "Cuốn tay búa tạ đơn", "Triceps pushdown": "Đẩy tay sau với cáp", "Cable Rope Tricep Extension": "Duỗi tay sau dây thừng cáp", "Tricep Kickback": "Đá tay sau tạ đơn",
    "Hanging Leg Raise": "Treo người nâng chân", "Cable Kneeling Crunch": "Gập bụng quỳ với cáp",
}

MAIN = "Bài chính của buổi, tập trung nhất vào bài này."
UP = "Kim tự tháp tăng: mỗi hiệp nặng hơn, ít lần hơn."
DOWN = "Kim tự tháp giảm: hiệp đầu nặng nhất, sau đó nhẹ hơn và nhiều lần hơn."
PITT = "Kỹ thuật PITT: nghỉ 3–4 giây sau mỗi lần cho đủ 20 lần."
EACH = "Mỗi tay 2 hiệp. Có thể dùng dây kéo tạ."
WAVE = "Bài chính, đổi theo tuần. Tuần 1: 4×12 · Tuần 2: 4×10 · Tuần 3–4: 4×6 · Tuần 5: 5×12 · Tuần 6: 5×8 · Tuần 7–8: 5×5 · Tuần 9–10: 6×5 · Tuần 11–12: 6×3."
WAVE_BENCH = WAVE.replace("Tuần 5: 5×12 · Tuần 6: 5×8", "Tuần 5–6: 5×8")
WAVE_DB = "Bài chính, đổi theo tuần. Tuần 1: 4×12 · Tuần 2: 4×10 · Tuần 3–4: 4×6 · Tuần 5–6: 5×8 · Tuần 7–12: 5×5."
W1 = "12"

# Program: code, title, title_en, goal, goal_en, who, who_en, how, how_en, goals, days, weeks
# Workout: title, title_en, goal, goal_en, items (exercise, sets, reps, rest seconds, note)
PROGRAMS = [
 (("NC-01", "Tăng cơ toàn thân, nhiều bài máy", "Full-body muscle, mostly machines", "Tăng cơ đều, bài chính nặng vừa sức", "Build muscle evenly with moderate heavy lifts",
   "Đã tập vững, có phòng gym đủ máy, tập 5–6 buổi mỗi tuần.", "Experienced, full gym with machines, 5–6 sessions a week.",
   "Xoay vòng Chân 1, Đẩy 1, Kéo 1, Chân 2, Đẩy 2, Kéo 2. Tập 3 ngày nghỉ 1. Bụng 1–2 lần mỗi tuần.", "Rotate Legs 1, Push 1, Pull 1, Legs 2, Push 2, Pull 2. 3 days on, 1 off. Abs 1–2 times a week.",
   ["muscle", "strength"], 5, None), [
  ("NC-01 Chân 1 · Squat nặng", "NC-01 Legs 1 · Heavy squat", "Đùi trước và sức mạnh chân", "Quads and leg strength", [
    ("Barbell back squat", 4, "5", None, MAIN + " Có thể thay bằng máy V-squat."), ("Leg press", 3, "10", None, None),
    ("Machine Lying Leg Curl", 4, "12", None, "Co lên chậm, duỗi hết chân rồi lặp lại."), ("Standing Calf Raise", 4, "12–15", None, "Có thể ngồi nhón trên máy leg press.")]),
  ("NC-01 Đẩy 1 · Ngực", "NC-01 Push 1 · Chest", "Ngực dày hơn, thêm vai và tay sau", "Bigger chest, plus shoulders and triceps", [
    ("Barbell bench press", 4, "5", None, None), ("Dumbbell Incline Bench Press", 2, "8", None, None), ("Machine Chest Fly", 2, "8", None, "Chậm rãi, từng lần một."),
    ("Machine Shoulder Press", 3, "8", None, "Không có máy thì dùng tạ đơn."), ("Machine Reverse Fly", 3, "10", None, "Chỉnh ghế để vai cao hơn tay nắm một chút."),
    ("Triceps pushdown", 4, "8", None, "Co lên chậm, nhấn xuống nhanh hơn một chút.")]),
  ("NC-01 Kéo 1 · Deadlift và lưng", "NC-01 Pull 1 · Deadlift and back", "Lưng khỏe và dày", "A strong, thick back", [
    ("Deadlift", 5, "5", None, MAIN + " Xen kẽ sumo và deadlift thường giữa các buổi."), ("One-arm dumbbell row", 4, "8", None, EACH),
    ("V-Bar Lat Pulldown", 2, "6", None, "Kéo về ngực dưới, giữ mông cố định."), ("Seated cable row", 3, "6–8", None, "Lưng dưới thẳng, kéo về bụng, giữ 1 giây."),
    ("EZ Bar Curl", 4, "6", None, None), ("Neutral Grip Bar Curl", 2, "8", None, "Khóa bả vai, cùi chỏ ép sát người.")]),
  ("NC-01 Chân 2 · Đùi sau và mông", "NC-01 Legs 2 · Hamstrings and glutes", "Đùi sau và mông", "Hamstrings and glutes", [
    ("Romanian deadlift", 3, "8", None, "Gối hơi chùng, hạ chậm, cảm nhận đùi sau."), ("Hack Squat", 2, "10", None, "Có thể thay bằng leg press."),
    ("Walking lunge", 2, "16", None, "Mỗi chân 8 bước."), ("Machine Lying Leg Curl", 3, "8–10", None, "Duỗi hết chân, nghỉ 1 nhịp rồi co lên."),
    ("Standing Calf Raise", 4, "12–15", None, "File gốc ghi 4 hiệp, phần ghi chú lại ghi 3 hiệp đứng và 2 hiệp ngồi.")]),
  ("NC-01 Đẩy 2 · Vai", "NC-01 Push 2 · Shoulders", "Vai khỏe, thêm ngực trên và tay sau", "Strong shoulders, plus upper chest and triceps", [
    ("Barbell Seated Shoulder Press", 4, "5", None, "Tựa lưng, siết bụng khi đẩy."), ("Barbell Incline Bench Press", 2, "6", None, None), ("Machine Seated Dip", 3, "8", None, "Hơi đổ người về trước."),
    ("Lateral raise", 3, "10", None, "Tạ vừa phải, không lắc người."), ("Triceps pushdown", 4, "8", None, None), ("Cable Rope Tricep Extension", 2, "10", None, "Mở hai tay ở cuối, giữ 2 giây.")]),
  ("NC-01 Kéo 2 · Xô và tay trước", "NC-01 Pull 2 · Lats and biceps", "Lưng rộng và tay trước", "Wider back and biceps", [
    ("Lat pulldown", 4, "6", None, "Kéo sát ngực trên, giữ 1 giây."), ("Machine Single Arm Row", 4, "8", None, "Mỗi tay 2 hiệp, bụng áp sát tựa."), ("Reverse Grip Lat Pulldown", 3, "8", None, None),
    ("T-Bar Row", 2, "8", None, "Không có máy thì dùng thanh đòn."), ("Cable Curl", 4, "6", None, None), ("Biceps curl", 2, "8", None, "Co hai tay cùng lúc, chậm rãi.")]),
  ("NC-01 Bụng · Tập thêm", "NC-01 Abs · Extra", "Bụng, 1–2 lần mỗi tuần", "Abs, 1–2 times a week", [
    ("Decline Sit Up and Leg Raise", 3, "10", None, "Cuộn lưng, tập chậm."), ("Cable Kneeling Crunch", 3, "8", None, "File gốc tập ở tư thế đứng. Cuộn lưng rồi mới gập.")]),
 ]),
 (("NC-02", "Tăng cân, tăng cơ (bulking)", "Bulking: size and muscle", "Tăng khối cơ với tạ nặng 5×5", "Gain size with heavy 5×5 lifts",
   "Đã tập vững, đang ăn dư calo để tăng cân, tập 5–6 buổi mỗi tuần.", "Experienced, eating in a surplus to gain, 5–6 sessions a week.",
   "Xoay vòng Chân 1, Đẩy 1, Kéo 1, Chân 2, Đẩy 2, Kéo 2. Tập 3 ngày nghỉ 1. Bụng 1–2 lần mỗi tuần.", "Rotate Legs 1, Push 1, Pull 1, Legs 2, Push 2, Pull 2. 3 days on, 1 off. Abs 1–2 times a week.",
   ["muscle", "strength"], 5, None), [
  ("NC-02 Chân 1 · Squat 5×5", "NC-02 Legs 1 · Squat 5×5", "Khối cơ đùi và sức mạnh chân", "Leg size and strength", [
    ("Barbell back squat", 5, "5", None, MAIN), ("Leg press", 3, "8", None, "Hạ sâu, mở nhẹ gối."), ("Machine Lying Leg Curl", 4, "10–12", None, "Co lên chậm, duỗi hết chân."),
    ("Standing Calf Raise", 5, "12–15", None, "Có thể tựa lưng vào máy hack squat để nhón.")]),
  ("NC-02 Đẩy 1 · Bench 5×5", "NC-02 Push 1 · Bench 5×5", "Khối cơ ngực", "Chest size", [
    ("Barbell bench press", 5, "5", None, MAIN), ("Dumbbell Incline Bench Press", 2, "8", None, "Chọn tạ đủ nặng để gần thất bại ở lần cuối."), ("Dumbbell Chest Fly", 3, "8", None, "Hạ chậm, cảm nhận ngực căng."),
    ("Dumbbell Bent Over Reverse Fly", 3, "10", None, "Người gần song song sàn, hạ tạ chậm."), ("Triceps pushdown", 5, "6–8", None, None)]),
  ("NC-02 Kéo 1 · Deadlift và lưng", "NC-02 Pull 1 · Deadlift and back", "Lưng dày và khỏe", "A thick, strong back", [
    ("Deadlift", 4, "6", None, MAIN + " Xen kẽ sumo và deadlift thường giữa các buổi."), ("Machine Single Arm Row", 4, "8", None, EACH), ("V-Bar Lat Pulldown", 3, "6", None, "Kéo về ngực dưới, giữ mông cố định."),
    ("Seated cable row", 2, "6–8", None, "Kéo về bụng, giữ 1 giây."), ("EZ Bar Curl", 4, "6", None, "Luân phiên với thanh đòn thẳng giữa các buổi."), ("Neutral Grip Bar Curl", 2, "8", None, "Khóa bả vai, cùi chỏ ép sát người.")]),
  ("NC-02 Chân 2 · Hack squat và đùi sau", "NC-02 Legs 2 · Hack squat and hamstrings", "Đùi, mông và đùi sau", "Quads, glutes and hamstrings", [
    ("Hack Squat", 3, "8", None, "Siết bụng, hạ hết cỡ."), ("Smith Machine Lunge", 4, "8", None, "Mỗi hiệp một chân, nghỉ 2 phút rồi đổi chân."), ("Machine Lying Leg Curl", 4, "10–12", None, None),
    ("Romanian deadlift", 3, "8–10", None, "Gối hơi chùng, hạ chậm."), ("Standing Calf Raise", 4, "12–15", None, None)]),
  ("NC-02 Đẩy 2 · Vai 5×5", "NC-02 Push 2 · Shoulders 5×5", "Vai to, thêm tay sau", "Bigger shoulders, plus triceps", [
    ("Barbell Seated Shoulder Press", 5, "5", None, "Tựa lưng, siết bụng khi đẩy."), ("Barbell Incline Bench Press", 2, "8", None, None), ("Dips", 3, "8–10", None, "Hơi đổ người về trước."),
    ("Lateral raise", 3, "10", None, "Tạ vừa phải, không lắc người."), ("Dumbbell Overhead Tricep Extension", 3, "8", None, "Tựa lưng, siết bụng."), ("Cable Rope Tricep Extension", 2, "8", None, "Mở hai tay ở cuối, giữ 1 giây.")]),
  ("NC-02 Kéo 2 · Xô và tay trước", "NC-02 Pull 2 · Lats and biceps", "Lưng rộng và tay trước", "Wider back and biceps", [
    ("Lat pulldown", 4, "6–8", None, "Kéo sát ngực trên, giữ 1 giây."), ("T-Bar Row", 2, "8", None, "Tư thế như Romanian deadlift."), ("Machine Single Arm Reverse Pulldown", 4, "8", None, "Mỗi tay 2 hiệp, kéo sâu và giữ 1 giây."),
    ("Machine Single Arm Low Row", 4, "8", None, EACH), ("Cable Curl", 4, "6", None, None), ("Biceps curl", 2, "8", None, "Co hai tay cùng lúc, chậm rãi.")]),
  ("NC-02 Bụng · Tập thêm", "NC-02 Abs · Extra", "Bụng, 1–2 lần mỗi tuần", "Abs, 1–2 times a week", [
    ("Decline Sit Up and Leg Raise", 3, "10", None, "Cuộn lưng, tập chậm."), ("Oblique Side Crunch on Bench", 4, "12–15", None, "Mỗi bên 2 hiệp, xoay nghiêng rồi mới hạ xuống.")]),
 ]),
 (("NC-03", "Khỏe và tăng cơ, 4 buổi mỗi tuần", "Strength and muscle, 4 days", "2 buổi nặng để khỏe, 2 buổi nhiều lần để tăng cơ", "2 heavy days for strength, 2 higher-rep days for muscle",
   "Đã biết bench, squat, deadlift; chỉ có 4 buổi mỗi tuần.", "Knows bench, squat and deadlift; has 4 days a week.",
   "Ngày 1–2 tập nặng, ngày 3 nghỉ, ngày 4–5 tập nhiều lần, ngày 6 nghỉ. Ngày 7 nghỉ hoặc cardio 30 phút.", "Days 1–2 heavy, day 3 off, days 4–5 higher reps, day 6 off. Day 7 off or 30 minutes of cardio.",
   ["strength", "muscle"], 4, None), [
  ("NC-03 Thân trên · Nặng", "NC-03 Upper · Heavy", "Sức mạnh bench, vai và lưng", "Bench, shoulder and back strength", [
    ("Barbell bench press", 5, "5", None, None), ("Dumbbell Incline Bench Press", 3, "6–8", None, "Nắm trung lập để đỡ đau vai."), ("Pendlay Row", 4, "6–8", None, "Có thể thay bằng chèo cáp ngồi."),
    ("Pull-up", 3, "6–8", None, "Chưa kéo được thì dùng máy kéo cáp."), ("Barbell Overhead Press", 5, "5", None, None), ("Barbell Curl", 3, "6–8", None, None),
    ("Barbell Close Grip Bench Press", 3, "6–8", None, "Có thể thay bằng dip."), ("Dumbbell Shrug", 3, "6–8", None, None)]),
  ("NC-03 Thân dưới · Nặng", "NC-03 Lower · Heavy", "Sức mạnh squat và deadlift", "Squat and deadlift strength", [
    ("Barbell back squat", 5, "5", None, None), ("Leg press", 5, "6", None, None), ("Sumo Deadlift", 5, "5", None, "Có thể thay bằng deadlift thường."), ("Barbell Stiff Leg Deadlift", 3, "6–8", None, "Có thể thay bằng Romanian deadlift tạ đơn."),
    ("Walking lunge", 3, "6–8", None, None), ("Standing Calf Raise", 4, "15–20", None, None), ("Hanging Leg Raise", 4, "8–12", None, "Người mới có thể nằm nâng chân."), ("Machine Crunch", 4, "8–12", None, "Có thể gập bụng trên sàn.")]),
  ("NC-03 Thân trên · Nhiều lần", "NC-03 Upper · Higher reps", "Tăng cơ ngực, lưng, vai, tay", "Chest, back, shoulder and arm size", [
    ("Barbell Incline Bench Press", 3, "8–12", None, None), ("Machine Chest Fly", 3, "12", None, "Có thể thay bằng ép ngực tạ đơn."), ("Pull-up", 3, "8–12", None, None), ("One-arm dumbbell row", 3, "8–12", None, None),
    ("Barbell Overhead Press", 3, "6–8", None, None), ("Dumbbell Bent Over Reverse Fly", 3, "8–12", None, None), ("Biceps curl", 3, "8–12", None, None), ("Tricep Kickback", 3, "8–12", None, "Có thể thay bằng duỗi tay sau nằm.")]),
  ("NC-03 Thân dưới · Nhiều lần", "NC-03 Lower · Higher reps", "Tăng cơ chân và mông", "Leg and glute size", [
    ("Barbell back squat", 4, "6–10", None, None), ("Leg press", 4, "8–10", None, None), ("Sumo Deadlift", 4, "6–10", None, None), ("Barbell Stiff Leg Deadlift", 3, "8–12", None, None), ("Walking lunge", 3, "8–12", None, None),
    ("Standing Calf Raise", 5, "5", None, None), ("Hanging Leg Raise", 4, "8–12", None, "Người mới có thể nằm nâng chân."), ("Machine Crunch", 4, "8–12", None, None)]),
 ]),
 (("NC-04", "Tăng cơ thân trên và tay", "Upper body and arm size", "4 buổi trên/dưới, thêm 1 buổi riêng cho tay", "4 upper/lower days plus an extra arm day",
   "Muốn tay và thân trên to hơn, thích buổi tập gọn và nghỉ rõ ràng.", "Wants bigger arms and upper body, with compact sessions and set rest times.",
   "Ngày 1–2 tập nặng, ngày 3 nghỉ, ngày 4–5 tập 12 lần, ngày 6 nghỉ hoặc tập tay, ngày 7 nghỉ.", "Days 1–2 heavy, day 3 off, days 4–5 at 12 reps, day 6 off or arms, day 7 off.",
   ["muscle", "arms_shoulders"], 4, None), [
  ("NC-04 Thân trên · Nặng", "NC-04 Upper · Heavy", "Ngực trên, lưng và tay", "Upper chest, back and arms", [
    ("Barbell Incline Bench Press", 3, "6", 120, None), ("Dips", 4, "10", 120, "Đeo thêm tạ nếu cần."), ("Pendlay Row", 3, "8", 120, None), ("Pull-up", 5, "5", 120, "Đeo thêm tạ nếu cần."), ("Triceps pushdown", 3, "12", 120, None), ("Biceps curl", 3, "12", 120, None)]),
  ("NC-04 Thân dưới · Squat và bụng", "NC-04 Lower · Squat and abs", "Sức mạnh chân và bụng", "Leg strength and abs", [
    ("Barbell back squat", 5, "5", 120, None), ("Machine Leg Extension", 2, "12", 120, None), ("Machine Lying Leg Curl", 2, "12", 120, None), ("Machine Seated Calf Raise", 3, "10", 60, "Có thể nhón trên máy leg press."), ("Dragon Flag", 2, "10", 90, None), ("Hanging Leg Raise", 3, "12", 90, None)]),
  ("NC-04 Thân trên · Nhiều lần", "NC-04 Upper · Higher reps", "Ngực, lưng và vai tròn", "Chest, back and round shoulders", [
    ("Barbell bench press", 3, "12", 90, None), ("Dumbbell Incline Bench Chest Fly", 3, "12", 60, None), ("Seated cable row", 3, "12", 60, None), ("Cable Rope Face Pull", 3, "12", 60, None), ("Barbell Overhead Press", 3, "12", 60, None), ("Lateral raise", 3, "12", 60, None)]),
  ("NC-04 Thân dưới · Nhiều lần", "NC-04 Lower · Higher reps", "Chân, đùi sau và bắp chân", "Quads, hamstrings and calves", [
    ("Leg press", 3, "12", 60, None), ("Barbell Stiff Leg Deadlift", 3, "12", 60, None), ("Standing Calf Raise", 3, "15", 60, None), ("Machine Seated Calf Raise", 2, "20", 60, "Có thể nhón trên máy leg press.")]),
  ("NC-04 Tay · Buổi tập thêm", "NC-04 Arms · Optional day", "Tay trước và tay sau", "Biceps and triceps", [
    ("Preacher Curl", 3, "12", 120, None), ("Cable Curl", 3, "12", 120, "Có thể thay bằng tạ đòn."), ("Dumbbell Skull Crusher", 3, "12", 120, None), ("Dips", 3, "max", 120, "Không đeo tạ."), ("Pull-up", 3, "max", 60, "Không đeo tạ.")]),
 ]),
 (("NC-05", "Tăng sức mạnh 5×5, đẩy – kéo – chân", "5×5 strength, push – pull – legs", "Khỏe hơn ở 4 bài chính, thêm cơ bằng kim tự tháp", "Stronger main lifts, extra muscle with pyramid sets",
   "Đã tập lâu, muốn tăng tạ đều và tập 5–6 buổi mỗi tuần.", "Long training experience, wants steady weight increases, 5–6 sessions a week.",
   "Xoay vòng Đẩy 1, Kéo 1, Chân 1, nghỉ, Đẩy 2, Kéo 2, Chân 2, nghỉ. Đủ lần ở mọi hiệp mới tăng tạ. Nghỉ 1–2 phút, bài 5 lần nghỉ lâu hơn.", "Rotate Push 1, Pull 1, Legs 1, off, Push 2, Pull 2, Legs 2, off. Add weight only when every set is complete. Rest 1–2 minutes, longer for sets of 5.",
   ["strength", "muscle"], 5, None), [
  ("NC-05 Đẩy 1 · Bench 5×5", "NC-05 Push 1 · Bench 5×5", "Sức mạnh bench", "Bench strength", [
    ("Barbell bench press", 5, "5", None, MAIN), ("Dumbbell Incline Bench Press", 3, "12", None, None), ("Dumbbell Chest Fly", 2, "8–12", None, DOWN), ("Lateral raise", 2, "8–12", None, DOWN), ("Barbell Overhead Tricep Extension", 4, "10", None, None), ("Triceps pushdown", 2, "8–12", None, None)]),
  ("NC-05 Kéo 1 · Deadlift 5×5", "NC-05 Pull 1 · Deadlift 5×5", "Sức mạnh deadlift và lưng", "Deadlift and back strength", [
    ("Deadlift", 5, "5", None, MAIN + " Có thể tập sumo."), ("One-arm dumbbell row", 3, "8", None, None), ("Lat pulldown", 3, "8–12", None, DOWN), ("Machine Reverse Fly", 2, "8–12", None, DOWN), ("Barbell Curl", 4, "6", None, None), ("Dumbbell Preacher Curl", 2, "8", None, None)]),
  ("NC-05 Chân 1 · Squat 5×5", "NC-05 Legs 1 · Squat 5×5", "Sức mạnh squat", "Squat strength", [
    ("Barbell back squat", 5, "5", None, MAIN), ("Leg press", 3, "15–12", None, UP), ("Machine Lying Leg Curl", 2, "20", None, PITT), ("Machine Seated Calf Raise", 5, "15–6", None, UP)]),
  ("NC-05 Đẩy 2 · Vai 5×5", "NC-05 Push 2 · Shoulders 5×5", "Sức mạnh đẩy vai", "Overhead strength", [
    ("Barbell Overhead Press", 5, "5", None, MAIN), ("Barbell Incline Bench Press", 4, "12–8", None, UP), ("Dips", 4, "max", None, None), ("Dumbbell Bent Over Reverse Fly", 4, "10", None, None), ("Dumbbell Overhead Tricep Extension", 4, "10", None, None), ("Triceps pushdown", 2, "8–12", None, None)]),
  ("NC-05 Kéo 2 · Lưng rộng", "NC-05 Pull 2 · Wide back", "Lưng rộng và tay trước", "Back width and biceps", [
    ("Pull-up", 4, "max", None, "Nắm rộng."), ("Barbell Bent Over Row", 4, "10", None, None), ("Reverse Grip Lat Pulldown", 4, "8–12", None, DOWN), ("Cable Rope Face Pull", 3, "12", None, None), ("Biceps curl", 3, "8", None, None), ("Dumbbell Hammer Curl", 3, "8", None, None)]),
  ("NC-05 Chân 2 · Đùi sau và front squat", "NC-05 Legs 2 · Hamstrings and front squat", "Đùi sau, đùi trước và bắp chân", "Hamstrings, quads and calves", [
    ("Barbell Stiff Leg Deadlift", 5, "12–8", None, UP), ("Barbell Front Squat", 3, "10", None, None), ("Machine Lying Leg Curl", 4, "8–12", None, DOWN), ("Walking lunge", 2, "10", None, None), ("Standing Calf Raise", 5, "6–15", None, DOWN)]),
 ]),
 (("NC-06", "Sức mạnh 5×5, thêm vai và bụng", "5×5 strength plus shoulders and abs", "Khỏe hơn với 5×5, vai và bụng có buổi riêng", "Get stronger with 5×5, with a day for shoulders and abs",
   "Đã biết các bài tạ đòn, muốn vai và bụng rõ hơn, tập 5 buổi mỗi tuần.", "Knows the barbell lifts, wants better shoulders and abs, 5 days a week.",
   "Ngày 1 thân trên A, ngày 2 thân dưới A, ngày 3 nghỉ, ngày 4 thân trên B, ngày 5 thân dưới B, ngày 6 vai và bụng, ngày 7 nghỉ.", "Day 1 upper A, day 2 lower A, day 3 off, day 4 upper B, day 5 lower B, day 6 shoulders and abs, day 7 off.",
   ["strength", "arms_shoulders", "core"], 5, None), [
  ("NC-06 Thân trên A · Bench 5×5", "NC-06 Upper A · Bench 5×5", "Sức mạnh bench, thêm lưng", "Bench strength, plus back", [
    ("Barbell bench press", 5, "5", None, MAIN), ("Dumbbell Incline Bench Chest Fly", 4, "6-8-10-12", None, DOWN), ("Barbell Bent Over Row", 3, "10", None, None), ("Lat pulldown", 4, "12-10-10-8", None, UP), ("Barbell Overhead Press", 3, "10", None, None), ("Skull Crusher", 3, "12", None, "Tạ đòn hoặc tạ đơn."), ("Barbell Curl", 3, "12", None, None)]),
  ("NC-06 Thân dưới A · Squat 5×5", "NC-06 Lower A · Squat 5×5", "Sức mạnh squat, thêm bụng", "Squat strength, plus abs", [
    ("Barbell back squat", 5, "5", None, MAIN), ("Barbell Stiff Leg Deadlift", 3, "12-12-10", None, UP + " Có thể thay bằng Romanian deadlift."), ("Machine Leg Extension", 3, "12", None, None), ("Machine Lying Leg Curl", 1, "20", None, PITT), ("Standing Calf Raise", 3, "10", None, "Có thể tập ngồi."), ("Hanging Knee Raise", 3, "12", None, None), ("Dragon Flag", 3, "8", None, "Nếu làm được.")]),
  ("NC-06 Thân trên B · Ngực trên và xô", "NC-06 Upper B · Upper chest and lats", "Ngực trên, lưng và tay", "Upper chest, back and arms", [
    ("Barbell Incline Bench Press", 3, "10", None, "Có thể dùng tạ đơn."), ("Dips", 3, "12", None, "Đeo thêm tạ nếu cần."), ("Pull-up", 3, "max", None, None), ("Lateral raise", 3, "12", None, None), ("Triceps pushdown", 3, "10", None, None), ("Biceps curl", 3, "10", None, "Co hai tay cùng lúc.")]),
  ("NC-06 Thân dưới B · Deadlift 5×5", "NC-06 Lower B · Deadlift 5×5", "Sức mạnh deadlift và lưng dưới", "Deadlift and lower-back strength", [
    ("Deadlift", 5, "5", None, MAIN + " Có thể tập sumo."), ("Leg press", 4, "15-12-10-8", None, UP), ("Machine Seated Calf Raise", 3, "12", None, None), ("Dumbbell Shrug", 3, "10", None, "Có thể dùng tạ đòn."), ("Hanging Leg Raise", 3, "10", None, None), ("Back Extension", 3, "12", None, "Có thể ôm thêm bánh tạ.")]),
  ("NC-06 Vai và bụng", "NC-06 Shoulders and abs", "Vai tròn và bụng khỏe", "Round shoulders and strong abs", [
    ("Dumbbell Bent Over Reverse Fly", 4, "12-10-10-8", None, UP), ("Barbell Overhead Press", 5, "5", None, None), ("Dragon Flag", 3, "10", None, "Khó quá thì nâng chân."), ("Russian Twist", 1, "20", None, "Cầm bánh tạ.")]),
 ]),
 (("NC-07", "Phá mốc sức mạnh trong 12 tuần", "12-week strength peak", "Tăng tạ theo từng tuần, từ 4×12 đến 6×3", "Weekly progression from 4×12 to 6×3",
   "Đã tập lâu, muốn mục tiêu rõ theo tuần và theo đủ 12 tuần, 5 buổi mỗi tuần.", "Long training experience, wants a clear weekly target and can commit to 12 weeks, 5 days a week.",
   "Buổi 1, 2, nghỉ một ngày, Buổi 3, 4, 5, nghỉ một ngày. Bài chính đổi số hiệp theo tuần (xem ghi chú), nâng nhanh, hạ 3 giây. Bụng 2 lần mỗi tuần.", "Sessions 1, 2, a day off, sessions 3, 4, 5, a day off. The main lift changes by week (see its note). Lift fast, lower for 3 seconds. Abs twice a week.",
   ["strength", "muscle"], 5, 12), [
  ("NC-07 Ngực và lưng · Bench theo tuần", "NC-07 Chest and back · Weekly bench", "Sức mạnh bench, thêm lưng", "Bench strength, plus back", [
    ("Barbell bench press", 4, W1, 90, WAVE_BENCH), ("Pull-up", 5, "8–10", 90, "Có thể thay bằng kéo cáp."), ("Dumbbell Incline Bench Press", 4, "10", 90, None), ("Barbell Bent Over Row", 4, "10", 90, "Có thể thay bằng chèo cáp ngồi."), ("Dumbbell Pullover", 4, "8", 90, None), ("Dips", 4, "8", 90, "Có thể dùng máy dip.")]),
  ("NC-07 Chân · Squat theo tuần", "NC-07 Legs · Weekly squat", "Sức mạnh squat", "Squat strength", [
    ("Barbell back squat", 4, W1, 90, WAVE), ("Dumbbell Romanian Deadlift", 4, "10", 90, None), ("Machine Leg Extension", 4, "10", 90, None), ("Machine Lying Leg Curl", 4, "10", 90, None), ("Machine Seated Calf Raise", 6, "6", 120, "Ngồi hoặc đứng.")]),
  ("NC-07 Vai và tay · Đẩy vai theo tuần", "NC-07 Shoulders and arms · Weekly press", "Sức mạnh vai, thêm tay", "Shoulder strength, plus arms", [
    ("Barbell Overhead Press", 4, W1, 90, WAVE), ("Lateral raise", 4, "12", 90, None), ("Barbell Front Raise", 4, "12", 90, None), ("Cable Rope Face Pull", 4, "12", 90, None), ("Machine Reverse Fly", 3, "12", 90, None), ("Barbell Curl", 4, "10", 90, None), ("Dumbbell Skull Crusher", 4, "10", 90, None)]),
  ("NC-07 Đùi sau và mông · Sumo theo tuần", "NC-07 Hamstrings and glutes · Weekly sumo", "Sức mạnh deadlift sumo", "Sumo deadlift strength", [
    ("Sumo Deadlift", 4, W1, 90, WAVE), ("Machine Lying Leg Curl", 5, "6", 90, None), ("Barbell Front Squat", 4, "12", 90, None), ("Dumbbell Romanian Deadlift", 4, "8", 90, None), ("Leg press", 4, "12", 90, None), ("Back Extension", 3, "12", 90, None), ("Leg Press Calf Raise", 4, "15", 60, None)]),
  ("NC-07 Ngực và tay", "NC-07 Chest and arms", "Ngực, vai và tay", "Chest, shoulders and arms", [
    ("Dumbbell bench press", 4, W1, 90, WAVE_DB), ("Dumbbell Chest Fly", 4, "10", 90, None), ("Lateral raise", 3, "12", 90, None), ("EZ Bar Curl", 4, "10", 90, None), ("Triceps pushdown", 4, "10", 90, None)]),
 ]),
]

# The five programs already in the library: goals, main sessions a week, place, who it suits.
EXISTING = [
 ("Day 1–6", ["glutes", "muscle"], None, "gym", "Muốn mông và chân săn, to hơn, tập nhiều buổi mỗi tuần.", "Wants firmer, bigger glutes and legs, trains often."),
 ("GM-01", ["general", "strength", "cardio"], 2, "gym", "Chỉ có 2 buổi tạ mỗi tuần, muốn thêm sức bền.", "Has 2 lifting days a week and wants better endurance."),
 ("GM-02", ["general"], 3, "home", "Tập tại nhà, có tạ đơn và dây kháng lực.", "Trains at home with dumbbells and a band."),
 ("GM-03", ["strength"], 4, "gym", "Muốn nâng tạ nặng, có 4 buổi mỗi tuần.", "Wants to lift heavy, has 4 days a week."),
 ("GM-04", ["general"], 2, "gym", "Ít thời gian, dễ mệt hoặc cần tập nhẹ nhàng.", "Short on time, tires easily or needs gentler training."),
]


def quote(value):
    if value is None:
        return "null"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, list):
        return "array[" + ", ".join(quote(v) for v in value) + "]"
    return "'" + value.replace("'", "''") + "'"


def build():
    vi = {**OLD, **{en: v[0] for en, v in NEW.items()}}
    assert len(set(v.lower() for v in vi.values())) == len(vi)
    library = [{"name": OLD[en], "name_en": en, "existing": True} for en in OLD]
    library += [{"name": n, "name_en": en, "category": c, "equipment": e, "existing": False} for en, (n, c, e) in NEW.items()]
    used, workouts, programs = set(), [], []
    for position, (p, sessions) in enumerate(PROGRAMS, 11):
        code, title, title_en, goal, goal_en, who, who_en, how, how_en, goals, days, weeks = p
        programs.append((code, position, title, title_en, goal, goal_en, who, who_en, how, how_en, goals, "advanced", days, weeks, "gym"))
        for number, (t, t_en, g, g_en, items) in enumerate(sessions, 1):
            # "NC-01 Chân 1 · Squat nặng" is shown as "Buổi 1 · Chân 1: Squat nặng".
            t, t_en = (f"{word} {number} · " + x.removeprefix(code + " ").replace(" · ", ": ", 1) for word, x in (("Buổi", t), ("Session", t_en)))
            assert len(g) <= 60 and len(g_en) <= 60 and len(t) <= 120 and len(t_en) <= 120, t
            for en, sets, reps, rest, note in items:
                assert en in vi and 1 <= sets <= 20 and len(reps) <= 20 and len(note or "") <= 500, (t, en)
                used.add(en)
            workouts.append({"key": f"fxa-adv/{code}/{number}", "program": code, "title": t, "title_en": t_en, "goal": g, "goal_en": g_en,
                             "items": [{"exercise": vi[en], "sets": s, "reps": r, "rest_seconds": rest, "notes": n} for en, s, r, rest, n in items]})
    assert used == set(vi), set(vi) - used
    lines = lambda rows: "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]"
    facts = ",\n".join("  (" + ", ".join(quote(v) if not isinstance(v, list) else quote(v) + "::text[]" for v in p) + ")" for p in programs)
    old = ",\n".join(f"  ({quote(n)}, {quote(g)}::text[], {quote(d)}::smallint, {quote(pl)}, {quote(w)}, {quote(we)})" for n, g, d, pl, w, we in EXISTING)
    OUT.write_text(TEMPLATE.replace("@PROGRAMS@", facts).replace("@EXISTING@", old).replace("@LIBRARY@", lines(library)).replace("@WORKOUTS@", lines(workouts)))
    print(len(programs), "programs,", len(workouts), "workouts,", sum(len(w["items"]) for w in workouts), "rows,", len(NEW), "new exercises")


TEMPLATE = """-- Goal filter for the workout library, and seven advanced programs (NC-01 to NC-07).
-- Made by scripts/workout-import/advanced.py; change the data there, not here.
--
-- Needs 20261228110000. All or nothing, and safe to run again: a program or workout already there
-- is left alone, with any changes staff made since. Existing exercises are reused by name and never
-- changed. Nothing is assigned to a client.

begin;

alter table public.workout_programs add column if not exists goals text[] not null default '{}';
alter table public.workout_programs add column if not exists level text;
alter table public.workout_programs add column if not exists days_per_week smallint;
alter table public.workout_programs add column if not exists weeks smallint;
alter table public.workout_programs add column if not exists place text;
alter table public.workout_programs add column if not exists best_for text;
alter table public.workout_programs add column if not exists best_for_en text;
alter table public.workout_programs drop constraint if exists workout_programs_facts_check;
alter table public.workout_programs add constraint workout_programs_facts_check check (
  goals <@ array['muscle', 'strength', 'fat_loss', 'glutes', 'arms_shoulders', 'core', 'cardio', 'general']
  and (level is null or level in ('beginner', 'intermediate', 'advanced')) and (days_per_week is null or days_per_week between 1 and 7)
  and (weeks is null or weeks between 1 and 52) and (place is null or place in ('gym', 'home'))
  and (best_for is null or char_length(best_for) <= 200) and (best_for_en is null or char_length(best_for_en) <= 200));

-- Facts for the programs already there, only where nobody has filled them in.
update public.workout_programs p set goals = v.goals, days_per_week = v.days, place = v.place, best_for = v.best_for, best_for_en = v.best_for_en
  from (values
@EXISTING@
  ) as v(name, goals, days, place, best_for, best_for_en)
 where p.name = v.name and p.goals = '{}' and p.best_for is null;

insert into public.workout_programs (name, position, title, title_en, goal, goal_en, best_for, best_for_en, how_to, how_to_en, goals, level, days_per_week, weeks, place) values
@PROGRAMS@
on conflict (name) do nothing;

do $import$
declare
  v_library constant jsonb := $json$@LIBRARY@$json$;
  v_workouts constant jsonb := $json$@WORKOUTS@$json$;
  v_missing text;
  v_workout jsonb;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-workout-import', 0));
  select string_agg(e ->> 'name', ', ') into v_missing from jsonb_array_elements(v_library) e
    where (e ->> 'existing')::boolean and not exists (
      select 1 from public.workout_exercises x where lower(btrim(x.name)) = lower(e ->> 'name') and x.name_en is not distinct from e ->> 'name_en');
  if v_missing is not null then raise exception 'Library exercises changed or missing: %. Nothing was imported.', v_missing; end if;
  select string_agg(x.name, ', ') into v_missing from public.workout_exercises x join jsonb_array_elements(v_library) e
    on (lower(btrim(x.name_en)) = lower(e ->> 'name_en')) <> (lower(btrim(x.name)) = lower(e ->> 'name'));
  if v_missing is not null then raise exception 'The library already has these under another name: %. Nothing was imported.', v_missing; end if;

  insert into public.workout_exercises (id, name, name_en, category, equipment)
    select md5('fxa-exercise/' || (e ->> 'name_en'))::uuid, e ->> 'name', e ->> 'name_en', e ->> 'category', e ->> 'equipment'
    from jsonb_array_elements(v_library) e where not (e ->> 'existing')::boolean
    on conflict do nothing;

  for v_workout in select * from jsonb_array_elements(v_workouts) loop
    v_id := null;
    insert into public.workout_templates (id, title, title_en, goal, goal_en, program, level, source_key)
      values (md5(v_workout ->> 'key')::uuid, v_workout ->> 'title', v_workout ->> 'title_en', v_workout ->> 'goal', v_workout ->> 'goal_en', v_workout ->> 'program', 'advanced', v_workout ->> 'key')
      on conflict (source_key) do nothing returning id into v_id;
    continue when v_id is null;
    insert into public.workout_template_items (id, template_id, position, exercise_id, sets, reps, rest_seconds, notes)
      select md5((v_workout ->> 'key') || '/' || i.ord)::uuid, v_id, i.ord - 1, x.id, (i.v ->> 'sets')::integer, i.v ->> 'reps', (i.v ->> 'rest_seconds')::integer, i.v ->> 'notes'
      from jsonb_array_elements(v_workout -> 'items') with ordinality as i(v, ord)
      join public.workout_exercises x on lower(btrim(x.name)) = lower(i.v ->> 'exercise');
    if (select count(*) from public.workout_template_items where template_id = v_id) <> jsonb_array_length(v_workout -> 'items') then
      raise exception 'Not every exercise of % was found. Nothing was imported.', v_workout ->> 'title';
    end if;
  end loop;
end;
$import$;

commit;
"""

if __name__ == "__main__":
    build()
