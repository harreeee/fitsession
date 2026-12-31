import type { Language } from "@/lib/i18n";
import type { BlockResult } from "@/lib/analytics";
import { showLift } from "@/lib/liftUnit";
import type { LoadPer, Measure, SetKind } from "@/lib/setRows";
import { supabase } from "@/lib/supabaseClient";
import type { SavedGroup } from "@/lib/planEdit";
import type { ItemPlan, SessionPlan } from "@/lib/workoutPlan";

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
  plan?: ItemPlan | null;
};

export type Template = {
  id: string;
  title: string;
  program: string | null;
  description: string | null;
  description_en?: string | null;
  /** A draft waits for an admin and cannot be given to clients. */
  status?: "draft" | "ready";
  /** Workouts of different tracks (GM, GM+) are never given together. */
  track_key?: string | null;
  plan?: SessionPlan | null;
  level: WorkoutLevel | null;
  /** Missing until migration 20261228110000 has run. */
  title_en?: string | null;
  goal?: string | null;
  goal_en?: string | null;
  minutes?: number | null;
  source?: { original_title?: string } | null;
  /** Order in the source file, and work outside the main cycle. Missing until migration 20261230100000. */
  program_day?: number | null;
  program_extra?: boolean;
  is_active: boolean;
  created_by?: string | null;
  updated_at: string;
  workout_template_items: (TemplateItem & { position: number })[];
};

export type ClientWorkoutItem = {
  id: string;
  position: number;
  exercise_id: string | null;
  exercise_name: string;
  exercise_name_en: string | null;
  video_url: string | null;
  sets: number;
  reps: string;
  rest_seconds: number | null;
  target_kg: number | null;
  notes: string | null;
  plan?: ItemPlan | null;
};

export type ClientWorkout = {
  id: string;
  client_id: string;
  title: string;
  mode: WorkoutMode;
  notes: string | null;
  notes_en?: string | null;
  plan?: SessionPlan | null;
  status: "active" | "archived";
  created_at: string;
  updated_at: string;
  template_id?: string | null;
  /** Started for one session only. */
  one_off?: boolean;
  /** Missing until migration 20261230100000 has run. A position means it is one of its program's workouts. */
  title_en?: string | null;
  client_program_id?: string | null;
  program_position?: number | null;
  program_counts?: boolean;
  client_workout_items: ClientWorkoutItem[];
};

export type SetLog = {
  /** A warm-up, a drop, or a short set after the last one. None is a working set. */
  kind?: SetKind | null;
  /** Missing for records from before measures were kept. */
  measure?: Measure | null;
  /** Seconds, metres or rounds; `reps` is then empty. */
  amount?: number | null;
  load_per?: LoadPer | null;
  per_side?: boolean | null;
  exercise_id?: string | null;
  /** What the program asked for, kept with a trainer's own workout. */
  planned?: string;
  /** Place in the session as the coach did it; missing for older sessions. */
  sort?: number | null;
  id: string;
  created_at: string;
  item_id: string | null;
  exercise_name: string;
  exercise_name_en: string | null;
  set_no: number;
  weight_kg: number | null;
  reps: number | null;
};

export type WorkoutSession = {
  id: string;
  /** Null for a workout the client did alone, which has its own title. */
  client_workout_id: string | null;
  title: string | null;
  mode: WorkoutMode;
  performed_at: string;
  logged_by: string | null;
  notes: string | null;
  client_program_id?: string | null;
  program_cycle?: number | null;
  program_counted?: boolean;
  duration_seconds?: number | null;
  results?: BlockResult[] | null;
  /** Exercises of a workout done alone that were back to back. Null: not known. */
  groups?: SavedGroup[] | null;
  workout_set_logs: SetLog[];
};

