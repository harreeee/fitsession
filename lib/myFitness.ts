// A trainer's own training. Private tables (staff_fitness_*): no client, package or session is involved.
import type { Language } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n";
import type { OwnExercise, OwnStore, OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import { newOwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import type { ClientProgram, ProgramDay } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import type { BlockResult } from "@/lib/analytics";
import { blockCard } from "@/lib/blockResults";
import { newRows, type LoadPer, type Measure as Counted, type SetKind } from "@/lib/setRows";
import { joinAbove, type SavedGroup } from "@/lib/planEdit";
import { choices, factsOf, groupOf, isGroup, isTimedBlock, methodLine, methodOf, prescription, repsBySet, restOf, rowNames, setCount, toBlocks, type ItemPlan } from "@/lib/workoutPlan";
import { canonicalNames, exerciseKey, inLanguage, setsByExercise, type ClientWorkoutItem, type SetLog, type WorkoutSession } from "@/lib/workouts";

type T = (key: MessageKey, values?: Record<string, string | number>) => string;
export type Routine = { id: string; title: string; title_en: string | null; items: ClientWorkoutItem[] };
export type MyProgram = Omit<ClientProgram, "days"> & { days: (ProgramDay & { items: ClientWorkoutItem[] })[] };
export type PastProgram = { id: string; title: string; title_en: string | null; started_at: string; ended_at: string | null };
export type Measure = { day: string; metric: string; value: number };
type SavedWorkout = { id: string; routine_id?: string | null; title: string; performed_at: string; notes: string | null; duration_seconds?: number | null; results?: BlockResult[] | null; groups?: SavedGroup[] | null; exercises: { exercise_id: string | null; name: string; name_en: string | null; planned?: string; sets: { weight_kg: number | null; reps: number | null; kind?: SetKind; measure?: Counted; amount?: number; load_per?: LoadPer; per_side?: boolean }[] }[] };

export const isMissingMyFitness = (error: { code?: string; message?: string } | null | undefined) => Boolean(error && (["PGRST202", "PGRST205", "42883", "42P01"].includes(error.code || "") || /staff_fitness|my_program/.test(error.message || "")));

/** The shape the shared workout screens already read. */
export type MySession = WorkoutSession & { routine_id?: string | null };
export function asSession(w: SavedWorkout): MySession {
  const at = Date.parse(w.performed_at);
  const logs: SetLog[] = (w.exercises || []).flatMap((e, i) => e.sets.map((s, n) => ({
    // One moment per exercise keeps the order they were done in.
    id: `${w.id}-${i}-${n}`, created_at: new Date(at + i * 1000).toISOString(), item_id: null, exercise_name: e.name, exercise_name_en: e.name_en, set_no: n + 1, ...s, exercise_id: e.exercise_id, planned: e.planned,
  })));
  return { id: w.id, routine_id: w.routine_id, client_workout_id: null, title: w.title, mode: "self", performed_at: w.performed_at, logged_by: null, notes: w.notes, duration_seconds: w.duration_seconds, results: w.results, groups: w.groups, workout_set_logs: logs };
}

/** Every workout, page after page: totals and records never rest on the latest few. */
async function allWorkouts() {
  const all: SavedWorkout[] = [];
  for (let from = 0; ; from += 500) {
    const { data, error } = await supabase.from("staff_fitness_workouts").select("id, routine_id, title, performed_at, notes, exercises, duration_seconds, results, groups").order("performed_at", { ascending: false }).order("id").range(from, from + 499);
    if (error) return { data: null, error };
    all.push(...((data || []) as SavedWorkout[]));
    if ((data || []).length < 500) return { data: all, error: null };
  }
}

async function allMeasures() {
  const all: Measure[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from("staff_fitness_measures").select("day, metric, value").order("day").order("metric").range(from, from + 999);
    if (error) return { data: null, error };
    all.push(...((data || []) as Measure[]).map((m) => ({ ...m, value: Number(m.value) })));
    if ((data || []).length < 1000) return { data: all, error: null };
  }
}

export async function loadMyFitness() {
  const [program, routines, workouts, past, measures] = await Promise.all([
    supabase.rpc("my_program"),
    supabase.from("staff_fitness_routines").select("id, title, title_en, items").is("program_id", null).order("created_at", { ascending: false }),
    allWorkouts(),
    supabase.from("staff_fitness_programs").select("id, title, title_en, started_at, ended_at").eq("status", "ended").order("ended_at", { ascending: false }).limit(20),
    allMeasures(),
  ]);
  return {
    error: program.error || routines.error || workouts.error || past.error,
    program: (program.data as MyProgram | null) || null,
    routines: (routines.data || []) as Routine[],
    sessions: canonicalNames((workouts.data || []).map(asSession)),
    past: (past.data || []) as PastProgram[],
    /** Null: could not be read. */
    measures: measures.error ? null : measures.data,
  };
}

/** The timed blocks of a workout as cards. One that opens the workout stays before the exercises. */
export function timedCards(items: ClientWorkoutItem[], t: T, lang: Language) {
  const all = toBlocks(items);
  const firstSets = all.findIndex((b) => !isTimedBlock(b.block));
  return all.flatMap(({ block, rows }, at) => (block && isTimedBlock(block) ? [blockCard(block, rows, rows.map((r) => `${rowNames(r, lang).title} · ${prescription({ ...r, sets: 1, rest_seconds: null }, t).replace(/^1 × /, "")}`), t, firstSets < 0 || at < firstSets)] : []));
}

/** A routine or a program day as a workout to fill in. Extra work (GPP) is offered to tick, not added. */
export function fromRoutine(routine: Routine, t: T, lang: Language): OwnWorkout {
  const fill = (item: ClientWorkoutItem): OwnExercise => ({
    id: item.exercise_id, name: item.exercise_name, name_en: item.exercise_name_en, title: rowNames(item, lang).library ? rowNames(item, lang).title : undefined,
    rows: newRows(setCount(item), methodOf(item.plan), item.plan?.warmup_sets), method: methodOf(item.plan), group: groupOf(item), loadKg: item.target_kg ?? item.plan?.prescription.load_kg,
    // Seconds and warm-ups come from the program; how the weight is held is remembered from last time.
    facts: factsOf(item).measure === "reps" && !factsOf(item).warmup && !factsOf(item).perSide ? undefined : factsOf(item), rest: item.plan && isGroup(item.plan.block) ? restOf(item, false, true) : restOf(item, false, false), swaps: item.plan?.substitution_candidates_en,
    target: [item.plan?.block.block_type === "superset" && item.plan.block.choose ? `${t("plan.superset")} ${item.plan.block.block_name}` : "", item.reps ? prescription(item, t) : "", methodLine(item.plan, t), item.notes].filter(Boolean).join(" · "),
    guide: item.plan?.guide?.[lang], how: item.plan?.how?.[lang], video: item.video_url || item.plan?.source_video || undefined, reps: repsBySet(item) || undefined, goal: item.reps || undefined,
  });
  const rowsOnly = routine.items.filter((item) => !isTimedBlock(item.plan?.block));
  const blocks = timedCards(routine.items, t, lang);
  const exercises = rowsOnly.filter((item) => !item.plan?.block.choose).slice(0, 30).map(fill);
  const options = choices(rowsOnly).map(({ rows, count, whole, block }) => ({ name: block.block_name, count, whole, exercises: rows.map((item) => ({ ...fill(item), option: item.id })) }));
  return { ...newOwnWorkout(exercises, inLanguage(lang, routine.title, routine.title_en).slice(0, 120)), routineId: routine.id, ...(options.length ? { options } : {}), ...(blocks.length ? { blocks } : {}) };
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
  const take = (list: OwnExercise[], e: OwnExercise) => { const at = list.findIndex((p) => (p.id && e.id ? p.id === e.id : p.name === e.name)); return at < 0 ? null : list.splice(at, 1)[0]; };
  return { ...workout, options: plan.options, exercises: workout.exercises.map((e) => {
    const found = take(main, e) || take(extra, e);
    return found ? { ...found, group: e.group === undefined ? found.group : e.group, id: e.id ?? found.id, rows: e.rows, facts: found.facts && found.facts.measure !== "reps" ? found.facts : e.facts } : e;
  }) };
}

export const MY_STORE: OwnStore = {
  hint: "my.hint",
  library: async () => ((await supabase.from("workout_exercises").select("id, name, name_en").eq("is_active", true).order("name")).data || []) as { id: string; name: string; name_en: string | null }[],
  save: async (workout, fields) => {
    const { data, error } = await supabase.rpc("save_my_workout", {
      p_request_id: workout.requestId, p_title: fields.title, p_performed_at: fields.at, p_exercises: fields.exercises, p_notes: fields.notes, p_workout_id: workout.sessionId, p_routine_id: workout.routineId || null, p_extra: fields.extra,
    });
    return { id: typeof data === "string" ? data : null, error: error?.message || null };
  },
};

/** The exercises of a finished workout, to keep as a routine. */
export const routineItems = (session: WorkoutSession) => {
  const found = new Map<string, SetLog[]>();
  for (const log of session.workout_set_logs) if (!log.kind) found.set(exerciseKey(log), [...(found.get(exerciseKey(log)) || []), log]);
  const items = [...found.values()].map((logs) => {
    const reps = logs.map((l) => l.reps).filter((r): r is number => Boolean(r));
    return { exercise_id: logs[0].exercise_id ?? null, name: logs[0].exercise_name, sets: Math.min(20, logs.length), reps: reps.length ? (Math.min(...reps) === Math.max(...reps) ? `${reps[0]}` : `${Math.min(...reps)}-${Math.max(...reps)}`) : "", rest_seconds: null, plan: null as ItemPlan | null };
  });
  // Warm-up sets alone leave an exercise out, and places would no longer match.
  if (!session.groups || found.size !== setsByExercise(session).size) return items;
  return session.groups.reduce((list, g) => g.at.slice(1).reduce((l, at) => (at < l.length ? joinAbove(l, at) : l), list), items);
};
