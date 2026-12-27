"""Makes the import SQL from the handbook JSON and mapping.json. The JSON is never edited.

Every prescription row is stored whole in workout_template_items.plan (its block plus the row, with
the JSON's own field names). sets, reps and rest_seconds are the starting values taken from it.
"""
import hashlib, json, sys
from pathlib import Path

HERE = Path(__file__).parent
ROOT = HERE.parents[1]
FILE = "FxA_Handbook_Workout_Templates_V2.json"
OUT = ROOT / "supabase/migrations/20261231110000_handbook_program_import.sql"
PROGRAM_FIELDS = {"program_key", "name_vi", "name_en", "description_vi", "description_en", "general_goal_vi", "general_goal_en", "duration_weeks", "template_revision", "workouts", "status"}


def flat(block, row):
    """Starting sets, reps and rest. A group takes its sets from the block's rounds, never both."""
    rx, grouped = row["prescription"], block["block_type"] != "straight_set"
    assert grouped == (rx.get("set_count_source") == "block_rounds") == ("set_count" not in rx), row
    sets = block["rounds_range"]["min"] if grouped else rx["set_count"]
    lo, hi = rx["quantity_range"]["min"], rx["quantity_range"]["max"]
    reps = (str(lo) if lo == hi else f"{lo}–{hi}") + (" sec" if rx["quantity_unit"] == "seconds" else "") + (" per side" if rx["per_side"] else "")
    # The longer end of a rest range: rest is never shortened on its own.
    rest = rx["rest_after_set_seconds_range"] if not grouped else block["rest_after_round_seconds_range"] if row is block["exercises"][-1] else block["rest_between_exercises_seconds_range"]
    return {"sets": sets, "reps": reps, "rest_seconds": rest["max"]}


def build():
    raw = (HERE / FILE).read_bytes()
    data, mapping = json.loads(raw), json.loads((HERE / "mapping.json").read_text())
    catalog = {e["exercise_key"]: e for e in data["exercise_catalog"]}
    assert set(mapping["reuse"]) | set(mapping["new"]) == set(catalog) and not set(mapping["reuse"]) & set(mapping["new"])
    exercises = [{"key": k, "name_en": mapping["reuse"][k], "existing": True} if k in mapping["reuse"] else
                 {"key": k, "name": e["name_vi"], "name_en": e["name_en"].replace("’", "'"), "category": mapping["new"][k][0], "equipment": mapping["new"][k][1], "existing": False}
                 for k, e in catalog.items()]
    programs, workouts = [], []
    for n, p in enumerate(data["programs"]):
        # Only programs with variants have tracks that must not be mixed; other tracks are schedules.
        track_of = {s: t["track_key"] for t in p["schedule"]["tracks"] for s in t["repeat_week"]} if p.get("variants") else {}
        # Where the coach must choose a track, both have the same number of sessions.
        default = next((t for t in p["schedule"]["tracks"] if t["track_key"] == p["schedule"]["default_track"]), p["schedule"]["tracks"][0])
        optional = {o["session_key"]: o for o in p["schedule"].get("optional_sessions", [])}
        programs.append({"key": p["program_key"], "revision": p["template_revision"], **{k: p[k] for k in ("name_vi", "name_en", "description_vi", "description_en", "duration_weeks")},
                         "name": f"HB-{n + 1:02d}", "position": n + 6, "goal_vi": p["general_goal_vi"], "goal_en": p["general_goal_en"],
                         "best_for": p["target_profile"], "days": default["sessions_per_week"],
                         "details": {**{k: v for k, v in p.items() if k not in PROGRAM_FIELDS}, "general_notes": data["general_notes"]}})
        for m, w in enumerate(p["workouts"]):
            items = []
            for b in w["blocks"]:
                assert [r["order"] for r in b["exercises"]] == list(range(1, len(b["exercises"]) + 1))
                for r in b["exercises"]:
                    base = flat(b, r)
                    items.append({"exercise": r["exercise_key"], **base, "plan": {"block": {k: v for k, v in b.items() if k != "exercises"}, **r, "start": base}})
            workouts.append({"key": f"fxa-hb/{w['session_key']}", "program": f"HB-{n + 1:02d}", "title": w["name_vi"], "title_en": w["name_en"], "description": w["description_vi"],
                             "description_en": w["description_en"], "track": track_of.get(w["session_key"]), "day": m + 1 - (3 if track_of.get(w["session_key"]) == "gm-plus" else 0), "extra": w["session_key"] in optional,
                             "plan": {"program_key": p["program_key"], "session_key": w["session_key"], "order": m + 1, "revision": p["template_revision"], **{k: w[k] for k in ("coach_notes", "assessment_checklist", "sources") if w.get(k)},
                                      **({"optional_session": optional[w["session_key"]]} if w["session_key"] in optional else {})},
                             "source": {"file": FILE, "sha256": hashlib.sha256(raw).hexdigest(), "package_key": data["package_key"], "package_revision": data["package_revision"]}, "items": items})
    assert (len(programs), len(workouts), len(catalog), sum(len(w["items"]) for w in workouts)) == (5, 20, 49, 190)
    return data, mapping, exercises, programs, workouts