/** True when the error means the workout tables do not exist yet. */
export function isMissingWorkoutSchema(error: { message?: string; code?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /workout|schema cache/i.test(error.message || "");
}

/** Library name in the reader's language; falls back to the other one. */
export const libraryName = (exercise: Pick<Exercise, "name" | "name_en">, lang: Language) => (lang === "en" ? exercise.name_en || exercise.name : exercise.name);

/** Vietnamese is the base text; English falls back to it. */
export const inLanguage = (lang: Language, vi: string | null | undefined, en: string | null | undefined) => (lang === "en" ? en || vi : vi) || "";

/** Warm-up, stretching and walking, as opposed to the main lifts. */
export const isSupportWork = (exercise: Pick<Exercise, "category"> | undefined) => ["mobility", "cardio"].includes((exercise?.category || "").trim().toLowerCase());

/** Name kept with a client's workout or log, in the reader's language. */
export const recordedName = (row: { exercise_name: string; exercise_name_en: string | null }, lang: Language) =>
  lang === "en" ? row.exercise_name_en || row.exercise_name : row.exercise_name;

/** Someone else saved this workout after it was opened. */
export const isWorkoutChanged = (error: { message?: string } | null | undefined) => /WORKOUT_CHANGED/.test(error?.message || "");

/** Library workouts by program, in program order; workouts without one come last. */
export function byProgram<T extends { title: string; program: string | null }>(templates: T[]) {
  const groups = new Map<string | null, T[]>();
  const order = (a: T, b: T) => (a.program === null ? 1 : 0) - (b.program === null ? 1 : 0) || (a.program || "").localeCompare(b.program || "") || a.title.localeCompare(b.title, "vi", { numeric: true });
  for (const template of [...templates].sort(order)) groups.set(template.program, [...(groups.get(template.program) || []), template]);
  return [...groups.entries()];
}

export const sortItems = <T extends { position: number }>(items: T[]) => [...items].sort((a, b) => a.position - b.position);

export async function loadClientWorkouts(clientId: string) {
  return supabase
    .from("client_workouts")
    .select("*, client_workout_items(id, position, exercise_id, exercise_name, exercise_name_en, video_url, sets, reps, rest_seconds, target_kg, notes, plan)")
    .eq("client_id", clientId)
    .order("status")
    .order("created_at", { ascending: false });
}

export async function loadWorkoutSessions(clientId: string, limit = 40, from = 0) {
  return supabase
    .from("workout_sessions")
    .select("*, workout_set_logs(id, created_at, item_id, exercise_name, exercise_name_en, set_no, weight_kg, reps, kind, measure, amount, load_per, per_side, exercise_id, sort)")
    .eq("client_id", clientId)
    .order("performed_at", { ascending: false })
    .order("id")
    .range(from, from + limit - 1);
}
const PAGE = 500;
/** Every recorded session, page after page, so totals and records never rest on the latest few. */
export async function loadAllSessions(clientId: string) {
  const all: WorkoutSession[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await loadWorkoutSessions(clientId, PAGE, from);
    if (error) return { data: [] as WorkoutSession[], error };
    all.push(...((data || []) as WorkoutSession[]));
    if ((data || []).length < PAGE) return { data: canonicalNames(all), error: null };
  }
}
/** An exercise renamed in the library is still one exercise: its records take the newest name. */
export function canonicalNames<S extends { workout_set_logs: SetLog[] }>(sessions: S[]): S[] {
  const names = new Map<string, Pick<SetLog, "exercise_name" | "exercise_name_en">>();
  for (const s of sessions) for (const log of s.workout_set_logs || []) if (log.exercise_id && !names.has(log.exercise_id)) names.set(log.exercise_id, log);
  return sessions.map((s) => ({ ...s, workout_set_logs: (s.workout_set_logs || []).map((log) => { const known = log.exercise_id && names.get(log.exercise_id); return known ? { ...log, exercise_name: known.exercise_name, exercise_name_en: known.exercise_name_en } : log; }) }));
}

/** An exercise is its library id. The name stands in only when there is none, and never matches one that has an id. */
export const exerciseKey = (row: { exercise_id?: string | null; exercise_name: string }) => row.exercise_id || `name:${row.exercise_name.trim().toLowerCase()}`;

export type SavedSet = Pick<SetLog, "exercise_id" | "exercise_name" | "exercise_name_en" | "weight_kg" | "reps" | "kind" | "measure" | "amount" | "load_per" | "per_side">;

/** Every earlier set of these exercises, and those under the same name without an id, except the session just saved. Null: not known. */
export async function loadEarlierSets(clientId: string, sets: SavedSet[], sessionId: string): Promise<SavedSet[] | null> {
  const ids = [...new Set(sets.flatMap((s) => (s.exercise_id ? [s.exercise_id] : [])))], names = [...new Set(sets.map((s) => s.exercise_name))];
  const read = () => supabase.from("workout_set_logs").select("exercise_id, exercise_name, exercise_name_en, weight_kg, reps, kind, measure, amount, load_per, per_side, workout_sessions!inner(client_id)").eq("workout_sessions.client_id", clientId).neq("session_id", sessionId).not("weight_kg", "is", null).limit(1000);
  const answers = await Promise.all([...(ids.length ? [read().in("exercise_id", ids)] : []), read().is("exercise_id", null).in("exercise_name", names)]);
  // Without the complete list a record could be wrong, so none is claimed.
  if (answers.some((a) => a.error || !a.data || a.data.length === 1000)) return null;
  return answers.flatMap((a) => a.data as unknown as SavedSet[]);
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

/** Last sets by place in a program and by exercise name; `lastFor` picks between them. */
export const allLastSets = (sessions: WorkoutSession[]) => new Map([...lastSetsByName(sessions), ...lastSetsByItem(sessions)]);

const MARK = { warmup: "W ", drop: "↓", mini: "+" };
/** In the unit chosen on this device: "50kg×8, ↓45kg×6, 45s, 400m". */
export function describeSets(logs: SetLog[]) {
  return logs.map((log) => {
    const kg = log.weight_kg === null || log.weight_kg === undefined ? "" : showLift(log.weight_kg).replace(" ", "");
    const other = log.measure && log.measure !== "reps" ? `${Number(log.amount ?? 0)}${log.measure === "seconds" ? "s" : log.measure === "meters" ? "m" : "R"}` : "";
    return `${log.kind ? MARK[log.kind] : ""}${kg}${other ? (kg ? ` ${other}` : other) : `×${log.reps ?? "–"}`}`;
  }).join(", ");
}

/** The sets of one session by exercise (its key), in the order they were done. */
export function setsByExercise(session: Pick<WorkoutSession, "workout_set_logs">) {
  const groups = new Map<string, SetLog[]>();
  const logs = [...(session.workout_set_logs || [])].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.created_at.localeCompare(b.created_at) || a.set_no - b.set_no);
  for (const log of logs) groups.set(exerciseKey(log), [...(groups.get(exerciseKey(log)) || []), log]);
  return groups;
}

/** The latest sets of each exercise (by its key) in any session, newest session first. */
export function lastSetsByName(sessions: WorkoutSession[]) {
  const result = new Map<string, SetLog[]>();
  const weighed = (logs?: SetLog[]) => Boolean(logs?.some((log) => log.weight_kg !== null));
  // A session without weights does not hide the one before it that has them.
  for (const session of sessions) for (const [name, logs] of setsByExercise(session)) if (!result.has(name) || (!weighed(result.get(name)) && weighed(logs))) result.set(name, logs);
  return result;
}
