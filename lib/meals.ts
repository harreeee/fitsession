import { supabase } from "@/lib/supabaseClient";
import { addDays, businessDate, toBusinessInputValue, torontoInstant } from "@/lib/businessTime";
import { torontoLocalToIso } from "@/lib/progress";

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack", "other"] as const;
export type MealType = (typeof MEAL_TYPES)[number];
export const UNITS = ["g", "ml", "oz", "serving", "piece", "cup", "tbsp"] as const;
export type FoodUnit = (typeof UNITS)[number];
export type ReviewStatus = "pending" | "reviewed" | "needs_changes";
export const PHOTO_BUCKET = "meal-photos";

export type MealItem = {
  id?: string;
  position?: number;
  name: string;
  amount: number | null;
  unit: FoodUnit | null;
  food_state: "raw" | "cooked" | null;
  kcal: number | null;
  protein_g: number | null;
  carbs_g: number | null;
  fat_g: number | null;
};

export type Meal = {
  id: string;
  client_id: string;
  eaten_at: string;
  meal_type: MealType;
  mode: "detailed" | "photo_only";
  photo_path: string | null;
  notes: string | null;
  review_status: ReviewStatus;
  coach_feedback: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  reviewed_version: number | null;
  version: number;
  meal_items: MealItem[];
};

export const MEAL_SELECT =
  "id, client_id, eaten_at, meal_type, mode, photo_path, notes, review_status, coach_feedback, reviewed_by, reviewed_at, reviewed_version, version, meal_items(id, position, name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g)";

export const emptyItem = (): MealItem => ({ name: "", amount: null, unit: "g", food_state: null, kcal: null, protein_g: null, carbs_g: null, fat_g: null });

