// The rows of an exercise while it is recorded: warm-ups, the sets, then the drops or short sets after the last one.
import { liftNumber, typedToKg } from "@/lib/liftUnit";
import type { WeightUnit } from "@/lib/progress";
import type { Method } from "@/lib/workoutPlan";

export type SetKind = "warmup" | "drop" | "mini";
/** `reps` is what was counted, in the measure of the exercise. `done` is the person's own tick. */
export type SetRow = { kg: string; reps: string; kind?: SetKind; done?: boolean };
/** What was counted. Seconds, metres and rounds are never reps. */
export type Measure = "reps" | "seconds" | "meters" | "rounds";
export const MEASURES: Measure[] = ["reps", "seconds", "meters", "rounds"];
/** The weight is all of it, or that of each hand or side. Null: not stated. */
export type LoadPer = "total" | "each";
export const MAX_SETS = 40;

const empty = (kind?: SetKind): SetRow => (kind ? { kg: "", reps: "", kind } : { kg: "", reps: "" });
const many = (count: number, kind?: SetKind) => Array.from({ length: Math.max(0, count) }, () => empty(kind));
export const typed = (row: SetRow) => Boolean(row.kg.trim() || row.reps.trim());
const isMain = (row: { kind?: SetKind | null }) => !row.kind;
export const mainRows = <R extends { kind?: SetKind | null }>(rows: R[]) => rows.filter(isMain);

/** The rows after the last set that a method asks for. */
export const segmentsOf = (method: Method | null | undefined): { kind: "drop" | "mini"; count: number } | null =>
  !method ? null : method.type === "drop" ? { kind: "drop", count: method.count || 1 } : ["rest_pause", "cluster", "myo"].includes(method.type) ? { kind: "mini", count: method.count || 3 } : null;

export function newRows(sets: number, method?: Method | null, warmups = 0): SetRow[] {
  const main = Math.min(MAX_SETS, Math.max(1, sets));
  const extra = segmentsOf(method);
  const first = Math.min(warmups, MAX_SETS - main);
  return [...many(first, "warmup"), ...many(main), ...(extra ? many(Math.min(extra.count, MAX_SETS - main - first), extra.kind) : [])];
}
/** One more row of a kind, in its place. */
export function addRow(rows: SetRow[], kind?: SetKind): SetRow[] {
  if (rows.length >= MAX_SETS) return rows;
  const warm = rows.filter((r) => r.kind === "warmup"), rest = rows.filter((r) => r.kind && r.kind !== "warmup");
  if (kind === "warmup") return [...warm, empty(kind), ...mainRows(rows), ...rest];
  return kind ? [...rows, empty(kind)] : [...warm, ...mainRows(rows), empty(), ...rest];
}
/** Takes away the last row of a kind. */
export function dropRow(rows: SetRow[], kind?: SetKind): SetRow[] {
  const at = rows.map((r) => (kind ? r.kind === kind || (kind !== "warmup" && r.kind === "mini") : isMain(r))).lastIndexOf(true);
  return at < 0 ? rows : rows.filter((_, i) => i !== at);
}

/** Each drop takes the same share off the weight before it, rounded to half a kilo or one pound. */
export function lighter(fromKg: number, times: number, percent: number, unit: WeightUnit) {
  const shown = liftNumber(fromKg, unit) * (1 - percent / 100) ** times;
  return Number(typedToKg(String(unit === "lb" ? Math.round(shown) : Math.round(shown * 2) / 2), unit));
}

export type SetFacts = { measure: Measure; loadPer?: LoadPer | null; perSide?: boolean; /** A warm-up or cool-down exercise: none of its sets is a working set. */ warmup?: boolean; /** An old record that never said what was counted; it stays so until the person chooses. */ unclassified?: boolean };
/** A row as it is sent to be recorded. */
export function savedSet(row: SetRow, facts: SetFacts) {
  const counted = row.reps.trim() || null;
  const kind = facts.warmup ? "warmup" : row.kind;
  const set: { weight_kg: string | null; measure: Measure | null; reps: string | null; amount?: string | null; kind?: SetKind; load_per?: LoadPer; per_side?: true } = { weight_kg: row.kg.trim() || null, measure: facts.unclassified ? null : facts.measure, reps: facts.measure === "reps" ? counted : null };
  if (facts.measure !== "reps") set.amount = counted;
  if (kind) set.kind = kind;
  if (facts.loadPer) set.load_per = facts.loadPer;
  if (facts.perSide) set.per_side = true;
  return set;
}
/** Numbers the database takes; anything else is said before it is sent. */
export function badNumber(row: SetRow, measure: Measure) {
  const kg = Number(row.kg), count = Number(row.reps);
  if (row.kg.trim() && !(kg >= 0 && kg <= 1000)) return true;
  if (!row.reps.trim()) return false;
  return measure === "reps" ? !(Number.isInteger(count) && count >= 0 && count <= 200) : !(count >= 0 && count <= 100000);
}

/** The same set as the screens read a recorded one. */
export const asLog = (set: ReturnType<typeof savedSet>) => ({ weight_kg: set.weight_kg === null ? null : Number(set.weight_kg), reps: set.reps === null ? null : Number(set.reps), amount: set.amount ? Number(set.amount) : null, measure: set.measure, kind: set.kind ?? null, load_per: set.load_per ?? null, per_side: set.per_side ?? null });
/** An exercise is counted the way it was last time. Old records did not say: then in reps. */
export function remembered(logs: { measure?: Measure | null; load_per?: LoadPer | null; per_side?: boolean | null; kind?: SetKind | null }[] | undefined): SetFacts {
  const last = logs?.find((l) => !l.kind) || logs?.[0];
  return { measure: last?.measure || "reps", ...(last?.load_per ? { loadPer: last.load_per } : {}), ...(last?.per_side ? { perSide: true } : {}) };
}
