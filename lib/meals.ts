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
 * total is never shown as if it were the whole day.
 */
export function totals(meals: Pick<Meal, "mode" | "meal_items">[]) {
  const sum: Record<Nutrient, number> = { kcal: 0, protein_g: 0, carbs_g: 0, fat_g: 0 };
  const complete: Record<Nutrient, boolean> = { kcal: true, protein_g: true, carbs_g: true, fat_g: true };
  let photoOnly = 0;
  let known = 0;
  for (const meal of meals) {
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
          known += 1;
        }
      }
    }
  }
  return { sum, complete, photoOnly, hasAny: known > 0 };
}

/** Day status for weekly summaries: missing, photo-only, partial or complete. */
export function dayStatus(meals: Pick<Meal, "mode" | "meal_items">[]): "missing" | "photo_only" | "partial" | "complete" {
  if (!meals.length) return "missing";
  if (meals.every((m) => m.mode === "photo_only" || !m.meal_items?.length)) return "photo_only";
  return totals(meals).complete.kcal ? "complete" : "partial";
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

/** Shrinks a photo in the browser (longest side 1600 px, JPEG) before upload. */
export async function compressPhoto(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) throw new Error("not-an-image");
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions).catch(() => null);
  if (!bitmap) return file;
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
  return blob || file;
}

export async function uploadMealPhoto(clientId: string, file: File) {
  const blob = await compressPhoto(file);
  const path = `${clientId}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw error;
  return path;
}

/** Short-lived signed URLs (10 minutes) for private meal photos. */
export async function signedPhotoUrls(paths: string[]) {
  const unique = [...new Set(paths.filter(Boolean))];
  if (!unique.length) return new Map<string, string>();
  const { data } = await supabase.storage.from(PHOTO_BUCKET).createSignedUrls(unique, 600);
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
  eatenAt: string; // Toronto datetime-local
  mealType: MealType;
  mode: "detailed" | "photo_only";
  photoPath: string | null;
  notes: string;
  items: MealItem[];
};

/**
 * Saves a meal and its items. New meals: insert meal then items. Edits: update the
 * meal, then replace its items (the database reopens any earlier review). Returns the id.
 */
export async function saveMeal(clientId: string, userId: string, draft: MealDraft, copiedFrom: string | null = null) {
  const eatenAt = inputToIso(draft.eatenAt);
  if (!eatenAt) throw new Error("invalid-time");
  const items = draft.mode === "photo_only" ? [] : cleanItems(draft.items);
  const fields = { eaten_at: eatenAt, meal_type: draft.mealType, mode: draft.mode, photo_path: draft.photoPath, notes: draft.notes.trim() || null };
  let mealId = draft.id;
  if (mealId) {
    const { error } = await supabase.from("meals").update(fields).eq("id", mealId);
    if (error) throw error;
    const { error: delError } = await supabase.from("meal_items").delete().eq("meal_id", mealId);
    if (delError) throw delError;
  } else {
    const { data, error } = await supabase
      .from("meals")
      .insert({ ...fields, client_id: clientId, source: "client", recorded_by: userId, copied_from: copiedFrom })
      .select("id")
      .single();
    if (error || !data) throw error || new Error("save-failed");
    mealId = data.id as string;
  }
  if (items.length) {
    const { error } = await supabase.from("meal_items").insert(items.map((item) => ({ ...item, meal_id: mealId })));
    if (error) throw error;
  }
  return mealId!;
}

export async function deleteMeal(meal: Pick<Meal, "id" | "photo_path">) {
  const { error } = await supabase.from("meals").delete().eq("id", meal.id);
  if (error) throw error;
  if (meal.photo_path) await supabase.storage.from(PHOTO_BUCKET).remove([meal.photo_path]);
}
