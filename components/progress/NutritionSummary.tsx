"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import LoadFailed from "@/components/ui/LoadFailed";
import { addDays, businessDate } from "@/lib/businessTime";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { AnyMeal, MealStore } from "@/lib/mealStore";
import { NUTRIENTS, summarise, type DayTarget } from "@/lib/nutritionStats";
import { useReturn } from "@/lib/useReturn";

/** The period the overview shows, up to today, and the one it is compared with. */
export type Span = { from: string; until: string; days: number; before: { from: string; to: string } };

/** Nutrition of the same week or month as the training above it. Only what was logged, and how complete it is. */
export default function NutritionSummary({ store, targetOn, span }: { store: MealStore; targetOn: (day: string) => DayTarget | null; span: Span }) {
  const { t, date } = useI18n();
  const today = businessDate();
  const [read, setRead] = useState<{ key: string; meals: AnyMeal[]; error: string } | null>(null);
  const { from, until, days } = span, start = span.before.from, end = span.before.to;
  const key = `${start}|${until}`;
  const load = useCallback(async () => {
    const { data, error } = await store.load(start, until);
    setRead((old) => ({ key: `${start}|${until}`, meals: data || (old?.key === `${start}|${until}` ? old.meals : []), error: error?.message || "" }));
  }, [store, start, until]);
  useEffect(() => { let alive = true; void Promise.resolve().then(() => { if (alive) void load(); }); return () => { alive = false; }; }, [load]);
  useReturn(load);
  const now = useMemo(() => (read ? summarise(read.meals, from, until, today, targetOn) : null), [read, from, until, today, targetOn]);
  const then = useMemo(() => (read ? summarise(read.meals, start, end, today, targetOn) : null), [read, start, end, today, targetOn]);

  const title = <h3 className="text-base font-semibold text-white">{t("nav.nutrition")}</h3>;
  if (!read || read.key !== key || !now || !then) return <div className="mt-4 border-t border-white/10 pt-3">{title}<p role="status" className="mt-1 text-sm text-zinc-300">{t("common.loading")}</p></div>;
  if (read.error) return <div className="mt-4 border-t border-white/10 pt-3">{title}<div className="mt-2"><LoadFailed detail={read.error} onRetry={load} /></div></div>;

  const n = (value: number) => Math.round(value).toLocaleString();
  const signed = (value: number) => `${Math.round(value) > 0 ? "+" : Math.round(value) < 0 ? "−" : "±"}${n(Math.abs(value))}`;
  const kcal = now.nutrients.kcal, earlier = then.nutrients.kcal;
  const top = Math.max(1, ...now.daily.flatMap((d) => [d.kcal || 0, d.target || 0]));
  const byDay = new Map(now.daily.map((d) => [d.day, d]));
  const list = Array.from({ length: days }, (_, i) => addDays(from, i));

  return (
    <section aria-labelledby="nutrition-sum" className="mt-4 border-t border-white/10 pt-3">
      <h3 id="nutrition-sum" className="text-base font-semibold text-white">{t("nav.nutrition")}</h3>
      <p className="mt-1 text-base leading-6 text-white">{now.logged ? t("foodSum.sum", { logged: now.logged, days, complete: now.complete }) : t("foodSum.none")}</p>
      {now.logged ? (
        <>
          <dl className="mt-3 grid grid-cols-2 gap-3">
            {NUTRIENTS.map((key) => {
              const one = now.nutrients[key], unit = key === "kcal" ? "kcal" : "g";
              return (
                <div key={key} className="min-w-0 border-t border-white/10 pt-2">
                  <dt className="text-sm text-zinc-300">{t(key === "kcal" ? "foodSum.average" : `meal.${key}` as MessageKey)}</dt>
                  <dd className="text-2xl font-semibold tabular-nums text-white">{one.average === null ? "?" : n(one.average)} <span className="text-sm font-normal text-zinc-300">{unit}</span></dd>
                  <dd className="text-sm leading-5 text-zinc-300">{one.average === null ? t("foodSum.noDay") : one.compared ? t("foodSum.versus", { diff: `${signed(one.compared.diff)} ${unit}`, target: n(one.compared.target) }) : t("foodSum.noTarget")}{one.average !== null && one.days !== now.complete ? ` · ${t("foodSum.days", { count: one.days })}` : ""}</dd>
                </div>
              );
            })}
          </dl>
          <h4 className="mt-4 text-sm font-semibold text-zinc-200">{t("foodSum.daily")}</h4>
          <ol className="mt-2 flex items-end gap-[3px]">
            {list.map((day) => {
              const d = byDay.get(day), label = date(`${day}T12:00:00Z`, { day: "numeric", month: "short" });
              return (
                <li key={day} className="relative h-20 min-w-0 flex-1" aria-label={`${label}: ${!d ? t("foodSum.notLogged") : d.kcal === null ? "?" : `${d.complete ? "" : "≥ "}${n(d.kcal)} kcal`}${d?.target ? ` / ${n(d.target)}` : ""}`}>
                  {d?.kcal ? <span aria-hidden="true" className={`absolute inset-x-0 bottom-0 rounded-t ${d.complete ? "bg-yellow-400" : "border border-dashed border-yellow-400/80 bg-yellow-400/15"}`} style={{ height: `${Math.max(4, (d.kcal / top) * 100)}%` }} /> : <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-0.5 bg-white/25" />}
                  {d?.target ? <span aria-hidden="true" className="absolute inset-x-0 h-0.5 bg-white" style={{ bottom: `${(d.target / top) * 100}%` }} /> : null}
                </li>
              );
            })}
          </ol>
          <p className="mt-2 text-sm leading-5 text-zinc-300">{t("foodSum.legend")}</p>
          {kcal.average !== null && earlier.average !== null ? <p className="mt-1 text-sm leading-5 text-zinc-300">{t("foodSum.before", { average: n(earlier.average), days: earlier.days, diff: signed(kcal.average - earlier.average) })}</p> : null}
          {now.photoOnly ? <p className="mt-1 text-sm leading-5 text-amber-100">{t("foodSum.photos", { count: now.photoOnly })}</p> : null}
          <p className="mt-1 text-sm leading-5 text-zinc-400">{t("foodSum.how")}</p>
        </>
      ) : null}
    </section>
  );
}