export function sortedItems(items: MealItem[] | null | undefined) {
  return [...(items || [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
}

type Nutrient = "kcal" | "protein_g" | "carbs_g" | "fat_g";
const NUTRIENTS: Nutrient[] = ["kcal", "protein_g", "carbs_g", "fat_g"];

/**
 * Totals over items with a known value. `complete` is false when any item in a detailed
 * meal is missing that value, or when a meal was logged as photo only — so a partial
 * total is never shown as if it were the whole day. `known` counts the items behind each
 * total: with none, the total is unknown and must not be shown as 0.
 */
export function totals(meals: Pick<Meal, "mode" | "meal_items">[]) {
  const sum: Record<Nutrient, number> = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const complete: Record<Nutrient, boolean> = { kcal: true, protein_g: true, carbs_g: true, fat_g: true };
  let photoOnly = 0;
  const known: Record<Nutrient, number> = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  for (const meal of meals) {
    // A meal with named foods is never "photo only", even when no nutrient is known.
    if (meal.mode === "photo_only" || !meal.meal_items?.length) {
      photoOnly += 1;
      NUTRIENTS.forEach((n) => (complete[n] = false));
      continue;
    }
    for (const item of meal.meal_items) {
      for (const n of NUTRIENTS) {
        if (item[n] === null || item[n] === undefined) complete[n] = false;
        else {
          sum[n] += Number(item[n]);
          known[n] += 1;
        }
      }
    }
  }
  return { sum, complete, known, photoOnly, allComplete: NUTRIENTS.every((n) => complete[n]), hasAny: NUTRIENTS.some((n) => known[n] > 0) };
}

/** Day status for weekly summaries: missing, photo-only, partial or complete. */
export function dayStatus(meals: Pick<Meal, "mode" | "meal_items">[]): "missing" | "photo_only" | "partial" | "complete" {
  if (!meals.length) return "missing";
  if (meals.every((m) => m.mode === "photo_only" || !m.meal_items?.length)) return "photo_only";
  return totals(meals).allComplete ? "complete" : "partial";
}

export function dayRange(day: string) {
  return { from: torontoInstant(day, 0)!, to: torontoInstant(addDays(day, 1), 0)! };
}

export const today = () => businessDate(new Date());
export const mealDay = (meal: Pick<Meal, "eaten_at">) => businessDate(meal.eaten_at);
export const localInput = (iso: string) => toBusinessInputValue(iso);
export const inputToIso = (value: string) => torontoLocalToIso(value);

export async function loadMeals(clientId: string, fromDay: string, toDay: string) {
  return supabase
    .from("meals")
    .select(MEAL_SELECT)
    .eq("client_id", clientId)
    .gte("eaten_at", dayRange(fromDay).from)
    .lt("eaten_at", dayRange(toDay).to)
    .order("eaten_at", { ascending: true })
    .limit(500);
}

export function isMissingNutritionSchema(error: { message?: string; code?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /meals|meal_items|schema cache/i.test(error.message || "");
}

/** Uploads a prepared photo to the client's private folder and returns its path. */
export async function uploadMealPhoto(folder: string, photo: Blob, bucket = PHOTO_BUCKET) {
  const path = `${folder}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(bucket).upload(path, photo, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}

/** Short-lived signed URLs (10 minutes) for private meal photos. */
export async function signedPhotoUrls(paths: string[], bucket = PHOTO_BUCKET) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return new Map<string, string>();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(unique, 600);
  return new Map((data || []).flatMap((row) => (row.path && row.signedUrl ? [[row.path, row.signedUrl] as [string, string]] : [])));
}

function cleanItems(items: MealItem[]) {
  return items
    .filter((item) => item.name.trim())
    .map((item, position) => ({
      position,
      name: item.name.trim().slice(0, 120),
      amount: item.amount,
      unit: item.amount === null ? null : item.unit,
      food_state: item.food_state,
      kcal: item.kcal,
      protein_g: item.protein_g,
      carbs_g: item.carbs_g,
      fat_g: item.fat_g,
    }));
}

export type MealDraft = {
  id: string | null;
  /** Version the client opened; null for a new meal. */
  version: number | null;
  eatenAt: string; // Toronto datetime-local
  mealType: MealType;
  mode: "detailed" | "photo_only";
  photoPath: string | null;
  notes: string;
  items: MealItem[];
  /** The meal of the person's own plan it is filled in from. */
  planned?: PlannedRef | null;
};
export type PlannedRef = { plan_id: string; kind: string; index: number };

/** The meal was changed (another screen, or the client) after it was opened. */
export const isMealChanged = (error: { message?: string } | null | undefined) => /MEAL_CHANGED/.test(error?.message || "");

/**
 * Saves a meal and its foods in one database transaction. For a new meal, repeating the
 * same requestId updates that meal instead of adding another one.
 */
/** The time and foods of a draft as the database takes them; throws when the time cannot be used. */
export function mealPayload(draft: MealDraft) {
  const eatenAt = draft.eatenAt ? inputToIso(draft.eatenAt) : null;
  if (!eatenAt) throw new Error("invalid-time");
  if (Date.parse(eatenAt) > Date.now() + 10 * 60000) throw new Error("future-time");
  return {
    meal: { eaten_at: eatenAt, meal_type: draft.mealType, mode: draft.mode, photo_path: draft.photoPath, notes: draft.notes.trim() || null },
    items: draft.mode === "photo_only" ? [] : cleanItems(draft.items),
  };
}
export async function saveMeal(draft: MealDraft, requestId: string, copiedFrom: string | null = null) {
  const { meal, items } = mealPayload(draft);
  const { error } = await supabase.rpc("save_meal", { p_meal_id: draft.id, p_request_id: requestId, p_expected_version: draft.version, p_meal: { ...meal, copied_from: copiedFrom }, p_items: items });
  if (error) throw error;
}

/** Records a review for exactly the version on screen. */
export async function reviewMeal(meal: Pick<Meal, "id" | "version">, status: "reviewed" | "needs_changes", feedback: string) {
  return supabase.rpc("review_meal", { p_meal_id: meal.id, p_expected_version: meal.version, p_status: status, p_feedback: feedback || null });
}

/** The meal most people log at this Toronto hour. */
export function mealTypeAt(localTime: string): MealType {
  const hour = Number(localTime.slice(11, 13));
  if (hour >= 4 && hour < 11) return "breakfast";
  if (hour >= 11 && hour < 15) return "lunch";
  if (hour >= 17 && hour < 22) return "dinner";
  return "snack";
}

/** Monday of the week that contains `day`. */
export function weekStartOf(day: string) {
  return addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
}

export async function deleteMeal(meal: Pick<Meal, "id" | "photo_path">) {
  const { data, error } = await supabase.from("meals").delete().eq("id", meal.id).select("id");
  if (error) throw error;
  if (!data?.length) throw new Error("not-deleted");
  if (meal.photo_path) await supabase.storage.from(PHOTO_BUCKET).remove([meal.photo_path]);
}
