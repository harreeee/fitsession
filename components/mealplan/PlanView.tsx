"use client";

import Link from "next/link";
import { useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { dayTotals, isFood, type DayKind, type PlanContent, type PlanMeal, type PlanSwap } from "@/lib/mealPlans";

const quantityOf = (item: PlanSwap, lang: string, t: ReturnType<typeof useI18n>["t"]) => {
  if (!isFood(item)) return item.quantity;
  const portion = lang === "en" ? item.portion_en : item.portion_vi;
  const weight = `${item.amount.toLocaleString()} ${item.unit}`;
  const state = item.food_state ? t(item.food_state === "raw" ? "mealPlan.raw" : "mealPlan.cooked") : "";
  return [portion && portion !== weight ? portion : "", weight + (state ? ` ${state}` : "")].filter(Boolean).join(" · ");
};
const nameOf = (item: PlanSwap, lang: string) => (isFood(item) ? (lang === "en" ? item.name_en : item.name_vi) : item.name);

/** "Bữa 2 · Trước tập", or only the number when the coach gave no name. */
export function mealTitle(meal: Pick<PlanMeal, "name">, index: number, t: ReturnType<typeof useI18n>["t"]) {
  return [t("mealPlan.meal", { n: index + 1 }), meal.name].filter(Boolean).join(" · ");
}

/** The plan exactly as the client reads it. The coach's preview uses the same component. */
export default function PlanView({ content, note, askHref, own }: { content: PlanContent; note: string | null; askHref?: string; /** The reader wrote it. */ own?: boolean }) {
  const { t, lang } = useI18n();
  const [kind, setKind] = useState<DayKind>(content.days[0].kind);
  const day = content.days.find((d) => d.kind === kind) ?? content.days[0];
  const total = dayTotals(day.meals);
  const counted = total.kcal > 0;

  return (
    <div className="space-y-4">
      {content.days.length > 1 ? (
        <div role="group" aria-label={t("mealPlan.dayType")} className="grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
          {content.days.map((d) => (
            <button key={d.kind} type="button" aria-pressed={d.kind === day.kind} onClick={() => setKind(d.kind)} className={`min-h-12 rounded-xl text-base font-bold ${d.kind === day.kind ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`mealPlan.kind.${d.kind}` as MessageKey)}</button>
          ))}
        </div>
      ) : null}

      {counted ? (
        <section aria-live="polite" className="rounded-2xl border border-white/15 bg-[#121212] p-4">
          <p className="text-sm text-zinc-300">{t(content.days.length > 1 ? `mealPlan.total.${day.kind}` as MessageKey : "mealPlan.total.every")}</p>
          <p className="mt-1 text-3xl font-bold tabular-nums">{Math.round(total.kcal).toLocaleString()} <span className="text-lg font-semibold text-zinc-300">kcal</span></p>
          <dl className="mt-2 grid grid-cols-3 gap-2 text-base">
            {(["protein_g", "carbs_g", "fat_g"] as const).map((key) => <div key={key}><dt className="text-sm text-zinc-300">{t(`meal.${key}` as MessageKey)}</dt><dd className="font-bold tabular-nums">{Math.round(total[key])} g</dd></div>)}
          </dl>
          {total.uncounted ? <p className="mt-2 text-sm text-zinc-300">{t("mealPlan.uncounted", { count: total.uncounted })}</p> : null}
        </section>
      ) : null}

      {note ? <section className="rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-4"><h2 className="text-sm font-bold text-yellow-200">{t(own ? "mealPlan.dayNote" : "mealPlan.coachSays")}</h2><p className="mt-1 whitespace-pre-wrap break-words text-base leading-7 text-white">{note}</p></section> : null}

      <ol className="space-y-3">
        {day.meals.map((meal, index) => {
          const sum = dayTotals([meal]);
          return (
            <li key={`${day.kind}-${index}`} className="rounded-2xl border border-white/15 bg-[#121212] p-4">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="min-w-0 text-lg font-bold">{meal.time ? <span className="mr-2 text-xl tabular-nums text-yellow-300">{meal.time}</span> : null}{mealTitle(meal, index, t)}</h3>
                {sum.kcal ? <p className="shrink-0 text-sm tabular-nums text-zinc-300">{Math.round(sum.kcal)} kcal</p> : null}
              </div>
              <ul className="mt-2 divide-y divide-white/10">
                {meal.items.map((item, i) => (
                  <li key={i} className="py-2.5">
                    <div className="flex items-baseline justify-between gap-4"><span className="min-w-0 break-words text-base font-semibold">{nameOf(item, lang)}</span><span className="max-w-[55%] shrink-0 text-right text-base text-zinc-200">{quantityOf(item, lang, t)}</span></div>
                    {item.swaps?.length ? <p className="mt-1 text-sm leading-6 text-sky-200">{t("mealPlan.orSwap")} {item.swaps.map((swap) => [nameOf(swap, lang), quantityOf(swap, lang, t)].filter(Boolean).join(" ")).join("; ")}</p> : null}
                  </li>
                ))}
              </ul>
              {sum.protein_g ? <p className="mt-1 text-sm text-zinc-300">{t("mealPlan.mealMacros", { p: Math.round(sum.protein_g), c: Math.round(sum.carbs_g), f: Math.round(sum.fat_g) })}</p> : null}
              {meal.note ? <p className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-yellow-400/10 p-3 text-base leading-6 text-yellow-50">{meal.note}</p> : null}
              {askHref ? <Link href={`${askHref}?ask=${encodeURIComponent([mealTitle(meal, index, t), meal.time].filter(Boolean).join(", "))}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-yellow-300">{t("mealPlan.ask")} →</Link> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