SQL = """-- FxA Training Handbook V2: 5 programs, 20 workouts, 190 rows, as DRAFTS in the workout library.
-- Made by scripts/handbook-import/build.py; change the data there, not here.
--
-- Data only; needs 20261231100000. All or nothing, and safe to run again: what is already there is
-- left alone, with any changes made since. Existing exercises are reused by their English name and
-- never changed. Nothing is assigned to a client.
do $import$
declare
  v_exercises constant jsonb := $json$%s$json$;
  v_programs constant jsonb := $json$%s$json$;
  v_workouts constant jsonb := $json$%s$json$;
  v_problem text;
  v_workout jsonb;
  v_id uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('fxa-workout-import', 0));
  select string_agg(e ->> 'name_en', ', ') into v_problem from jsonb_array_elements(v_exercises) e
    where (e ->> 'existing')::boolean and (select count(*) from public.workout_exercises x where x.name_en = e ->> 'name_en') <> 1;
  if v_problem is not null then raise exception 'Library exercises changed, missing or doubled: %%. Nothing was imported.', v_problem; end if;
  select string_agg(x.name, ', ') into v_problem from public.workout_exercises x join jsonb_array_elements(v_exercises) e
    on not (e ->> 'existing')::boolean and (lower(btrim(x.name)) = lower(e ->> 'name') or lower(btrim(x.name_en)) = lower(e ->> 'name_en'))
    where x.id <> md5('fxa-exercise/' || (e ->> 'name_en'))::uuid;
  if v_problem is not null then raise exception 'The library already has these exercises: %%. Nothing was imported.', v_problem; end if;
  select string_agg(t.title, ', ') into v_problem from public.workout_templates t join jsonb_array_elements(v_workouts) w
    on lower(btrim(t.title)) = lower(w ->> 'title') where t.is_active and t.source_key is distinct from w ->> 'key';
  if v_problem is not null then raise exception 'Templates with these titles already exist: %%. Nothing was imported.', v_problem; end if;

  insert into public.workout_exercises (id, name, name_en, category, equipment)
    select md5('fxa-exercise/' || (e ->> 'name_en'))::uuid, e ->> 'name', e ->> 'name_en', e ->> 'category', e ->> 'equipment'
    from jsonb_array_elements(v_exercises) e where not (e ->> 'existing')::boolean on conflict do nothing;
  select string_agg(p ->> 'name', ', ') into v_problem from jsonb_array_elements(v_programs) p
    join public.workout_programs x on x.name = p ->> 'name' and x.program_key is distinct from p ->> 'key';
  if v_problem is not null then raise exception 'These program codes are taken: %%. Nothing was imported.', v_problem; end if;
  insert into public.workout_programs (name, position, title, title_en, goal, goal_en, how_to, how_to_en, best_for, days_per_week, weeks, program_key, revision, details)
    select p ->> 'name', (p ->> 'position')::integer, p ->> 'name_vi', p ->> 'name_en', p ->> 'goal_vi', p ->> 'goal_en', p ->> 'description_vi', p ->> 'description_en',
           p ->> 'best_for', (p ->> 'days')::smallint, (p ->> 'duration_weeks')::smallint, p ->> 'key', (p ->> 'revision')::integer, p -> 'details'
    from jsonb_array_elements(v_programs) p on conflict (program_key) do nothing;

  for v_workout in select * from jsonb_array_elements(v_workouts) loop
    v_id := null;
    insert into public.workout_templates (id, title, title_en, description, description_en, program, program_day, program_extra, track_key, status, plan, source_key, source)
      values (md5(v_workout ->> 'key')::uuid, v_workout ->> 'title', v_workout ->> 'title_en', v_workout ->> 'description', v_workout ->> 'description_en',
              v_workout ->> 'program', (v_workout ->> 'day')::smallint, (v_workout ->> 'extra')::boolean, v_workout ->> 'track', 'draft', v_workout -> 'plan', v_workout ->> 'key', v_workout -> 'source')
      on conflict (source_key) do nothing returning id into v_id;
    continue when v_id is null;
    insert into public.workout_template_items (id, template_id, position, exercise_id, sets, reps, rest_seconds, plan)
      select md5((v_workout ->> 'key') || '/' || i.ord)::uuid, v_id, i.ord - 1, x.id, (i.v ->> 'sets')::integer, i.v ->> 'reps', (i.v ->> 'rest_seconds')::integer, i.v -> 'plan'
      from jsonb_array_elements(v_workout -> 'items') with ordinality as i(v, ord)
      join jsonb_array_elements(v_exercises) e on e ->> 'key' = i.v ->> 'exercise'
      join public.workout_exercises x on x.name_en = e ->> 'name_en';
    if (select count(*) from public.workout_template_items where template_id = v_id) <> jsonb_array_length(v_workout -> 'items') then
      raise exception 'Not every exercise of %% was found. Nothing was imported.', v_workout ->> 'title';
    end if;
  end loop;
  if (select count(*) from public.workout_templates where source_key like 'fxa-hb/%%') <> jsonb_array_length(v_workouts) then
    raise exception 'Some workouts are missing. Nothing was imported.';
  end if;
end;
$import$;
"""

if __name__ == "__main__":
    data, mapping, exercises, programs, workouts = build()
    rows = lambda x: "[\n" + ",\n".join(json.dumps(d, ensure_ascii=False, separators=(",", ":")) for d in x) + "\n]"
    OUT.write_text(SQL % (rows(exercises), rows(programs), rows(workouts)))
    print(len(OUT.read_text()), "characters")
