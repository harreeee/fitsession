"use client";

import { useI18n } from "@/lib/i18n";
import { MACROS, macroGrams } from "@/lib/goals";
import type { DayTarget } from "@/lib/nutritionStats";
import type { totals } from "@/lib/meals";
import { loggedNutrient } from "@/lib/nutritionDisplay";

const fmt = (n: number) => Math.round(n).toLocaleString();

/** What was eaten in a day against the goal. Above the goal the bar and the numbers turn red. */
export default function DayGoal({ goal, total }: { goal: DayTarget; total: ReturnType<typeof totals> }) {
  const { t } = useI18n();
  const grams = macroGrams(goal);
  const kcal = loggedNutrient(total.sum.kcal, total.known.kcal, total.complete.kcal);
  // No meal is not zero eaten.
  const none = !total.photoOnly && !Object.values(total.known).some(Boolean) && total.allComplete;
  const eaten = kcal.value ?? 0;
  // Only give an exact remaining balance with complete recorded calories.
  const left = goal.kcal - eaten;
  const showBalance = kcal.complete && total.known.kcal > 0;
  return (
    <>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div><p className="text-sm text-zinc-400">{t("goal.eaten")}</p><p className="fxa-display mt-1 text-6xl">{none ? "–" : kcal.text}</p></div>
        <div className="text-right">
          {!showBalance ? null : <p className={`text-xl font-bold ${left < 0 ? "text-rose-300" : "text-yellow-300"}`}>{left === 0 ? t("goal.onTarget") : t(left < 0 ? "goal.over" : "goal.left", { count: fmt(Math.abs(left)) })}</p>}
          <p className="mt-1 text-sm text-zinc-400">{t("goal.goalKcal", { count: fmt(goal.kcal) })}</p>
        </div>
      </div>
      <div role="progressbar" aria-label={t("goal.goalKcal", { count: fmt(goal.kcal) })} aria-valuemin={0} aria-valuemax={goal.kcal} aria-valuenow={kcal.value === null || !kcal.complete ? undefined : Math.min(eaten, goal.kcal)} className="mt-3 h-3.5 overflow-hidden rounded-full bg-white/15">
        <div className={`h-full rounded-full ${left < 0 ? "bg-red-500" : "bg-yellow-400"}`} style={{ width: `${Math.min(100, (eaten / goal.kcal) * 100)}%` }} />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {MACROS.map((m) => {
          const nutrient = loggedNutrient(total.sum[m.key], total.known[m.key], total.complete[m.key]);
          const value = nutrient.value ?? 0;
          const over = value > grams[m.key];
          return (
            <div key={m.key}>
              <p className="text-sm text-zinc-300">{t(`meal.${m.key}`)}</p>
              <p className={`text-lg font-bold tabular-nums ${over ? "text-rose-300" : ""}`}>{none ? "–" : nutrient.text}<span className="text-sm font-normal text-zinc-400"> / {grams[m.key]} g</span></p>
              <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full" style={{ width: `${grams[m.key] ? Math.min(100, (value / grams[m.key]) * 100) : value ? 100 : 0}%`, background: over ? "#ef4444" : m.color }} /></div>
            </div>
          );
        })}
      </div>
    </>
  );
}
