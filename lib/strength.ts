import type { WorkoutSession } from "@/lib/workouts";

export type StrengthPoint = { at: string; kg: number | null; reps: number };
export type ExerciseHistory = { name: string; name_en: string | null; /** Oldest first. */ points: StrengthPoint[]; best: StrengthPoint; byWeight: boolean };

const better = (a: StrengthPoint, b: StrengthPoint) => (a.kg ?? 0) - (b.kg ?? 0) || a.reps - b.reps;

/**
 * The best finished set of each exercise per workout. Only the same recorded exercise is compared,
 * always in kg, and only sets with at least one repetition count. An exercise is measured by weight
 * as soon as one of its sets has a weight; sets without one are then left out, not read as 0 kg.
 */
export function strengthHistory(sessions: Pick<WorkoutSession, "performed_at" | "workout_set_logs">[]): ExerciseHistory[] {
  const found = new Map<string, { name_en: string | null; points: Map<string, StrengthPoint[]> }>();
  for (const session of sessions) {
    for (const set of session.workout_set_logs || []) {
      if (!set.reps || set.reps < 1) continue;
      const entry = found.get(set.exercise_name) || { name_en: set.exercise_name_en, points: new Map<string, StrengthPoint[]>() };
      const kg = set.weight_kg === null ? null : Number(set.weight_kg);
      entry.points.set(session.performed_at, [...(entry.points.get(session.performed_at) || []), { at: session.performed_at, kg: kg && kg > 0 ? kg : null, reps: set.reps }]);
      found.set(set.exercise_name, entry);
    }
  }
  return [...found.entries()].map(([name, { name_en, points }]) => {
    const byWeight = [...points.values()].flat().some((p) => p.kg !== null);
    const best = [...points.values()].map((sets) => sets.filter((s) => !byWeight || s.kg !== null)).filter((sets) => sets.length).map((sets) => sets.reduce((a, b) => (better(b, a) > 0 ? b : a)));
    const ordered = best.sort((a, b) => a.at.localeCompare(b.at));
    // The first time a record was reached is the record.
    return { name, name_en, points: ordered, best: ordered.reduce((a, b) => (better(b, a) > 0 ? b : a)), byWeight };
  }).sort((a, b) => b.points[b.points.length - 1].at.localeCompare(a.points[a.points.length - 1].at));
}
