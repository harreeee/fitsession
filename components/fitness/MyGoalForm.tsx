"use client";

import { useState } from "react";
import MacroTargetFields, { MAX, MIN, type Split } from "@/components/goals/MacroTargetFields";
import { addDays, businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import type { MyGoal } from "@/lib/nutritionStats";
import { supabase } from "@/lib/supabaseClient";

const input = "min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const pick = (on: boolean) => `min-h-12 rounded-xl px-2 text-base font-semibold leading-tight ${on ? "bg-white text-black" : "border border-white/25 text-zinc-200"}`;

/** A trainer's own daily target; a rest day may have another. */
export default function MyGoalForm({ goal, onClose, onSaved }: { goal: MyGoal | null; onClose: () => void; onSaved: () => void }) {
  const { t, date, lang } = useI18n();
  const today = businessDate();
  const [kcal, setKcal] = useState(goal ? String(goal.kcal) : "");
  const [split, setSplit] = useState<Split>({ protein_pct: goal?.protein_pct ?? 30, carbs_pct: goal?.carbs_pct ?? 40, fat_pct: goal?.fat_pct ?? 30 });
  const [two, setTwo] = useState(Boolean(goal?.rest_kcal));
  const [restKcal, setRestKcal] = useState(goal?.rest_kcal ? String(goal.rest_kcal) : "");
  const [restSplit, setRestSplit] = useState<Split>({ protein_pct: goal?.rest_protein_pct ?? 30, carbs_pct: goal?.rest_carbs_pct ?? 40, fat_pct: goal?.rest_fat_pct ?? 30 });
  const [weekdays, setWeekdays] = useState<number[] | null>(goal?.training_weekdays ?? null);
  const [startsOn, setStartsOn] = useState(goal && goal.starts_on > today ? goal.starts_on : today);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const fine = (text: string) => Number(text) >= MIN && Number(text) <= MAX;
  const whole = (s: Split) => s.protein_pct + s.carbs_pct + s.fat_pct === 100;

  async function run(call: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    const { error } = await call;
    setBusy(false);
    if (error) return setMessage(error.message);
    onSaved();
  }
  function save() {
    if (!fine(kcal) || (two && !fine(restKcal))) return setMessage(t("goal.wrongKcal", { min: MIN.toLocaleString(), max: MAX.toLocaleString() }));
    if (!startsOn || startsOn < today || startsOn > addDays(today, 90)) return setMessage(t("goal.wrongFutureDate"));
    void run(supabase.rpc("save_my_nutrition_goal", { p_goal: { kcal: Number(kcal), ...split, ...(two ? { rest_kcal: Number(restKcal), rest_protein_pct: restSplit.protein_pct, rest_carbs_pct: restSplit.carbs_pct, rest_fat_pct: restSplit.fat_pct, training_weekdays: weekdays } : {}), starts_on: startsOn } }));
  }

  return (
    <section aria-labelledby="my-goal" className="space-y-5 rounded-3xl border border-yellow-400/30 bg-fxa-surface p-4">
      <h2 id="my-goal" className="text-lg font-semibold">{t("myFood.goal")}</h2>
      <div role="group" aria-label={t("mealPlan.dayType")} className="grid grid-cols-2 gap-2">
        <button type="button" aria-pressed={!two} onClick={() => setTwo(false)} className={pick(!two)}>{t("myFood.oneTarget")}</button>
        <button type="button" aria-pressed={two} onClick={() => { setTwo(true); if (!restKcal) { setRestKcal(kcal); setRestSplit(split); } }} className={pick(two)}>{t("myFood.twoTargets")}</button>
      </div>
      <div className="space-y-5">{two ? <h3 className="text-base font-semibold text-yellow-200">{t("mealPlan.kind.training")}</h3> : null}<MacroTargetFields kcalText={kcal} split={split} onKcal={setKcal} onSplit={setSplit} /></div>
      {two ? (
        <>
          <div className="space-y-5 border-t border-white/15 pt-4"><h3 className="text-base font-semibold text-yellow-200">{t("mealPlan.kind.rest")}</h3><MacroTargetFields kcalText={restKcal} split={restSplit} onKcal={setRestKcal} onSplit={setRestSplit} /></div>
          <fieldset className="border-t border-white/15 pt-4">
            <legend className="float-left w-full text-base font-semibold">{t("myFood.whichDays")}</legend>
            <div className="clear-both grid grid-cols-2 gap-2 pt-2">
              <button type="button" aria-pressed={!weekdays} onClick={() => setWeekdays(null)} className={pick(!weekdays)}>{t("myFood.pickDaily")}</button>
              <button type="button" aria-pressed={Boolean(weekdays)} onClick={() => setWeekdays(weekdays || [1, 3, 5])} className={pick(Boolean(weekdays))}>{t("myFood.fixedDays")}</button>
            </div>
            {weekdays ? <div className="mt-2 grid grid-cols-7 gap-1.5">{[1, 2, 3, 4, 5, 6, 7].map((d) => { const on = weekdays.includes(d), day = `2026-06-0${d}T12:00:00`; return <button key={d} type="button" aria-pressed={on} aria-label={date(day, { weekday: "long" })} onClick={() => setWeekdays(on ? weekdays.filter((x) => x !== d) : [...weekdays, d].sort())} className={`min-h-11 rounded-xl border text-sm font-bold ${on ? "border-yellow-400 bg-yellow-400/10 text-yellow-300" : "border-white/20 text-zinc-300"}`}>{date(day, { weekday: lang === "vi" ? "narrow" : "short" })}</button>; })}</div> : null}
          </fieldset>
        </>
      ) : null}
      <label className="block text-sm font-semibold">{t("goal.startsOn")}<input type="date" min={today} max={addDays(today, 90)} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} className={`${input} mt-1 [color-scheme:dark]`} /></label>
      {goal ? <p className="text-sm text-zinc-300">{t("goal.nutritionHistoryHint")}</p> : null}
      {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" onClick={save} disabled={busy || !kcal || !whole(split) || (two && (!restKcal || !whole(restSplit) || weekdays?.length === 0))} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-40">{t("goal.save")}</button>
        <button type="button" onClick={onClose} className="min-h-12 rounded-2xl border border-white/20 px-4 text-base text-zinc-200">{t("progress.cancel")}</button>
      </div>
      {goal ? <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("goal.endAsk"))) void run(supabase.rpc("end_my_nutrition_goal")); }} className="min-h-11 text-sm font-semibold text-rose-300">{t("goal.end")}</button> : null}
    </section>
  );
}
