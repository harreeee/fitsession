"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import type { Program } from "@/lib/workouts";

const FIELDS = [
  { key: "title", label: "lib.programTitle", max: 120, rows: 1 },
  { key: "title_en", label: "lib.programTitleEn", max: 120, rows: 1 },
  { key: "goal", label: "lib.goal", max: 200, rows: 2 },
  { key: "goal_en", label: "lib.goalEn", max: 200, rows: 2 },
  { key: "how_to", label: "lib.howProgram", max: 1000, rows: 3 },
  { key: "how_to_en", label: "lib.howProgramEn", max: 1000, rows: 3 },
] as const;

/** Name, goal and instructions of a program, shown to staff. The workouts themselves do not change. */
export default function ProgramForm({ program, onSaved, onCancel }: { program: Program; onSaved: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(program);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function save() {
    setBusy(true);
    setError("");
    const fields = Object.fromEntries(FIELDS.map(({ key }) => [key, draft[key]?.trim() || null]));
    const { error: failure } = await supabase.from("workout_programs").update({ ...fields, updated_at: new Date().toISOString() }).eq("name", program.name).select("name").single();
    setBusy(false);
    if (failure) return setError(failure.message);
    onSaved();
  }

  return (
    <div className="mt-2 rounded-3xl border border-white/10 bg-[#111] p-4">
      <div className="grid gap-3 md:grid-cols-2">
        {FIELDS.map(({ key, label, max, rows }) => (
          <label key={key} className="text-sm text-zinc-300">{t(label)}<textarea rows={rows} maxLength={max} value={draft[key] || ""} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className="mt-1 w-full rounded-xl border border-white/15 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" /></label>
        ))}
      </div>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button type="button" disabled={busy || !draft.title.trim()} onClick={save} className="min-h-11 flex-1 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-40">{t(busy ? "common.saving" : "common.save")}</button>
        <button type="button" onClick={onCancel} className="min-h-11 rounded-xl border border-white/20 px-4 text-sm">{t("common.cancel")}</button>
      </div>
    </div>
  );
}
