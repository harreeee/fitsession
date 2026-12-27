import type { Food } from "@/lib/foods";
import { supabase } from "@/lib/supabaseClient";

export type DayKind = "every" | "training" | "rest";
export type PlanFood = {
  food_id: string; name_vi: string; name_en: string; amount: number; unit: "g" | "ml"; food_state: "raw" | "cooked" | null;
  portion_vi: string | null; portion_en: string | null; estimate: boolean; kcal: number; protein_g: number; carbs_g: number; fat_g: number;
};
export type PlanText = { name: string; quantity: string };
export type PlanSwap = PlanFood | PlanText;
export type PlanItem = PlanSwap & { swaps?: PlanSwap[] };
export type PlanMeal = { time: string | null; name: string | null; note: string | null; items: PlanItem[] };
export type PlanDay = { kind: DayKind; meals: PlanMeal[] };
export type PlanContent = { days: PlanDay[] };
export type MealPlan = {
  id: string; client_id: string; status: "draft" | "current" | "past"; content: PlanContent; note: string | null; starts_on: string;
  sent_by: string | null; sent_at: string | null; seen_at: string | null; ended_at: string | null; updated_at: string;
};
const SELECT = "id, client_id, status, content, note, starts_on, sent_by, sent_at, seen_at, ended_at, updated_at";

export const isFood = (item: PlanSwap): item is PlanFood => "food_id" in item;

/** Every version this person may see, newest first; the draft only for those who write it. */
export async function loadMealPlans(clientId: string) {
  const { data, error } = await supabase.from("meal_plans").select(SELECT).eq("client_id", clientId).order("sent_at", { ascending: false, nullsFirst: true }).limit(50);
  return { data: (data || []) as unknown as MealPlan[], error };
}
/** Plans in use by other clients, to copy from. */
export async function loadPlansToCopy(exceptClientId: string) {
  const { data } = await supabase.from("meal_plans").select(SELECT).eq("status", "current").neq("client_id", exceptClientId).order("sent_at", { ascending: false }).limit(200);
  return (data || []) as unknown as MealPlan[];
}
export const isMissingPlans = (error: { code?: string } | null) => Boolean(error && ["42P01", "PGRST205", "PGRST202"].includes(error.code || ""));

const NUTRIENTS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
const tenth = (n: number) => Math.round(n * 10) / 10;
/** Totals of the foods with numbers. `uncounted` foods were typed by hand and are not in the totals; swaps never are. */
export function dayTotals(meals: PlanMeal[]) {
  const sum = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0, uncounted: 0 };
  for (const item of meals.flatMap((meal) => meal.items)) {
    if (!isFood(item)) sum.uncounted += 1;
    else for (const key of NUTRIENTS) sum[key] = tenth(sum[key] + Number(item[key]));
  }
  return sum;
}

// The form keeps what was typed; the plan is worked out from it. ----------------------------------
export type EditSwap = { key: string; foodId: string | null; name: string; amount: string; quantity: string };
export type EditItem = EditSwap & { swaps: EditSwap[] };
export type EditMeal = { key: string; time: string; name: string; note: string; items: EditItem[] };
export type EditDay = { kind: DayKind; meals: EditMeal[] };

let count = 0;
const key = () => `k${++count}`;
export const newItem = (): EditItem => ({ key: key(), foodId: null, name: "", amount: "", quantity: "", swaps: [] });
export const newMeal = (time = ""): EditMeal => ({ key: key(), time, name: "", note: "", items: [] });
export const newDays = (): EditDay[] => [{ kind: "every", meals: ["07:30", "12:30", "19:00"].map((time) => newMeal(time)) }];
const copyItem = (item: EditItem): EditItem => ({ ...item, key: key(), swaps: item.swaps.map((swap) => ({ ...swap, key: key() })) });
export const copyMeals = (meals: EditMeal[]): EditMeal[] => meals.map((meal) => ({ ...meal, key: key(), items: meal.items.map(copyItem) }));

/** Null while the amount of a library food is missing or impossible. An empty row gives undefined. */
export function itemOf(item: EditSwap, foods: Food[]): PlanSwap | null | undefined {
  const food = item.foodId ? foods.find((row) => row.id === item.foodId) : undefined;
  if (!food) return item.name.trim() ? { name: item.name.trim(), quantity: item.quantity.trim() } : undefined;
  const amount = tenth(Number(item.amount.replace(",", ".")));
  if (!(amount > 0 && amount <= 5000)) return null;
  const portion = food.portions.find((row) => Number(row.amount) === amount);
  const of = (per: number, digits: 0 | 1) => { const value = (Number(per) * amount) / 100; return digits ? Math.round(value * 10 + 1e-6) / 10 : Math.round(value + 1e-6); };
  return {
    food_id: food.id, name_vi: food.name_vi, name_en: food.name_en, amount, unit: food.base_unit, food_state: food.food_state,
    portion_vi: portion?.vi ?? null, portion_en: portion?.en ?? null, estimate: food.source === "estimate",
    kcal: of(food.kcal, 0), protein_g: of(food.protein_g, 1), carbs_g: of(food.carbs_g, 1), fat_g: of(food.fat_g, 1),
  };
}
/** Empty rows are left out; rows with a wrong amount are left out too, so check `wrongAmounts` before saving. */
export function toContent(days: EditDay[], foods: Food[]): PlanContent {
  return {
    days: days.map((day) => ({
      kind: day.kind,
      meals: day.meals.map((meal) => ({
        time: meal.time || null, name: meal.name.trim() || null, note: meal.note.trim() || null,
        items: meal.items.flatMap((row) => {
          const item = itemOf(row, foods);
          if (!item) return [];
          const swaps = row.swaps.flatMap((swap) => itemOf(swap, foods) || []);
          return [swaps.length ? { ...item, swaps } : item];
        }),
      })),
    })),
  };
}
export const wrongAmounts = (days: EditDay[], foods: Food[]) =>
  days.flatMap((day) => day.meals.flatMap((meal) => meal.items.flatMap((item) => [item, ...item.swaps]))).filter((item) => itemOf(item, foods) === null).map((item) => item.name);

/** Opens a saved plan in the form. A food no longer in the library becomes a typed one. */
export function fromContent(content: PlanContent, foods: Food[]): EditDay[] {
  const known = new Set(foods.map((food) => food.id));
  const swap = (item: PlanSwap): EditSwap => (isFood(item)
    ? known.has(item.food_id)
      ? { key: key(), foodId: item.food_id, name: item.name_vi, amount: String(item.amount), quantity: "" }
      : { key: key(), foodId: null, name: item.name_vi, amount: "", quantity: `${item.amount} ${item.unit}` }
    : { key: key(), foodId: null, name: item.name, amount: "", quantity: item.quantity });
  return content.days.map((day) => ({
    kind: day.kind,
    meals: day.meals.map((meal) => ({ key: key(), time: meal.time || "", name: meal.name || "", note: meal.note || "", items: meal.items.map((item) => ({ ...swap(item), swaps: (item.swaps || []).map(swap) })) })),
  }));
}
/** Meals in time order; kept as typed while one has no time. */
export const inTimeOrder = (days: EditDay[]): EditDay[] => days.map((day) => (day.meals.every((meal) => meal.time) ? { ...day, meals: [...day.meals].sort((a, b) => a.time.localeCompare(b.time)) } : day));
