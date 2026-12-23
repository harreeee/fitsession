"use client";

import { useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { describeSets, sortItems, type ClientWorkout, type SetLog } from "@/lib/workouts";

type Row = { kg: string; reps: string };

function initialRows(sets: number, last: SetLog[] | undefined, targetKg: number | null, reps: string): Row[] {
  const defaultReps = /^\d+$/.test(reps.trim()) ? reps.trim() : "";
  return Array.from({ length: sets }, (_, index) => {
    const previous = last?.[index] || last?.[last.length - 1];
    const kg = previous?.weight_kg ?? targetKg;
    return { kg: kg === null || kg === undefined ? "" : String(kg), reps: previous?.reps != null ? String(previous.reps) : defaultReps };
  });
}

/**
 * One screen to record a workout: kg and reps per set, pre-filled from the last session.
 * Used by staff for PT workouts and by clients for their self-training workouts.
 */
export default function WorkoutLogger({
  workout,
  lastSets,
  onSaved,
  onCancel,
}: {
  workout: ClientWorkout;
  lastSets: Map<string, SetLog[]>;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const items = sortItems(workout.client_workout_items);
  const [rows, setRows] = useState<Record<string, Row[]>>(() =>
    Object.fromEntries(items.map((item) => [item.id, initialRows(item.sets, lastSets.get(item.id), item.target_kg, item.reps)])),
  );
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const requestId = useRef<string>("");

  function update(itemId: string, index: number, field: keyof Row, value: string) {
    setRows((current) => ({
      ...current,
      [itemId]: current[itemId].map((row, i) => (i === index ? { ...row, [field]: value.replace(",", ".") } : row)),
    }));
  }

  function addSet(itemId: string) {
    setRows((current) => {
      const list = current[itemId];
      if (list.length >= 20) return current;
      return { ...current, [itemId]: [...list, { ...(list[list.length - 1] || { kg: "", reps: "" }) }] };
    });
  }

  async function save() {
    const sets = items.flatMap((item) =>
      rows[item.id]
        .map((row, index) => ({ item_id: item.id, set_no: index + 1, weight_kg: row.kg.trim() === "" ? null : Number(row.kg), reps: row.reps.trim() === "" ? null : Number(row.reps) }))
        .filter((set) => set.weight_kg !== null || set.reps !== null),
    );
    if (sets.length === 0) {
      setMessage(t("workout.noSets"));
      return;
    }
    if (sets.some((set) => (set.weight_kg !== null && !Number.isFinite(set.weight_kg)) || (set.reps !== null && !Number.isInteger(set.reps)))) {
      setMessage(t("workout.noSets"));
      return;
    }
    setSaving(true);
    setMessage("");
    requestId.current ||= crypto.randomUUID();
    const { error } = await supabase.rpc("log_workout_session", {
      p_client_workout_id: workout.id,
      p_sets: sets,
      p_notes: notes.trim() || null,
      p_request_id: requestId.current,
    });
    setSaving(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    requestId.current = "";
    onSaved();
  }

  return (
    <section className="rounded-3xl border border-yellow-400/30 bg-[#101010] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">{workout.title}</h2>
          <p className="mt-1 text-xs text-zinc-400">{t("workout.recordHint")}</p>
        </div>
        <button type="button" onClick={onCancel} className="min-h-10 shrink-0 rounded-xl border border-white/10 px-3 text-sm text-zinc-300">
          {t("workout.cancel")}
        </button>
      </div>

      <ol className="mt-4 space-y-4">
        {items.map((item) => {
          const last = lastSets.get(item.id);
          return (
            <li key={item.id} className="rounded-2xl border border-white/[0.08] bg-black/40 p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-white">{item.exercise_name}</p>
                  <p className="text-xs text-zinc-400">
                    {item.sets} × {item.reps}
                    {item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}
                    {item.notes ? ` · ${item.notes}` : ""}
                  </p>
                  {last?.length ? <p className="mt-0.5 text-xs text-sky-300">{t("workout.last", { value: describeSets(last, t("workout.kg")) })}</p> : null}
                </div>
                {item.video_url ? (
                  <a href={item.video_url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-semibold text-yellow-300 underline">
                    {t("workout.watch")}
                  </a>
                ) : null}
              </div>
              <div className="mt-3 grid grid-cols-[2rem_1fr_1fr] items-center gap-2 text-xs text-zinc-500">
                <span>#</span>
                <span>{t("workout.kg")}</span>
                <span>{t("workout.reps")}</span>
                {rows[item.id].map((row, index) => (
                  <div key={index} className="contents">
                    <span className="text-sm text-zinc-400">{index + 1}</span>
                    <input
                      inputMode="decimal"
                      aria-label={`${item.exercise_name} · ${index + 1} · ${t("workout.kg")}`}
                      value={row.kg}
                      onChange={(event) => update(item.id, index, "kg", event.target.value)}
                      className="min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400"
                    />
                    <input
                      inputMode="numeric"
                      aria-label={`${item.exercise_name} · ${index + 1} · ${t("workout.reps")}`}
                      value={row.reps}
                      onChange={(event) => update(item.id, index, "reps", event.target.value)}
                      className="min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400"
                    />
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => addSet(item.id)} className="mt-2 text-xs font-semibold text-yellow-300">
                + {t("workout.sets")}
              </button>
            </li>
          );
        })}
      </ol>

      <label className="mt-4 block text-sm text-zinc-300">
        {t("workout.notes")}
        <textarea
          value={notes}
          onChange={(event) => setNotes(event.target.value.slice(0, 2000))}
          rows={2}
          className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400"
        />
      </label>

      {message ? (
        <p role="alert" className="mt-3 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">
          {message}
        </p>
      ) : null}

      <button type="button" onClick={save} disabled={saving} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">
        {saving ? t("workout.saving") : t("workout.finish")}
      </button>
    </section>
  );
}
