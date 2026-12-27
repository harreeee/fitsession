"use client";

import { useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { PROGRAM_GOALS, type Program, type ProgramPlace } from "@/lib/programs";
import type { WorkoutLevel } from "@/lib/workouts";

const FIELDS = [
  { key: "title", label: "lib.programTitle", max: 120, rows: 1 },
  { key: "title_en", label: "lib.programTitleEn", max: 120, rows: 1 },
  { key: "goal", label: "lib.goal", max: 200, rows: 2 },
  { key: "goal_en", label: "lib.goalEn", max: 200, rows: 2 },
  { key: "how_to", label: "lib.howProgram", max: 1000, rows: 3 },
  { key: "how_to_en", label: "lib.howProgramEn", max: 1000, rows: 3 },
] as const;
const SUITS = [
  { key: "best_for", label: "lib.bestFor", max: 200, rows: 2 },
  { key: "best_for_en", label: "lib.bestForEn", max: 200, rows: 2 },
] as const;
const box = "mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** Name, goal and instructions of a program, shown to staff. The workouts themselves do not change. */
export default function ProgramForm({ program, onSaved, onCancel }: { program: Program; onSaved: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(program);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // The filter columns come with migration 20261229100000.
  const filterable = Array.isArray(program.goals);
  const texts = filterable ? [...FIELDS, ...SUITS] : FIELDS;
  const goals = draft.goals || [];

  async function save() {
    setBusy(true);
    setError("");
    const fields = {
      ...Object.fromEntries(texts.map(({ key }) => [key, draft[key]?.trim() || null])),
      ...(filterable ? { goals, level: draft.level || null, place: draft.place || null, days_per_week: draft.days_per_week || null, weeks: draft.weeks || null } : {}),
    };
    const { error: failure } = await supabase.from("workout_programs").update({ ...fields, updated_at: new Date().toISOString() }).eq("name", program.name).select("name").single();
    setBusy(false);
    if (failure) return setError(failure.message);
    onSaved();
  }

  return (
    <div className="mt-2 rounded-3xl border border-white/10 bg-[#111] p-4">
      <div className="grid gap-3 md:grid-cols-2">
        {texts.map(({ key, label, max, rows }) => (
          <label key={key} className="text-sm text-zinc-300">{t(label)}<textarea rows={rows} maxLength={max} value={draft[key] || ""} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className="mt-1 w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" /></label>
        ))}
      </div>
      {filterable ? (
        <>
          <fieldset className="mt-3">
            <legend className="text-sm text-zinc-300">{t("lib.goalTags")}</legend>
            <div className="mt-1 flex flex-wrap gap-x-5">
              {PROGRAM_GOALS.map((goal) => (
                <label key={goal} className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={goals.includes(goal)} onChange={(e) => setDraft({ ...draft, goals: e.target.checked ? [...goals, goal] : goals.filter((g) => g !== goal) })} className="h-5 w-5 accent-yellow-400" />{t(`lib.goal.${goal}` as MessageKey)}</label>
              ))}
            </div>
          </fieldset>
          <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
            <label className="text-sm text-zinc-300">{t("workout.level")}
              <select value={draft.level || ""} onChange={(e) => setDraft({ ...draft, level: (e.target.value || null) as WorkoutLevel | null })} className={box}>
                <option value="">{t("lib.unknown")}</option>
                {["beginner", "intermediate", "advanced"].map((level) => <option key={level} value={level}>{t(`workout.level.${level}` as MessageKey)}</option>)}
              </select>
            </label>
            <label className="text-sm text-zinc-300">{t("lib.place")}
              <select value={draft.place || ""} onChange={(e) => setDraft({ ...draft, place: (e.target.value || null) as ProgramPlace | null })} className={box}>
                <option value="">{t("lib.unknown")}</option>
                {["gym", "home"].map((place) => <option key={place} value={place}>{t(`lib.place.${place}` as MessageKey)}</option>)}
              </select>
            </label>
            <label className="text-sm text-zinc-300">{t("lib.days")}<input inputMode="numeric" value={draft.days_per_week || ""} onChange={(e) => setDraft({ ...draft, days_per_week: Number(e.target.value.replace(/[^1-7]/g, "").slice(-1)) || null })} className={box} /></label>
            <label className="text-sm text-zinc-300">{t("lib.weeks")}<input inputMode="numeric" value={draft.weeks || ""} onChange={(e) => setDraft({ ...draft, weeks: Math.min(52, Number(e.target.value.replace(/\D/g, ""))) || null })} className={box} /></label>
          </div>
        </>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || !draft.title.trim()} onClick={save} className="min-h-11 flex-1 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-40">{t(busy ? "common.saving" : "common.save")}</button>
        <button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-white/20 px-4 text-sm">{t("common.cancel")}</button>
      </div>
    </div>
  );
}
