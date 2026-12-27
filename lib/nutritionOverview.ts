import { addDays, businessDate } from "@/lib/businessTime";
import { splitGoals } from "@/lib/goals";

export type GoalRow = { client_id: string; kcal: number; starts_on: string; ended_on: string | null };
export type MealRow = { id: string; client_id: string; eaten_at: string; review_status: string };
export type FollowState = { follow_requirement?: string | null; next_follow_at?: string | null } | undefined;
export const NUTRITION_FILTERS = ["all", "toReview", "followDue", "noGoal", "noLog", "noCoach"] as const;
export type NutritionFilter = (typeof NUTRITION_FILTERS)[number];

/** Calorie goal, meal log and follow-up of one client today. `goals` is null when they cannot be read. */
export function nutritionOf(clientId: string, coachId: string | null, status: FollowState, goals: GoalRow[] | null, meals: MealRow[] | null, today = businessDate()) {
  const goal = goals ? splitGoals(goals.filter((g) => g.client_id === clientId), today).current : null;
  const mine = (meals || []).filter((m) => m.client_id === clientId);
  const from = addDays(today, -6);
  const week = mine.filter((m) => businessDate(m.eaten_at) >= from).length;
  const waiting = mine.filter((m) => m.review_status === "pending").length;
  const stopped = status?.follow_requirement === "no_follow" || status?.follow_requirement === "paused";
  return {
    kcal: goal?.kcal ?? null,
    week,
    waiting,
    followDue: Boolean(status?.next_follow_at && !stopped && status.next_follow_at.slice(0, 10) <= today),
    noGoal: Boolean(goals && !goal),
    // Only clients with a goal are expected to log their meals.
    noLog: Boolean(goals && meals && goal && week === 0),
    noCoach: !coachId,
  };
}

export const matchesFilter = (row: ReturnType<typeof nutritionOf>, filter: NutritionFilter) => filter === "all" || (filter === "toReview" ? row.waiting > 0 : row[filter]);
