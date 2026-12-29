// A trainer's own training. Private tables (staff_fitness_*): no client, package or session is involved.
import type { Language } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n";
import type { OwnStore, OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import { newOwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import type { ClientProgram, ProgramDay } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { prescription } from "@/lib/workoutPlan";
import { inLanguage, type ClientWorkoutItem, type SetLog, type WorkoutSession } from "@/lib/workouts";

type T = (key: MessageKey, values?: Record<string, string | number>) => string;
export type Routine = { id: string; title: string; title_en: string | null; items: ClientWorkoutItem[] };
export type MyProgram = Omit<ClientProgram, "days"> & { days: (ProgramDay & { items: ClientWorkoutItem[] })[] };
export type PastProgram = { id: string; title: string; title_en: string | null; started_at: string; ended_at: string | null };
export type Measure = { day: string; metric: string; value: number };
type SavedWorkout = { id: string; title: string; performed_at: string; notes: string | null; exercises: { exercise_id: string | null; name: string; name_en: string | null; sets: { weight_kg: number | null; reps: number | null }[] }[] };

export const isMissingMyFitness = (error: { code?: string; message?: string } | null | undefined) => Boolean(error && (["PGRST202", "PGRST205", "42883", "42P01"].includes(error.code || "") || /staff_fitness|my_program/.test(error.message || "")));

/** The shape the shared workout screens already read. */
export function asSession(w: SavedWorkout): WorkoutSession {
  const at = Date.parse(w.performed_at);
  const logs: SetLog[] = (w.exercises || []).flatMap((e, i) => e.sets.map((s, n) => ({
    // One moment per exercise keeps the order they were done in.
    id: `${w.id}-${i}-${n}`, created_at: new Date(at + i * 1000).toISOString(), item_id: null, exercise_name: e.name, exercise_name_en: e.name_en, set_no: n + 1, weight_kg: s.weight_kg, reps: s.reps,
  })));
  return { id: w.id, client_workout_id: null, title: w.title, mode: "self", performed_at: w.performed_at, logged_by: null, notes: w.notes, workout_set_logs: logs };
}

export async function loadMyFitness() {
  const [program, routines, workouts, past] = await Promise.all([
    supabase.rpc("my_program"),
    supabase.from("staff_fitness_routines").select("id, title, title_en, items").is("program_id", null).order("created_at", { ascending: false }),
    supabase.from("staff_fitness_workouts").select("id, title, performed_at, notes, exercises").order("performed_at", { ascending: false }).limit(500),
    supabase.from("staff_fitness_programs").select("id, title, title_en, started_at, ended_at").eq("status", "ended").order("ended_at", { ascending: false }).limit(20),
  ]);
  return {
    error: program.error || routines.error || workouts.error || past.error,
    program: (program.data as MyProgram | null) || null,
    routines: (routines.data || []) as Routine[],
    sessions: ((workouts.data || []) as SavedWorkout[]).map(asSession),
    past: (past.data || []) as PastProgram[],
  };
}

/** A routine or a program day as a workout to fill in. An exercise listed twice becomes one with all its sets. */
export function fromRoutine(routine: Routine, t: T, lang: Language): OwnWorkout {
  const exercises: OwnWorkout["exercises"] = [];
  for (const item of routine.items) {
    const rows = Array.from({ length: Math.min(20, Math.max(1, item.sets)) }, () => ({ kg: "", reps: "" }));
    const target = [item.reps ? prescription(item, t) : "", item.notes].filter(Boolean).join(" · ");
    const same = exercises.find((e) => e.name === item.exercise_name);
    if (same) { same.rows = [...same.rows, ...rows].slice(0, 20); same.target = [same.target, target].filter(Boolean).join(" + "); }
    else if (exercises.length < 30) exercises.push({ id: item.exercise_id, name: item.exercise_name, name_en: item.exercise_name_en, rows, target });
  }
  return { ...newOwnWorkout(exercises, inLanguage(lang, routine.title, routine.title_en).slice(0, 120)), routineId: routine.id };
}

export const MY_STORE: OwnStore = {
  hint: "my.hint",
  library: async () => ((await supabase.from("workout_exercises").select("id, name, name_en").eq("is_active", true).order("name")).data || []) as { id: string; name: string; name_en: string | null }[],
  save: async (workout, fields) => {
    const { data, error } = await supabase.rpc("save_my_workout", {
      p_request_id: workout.requestId, p_title: fields.title, p_performed_at: fields.at, p_exercises: fields.exercises, p_notes: fields.notes, p_workout_id: workout.sessionId, p_routine_id: workout.routineId || null,
    });
    return { id: typeof data === "string" ? data : null, error: error?.message || null };
  },
};

/** The exercises of a finished workout, to keep as a routine. */
export const routineItems = (session: WorkoutSession) => {
  const found = new Map<string, SetLog[]>();
  for (const log of session.workout_set_logs) found.set(log.exercise_name, [...(found.get(log.exercise_name) || []), log]);
  return [...found.entries()].map(([name, logs]) => {
    const reps = logs.map((l) => l.reps).filter((r): r is number => Boolean(r));
    return { exercise_id: null, name, sets: Math.min(20, logs.length), reps: reps.length ? (Math.min(...reps) === Math.max(...reps) ? `${reps[0]}` : `${Math.min(...reps)}-${Math.max(...reps)}`) : "" };
  });
};
