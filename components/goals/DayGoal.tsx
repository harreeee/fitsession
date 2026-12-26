"use client";

import { useI18n } from "@/lib/i18n";
import { MACROS, macroGrams, type NutritionGoal } from "@/lib/goals";
import type { totals } from "@/lib/meals";

const fmt = (n: number) => Math.round(n).toLocaleString();

/** What was eaten in a day against the goal. Above the goal the bar and the numbers turn red. */
export default function DayGoal({ goal, total }: { goal: NutritionGoal; total: ReturnType<typeof totals> }) {
  const { t } = useI18n();
  const grams = macroGrams(goal);
  const eaten = Math.round(total.sum.kcal);
  // Meals without any known calories: the total is unknown, not zero.
  const unknown = !total.known.kcal && (total.photoOnly > 0 || !total.complete.kcal);
  const left = goal.kcal - eaten;
  return (
    <>
      <div className="mt-2 flex items-end justify-between gap-3">
        <div><p className="text-sm text-zinc-400">{t("goal.eaten")}</p><p className="fxa-display mt-1 text-6xl">{unknown ? "?" : fmt(eaten)}</p></div>
        <div className="text-right">
          {unknown ? null : <p className={`text-xl font-bold ${left < 0 ? "text-rose-300" : "text-yellow-300"}`}>{left === 0 ? t("goal.onTarget") : t(left < 0 ? "goal.over" : "goal.left", { count: fmt(Math.abs(left)) })}</p>}
          <p className="mt-1 text-sm text-zinc-400">{t("goal.goalKcal", { count: fmt(goal.kcal) })}</p>
        </div>
      </div>
      <div role="progressbar" aria-label={t("goal.goalKcal", { count: fmt(goal.kcal) })} aria-valuemin={0} aria-valuemax={goal.kcal} aria-valuenow={Math.min(eaten, goal.kcal)} className="mt-3 h-3.5 overflow-hidden rounded-full bg-white/15">
        <div className={`h-full rounded-full ${left < 0 ? "bg-red-500" : "bg-yellow-400"}`} style={{ width: `${Math.min(100, (eaten / goal.kcal) * 100)}%` }} />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {MACROS.map((m) => {
          const value = Math.round(total.sum[m.key]);
          const over = value > grams[m.key];
          const known = total.known[m.key] > 0 || !unknown;
          return (
            <div key={m.key}>
              <p className="text-sm text-zinc-300">{t(`meal.${m.key}`)}</p>
              <p className={`text-lg font-bold tabular-nums ${over ? "text-rose-300" : ""}`}>{known ? fmt(value) : "?"}<span className="text-sm font-normal text-zinc-400"> / {grams[m.key]} g</span></p>
              <div aria-hidden="true" className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full" style={{ width: `${grams[m.key] ? Math.min(100, (value / grams[m.key]) * 100) : value ? 100 : 0}%`, background: over ? "#ef4444" : m.color }} /></div>
            </div>
          );
        })}
      </div>
    </>
  );
}
