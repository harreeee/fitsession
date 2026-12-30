// A trainer's own training. Private tables (staff_fitness_*): no client, package or session is involved.
import type { Language } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n";
import type { OwnExercise, OwnStore, OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import { newOwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import type { ClientProgram, ProgramDay } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { dropPlan, newRows } from "@/lib/setRows";
import { choices, groupOf, isTimed, prescription, repsBySet, rowNames, setCount } from "@/lib/workoutPlan";
import { inLanguage, type ClientWorkoutItem, type SetLog, type WorkoutSession } from "@/lib/workouts";

type T = (key: MessageKey, values?: Record<string, string | number>) => string;
export type Routine = { id: string; title: string; title_en: string | null; items: ClientWorkoutItem[] };
export type MyProgram = Omit<ClientProgram, "days"> & { days: (ProgramDay & { items: ClientWorkoutItem[] })[] };
export type PastProgram = { id: string; title: string; title_en: string | null; started_at: string; ended_at: string | null };
export type Measure = { day: string; metric: string; value: number };
type SavedWorkout = { id: string; routine_id?: string | null; title: string; performed_at: string; notes: string | null; exercises: { exercise_id: string | null; name: string; name_en: string | null; sets: { weight_kg: number | null; reps: number | null; kind?: "drop" | "time" }[] }[] };

export const isMissingMyFitness = (error: { code?: string; message?: string } | null | undefined) => Boolean(error && (["PGRST202", "PGRST205", "42883", "42P01"].includes(error.code || "") || /staff_fitness|my_program/.test(error.message || "")));

/** The shape the shared workout screens already read. */
export type MySession = WorkoutSession & { routine_id?: string | null };
export function asSession(w: SavedWorkout): MySession {
  const at = Date.parse(w.performed_at);
  const logs: SetLog[] = (w.exercises || []).flatMap((e, i) => e.sets.map((s, n) => ({
    // One moment per exercise keeps the order they were done in.
    id: `${w.id}-${i}-${n}`, created_at: new Date(at + i * 1000).toISOString(), item_id: null, exercise_name: e.name, exercise_name_en: e.name_en, set_no: n + 1, weight_kg: s.weight_kg, reps: s.reps, kind: s.kind,
  })));
  return { id: w.id, routine_id: w.routine_id, client_workout_id: null, title: w.title, mode: "self", performed_at: w.performed_at, logged_by: null, notes: w.notes, workout_set_logs: logs };
}

export async function loadMyFitness() {
  const [program, routines, workouts, past, weights] = await Promise.all([
    supabase.rpc("my_program"),
    supabase.from("staff_fitness_routines").select("id, title, title_en, items").is("program_id", null).order("created_at", { ascending: false }),
    supabase.from("staff_fitness_workouts").select("id, routine_id, title, performed_at, notes, exercises").order("performed_at", { ascending: false }).limit(500),
    supabase.from("staff_fitness_programs").select("id, title, title_en, started_at, ended_at").eq("status", "ended").order("ended_at", { ascending: false }).limit(20),
    supabase.from("staff_fitness_measures").select("day, value").eq("metric", "weight").order("day").limit(1000),
  ]);
  return {
    error: program.error || routines.error || workouts.error || past.error,
    program: (program.data as MyProgram | null) || null,
    routines: (routines.data || []) as Routine[],
    sessions: ((workouts.data || []) as SavedWorkout[]).map(asSession),
    past: (past.data || []) as PastProgram[],
    weights: ((weights.data || []) as { day: string; value: number }[]).map((w) => ({ day: w.day, kg: Number(w.value) })),
  };
}

/** A routine or a program day as a workout to fill in. Extra work (GPP) is offered to tick, not added. */
export function fromRoutine(routine: Routine, t: T, lang: Language): OwnWorkout {
  const fill = (item: ClientWorkoutItem): OwnExercise => ({
    id: item.exercise_id, name: item.exercise_name, name_en: item.exercise_name_en, title: rowNames(item, lang).library ? rowNames(item, lang).title : undefined,
    rows: newRows(setCount(item), dropPlan(item.plan)?.count), dropPercent: dropPlan(item.plan)?.percent, group: groupOf(item),
    timed: isTimed(item) || undefined, swaps: item.plan?.substitution_candidates_en,
    target: [item.plan?.block.block_type === "superset" && item.plan.block.choose ? `${t("plan.superset")} ${item.plan.block.block_name}` : "", item.reps ? prescription(item, t) : "", item.notes].filter(Boolean).join(" · "),
    guide: item.plan?.guide?.[lang], how: item.plan?.how?.[lang], video: item.video_url || item.plan?.source_video || undefined, reps: repsBySet(item) || undefined, goal: item.reps || undefined,
  });
  const exercises = routine.items.filter((item) => !item.plan?.block.choose).slice(0, 30).map(fill);
  const options = choices(routine.items).map(({ rows, count, whole, block }) => ({ name: block.block_name, count, whole, exercises: rows.map((item) => ({ ...fill(item), option: item.id })) }));
  return { ...newOwnWorkout(exercises, inLanguage(lang, routine.title, routine.title_en).slice(0, 120)), routineId: routine.id, ...(options.length ? { options } : {}) };
}

/** The program day or routine a recorded workout came from: by its link, or by its name for one that lost it. */
export function planOf(session: Pick<MySession, "routine_id" | "title">, program: MyProgram | null, routines: Routine[]): Routine | null {
  const all = [...(program?.days || []), ...routines] as Routine[];
  return all.find((r) => r.id === session.routine_id) || all.find((r) => Boolean(session.title) && (r.title === session.title || r.title_en === session.title)) || null;
}

/** A recorded workout opened again with what its plan says: targets, supersets, drops and the extra work to tick. */
export function withPlan(workout: OwnWorkout, routine: Routine | null, t: T, lang: Language): OwnWorkout {
  if (!routine) return workout;
  const plan = fromRoutine(routine, t, lang);
  const main = [...plan.exercises], extra = (plan.options || []).flatMap((o) => o.exercises);
  // The main work is matched first: an exercise can be in both.
  const take = (list: OwnExercise[], e: OwnExercise) => { const at = list.findIndex((p) => p.name === e.name); return at < 0 ? null : list.splice(at, 1)[0]; };
  return { ...workout, options: plan.options, exercises: workout.exercises.map((e) => {
    const found = take(main, e) || take(extra, e);
    return found ? { ...found, id: e.id ?? found.id, rows: e.rows, timed: e.timed || found.timed } : e;
  }) };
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
  for (const log of session.workout_set_logs) if (log.kind !== "drop") found.set(log.exercise_name, [...(found.get(log.exercise_name) || []), log]);
  return [...found.entries()].map(([name, logs]) => {
    const reps = logs.map((l) => l.reps).filter((r): r is number => Boolean(r));
    return { exercise_id: null, name, sets: Math.min(20, logs.length), reps: reps.length ? (Math.min(...reps) === Math.max(...reps) ? `${reps[0]}` : `${Math.min(...reps)}-${Math.max(...reps)}`) : "" };
  });
};
