import { supabase } from "@/lib/supabaseClient";
import type { FoodUnit, MealItem } from "@/lib/meals";

export const FOOD_CATEGORIES = ["meals", "grains", "protein", "vegetables", "fruit", "dairy", "fats", "sauces", "sweets", "drinks"] as const;
export type FoodCategory = (typeof FOOD_CATEGORIES)[number];
export type FoodStatus = "active" | "review" | "hidden";
export type Portion = { vi: string; en: string; amount: number };
export type Nutrients = { kcal: number | null; protein_g: number | null; carbs_g: number | null; fat_g: number | null };

export type Food = {
  id: string;
  name_vi: string;
  name_en: string;
  category: FoodCategory;
  food_state: "raw" | "cooked" | null;
  base_unit: "g" | "ml";
  kcal: number;
  protein_g: number;
  carbs_g: number;
  fat_g: number;
  portions: Portion[];
  source: "usda" | "estimate" | "studio";
  source_ref: string | null;
  status: FoodStatus;
  guidance: "prefer" | "limit" | null;
  guidance_note_vi: string | null;
  guidance_note_en: string | null;
  updated_at: string;
};

export const FOOD_SELECT = "id, name_vi, name_en, category, food_state, base_unit, kcal, protein_g, carbs_g, fat_g, portions, source, source_ref, status, guidance, guidance_note_vi, guidance_note_en, updated_at";
export const NUTRIENT_KEYS = ["kcal", "protein_g", "carbs_g", "fat_g"] as const;
const OZ_IN_GRAMS = 28.35;

/** A food the client can pick: from the library, or one they logged before. */
export type FoodPick = {
  key: string;
  name: string;
  other: string;
  food_state: MealItem["food_state"];
  unit: FoodUnit;
  /** Nutrients for one `unit`. */
  per: Nutrients;
  amount: number;
  portions: { label: string; amount: number }[];
  estimate: boolean;
};

type Named = { name_vi: string; name_en: string };
export const foodName = (food: Named, lang: string) => (lang === "en" ? food.name_en : food.name_vi);

/** Lower case without Vietnamese marks, so "com ga" finds "Cơm gà". */
export const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[đĐ]/g, "d").toLowerCase().trim();

export async function loadFoods(status?: FoodStatus) {
  let query = supabase.from("foods").select(FOOD_SELECT).order("name_vi").limit(1000);
  if (status) query = query.eq("status", status);
  const { data, error } = await query;
  return { data: (data || []) as unknown as Food[], error };
}

export type FoodRequest = { id: string; client_id: string; name: string; note: string | null; status: "open" | "added" | "declined"; reply: string | null; created_at: string };

export async function loadFoodRequests(filter: { clientId?: string; open?: boolean }) {
  let query = supabase.from("food_requests").select("id, client_id, name, note, status, reply, created_at").order("created_at", { ascending: false }).limit(500);
  if (filter.clientId) query = query.eq("client_id", filter.clientId);
  if (filter.open) query = query.eq("status", "open");
  const { data, error } = await query;
  return { data: (data || []) as FoodRequest[], error };
}

/** Asks the nutrition coaches to add a food. Asking twice for the same food counts as sent. */
export async function requestFood(clientId: string, name: string): Promise<"sent" | "limit" | "failed"> {
  const { error } = await supabase.from("food_requests").insert({ client_id: clientId, name: name.trim() });
  if (!error || error.code === "23505") return "sent";
  return /FOOD_REQUEST_LIMIT/.test(error.message) ? "limit" : "failed";
}

/** Best matches first: whole name, then words that start with the query, then anywhere; short names first. */
export function searchFoods<T extends Named>(foods: T[], query: string, limit = 12): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  // Marks the person typed count: "dứa" (pineapple) is not "dưa" (melon).
  const typed = query.trim().toLowerCase().normalize("NFC");
  const marked = plain(typed) !== typed;
  const scored: { food: T; score: number; length: number }[] = [];
  for (const food of foods) {
    let best = { score: 0, length: 0 };
    for (const name of [food.name_vi, food.name_en]) {
      const text = plain(name);
      if (!words.every((word) => text.includes(word))) continue;
      const score =
        (words.every((word) => ` ${text}`.includes(` ${word}`)) ? 2 : 1) +
        (text === words.join(" ") ? 2 : 0) +
        (marked && name.toLowerCase().normalize("NFC").includes(typed) ? 4 : 0);
      if (score > best.score || (score === best.score && text.length < best.length)) best = { score, length: text.length };
    }
    if (best.score) scored.push({ food, ...best });
  }
  return scored.sort((x, y) => y.score - x.score || x.length - y.length).slice(0, limit).map((row) => row.food);
}

export function pickFromFood(food: Food, lang: string): FoodPick {
  const per = Object.fromEntries(NUTRIENT_KEYS.map((key) => [key, Number(food[key]) / 100])) as Nutrients;
  const portions = food.portions.map((portion) => ({ label: lang === "en" ? portion.en : portion.vi, amount: Number(portion.amount) }));
  return {
    key: food.id,
    name: foodName(food, lang),
    other: foodName(food, lang === "en" ? "vi" : "en"),
    food_state: food.food_state,
    unit: food.base_unit,
    per,
    amount: portions[0]?.amount ?? 100,
    portions,
    estimate: food.source === "estimate",
  };
}

/** Foods from recent meals, newest first, each name once. */
export function recentPicks(items: MealItem[], limit = 8): FoodPick[] {
  const seen = new Set<string>();
  const picks: FoodPick[] = [];
  for (const item of items) {
    const key = plain(item.name);
    const amount = Number(item.amount);
    if (!key || seen.has(key) || !item.unit || !(amount > 0)) continue;
    seen.add(key);
    const per = Object.fromEntries(NUTRIENT_KEYS.map((n) => [n, item[n] === null ? null : Number(item[n]) / amount])) as Nutrients;
    picks.push({ key: `recent-${key}`, name: item.name, other: "", food_state: item.food_state, unit: item.unit, per, amount, portions: [], estimate: false });
    if (picks.length === limit) break;
  }
  return picks;
}

export async function loadRecentItems(clientId: string) {
  const { data } = await supabase
    .from("meals")
    .select("eaten_at, meal_items(position, name, amount, unit, food_state, kcal, protein_g, carbs_g, fat_g)")
    .eq("client_id", clientId)
    .order("eaten_at", { ascending: false })
    .limit(30);
  return ((data || []) as unknown as { meal_items: MealItem[] }[]).flatMap((meal) => [...meal.meal_items].sort((a, b) => (a.position ?? 0) - (b.position ?? 0)));
}

/** Units whose size is known relative to the pick; other units need numbers typed by hand. */
export function unitFactor(from: FoodUnit, to: FoodUnit): number | null {
  if (from === to) return 1;
  if (from === "g" && to === "oz") return OZ_IN_GRAMS;
  if (from === "oz" && to === "g") return 1 / OZ_IN_GRAMS;
  return null;
}

export function nutrientsFor(pick: FoodPick, amount: number, unit: FoodUnit): Nutrients | null {
  const factor = unitFactor(pick.unit, unit);
  if (factor === null || !Number.isFinite(amount) || amount < 0) return null;
  return Object.fromEntries(
    NUTRIENT_KEYS.map((key) => {
      const value = pick.per[key];
      return [key, value === null ? null : key === "kcal" ? Math.round(value * factor * amount) : Math.round(value * factor * amount * 10) / 10];
    }),
  ) as Nutrients;
}
