import { supabase } from "@/lib/supabaseClient";

export const COACHING_ROLES = ["admin", "manager", "trainer", "nutrition_coach"] as const;

export type WorkoutMode = "pt" | "self";
export type WorkoutLevel = "beginner" | "intermediate" | "advanced";

export type Exercise = {
  id: string;
  name: string;
  name_en: string | null;
  category: string | null;
  equipment: string | null;
  video_url: string | null;
  is_active: boolean;
};

export type TemplateItem = {
  id?: string;
  exercise_id: string;
  sets: number;
  reps: string;
  rest_seconds: number | null;
  notes: string | null;
};

export type Template = {
  id: string;
  title: string;
  description: string | null;
  level: WorkoutLevel | null;
  is_active: boolean;
  updated_at: string;
  workout_template_items: (TemplateItem & { position: number })[];
};

export type ClientWorkoutItem = {
  id: string;
  position: number;
  exercise_id: string | null;
  exercise_name: string;
  video_url: string | null;
  sets: number;
  reps: string;
  rest_seconds: number | null;
  target_kg: number | null;
  notes: string | null;
};

export type ClientWorkout = {
  id: string;
  client_id: string;
  title: string;
  mode: WorkoutMode;
  notes: string | null;
  status: "active" | "archived";
  created_at: string;
  client_workout_items: ClientWorkoutItem[];
};

export type SetLog = {
  id: string;
  item_id: string | null;
  exercise_name: string;
  set_no: number;
  weight_kg: number | null;
  reps: number | null;
};

export type WorkoutSession = {
  id: string;
  client_workout_id: string;
  mode: WorkoutMode;
  performed_at: string;
  logged_by: string | null;
  notes: string | null;
  workout_set_logs: SetLog[];
};

/** True when the error means the workout tables do not exist yet. */
export function isMissingWorkoutSchema(error: { message?: string; code?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /workout|schema cache/i.test(error.message || "");
}

export const sortItems = <T extends { position: number }>(items: T[]) => [...items].sort((a, b) => a.position - b.position);

export async function loadClientWorkouts(clientId: string) {
  return supabase
    .from("client_workouts")
    .select("id, client_id, title, mode, notes, status, created_at, client_workout_items(id, position, exercise_id, exercise_name, video_url, sets, reps, rest_seconds, target_kg, notes)")
    .eq("client_id", clientId)
    .order("status")
    .order("created_at", { ascending: false });
}

export async function loadWorkoutSessions(clientId: string, limit = 20) {
  return supabase
    .from("workout_sessions")
    .select("id, client_workout_id, mode, performed_at, logged_by, notes, workout_set_logs(id, item_id, exercise_name, set_no, weight_kg, reps)")
    .eq("client_id", clientId)
    .order("performed_at", { ascending: false })
    .limit(limit);
}

/** Latest recorded sets per workout item, for "last time" hints and pre-filled weights. */
export function lastSetsByItem(sessions: WorkoutSession[]) {
  const result = new Map<string, SetLog[]>();
  for (const session of sessions) {
    const byItem = new Map<string, SetLog[]>();
    for (const log of session.workout_set_logs || []) {
      if (!log.item_id) continue;
      byItem.set(log.item_id, [...(byItem.get(log.item_id) || []), log]);
    }
    for (const [itemId, logs] of byItem) {
      if (!result.has(itemId)) result.set(itemId, logs.sort((a, b) => a.set_no - b.set_no));
    }
  }
  return result;
}

export function describeSets(logs: SetLog[], kg: string) {
  return logs.map((log) => `${log.weight_kg ?? "–"}${kg}×${log.reps ?? "–"}`).join(", ");
}
