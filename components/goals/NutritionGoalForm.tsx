"use client";

import { useState } from "react";
import { MacroBar } from "@/components/goals/MacroSplit";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { addDays, businessDate } from "@/lib/businessTime";
import { MACROS, macroGrams, type NutritionGoal } from "@/lib/goals";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const step = "min-h-12 rounded-xl border border-white/15 bg-black text-xl font-bold text-white disabled:opacity-40";
const MIN = 1000;
const MAX = 8000;

/** `goal` fills the form: the upcoming goal when there is one, otherwise the current one. */
export default function NutritionGoalForm({ clientId, goal, onClose, onSaved }: { clientId: string; goal: NutritionGoal | null; onClose: () => void; onSaved: () => void }) {
  const { t, date, lang } = useI18n();
  const today = businessDate();
  const [kcalText, setKcalText] = useState(goal ? String(goal.kcal) : "");
  const [split, setSplit] = useState({ protein_pct: goal?.protein_pct ?? 30, carbs_pct: goal?.carbs_pct ?? 40, fat_pct: goal?.fat_pct ?? 30 });
  const [weekdays, setWeekdays] = useState<number[]>(goal?.weekdays ?? [1, 2, 3, 4, 5, 6, 7]);
  const [startsOn, setStartsOn] = useState(goal && goal.starts_on > today ? goal.starts_on : today);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const kcal = Number(kcalText) || 0;
  const sum = split.protein_pct + split.carbs_pct + split.fat_pct;
  const grams = macroGrams({ kcal, ...split });
  const nudge = (by: number) => setKcalText(String(Math.min(MAX, Math.max(MIN, (kcal || MIN) + by))));

  async function save() {
    if (kcal < MIN || kcal > MAX) return setMessage(t("goal.wrongKcal", { min: MIN.toLocaleString(), max: MAX.toLocaleString() }));
    if (!startsOn || startsOn < today || startsOn > addDays(today, 90)) return setMessage(t("goal.wrongFutureDate"));
    setBusy(true);
    const { error } = await supabase.rpc("save_nutrition_goal", { p_client_id: clientId, p_kcal: kcal, p_protein_pct: split.protein_pct, p_carbs_pct: split.carbs_pct, p_fat_pct: split.fat_pct, p_weekdays: weekdays, p_starts_on: startsOn });
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }

  async function end() {
    if (!window.confirm(t("goal.endAsk"))) return;
    setBusy(true);
    const { error } = await supabase.rpc("end_nutrition_goal", { p_client_id: clientId });
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }

  return (
    <section className="space-y-5 rounded-3xl border border-yellow-400/30 bg-fxa-surface p-4">
      <h2 className="text-lg font-semibold">{t("goal.nutrition")}</h2>
      <div>
        <label htmlFor="goal-kcal" className="text-sm font-semibold">{t("goal.kcalPerDay")}</label>
        <div className="mt-1 grid grid-cols-[56px_minmax(0,1fr)_56px] gap-2">
          <button type="button" aria-label={t("goal.less", { name: "50 kcal" })} disabled={kcal <= MIN} onClick={() => nudge(-50)} className={step}>−</button>
          <input id="goal-kcal" inputMode="numeric" value={kcalText} onChange={(e) => setKcalText(e.target.value.replace(/\D/g, "").slice(0, 4))} className={`${input} text-center text-2xl font-bold`} />
          <button type="button" aria-label={t("goal.more", { name: "50 kcal" })} disabled={kcal >= MAX} onClick={() => nudge(50)} className={step}>+</button>
        </div>
      </div>

      <div className="space-y-3">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-sm font-semibold">{t("goal.split")}</h3>
          <p role="status" className={`text-sm font-semibold ${sum === 100 ? "text-emerald-300" : "text-rose-300"}`}>{sum === 100 ? t("goal.sumOk") : t("goal.sumWrong", { sum })}</p>
        </div>
        <MacroBar goal={{ kcal, ...split }} />
        {MACROS.map((m) => {
          const name = t(`meal.${m.key}`);
          const set = (by: number) => setSplit({ ...split, [m.pct]: Math.min(100, Math.max(0, split[m.pct] + by)) });
          return (
            <div key={m.key} className="grid grid-cols-[minmax(0,1fr)_48px_56px_48px] items-center gap-2">
              <p className="font-semibold" style={{ color: m.color }}>{name}<span className="block text-sm font-normal text-zinc-300">{grams[m.key]} g</span></p>
              <button type="button" aria-label={t("goal.less", { name: `${name} 5%` })} disabled={split[m.pct] <= 0} onClick={() => set(-5)} className={step}>−</button>
              <p className="text-center text-lg font-bold tabular-nums">{split[m.pct]}%</p>
              <button type="button" aria-label={t("goal.more", { name: `${name} 5%` })} disabled={split[m.pct] >= 100} onClick={() => set(5)} className={step}>+</button>
            </div>
          );
        })}
      </div>

      <div>
        <h3 className="text-sm font-semibold">{t("goal.days")}</h3>
        <div className="mt-2 grid grid-cols-7 gap-1.5">
          {[1, 2, 3, 4, 5, 6, 7].map((d) => {
            const on = weekdays.includes(d);
            const day = `2026-06-0${d}T12:00:00`; // 1 June 2026 is a Monday.
            return (
              <button key={d} type="button" aria-pressed={on} aria-label={date(day, { weekday: "long" })} onClick={() => setWeekdays(on ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort())} className={`min-h-11 rounded-xl border text-xs font-bold ${on ? "border-yellow-400 bg-yellow-400/10 text-yellow-300" : "border-white/15 text-zinc-300"}`}>
                {date(day, { weekday: lang === "vi" ? "narrow" : "short" })}
              </button>
            );
          })}
        </div>
      </div>

      <label className="block text-sm font-semibold">{t("goal.startsOn")}<input type="date" min={today} max={addDays(today, 90)} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={`${input} mt-1 [color-scheme:dark]`} /></label>
      {goal ? <p className="text-sm text-zinc-400">{t("goal.nutritionHistoryHint")}</p> : null}
      {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={busy || sum !== 100 || !weekdays.length || !kcal} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-40">{t("goal.save")}</button>
        <button type="button" onClick={onClose} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
      </div>
      {goal ? <button type="button" onClick={end} disabled={busy} className="min-h-11 text-sm font-semibold text-rose-300">{t("goal.end")}</button> : null}
    </section>
  );
}
