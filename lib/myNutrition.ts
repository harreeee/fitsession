import { addDays } from "@/lib/businessTime";
import { mealTypeAt, today, type MealDraft, type MealItem } from "@/lib/meals";
import { dayTotals, isFood, type PlanContent, type PlanDay } from "@/lib/mealPlans";
import type { MyDay, MyGoal, DayType } from "@/lib/nutritionStats";
import { nowLocalInput } from "@/lib/progress";
import { supabase } from "@/lib/supabaseClient";

export type MyPlan = { id: string; title: string; content: PlanContent; note: string | null; in_use: boolean; updated_at: string };
export type MyFood = { goals: MyGoal[]; days: MyDay[]; plans: MyPlan[] };

/** Targets, the days said to be training or rest, and plans. Only the signed-in trainer's: the database gives nothing else. */
export async function loadMyFood(): Promise<{ data: MyFood | null; error: { message: string; code?: string } | null }> {
  const [goals, plans, days] = await Promise.all([
    supabase.from("staff_nutrition_goals").select("id, kcal, protein_pct, carbs_pct, fat_pct, rest_kcal, rest_protein_pct, rest_carbs_pct, rest_fat_pct, training_weekdays, starts_on, ended_on").order("starts_on", { ascending: false }).limit(1000),
    supabase.from("staff_meal_plans").select("id, title, content, note, in_use, updated_at").order("in_use", { ascending: false }).order("updated_at", { ascending: false }).limit(50),
    supabase.from("staff_nutrition_days").select("day, kind").gte("day", addDays(today(), -800)).order("day", { ascending: false }).limit(1000),
  ]);
  const error = goals.error || plans.error || days.error;
  return error ? { data: null, error } : { data: { goals: goals.data as MyGoal[], plans: plans.data as unknown as MyPlan[], days: days.data as MyDay[] }, error: null };
}

/** The meals planned for a day of this type. Null: there are two kinds of day and nothing says which. */
export const planDay = (content: PlanContent, type: DayType | null): PlanDay | null => (content.days.length === 1 ? content.days[0] : content.days.find((d) => d.kind === type) ?? null);

/** The form for a planned meal: its foods and amounts, to check and correct. A food typed by hand has no numbers: unknown. */
export function draftFromPlan(plan: MyPlan, day: PlanDay, index: number, on: string, lang: string): MealDraft {
  const meal = day.meals[index], now = nowLocalInput();
  const planned = `${on}T${meal.time || "12:00"}`;
  const eatenAt = on === today() && (!meal.time || planned > now) ? now : planned;
  const items: MealItem[] = meal.items.map((item) => (isFood(item)
    ? { name: lang === "en" ? item.name_en : item.name_vi, amount: Number(item.amount), unit: item.unit, food_state: item.food_state, kcal: Number(item.kcal), protein_g: Number(item.protein_g), carbs_g: Number(item.carbs_g), fat_g: Number(item.fat_g) }
    : { name: [item.name, item.quantity].filter(Boolean).join(" · ").slice(0, 120), amount: null, unit: null, food_state: null, kcal: null, protein_g: null, carbs_g: null, fat_g: null }));
  return { id: null, version: null, eatenAt, mealType: mealTypeAt(eatenAt), mode: "detailed", photoPath: null, notes: "", items, planned: { plan_id: plan.id, kind: day.kind, index } };
}
export const planKcal = (day: PlanDay) => { const sum = dayTotals(day.meals); return { kcal: Math.round(sum.kcal), partial: sum.uncounted > 0 }; };
