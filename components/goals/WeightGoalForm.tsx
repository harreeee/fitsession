"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { businessDate } from "@/lib/businessTime";
import { fromKg, toKg, type WeightDirection, type WeightUnit } from "@/lib/progress";
import type { WeightGoal } from "@/lib/goals";

const input = "mt-1 min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const DIRECTIONS: WeightDirection[] = ["lose", "maintain", "gain"];

export default function WeightGoalForm({ clientId, goal, latestKg, unit, onClose, onSaved }: { clientId: string; goal: WeightGoal | null; latestKg: number | null; unit: WeightUnit; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const text = (kg: number | null | undefined) => (kg === null || kg === undefined ? "" : fromKg(Number(kg), unit).toFixed(1));
  const initial = { start: goal ? goal.start_weight_kg : latestKg, target: goal?.target_weight_kg ?? null, milestone: goal?.milestone_kg ?? null };
  const [direction, setDirection] = useState<WeightDirection>(goal?.direction ?? "lose");
  const [form, setForm] = useState({ start: text(initial.start), target: text(initial.target), milestone: text(initial.milestone), startsOn: goal?.starts_on ?? businessDate() });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  /** A field left as shown keeps its exact stored kg, so rounding in lb never makes a new goal. */
  function kg(key: "start" | "target" | "milestone") {
    if (!form[key].trim()) return null;
    if (initial[key] !== null && form[key] === text(initial[key])) return Number(initial[key]);
    return Math.round(toKg(Number(form[key].replace(",", ".")), unit) * 100) / 100;
  }

  async function save() {
    const start = kg("start");
    const target = kg("target");
    const milestone = direction === "maintain" ? null : kg("milestone");
    const valid = (v: number | null) => v !== null && Number.isFinite(v) && v >= 20 && v <= 400;
    if (!valid(start) || !valid(target)) return setMessage(t("progress.invalidWeight"));
    if ((direction === "lose" && target! >= start!) || (direction === "gain" && target! <= start!)) return setMessage(t("goal.wrongDirection"));
    if (milestone !== null && !(milestone > Math.min(start!, target!) && milestone < Math.max(start!, target!))) return setMessage(t("goal.wrongMilestone"));
    if (!form.startsOn || form.startsOn > businessDate()) return setMessage(t("goal.wrongPastDate"));
    setBusy(true);
    const { error } = await supabase.rpc("save_weight_goal", { p_client_id: clientId, p_direction: direction, p_start_kg: start, p_target_kg: target, p_milestone_kg: milestone, p_starts_on: form.startsOn });
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }

  async function end() {
    if (!window.confirm(t("goal.endAsk"))) return;
    setBusy(true);
    const { error } = await supabase.rpc("end_weight_goal", { p_client_id: clientId });
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }

  return (
    <section className="space-y-4 rounded-3xl border border-yellow-400/30 bg-fxa-surface p-4">
      <h2 className="text-lg font-semibold">{t("goal.weight")}</h2>
      <div role="group" aria-label={t("goal.direction")} className="grid grid-cols-3 gap-1 rounded-2xl bg-black/50 p-1">
        {DIRECTIONS.map((d) => (
          <button key={d} type="button" aria-pressed={direction === d} onClick={() => setDirection(d)} className={`min-h-11 rounded-xl text-sm font-bold ${direction === d ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
            {t(`progress.goal.${d}` as MessageKey)}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm font-semibold">{t("goal.start")} ({unit})<input inputMode="decimal" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} className={input} /></label>
        <label className="text-sm font-semibold">{t("goal.target")} ({unit})<input inputMode="decimal" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} className={input} /></label>
      </div>
      {direction !== "maintain" ? (
        <label className="block text-sm font-semibold">
          {t("goal.milestone")} ({unit})
          <input inputMode="decimal" value={form.milestone} onChange={(e) => setForm({ ...form, milestone: e.target.value })} className={input} />
          <span className="mt-1 block text-sm font-normal text-zinc-400">{t("goal.milestoneHint")}</span>
        </label>
      ) : null}
      <label className="block text-sm font-semibold">{t("goal.startsOn")}<input type="date" max={businessDate()} value={form.startsOn} onChange={(e) => setForm({ ...form, startsOn: e.target.value })} className={`${input} [color-scheme:dark]`} /></label>
      {goal ? <p className="text-sm text-zinc-400">{t("goal.weightHistoryHint")}</p> : null}
      {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{t("goal.save")}</button>
        <button type="button" onClick={onClose} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
      </div>
      {goal ? <button type="button" onClick={end} disabled={busy} className="min-h-11 text-sm font-semibold text-rose-300">{t("goal.end")}</button> : null}
    </section>
  );
}
