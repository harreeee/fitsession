"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { businessDate, addDays } from "@/lib/businessTime";
import { weekStartOf } from "@/lib/meals";
import { cardioMinutes, stepsByDay, type ActivityEntry, type ClientGoals } from "@/lib/progress";

const input = "mt-1 min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** Steps today and cardio this week against their goals. */
export default function ActivityGoals({ clientId, userId, goals, activity, canEdit, onSaved }: { clientId: string; userId: string | null; goals: ClientGoals | null; activity: ActivityEntry[]; canEdit: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const [form, setForm] = useState<{ steps: string; cardio: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const today = businessDate();
  const monday = weekStartOf(today);
  const rows = [
    goals?.daily_steps ? { label: t("goal.stepsToday"), value: stepsByDay(activity, [today])[0].steps ?? 0, goal: goals.daily_steps, unit: "" } : null,
    goals?.weekly_cardio_min ? { label: t("goal.cardioWeek"), value: cardioMinutes(activity, Array.from({ length: 7 }, (_, i) => addDays(monday, i))), goal: goals.weekly_cardio_min, unit: ` ${t("goal.minutes")}` } : null,
  ].filter((r) => r !== null);
  if (!rows.length && !canEdit) return null;

  async function save() {
    if (!form) return;
    const steps = form.steps ? Number(form.steps) : null;
    const cardio = form.cardio ? Number(form.cardio) : null;
    if ((steps ?? 0) > 100000 || (cardio ?? 0) > 5000) return setMessage(t("goal.tooHigh"));
    setBusy(true);
    // Only these columns: the weight goal in the same row belongs to the nutrition coach.
    const { error } = await supabase.from("client_goals").upsert({ client_id: clientId, daily_steps: steps, weekly_cardio_min: cardio, updated_by: userId, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return setMessage(error.message);
    setForm(null);
    onSaved();
  }

  return (
    <section className="rounded-3xl bg-fxa-surface p-4">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("goal.activity")}</h2>
        {canEdit && !form ? (
          <button type="button" onClick={() => { setMessage(""); setForm({ steps: goals?.daily_steps ? String(goals.daily_steps) : "", cardio: goals?.weekly_cardio_min ? String(goals.weekly_cardio_min) : "" }); }} className="min-h-11 px-1 text-sm font-bold text-yellow-300">{t(rows.length ? "progress.edit" : "goal.set")}</button>
        ) : null}
      </div>
      {form ? (
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-sm font-semibold">{t("progress.dailySteps")}<input inputMode="numeric" value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value.replace(/\D/g, "").slice(0, 6) })} className={input} /></label>
            <label className="text-sm font-semibold">{t("progress.weeklyCardio")}<input inputMode="numeric" value={form.cardio} onChange={(e) => setForm({ ...form, cardio: e.target.value.replace(/\D/g, "").slice(0, 4) })} className={input} /></label>
          </div>
          {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
          <div className="flex gap-2">
            <button type="button" onClick={save} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{t("goal.save")}</button>
            <button type="button" onClick={() => setForm(null)} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
          </div>
        </div>
      ) : rows.length ? (
        <div className="space-y-4">
          {rows.map((r) => (
            <div key={r.label}>
              <p className="flex justify-between gap-3 text-sm"><span>{r.label}</span><strong className="tabular-nums">{r.value.toLocaleString()} / {r.goal.toLocaleString()}{r.unit}</strong></p>
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/15"><div className={`h-2 rounded-full ${r.value >= r.goal ? "bg-emerald-400" : "bg-yellow-400"}`} style={{ width: `${Math.min(100, (r.value / r.goal) * 100)}%` }} /></div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-zinc-400">{t("progress.goalsNone")}</p>
      )}
    </section>
  );
}
