"""Turns source.json and exercises.json into the import migration and the review list.

Usage: python3 build.py            (run in this folder, after extract.py)
"""
import json, pathlib, re

HERE = pathlib.Path(__file__).parent
VERSION = "2026-12-26"
OUT = HERE / "../../supabase/migrations/20261227110000_workout_program_import.sql"


def key(text):
    """One spelling per exercise name: case, punctuation and the short forms the PDFs use."""
    words = re.sub(r"[^a-z0-9]+", " ", text.lower().replace("°", " degree ")).split()
    return " ".join({"db": "dumbbell", "bb": "barbell", "kb": "kettlebell"}.get(w, w) for w in words)


def short_reps(cell):
    """'30 sec, 30–40 seconds per side' -> '30–40 sec per side'; '8 reps' -> '8'."""
    parts = [re.sub(r"\bminutes\b", "min", re.sub(r"\bseconds\b", "sec", p.strip())) for p in cell.split(",")]
    extra = parts.pop() if len(parts) > 2 else None
    # The second part repeats the time and may add the side or a range; "each" is only in the first.
    parts = [p.replace("/side", " per side") for p in parts]
    text = parts[0] if len(parts) == 1 or "each" in parts[0] else parts[1]
    return re.sub(r" reps\b", "", text) if re.fullmatch(r"[\d\-–]+ reps", text) else text, extra


def parse_row(item):
    """(sets, reps, rest, notes, issues) of one row. Only complete parts are used."""
    text, issues = item["prescription"], []
    cut = text.endswith("…")
    fields = [f.strip() for f in re.split(r";\s*", text.rstrip("…"))]
    head, rest_of = fields[0], fields[1:]
    group = item["group"]
    m = re.match(r"(\d+) sets?(?: x (.+))?$", head)
    sets, cell = (int(m[1]), m[2]) if m else (group["sets"] if group else 1, head)
    if not m and not group:
        issues.append(("info", "Số hiệp không in trong PDF; dùng 1 hiệp"))
    notes = []

    if cell is None:
        cell, reps = "", "—"
        issues.append(("missing", "PDF không ghi số reps"))
    elif cell.startswith("Mục tiêu bước đi"):
        reps = "7.000–9.000 bước"
        notes.append("Mục tiêu bước đi mỗi ngày")
        if "tăng dần tới" in cell or "tăng dần từ" in cell:
            notes[-1] += ", tăng dần"
    elif "incline 8" in cell:
        reps = "30 min"
    else:
        cell = cell.replace("3 min total with Bodyweight Hip Hinge", "3 min total")
        if "with Bodyweight Hip Hinge" in text:
            notes.append("with Bodyweight Hip Hinge")
        reps, extra = short_reps(cell)
        if extra:
            notes.append(extra)

    rest = item["rest_seconds"]
    tempo = rpe = None
    for n, field in enumerate(rest_of):
        partial = cut and n == len(rest_of) - 1
        name, _, value = field.partition(":")
        value = value.strip()
        if name == "tempo":
            if not partial or re.fullmatch(r"\d-\d-\d-\d", value):
                tempo = value
            elif "controlled".startswith(value) and len(value) >= 8:
                tempo = "controlled"
        elif name == "rest" and re.match(r"0\b", value):
            rest = 0
        elif name == "rest" and "after each pair" in value:
            notes.append("Rest 60 sec after each pair")
        elif name == "RPE":
            rpe, _, after = value.partition(". ")
            if partial and not after:
                rpe = None
        elif name == "note" and not partial:
            notes.append(value)
        elif not partial and name not in ("rest",):
            notes.append(field)
    if cut:
        visible = re.split(r";\s*", text)[-1]
        gaps = [g for g, v in (("tempo", tempo), ("RPE", rpe)) if v is None and "sets" in head] or (["RPE"] if rpe is None and len(rest_of) else [])
        issues.append(("cut", f"PDF cắt chữ ở “{visible}”" + (f"; thiếu {', '.join(gaps)}" if gaps else "; thiếu phần cuối")))
    if tempo:
        notes.insert(0, f"Tempo: {tempo}")
    if rpe:
        notes.insert(1 if tempo else 0, f"RPE: {rpe}")
    if group:
        notes.insert(0, f"{group['type'].capitalize()} {group['label']} ({group['sets']} {'rounds' if group['type'] == 'circuit' else 'sets'})")
        if item["tracking_sets"] not in (None, group["sets"]):
            issues.append(("conflict", f"{group['type'].capitalize()} ghi {group['sets']} hiệp nhưng Tracking Sheet chỉ có {item['tracking_sets']}; dùng {group['sets']}"))
    return sets, reps, rest, notes, issues


