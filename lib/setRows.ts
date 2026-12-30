// The rows of an exercise while it is recorded: the sets, then its drop sets.
import { liftNumber, typedToKg } from "@/lib/liftUnit";
import type { WeightUnit } from "@/lib/progress";
import type { ItemPlan } from "@/lib/workoutPlan";

export type SetRow = { kg: string; reps: string; drop?: boolean };
export const MAX_SETS = 20;
const empty = (): SetRow => ({ kg: "", reps: "" });
export const typed = (row: SetRow) => Boolean(row.kg.trim() || row.reps.trim());
export const mainRows = <R extends { drop?: boolean }>(rows: R[]) => rows.filter((row) => !row.drop);

/** "Three consecutive drops, reducing the weight by 5%" as numbers, from the program's own words. */
export function dropPlan(plan: ItemPlan | null | undefined) {
  const found = /(one|two|three|four|five|\d)\s+(?:consecutive\s+)?drops?\b[^.]*?(\d+)\s*%/i.exec(plan?.guide?.en || "");
  if (!found) return null;
  const word = ["one", "two", "three", "four", "five"].indexOf(found[1].toLowerCase()) + 1;
  return { count: word || Number(found[1]), percent: Number(found[2]) };
}
export const newRows = (sets: number, drops = 0): SetRow[] => [
  ...Array.from({ length: Math.min(MAX_SETS, Math.max(1, sets)) }, empty),
  ...Array.from({ length: Math.max(0, Math.min(MAX_SETS - sets, drops)) }, () => ({ ...empty(), drop: true })),
];
export const addMain = (rows: SetRow[]) => (rows.length >= MAX_SETS ? rows : [...mainRows(rows), empty(), ...rows.filter((r) => r.drop)]);
export const removeMain = (rows: SetRow[]) => [...mainRows(rows).slice(0, -1), ...rows.filter((r) => r.drop)];
export const addDrop = (rows: SetRow[]) => (rows.length >= MAX_SETS ? rows : [...rows, { ...empty(), drop: true }]);

/** Each drop takes the same share off the weight before it, rounded to half a kilo or one pound. */
export function dropWeight(fromKg: number, nth: number, percent: number, unit: WeightUnit) {
  const shown = liftNumber(fromKg, unit) * (1 - percent / 100) ** nth;
  return Number(typedToKg(String(unit === "lb" ? Math.round(shown) : Math.round(shown * 2) / 2), unit));
}

/** What is recorded about a set besides kg and reps. */
export const setKind = (row: SetRow, timed?: boolean) => (row.drop ? { kind: "drop" } : timed ? { kind: "time" } : {});
