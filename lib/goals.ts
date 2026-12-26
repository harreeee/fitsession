import { supabase } from "@/lib/supabaseClient";
import { addDays, businessDate } from "@/lib/businessTime";
import type { WeightDirection } from "@/lib/progress";

export type WeightGoal = {
  id: string;
  direction: WeightDirection;
  start_weight_kg: number | null;
  target_weight_kg: number;
  milestone_kg: number | null;
  starts_on: string;
  ended_on: string | null;
  reached: boolean;
};

export type NutritionGoal = {
  id: string;
  kcal: number;
  protein_pct: number;
  carbs_pct: number;
  fat_pct: number;
  weekdays: number[];
  starts_on: string;
  ended_on: string | null;
};

export type NutritionAlert = { id: string; client_id: string; client_name: string; day: string; eaten_kcal: number; goal_kcal: number; created_at: string; seen_at: string | null };

export const MACROS = [
  { key: "protein_g", pct: "protein_pct", perGram: 4, color: "#fcb426" },
  { key: "carbs_g", pct: "carbs_pct", perGram: 4, color: "#6fb7f5" },
  { key: "fat_g", pct: "fat_pct", perGram: 9, color: "#f4f4f5" },
] as const;

/** The nutrition coach is told above this share of the goal; the database applies the same rule. */
export const ALERT_ABOVE = 0.1;
/** Older days no longer notify the coach. */
const ALERT_DAYS = 7;

export function macroGrams(goal: Pick<NutritionGoal, "kcal" | "protein_pct" | "carbs_pct" | "fat_pct">) {
  const grams = (pct: number, perGram: number) => Math.round((goal.kcal * pct) / 100 / perGram);
  return { protein_g: grams(goal.protein_pct, 4), carbs_g: grams(goal.carbs_pct, 4), fat_g: grams(goal.fat_pct, 9) };
}

/** ISO weekday of a calendar date: 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() || 7;

/** The goal that counts on a day, or null when none was set or the day is not included. */
export function nutritionGoalOn(goals: NutritionGoal[], day: string) {
  const goal = goals.filter((g) => g.starts_on <= day && (!g.ended_on || g.ended_on >= day)).sort((a, b) => b.starts_on.localeCompare(a.starts_on))[0];
  return goal?.weekdays.includes(isoWeekday(day)) ? goal : null;
}

/** Current, upcoming and past goals on a day. */
export function splitGoals<T extends { starts_on: string; ended_on: string | null }>(goals: T[], today = businessDate()) {
  const sorted = [...goals].sort((a, b) => b.starts_on.localeCompare(a.starts_on));
  // A weight goal replaced today has today as its last day, but the open one is current.
  const current = sorted.find((g) => !g.ended_on && g.starts_on <= today) ?? sorted.find((g) => g.ended_on && g.starts_on <= today && g.ended_on >= today && sorted.some((x) => x.starts_on > today)) ?? null;
  return {
    current,
    upcoming: sorted.find((g) => g.starts_on > today) ?? null,
    past: sorted.filter((g) => g !== current && g.starts_on <= today && g.ended_on).sort((a, b) => b.ended_on!.localeCompare(a.ended_on!)),
  };
}

export function coachIsNotified(eatenKcal: number, goalKcal: number, day: string, today = businessDate()) {
  // Rounded to the tenth of a kcal the database keeps, so 1430 is exactly 10% above 1300.
  return Math.round(eatenKcal * 10) > Math.round(goalKcal * (1 + ALERT_ABOVE) * 10) && day <= today && day >= addDays(today, -ALERT_DAYS);
}

const share = (value: number, from: number, to: number) => (from === to ? 0 : Math.min(1, Math.max(0, (value - from) / (to - from))));

/** How far the client is from start to target (0-1), and what is left. Null without a start weight. */
export function weightProgress(goal: WeightGoal, currentKg: number | null) {
  const start = goal.start_weight_kg === null ? null : Number(goal.start_weight_kg);
  const target = Number(goal.target_weight_kg);
  if (start === null || goal.direction === "maintain") return null;
  const now = currentKg ?? start;
  const milestone = goal.milestone_kg === null ? null : Number(goal.milestone_kg);
  const sign = goal.direction === "lose" ? 1 : -1;
  const next = milestone !== null && sign * (now - milestone) > 0 ? milestone : target;
  return {
    done: share(now, start, target),
    milestoneAt: milestone === null ? null : share(milestone, start, target),
    /** Positive when moving towards the target. */
    movedKg: sign * (start - now),
    next,
    leftKg: Math.max(0, sign * (now - next)),
  };
}

export async function loadGoals(clientId: string) {
  const [weight, nutrition] = await Promise.all([
    supabase.from("client_weight_goals").select("id, direction, start_weight_kg, target_weight_kg, milestone_kg, starts_on, ended_on, reached").eq("client_id", clientId).order("starts_on", { ascending: false }).limit(100),
    supabase.from("client_nutrition_goals").select("id, kcal, protein_pct, carbs_pct, fat_pct, weekdays, starts_on, ended_on").eq("client_id", clientId).order("starts_on", { ascending: false }).limit(100),
  ]);
  return { weight: (weight.data || []) as WeightGoal[], nutrition: (nutrition.data || []) as NutritionGoal[], error: weight.error || nutrition.error };
}

export function isMissingGoalSchema(error: { message?: string; code?: string } | null | undefined) {
  return Boolean(error && (error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST202"));
}
