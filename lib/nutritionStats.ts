// Nutrition in numbers, one way for clients and for trainers themselves.
//
// Day          a calendar day in Toronto. A day without a meal is not logged, never a day of zero.
// Complete     every food of the day has the number (and no meal is a photo alone), so the day's total of it can be used.
//              Otherwise the total is a lower bound and is in no average.
// Average      over finished, complete days only; the running day is not over. Each nutrient has its own days.
// Target       the one that applied on that day. The comparison uses the same days on both sides.
// Planned      never counted: only meals that were logged.
import { businessDate } from "@/lib/businessTime";
import { macroGrams, type NutritionGoal } from "@/lib/goals";
import { totals, type Meal } from "@/lib/meals";

export type Logged = Pick<Meal, "eaten_at" | "mode" | "meal_items">;
export type DayTarget = Pick<NutritionGoal, "kcal" | "protein_pct" | "carbs_pct" | "fat_pct">;
export const NUTRIENTS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
export type Nutrient = (typeof NUTRIENTS)[number];

const isComplete = (total: ReturnType<typeof totals>, n: Nutrient) => total.complete[n] && total.known[n] > 0;
const grams = (target: DayTarget): Record<Nutrient, number> => ({ kcal: target.kcal, ...macroGrams(target) });
const mean = (list: number[]) => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);

export function days(meals: Logged[]) {
  const by = new Map<string, Logged[]>();
  for (const meal of meals) { const day = businessDate(meal.eaten_at); by.set(day, [...(by.get(day) || []), meal]); }
  return [...by].map(([day, list]) => ({ day, meals: list.length, total: totals(list) })).sort((a, b) => a.day.localeCompare(b.day));
}

export type NutrientSummary = {
  /** Null: no complete day. */ average: number | null; /** Days behind the average. */ days: number;
  /** On the complete days that had a target. */ compared: { days: number; average: number; target: number; diff: number } | null;
};
/** From `from` to `to`, both included; `today` is left out of the averages. */
export function summarise(meals: Logged[], from: string, to: string, today: string, targetOn: (day: string) => DayTarget | null) {
  const inside = days(meals).filter((d) => d.day >= from && d.day <= to);
  const over = inside.filter((d) => d.day < today);
  const of = (n: Nutrient): NutrientSummary => {
    const full = over.filter((d) => isComplete(d.total, n));
    const both = full.flatMap((d) => { const target = targetOn(d.day); return target ? [{ eaten: d.total.sum[n], target: grams(target)[n] }] : []; });
    const average = mean(both.map((b) => b.eaten)), target = mean(both.map((b) => b.target));
    return { average: mean(full.map((d) => d.total.sum[n])), days: full.length, compared: average === null || target === null ? null : { days: both.length, average, target, diff: average - target } };
  };
  return {
    logged: inside.length, finished: over.length, running: inside.some((d) => d.day === today),
    /** Finished days whose four numbers are all complete. */ complete: over.filter((d) => NUTRIENTS.every((n) => isComplete(d.total, n))).length,
    photoOnly: over.reduce((sum, d) => sum + d.total.photoOnly, 0),
    nutrients: Object.fromEntries(NUTRIENTS.map((n) => [n, of(n)])) as Record<Nutrient, NutrientSummary>,
    daily: inside.map((d) => ({ day: d.day, kcal: d.total.known.kcal ? d.total.sum.kcal : null, complete: isComplete(d.total, "kcal"), target: targetOn(d.day)?.kcal ?? null })),
  };
}
export type NutritionSummary = ReturnType<typeof summarise>;

// A trainer's own targets. ------------------------------------------------------------------------
export type DayType = "training" | "rest";
export type MyGoal = { id: string; kcal: number; protein_pct: number; carbs_pct: number; fat_pct: number; rest_kcal: number | null; rest_protein_pct: number | null; rest_carbs_pct: number | null; rest_fat_pct: number | null; training_weekdays: number[] | null; starts_on: string; ended_on: string | null };
export type MyDay = { day: string; kind: DayType };
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;
export const myGoalFor = (goals: MyGoal[], day: string) => goals.filter((g) => g.starts_on <= day && (!g.ended_on || g.ended_on >= day)).sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0] ?? null;

/** Training or rest: what the person said for the day, else the weekdays of the target of that day. Null: not known, and not guessed. */
export function dayType(goals: MyGoal[], picked: MyDay[], day: string): DayType | null {
  const said = picked.find((p) => p.day === day);
  if (said) return said.kind;
  const plan = myGoalFor(goals, day)?.training_weekdays;
  return plan ? (plan.includes(weekday(day)) ? "training" : "rest") : null;
}
/** The target of a day. `ask`: there are two and nothing says which day it is. */
export function myTargetOn(goals: MyGoal[], picked: MyDay[], day: string): { target: DayTarget | null; ask: boolean } {
  const goal = myGoalFor(goals, day);
  if (!goal) return { target: null, ask: false };
  const base = { kcal: goal.kcal, protein_pct: goal.protein_pct, carbs_pct: goal.carbs_pct, fat_pct: goal.fat_pct };
  if (goal.rest_kcal === null) return { target: base, ask: false };
  const kind = dayType(goals, picked, day);
  if (!kind) return { target: null, ask: true };
  return { target: kind === "training" ? base : { kcal: goal.rest_kcal, protein_pct: goal.rest_protein_pct!, carbs_pct: goal.rest_carbs_pct!, fat_pct: goal.rest_fat_pct! }, ask: false };
}
