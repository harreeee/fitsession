"use client";

import { useI18n, type MessageKey } from "@/lib/i18n";
import { sortedItems, totals, type Meal } from "@/lib/meals";
import { dayTotals } from "@/lib/mealPlans";
import type { AnyMeal } from "@/lib/mealStore";
import { loggedNutrient } from "@/lib/nutritionDisplay";

const STATUS_STYLE: Record<Meal["review_status"], string> = {
  pending: "bg-zinc-800 text-zinc-300",
  reviewed: "bg-emerald-400/15 text-emerald-300",
  needs_changes: "bg-amber-400/15 text-amber-200",
};

const fmt = (n: number) => (Math.round(n * 10) / 10).toLocaleString();

/** One meal as the client and coaching staff see it: photo, foods, known totals, review. */
export default function MealCard({ meal, photoUrl, personal, actions }: { meal: AnyMeal; photoUrl?: string | null; /** A trainer's own meal: nobody reviews it. */ personal?: boolean; actions?: React.ReactNode }) {
  const { t, time } = useI18n();
  const items = sortedItems(meal.meal_items);
  const total = totals([meal]);
  const sumOf = (key: "kcal" | "protein_g" | "carbs_g" | "fat_g") => (total.complete[key] && total.known[key] ? fmt(total.sum[key]) : loggedNutrient(total.sum[key], total.known[key], total.complete[key]).text);
  const plan = meal.planned?.meal ? dayTotals([meal.planned.meal]) : null;
  const reviewedOlder = meal.review_status === "pending" && meal.reviewed_version !== null && meal.coach_feedback;

  return (
    <article className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-base font-black text-white">{t(`meal.type.${meal.meal_type}` as MessageKey)}</p>
          <p className="text-xs text-zinc-500">
            {time(meal.eaten_at)}
            {meal.mode === "photo_only" ? ` · ${t("meal.modePhoto")}` : ""}
          </p>
        </div>
        {personal ? null : <span className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${STATUS_STYLE[meal.review_status]}`}>{t(`meal.status.${meal.review_status}` as MessageKey)}</span>}
      </header>

      {photoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl} alt={t("meal.photoAlt")} loading="lazy" className="mt-3 max-h-56 w-full rounded-2xl object-cover" />
      ) : meal.photo_path ? (
        <div className="mt-3 flex h-24 items-center justify-center rounded-2xl bg-white/[0.04] text-xs text-zinc-500">{t("meal.photoLoading")}</div>
      ) : null}

      {items.length ? (
        <ul className="mt-3 space-y-1 text-sm">
          {items.map((item, i) => (
            <li key={item.id ?? i} className="flex justify-between gap-3">
              <span className="text-zinc-200">
                {item.name}
                {item.amount !== null ? <span className="text-zinc-500"> · {fmt(Number(item.amount))} {item.unit ? t(`meal.unit.${item.unit}` as MessageKey) : ""}</span> : null}
                {item.food_state ? <span className="text-zinc-500"> · {t(item.food_state === "raw" ? "meal.raw" : "meal.cooked")}</span> : null}
              </span>
              <span className="shrink-0 text-zinc-400">{item.kcal === null ? "? kcal" : `${fmt(Number(item.kcal))} kcal`}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {meal.mode === "detailed" && total.hasAny ? (
        <p className="mt-2 text-xs text-zinc-400">
          {sumOf("kcal")} kcal · P {sumOf("protein_g")} g · C {sumOf("carbs_g")} g · F {sumOf("fat_g")} g
          {!total.allComplete ? <span className="text-amber-200"> · {t("meal.partial")}</span> : null}
        </p>
      ) : null}
      {plan ? <p className="mt-2 text-sm leading-5 text-sky-200">{t("myFood.planned", { title: meal.planned!.title })}: {plan.uncounted ? "≥ " : ""}{fmt(plan.kcal)} kcal{total.complete.kcal && total.known.kcal && !plan.uncounted ? ` (${total.sum.kcal - plan.kcal > 0 ? "+" : total.sum.kcal < plan.kcal ? "−" : "±"}${fmt(Math.abs(total.sum.kcal - plan.kcal))})` : ""}</p> : null}
      {meal.notes ? <p className="mt-2 text-sm text-zinc-300">{meal.notes}</p> : null}

      {meal.coach_feedback ? (
        <div className="mt-3 rounded-2xl border border-yellow-400/20 bg-yellow-400/[0.06] p-3">
          <p className="text-[11px] font-bold uppercase tracking-widest text-yellow-300">{t("meal.feedback")}</p>
          <p className="mt-1 text-sm text-zinc-100">{meal.coach_feedback}</p>
          {reviewedOlder ? <p className="mt-1 text-[11px] text-zinc-500">{t("meal.feedbackOlder")}</p> : null}
        </div>
      ) : null}

      {actions ? <div className="mt-3 flex flex-wrap gap-2">{actions}</div> : null}
    </article>
  );
}
