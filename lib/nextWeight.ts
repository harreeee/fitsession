// The weight to use when an exercise comes back, worked out from the last time it was done.
// Every rep reached: one step up. Not reached, more reps asked for, or no reps planned: the same weight.
import { liftNumber, typedToKg, unitName } from "@/lib/liftUnit";
import type { WeightUnit } from "@/lib/progress";
import { plannedReps } from "@/lib/onlineTeaching";
import { measureOf, repsBySet } from "@/lib/workoutPlan";
import { exerciseKey, type ClientWorkoutItem, type SetLog } from "@/lib/workouts";

type Goal = (set: number) => number | null;
/** The reps to reach in a set: the top of "8–12", or the set's own number in "12-10-8". */
export function goalOf(reps: string | null | undefined, bySet?: number[] | null): Goal {
  const top = /^(\d+)\s*[-–]\s*(\d+)\b(?!\s*[-–])/.exec((reps || "").trim());
  return (set) => bySet?.[set] ?? (top ? Math.max(Number(top[1]), Number(top[2])) : Number(plannedReps(reps || "", set, false)) || null);
}
export const itemGoal = (item: ClientWorkoutItem): Goal => (measureOf(item) !== "reps" ? () => null : goalOf(item.reps, repsBySet(item)));

function stepUp(kg: number, unit: WeightUnit) {
  const now = liftNumber(kg, unit);
  const step = unit === "lb" ? (now < 20 ? 2.5 : 5) : now < 10 ? 1 : now < 40 ? 2 : 2.5;
  let next = Math.round((now + step) / step) * step;
  if (next <= now) next += step;
  return Number(typedToKg(String(next), unit));
}

/** One weight in kg for each set, empty without a weight from last time. */
export function nextWeights(recorded: SetLog[] | undefined, sets: number, goal: Goal, unit: WeightUnit) {
  // Warm-ups and drops are lighter on purpose: they say nothing about the next weight.
  const last = (recorded || []).filter((log) => !log.kind);
  const done = last.filter((log) => log.weight_kg !== null && Number(log.weight_kg) > 0);
  if (!done.length) return { kg: [] as number[], up: false };
  let up = false;
  const kg = Array.from({ length: sets }, (_, set) => {
    const log = last[set]?.weight_kg ? last[set] : done[Math.min(set, done.length - 1)];
    const wanted = goal(set);
    // An old record that does not say it was reps is no reason to add weight.
    if (!wanted || log.measure !== "reps" || (log.reps ?? 0) < wanted) return Number(log.weight_kg);
    up = true;
    return stepUp(Number(log.weight_kg), unit);
  });
  return { kg, up };
}
export function nextText(next: { kg: number[]; up: boolean }, unit: WeightUnit) {
  const shown = next.kg.map((kg) => liftNumber(kg, unit));
  return `${new Set(shown).size === 1 ? shown[0] : shown.join("/")} ${unitName(unit)}${next.up ? " ↑" : ""}`;
}

/** The last time of an exercise: by its library id, or under the same name for records that have none. */
export const lastOfExercise = (all: Map<string, SetLog[]>, exercise: { exercise_id?: string | null; exercise_name: string }) => all.get(exerciseKey(exercise)) || all.get(exerciseKey({ exercise_name: exercise.exercise_name }));
/** The last time this place in the program was done, or, when that is empty or long ago, the exercise anywhere. */
export function lastFor(all: Map<string, SetLog[]>, item: Pick<ClientWorkoutItem, "id" | "exercise_id" | "exercise_name">) {
  const own = all.get(item.id), any = lastOfExercise(all, item);
  if (!own || !any) return own || any;
  return Date.parse(any[0].created_at) - Date.parse(own[0].created_at) > 14 * 86400000 ? any : own;
}
