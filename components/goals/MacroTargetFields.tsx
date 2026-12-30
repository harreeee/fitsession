"use client";

import { useId } from "react";
import { MacroBar } from "@/components/goals/MacroSplit";
import { useI18n } from "@/lib/i18n";
import { MACROS, macroGrams } from "@/lib/goals";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const step = "min-h-12 rounded-xl border border-white/15 bg-black text-xl font-bold text-white disabled:opacity-40";
export const MIN = 1000;
export const MAX = 8000;
export type Split = { protein_pct: number; carbs_pct: number; fat_pct: number };

/** Calories and the share of each macro, with the grams they come to. The shares are what is kept. */
export default function MacroTargetFields({ kcalText, split, onKcal, onSplit }: { kcalText: string; split: Split; onKcal: (text: string) => void; onSplit: (split: Split) => void }) {
  const { t } = useI18n();
  const id = useId();
  const kcal = Number(kcalText) || 0;
  const sum = split.protein_pct + split.carbs_pct + split.fat_pct;
  const grams = macroGrams({ kcal, ...split });
  const nudge = (by: number) => onKcal(String(Math.min(MAX, Math.max(MIN, (kcal || MIN) + by))));
  return (
    <>
      <div>
        <label htmlFor={id} className="text-sm font-semibold">{t("goal.kcalPerDay")}</label>
        <div className="mt-1 grid grid-cols-[56px_minmax(0,1fr)_56px] gap-2">
          <button type="button" aria-label={t("goal.less", { name: "50 kcal" })} disabled={kcal <= MIN} onClick={() => nudge(-50)} className={step}>−</button>
          <input id={id} inputMode="numeric" value={kcalText} onChange={(e) => onKcal(e.target.value.replace(/\D/g, "").slice(0, 4))} className={`${input} text-center text-2xl font-bold`} />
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
          const set = (by: number) => onSplit({ ...split, [m.pct]: Math.min(100, Math.max(0, split[m.pct] + by)) });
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
    </>
  );
}