def build():
    source = json.loads((HERE / "source.json").read_text())
    exercises = json.loads((HERE / "exercises.json").read_text())
    by_name = {}
    for e in exercises:
        for name in {e["name_en"], *e["source_names"]}:
            assert by_name.setdefault(key(name), e) is e, f"{name} is mapped twice"
    assert len({e["name"].lower() for e in exercises}) == len(exercises), "two exercises share a name"

    details, workouts, review = {}, [], []
    # Titles of the videos, not descriptions.
    video_titles = ("Ask Doctor Jo", "Personal Trainer in Kansas City")
    for w in source:
        code = w["source_file"][:2]
        items = []
        for pos, item in enumerate(w["items"]):
            e = by_name[key(item["name"])]
            sets, reps, rest, notes, issues = parse_row(item)
            detail = re.sub(r" (?=\d[.)] ?[A-Z])", "\n", " ".join(w["details"].get(item["name"], [])))
            if item["name"] == "Incline Treadmill Walk":
                # This text is the prescription of the session, not a description of the exercise.
                notes.append(detail)
                issues = [i for i in issues if i[0] != "cut"]
            elif key(detail) not in ("", key(item["name"])) and not detail.endswith(video_titles):
                details.setdefault(e["name"], []).append(re.sub(r'(?<=[a-z])"$', ".", detail).replace(" TIP ", "\nTIP: "))
            # Written in the instructions of this workout, not in the row.
            if w["title"].startswith("GM-02 Buổi C") and item["group"] and pos == 7:
                rest = 60
                notes.append("Rest 60 sec after each round")
            if w["title"] == "GM-03 Lower B" and pos == len(w["items"]) - 1:
                issues.append(("info", "Đứng sau phần giãn cơ trong PDF; giữ nguyên thứ tự"))
            note = " · ".join(notes) or None
            assert len(reps) <= 20 and len(note or "") <= 500, (w["title"], item["name"], reps)
            items.append({"exercise": e["name"], "sets": sets, "reps": reps, "rest_seconds": rest, "notes": note})
            review += [{"pdf": code, "workout": w["title"], "row": pos + 1, "exercise": item["name"], "kind": k, "issue": t, "source": item["prescription"]} for k, t in issues]
        if "back-to-back" in (w["instructions"] or "") and any(i["group"] and i["rest_seconds"] for i in w["items"][:-1]) or "back-to- back" in (w["instructions"] or ""):
            review.append({"pdf": code, "workout": w["title"], "row": None, "exercise": None, "kind": "conflict", "source": w["instructions"],
                           "issue": "Hướng dẫn ghi tập liền các bài trong nhóm rồi mới nghỉ, nhưng danh sách có giờ nghỉ sau từng bài; dùng giờ nghỉ trong danh sách"})
        lines = [w["instructions"], f"Equipment: {', '.join(w['equipment'])}", f"Estimated time: {w['estimate']}"]
        workouts.append({
            "key": f"fxa-21/{code}", "program": w["program"], "title": w["title"], "description": "\n".join(l for l in lines if l),
            "source": {"file": w["source_file"], "sha256": w["sha256"], "updated": w["source_updated"], "import_version": VERSION}, "items": items,
        })
    library = [{**{k: e[k] for k in ("name", "name_en", "category", "equipment", "existing")}, "notes": None if e["existing"] or e["name"] not in details else max(sorted(set(details[e["name"]])), key=details[e["name"]].count)} for e in exercises]
    assert all(len(e["notes"] or "") <= 2000 for e in library)
    used = {i["exercise"] for w in workouts for i in w["items"]}
    assert used == {e["name"] for e in library}, used ^ {e["name"] for e in library}
    return source, exercises, library, workouts, review


