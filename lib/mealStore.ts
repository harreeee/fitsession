import { loadRecentItems, requestFood } from "@/lib/foods";
import { dayRange, deleteMeal, loadMeals, MEAL_SELECT, mealPayload, PHOTO_BUCKET, saveMeal, type Meal, type MealDraft, type MealItem, type MealType } from "@/lib/meals";
import type { PlanMeal } from "@/lib/mealPlans";
import { supabase } from "@/lib/supabaseClient";

export type Planned = { plan_id: string; title: string; kind: string; index: number; meal: PlanMeal };
export type AnyMeal = Meal & { /** Only for a trainer's own meals. */ planned?: Planned | null };
type Failure = { message: string; code?: string } | null;

/** Where the meals of one person are kept. The screens and the sums are the same; the storage and its rules are not. */
export type MealStore = {
  /** Folder of their photos: the client id, or the trainer's own user id. */ owner: string; bucket: string;
  /** Nobody reviews these meals. */ personal: boolean;
  load: (from: string, to: string) => PromiseLike<{ data: AnyMeal[] | null; error: Failure }>;
  save: (draft: MealDraft, requestId: string, copiedFrom: string | null) => Promise<void>;
  remove: (meal: AnyMeal) => Promise<void>;
  recent: () => Promise<MealItem[]>;
  /** Asks the coach to add a food to the library. */ ask?: (name: string) => ReturnType<typeof requestFood>;
};

/** A whole period, however many meals it has. */
async function pages<T>(read: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: Failure }>): Promise<{ data: T[] | null; error: Failure }> {
  const all: T[] = [];
  for (let at = 0; ; at += 500) {
    const { data, error } = await read(at, at + 499);
    if (error) return { data: null, error };
    all.push(...(data || []));
    if ((data || []).length < 500) return { data: all, error: null };
  }
}

export const clientMeals = (clientId: string): MealStore => ({
  owner: clientId, bucket: PHOTO_BUCKET, personal: false,
  load: async (from, to) => { const { data, error } = await loadMeals(clientId, from, to); if (error || (data || []).length < 500) return { data: data as unknown as AnyMeal[] | null, error };
    return pages((a, b) => supabase.from("meals").select(MEAL_SELECT).eq("client_id", clientId).gte("eaten_at", dayRange(from).from).lt("eaten_at", dayRange(to).to).order("eaten_at").order("id").range(a, b) as unknown as PromiseLike<{ data: AnyMeal[] | null; error: Failure }>); },
  save: saveMeal, remove: deleteMeal, recent: () => loadRecentItems(clientId), ask: (name) => requestFood(clientId, name),
});

const STAFF_BUCKET = "staff-meal-photos";
type StaffRow = { id: string; eaten_at: string; meal_type: MealType; mode: Meal["mode"]; photo_path: string | null; notes: string | null; version: number; items: MealItem[]; planned: Planned | null };
const asMeal = ({ items, ...row }: StaffRow): AnyMeal => ({ ...row, client_id: "", review_status: "pending", coach_feedback: null, reviewed_by: null, reviewed_at: null, reviewed_version: null, meal_items: items.map((item, position) => ({ ...item, position })) });
/** A trainer's own meals. Seen by nobody else. */
export const myMeals = (userId: string): MealStore => ({
  owner: userId, bucket: STAFF_BUCKET, personal: true,
  load: async (from, to) => { const { data, error } = await pages<StaffRow>((a, b) => supabase.from("staff_meals").select("id, eaten_at, meal_type, mode, photo_path, notes, version, items, planned").eq("owner_id", userId).gte("eaten_at", dayRange(from).from).lt("eaten_at", dayRange(to).to).order("eaten_at").order("id").range(a, b) as unknown as PromiseLike<{ data: StaffRow[] | null; error: Failure }>); return { data: data && data.map(asMeal), error }; },
  save: async (draft, requestId) => { const { meal, items } = mealPayload(draft); const { error } = await supabase.rpc("save_my_meal", { p_meal_id: draft.id, p_request_id: requestId, p_expected_version: draft.version, p_meal: { ...meal, planned: draft.planned ?? null }, p_items: items }); if (error) throw error; },
  remove: async (meal) => { const { error } = await supabase.rpc("delete_my_meal", { p_meal_id: meal.id }); if (error) throw error; if (meal.photo_path) await supabase.storage.from(STAFF_BUCKET).remove([meal.photo_path]); },
  recent: async () => { const { data } = await supabase.from("staff_meals").select("items").eq("owner_id", userId).order("eaten_at", { ascending: false }).limit(30); return ((data || []) as { items: MealItem[] }[]).flatMap((row) => row.items); },
});