SQL = """-- 21 workouts from the FxA PDFs (Day 1–6, GM-01 to GM-04) as library templates.
-- Made by scripts/workout-import/build.py; change the data there, not here.
--
-- Data only; needs 20261227100000. All or nothing, and safe to run again: a workout already
-- imported is left alone, with any changes coaches made since. Existing exercises are reused by
-- name and never changed. Nothing is assigned to a client.
do $import$
declare
  v_library constant jsonb := $json$%s$json$;
  v_workouts constant jsonb := $json$%s$json$;
  v_missing text;
  v_workout jsonb;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-workout-import', 0));
  select string_agg(e ->> 'name', ', ') into v_missing from jsonb_array_elements(v_library) e
    where (e ->> 'existing')::boolean and not exists (
      select 1 from public.workout_exercises x where lower(btrim(x.name)) = lower(e ->> 'name') and x.name_en is not distinct from e ->> 'name_en');
  if v_missing is not null then raise exception 'Library exercises changed or missing: %%. Nothing was imported.', v_missing; end if;
  select string_agg(t.title, ', ') into v_missing from public.workout_templates t
    where t.source_key is null and t.is_active and exists (select 1 from jsonb_array_elements(v_workouts) w where lower(btrim(t.title)) = lower(w ->> 'title'));
  if v_missing is not null then raise exception 'Templates with these titles already exist: %%. Nothing was imported.', v_missing; end if;

  select string_agg(x.name, ', ') into v_missing from public.workout_exercises x join jsonb_array_elements(v_library) e
    on lower(btrim(x.name_en)) = lower(e ->> 'name_en') and lower(btrim(x.name)) <> lower(e ->> 'name');
  if v_missing is not null then raise exception 'The library already has these under another name: %%. Nothing was imported.', v_missing; end if;

  insert into public.workout_exercises (id, name, name_en, category, equipment, notes)
    select md5('fxa-exercise/' || (e ->> 'name_en'))::uuid, e ->> 'name', e ->> 'name_en', e ->> 'category', e ->> 'equipment', e ->> 'notes'
    from jsonb_array_elements(v_library) e where not (e ->> 'existing')::boolean
    on conflict do nothing;

  for v_workout in select * from jsonb_array_elements(v_workouts) loop
    v_id := null;
    insert into public.workout_templates (id, title, description, program, source_key, source)
      values (md5(v_workout ->> 'key')::uuid, v_workout ->> 'title', v_workout ->> 'description', v_workout ->> 'program', v_workout ->> 'key', v_workout -> 'source')
      on conflict (source_key) do nothing returning id into v_id;
    continue when v_id is null;
    insert into public.workout_template_items (id, template_id, position, exercise_id, sets, reps, rest_seconds, notes)
      select md5((v_workout ->> 'key') || '/' || i.ord)::uuid, v_id, i.ord - 1, x.id, (i.v ->> 'sets')::integer, i.v ->> 'reps', (i.v ->> 'rest_seconds')::integer, i.v ->> 'notes'
      from jsonb_array_elements(v_workout -> 'items') with ordinality as i(v, ord)
      join public.workout_exercises x on lower(btrim(x.name)) = lower(i.v ->> 'exercise');
    if (select count(*) from public.workout_template_items where template_id = v_id) <> jsonb_array_length(v_workout -> 'items') then
      raise exception 'Not every exercise of %% was found. Nothing was imported.', v_workout ->> 'title';
    end if;
  end loop;
end;
$import$;
"""

if __name__ == "__main__":
    source, exercises, library, workouts, review = build()
    rows = lambda data: "[\n" + ",\n".join(json.dumps(d, ensure_ascii=False) for d in data) + "\n]"
    OUT.write_text(SQL % (rows(library), rows(workouts)))
    (HERE / "review.json").write_text(json.dumps(review, ensure_ascii=False, indent=1) + "\n")
    kinds = {k: sum(r["kind"] == k for r in review) for k in ("cut", "missing", "conflict", "info")}
    print(len(workouts), "workouts", sum(len(w["items"]) for w in workouts), "rows;", sum(e["existing"] for e in library), "reused", sum(not e["existing"] for e in library), "new;", kinds, "mapping questions", sum("review" in e for e in exercises))
