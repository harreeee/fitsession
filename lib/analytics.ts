// The one place where training is turned into numbers. Every screen reads from here.
//
// Workout      a saved session with at least one completed set or block result.
// Working set  a completed set of an exercise. Warm-ups are not; a drop or a short set after it is a segment, counted apart.
// Volume       kg × completed reps, drops included once. Twice the weight when it was given for each hand or side,
//              twice the reps when they were done on each side. Without a stated convention the recorded weight is used as it is.
//              Seconds, metres, rounds, warm-ups and sets without a weight are not in it; a missing weight is unknown, not zero.
// Record       more weight at the same reps, or more reps at the same weight, than anything before the period,
//              in the same variant of the exercise. A first time or a tie is not a record.
// Days are Toronto days, weeks run Monday to Sunday, months are calendar months.
import { addDays, businessDate } from "@/lib/businessTime";
import type { SavedSet, SetLog, WorkoutSession } from "@/lib/workouts";

export type BlockResult = { name: string; protocol: string; measure: "rounds" | "seconds" | "reps"; amount: number; extra_reps?: number };
export type Trained = Pick<WorkoutSession, "performed_at" | "workout_set_logs"> & { id?: string; duration_seconds?: number | null; results?: BlockResult[] | null };
export type Weighed = { day: string; kg: number };

/* ---- One recorded set ---- */

export type Result = {
  exercise: string; name: string; name_en: string | null;
  kind: SetLog["kind"]; /** Unknown: an old record that may be seconds. */ measure: "reps" | "seconds" | "meters" | "rounds" | "unknown";
  kg: number | null; count: number; each: boolean; perSide: boolean;
  /** Only sets of one variant are ever compared. */ variant: string;
};
const HELD = /plank|hold|carry|treadmill|walk|bike|rope|climber|giữ tĩnh/i;
/** A completed set, or null when nothing was counted. */
export function readSet(log: SetLog): Result | null {
  const count = Number((log.measure && log.measure !== "reps" ? log.amount : log.reps) ?? 0);
  if (!(count > 0)) return null;
  // Before measures were recorded, seconds were typed as reps. Nothing says which: such a set is unknown, not guessed.
  const measure = log.measure || (count > 60 || HELD.test(`${log.exercise_name_en || ""} ${log.exercise_name}`) ? "unknown" : "reps");
  const kg = log.weight_kg === null || log.weight_kg === undefined ? null : Number(log.weight_kg);
  const exercise = log.exercise_name;
  return {
    exercise, name: log.exercise_name, name_en: log.exercise_name_en, kind: log.kind ?? null, measure, kg, count, each: log.load_per === "each", perSide: Boolean(log.per_side),
    variant: [exercise, measure, log.load_per || "", log.per_side ? "side" : ""].join("|"),
  };
}
const resultsOf = (session: Trained) => (session.workout_set_logs || []).map(readSet).filter((r): r is Result => r !== null);
const isWorking = (r: Result) => !r.kind;
export const volumeOf = (r: Result) => (r.measure === "reps" && r.kind !== "warmup" && r.kg ? r.kg * (r.each ? 2 : 1) * r.count * (r.perSide ? 2 : 1) : 0);

/* ---- Periods ---- */

export type PeriodKind = "week" | "month";
export type Period = { kind: PeriodKind; from: string; to: string };
export const monthOf = (day: string) => day.slice(0, 7);
export function moveMonth(month: string, by: number) {
  const at = new Date(`${month}-15T12:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
}
export const lastDay = (month: string) => addDays(`${moveMonth(month, 1)}-01`, -1);
export const monday = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));
const dayCount = (from: string, to: string) => Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;

export function periodAt(kind: PeriodKind, day: string): Period {
  if (kind === "week") { const from = monday(day); return { kind, from, to: addDays(from, 6) }; }
  return { kind, from: `${monthOf(day)}-01`, to: lastDay(monthOf(day)) };
}
export const movePeriod = (p: Period, by: number): Period => (p.kind === "week" ? periodAt("week", addDays(p.from, 7 * by)) : periodAt("month", `${moveMonth(monthOf(p.from), by)}-01`));
/** What a period is compared with: the one before, cut to the same number of days while this one is still running. */
export function comparison(p: Period, today: string) {
  const before = movePeriod(p, -1);
  const running = today >= p.from && today < p.to;
  const until = running ? today : p.to;
  const days = dayCount(p.from, until);
  const cut = running ? addDays(before.from, days - 1) : before.to;
  const to = cut < before.to ? cut : before.to;
  return { running, until, days, before: { ...before, to }, beforeDays: dayCount(before.from, to) };
}

/** Saved sessions that hold a result, once each. */
export function finished<S extends Trained>(sessions: S[]) {
  const seen = new Set<string>();
  return sessions.filter((s) => {
    if (s.id) { if (seen.has(s.id)) return false; seen.add(s.id); }
    return resultsOf(s).length > 0 || Boolean(s.results?.length);
  });
}
export const within = <S extends Trained>(sessions: S[], from: string, to: string) => sessions.filter((s) => { const day = businessDate(s.performed_at); return day >= from && day <= to; });

/* ---- Totals ---- */

export type Totals = { workouts: number; days: number; sets: number; segments: number; reps: number; volume: number; /** Working sets of reps without a weight. */ unweighted: number; /** Old sets that may be seconds. */ unknown: number; seconds: number; timed: number };
export function totals(sessions: Trained[]): Totals {
  const done = finished(sessions);
  const all = done.flatMap(resultsOf);
  const working = all.filter(isWorking);
  const timed = done.filter((s) => s.duration_seconds);
  return {
    workouts: done.length, days: new Set(done.map((s) => businessDate(s.performed_at))).size,
    sets: working.length, segments: all.filter((r) => r.kind === "drop" || r.kind === "mini").length,
    reps: all.filter((r) => r.measure === "reps" && r.kind !== "warmup").reduce((sum, r) => sum + r.count * (r.perSide ? 2 : 1), 0),
    volume: all.reduce((sum, r) => sum + volumeOf(r), 0),
    unweighted: working.filter((r) => r.measure === "reps" && r.kg === null).length, unknown: working.filter((r) => r.measure === "unknown").length,
    seconds: timed.reduce((sum, s) => sum + s.duration_seconds!, 0), timed: timed.length,
  };
}
/** Percent only when there is something to divide by; otherwise the difference. */
export function change(now: number, before: number) {
  return { diff: now - before, percent: before > 0 ? ((now - before) / before) * 100 : null };
}

/* ---- Records and performance ---- */

const near = (a: number, b: number) => Math.abs(a - b) < 0.06; // 45 lb is stored as 20.41 kg
type Best = { kg: number; reps: number; at: string };
type Named = { variant: string; name: string; name_en: string | null };
/** Completed working sets with reps and a weight, by variant. */
function lifts(sessions: Trained[]) {
  const map = new Map<string, Named & { sets: Best[] }>();
  for (const s of sessions) for (const r of resultsOf(s)) {
    if (!isWorking(r) || r.measure !== "reps" || r.kg === null) continue;
    const entry = map.get(r.variant) || { variant: r.variant, name: r.name, name_en: r.name_en, sets: [] };
    entry.sets.push({ kg: r.kg, reps: r.count, at: s.performed_at });
    map.set(r.variant, entry);
  }
  return map;
}
/** The earlier set this one beats, or null. Something earlier at least as good in both weight and reps rules it out. */
export function beats(set: { kg: number; reps: number }, earlier: Best[]): Best | null {
  if (earlier.some((e) => (e.kg > set.kg || near(e.kg, set.kg)) && e.reps >= set.reps)) return null;
  const same = earlier.filter((e) => (e.reps === set.reps && e.kg < set.kg) || (near(e.kg, set.kg) && e.reps < set.reps));
  return same.length ? same.reduce((a, b) => (b.kg - a.kg || b.reps - a.reps) > 0 ? b : a) : null;
}
/** The biggest verified record among these sets, by the same rule as the progress screens. */
export function personalBest(sets: SavedSet[], earlier: SavedSet[]) {
  const read = (rows: SavedSet[]) => rows.map((row) => ({ row, r: readSet(row as SetLog) })).flatMap(({ row, r }) => (r && !r.kind && r.measure === "reps" && r.kg !== null ? [{ row, variant: r.variant, kg: r.kg, reps: r.count, at: "" }] : []));
  const old = read(earlier);
  let best: { set: SavedSet; gain: number } | null = null;
  for (const set of read(sets)) {
    const beaten = beats(set, old.filter((o) => o.variant === set.variant));
    const gain = beaten ? (set.kg / (beaten.kg || 1)) * (set.reps / beaten.reps) : 0;
    if (beaten && (!best || gain > best.gain)) best = { set: set.row, gain };
  }
  return best?.set ?? null;
}
export type LiftRecord = Named & { from: Best; to: Best };
/** One record at most for an exercise in a period: its heaviest. */
export function records(sessions: Trained[], from: string, to: string): LiftRecord[] {
  const earlier = lifts(sessions.filter((s) => businessDate(s.performed_at) < from));
  const found = new Map<string, LiftRecord>();
  const inside = [...within(sessions, from, to)].sort((a, b) => a.performed_at.localeCompare(b.performed_at));
  for (const [variant, { sets, name, name_en }] of lifts(inside)) {
    const history = earlier.get(variant)?.sets;
    if (!history) continue;
    for (const set of sets) {
      const beaten = beats(set, history);
      const now = found.get(name);
      if (beaten && (!now || set.kg > now.to.kg || (near(set.kg, now.to.kg) && set.reps > now.to.reps))) found.set(name, { variant, name, name_en, from: beaten, to: set });
    }
  }
  return [...found.values()].sort((a, b) => b.to.kg / (b.from.kg || 1) - a.to.kg / (a.from.kg || 1));
}

export type Standing = "improved" | "maintained" | "decreased" | "mixed" | "insufficient";
export type Performance = Named & { standing: Standing; from: Best | null; to: Best };
const top = (sets: Best[]) => sets.reduce((a, b) => (b.kg > a.kg || (near(b.kg, a.kg) && b.reps > a.reps) ? b : a));
/** Best results matched by equal reps or equal weight. Nothing to match means too little data, never a decrease. */
export function performance(now: Trained[], before: Trained[]): Performance[] {
  const old = lifts(before);
  return [...lifts(now).values()].map(({ sets, ...named }) => {
    const to = top(sets), earlier = old.get(named.variant)?.sets;
    if (!earlier) return { ...named, standing: "insufficient" as const, from: null, to };
    const from = top(earlier), signs: number[] = [];
    for (const reps of new Set(sets.map((s) => s.reps))) {
      const then = earlier.filter((s) => s.reps === reps);
      if (then.length) { const a = Math.max(...sets.filter((s) => s.reps === reps).map((s) => s.kg)), b = Math.max(...then.map((s) => s.kg)); signs.push(near(a, b) ? 0 : Math.sign(a - b)); }
    }
    for (const kg of new Set(sets.map((s) => s.kg))) {
      const then = earlier.filter((s) => near(s.kg, kg));
      if (then.length) signs.push(Math.sign(Math.max(...sets.filter((s) => near(s.kg, kg)).map((s) => s.reps)) - Math.max(...then.map((s) => s.reps))));
    }
    // No equal reps or weight: it still counts when the best set is ahead, or behind, in both.
    if (!signs.length && to.kg > from.kg && to.reps >= from.reps) signs.push(1);
    if (!signs.length && to.kg < from.kg && to.reps <= from.reps) signs.push(-1);
    const up = signs.includes(1), down = signs.includes(-1);
    return { ...named, from, to, standing: !signs.length ? "insufficient" as const : up && down ? "mixed" as const : up ? "improved" as const : down ? "decreased" as const : "maintained" as const };
  });
}

/* ---- Timed blocks: only the same protocol is compared ---- */

export type BlockProgress = { name: string; protocol: string; measure: BlockResult["measure"]; now: BlockResult & { at: string }; before: (BlockResult & { at: string }) | null; better: boolean | null };
const score = (r: BlockResult) => (r.measure === "seconds" ? -r.amount : r.amount * 1000 + (r.extra_reps || 0));
export function blockProgress(sessions: Trained[], from: string, to: string): BlockProgress[] {
  const all = [...sessions].sort((a, b) => a.performed_at.localeCompare(b.performed_at)).flatMap((s) => (s.results || []).map((r) => ({ ...r, at: s.performed_at })));
  const best = (list: typeof all) => list.reduce((a, b) => (score(b) > score(a) ? b : a));
  return [...new Set(all.map((r) => r.protocol))].flatMap((protocol) => {
    const same = all.filter((r) => r.protocol === protocol), day = (r: { at: string }) => businessDate(r.at);
    const inside = same.filter((r) => day(r) >= from && day(r) <= to), earlier = same.filter((r) => day(r) < from);
    if (!inside.length) return [];
    const now = best(inside), before = earlier.length ? best(earlier) : null;
    return [{ name: now.name, protocol, measure: now.measure, now, before, better: before ? (score(now) === score(before) ? null : score(now) > score(before)) : null }];
  });
}

/* ---- A whole period ---- */

export function review(sessions: Trained[], period: Period, today: string) {
  const cmp = comparison(period, today);
  const now = within(sessions, period.from, cmp.until), before = within(sessions, cmp.before.from, cmp.before.to);
  const compared = performance(now, before);
  const of = (standing: Standing) => compared.filter((p) => p.standing === standing);
  return { ...cmp, period, now: totals(now), then: totals(before), records: records(sessions, period.from, cmp.until), performance: compared, count: { improved: of("improved").length, maintained: of("maintained").length, decreased: of("decreased").length, mixed: of("mixed").length, insufficient: of("insufficient").length }, blocks: blockProgress(sessions, period.from, cmp.until) };
}
/** This period and the seven before it. */
export const trend = (sessions: Trained[], period: Period, count = 8) => Array.from({ length: count }, (_, i) => { const p = movePeriod(period, i - count + 1); return { ...p, ...totals(within(sessions, p.from, p.to)) }; });

/** Body change inside a period: its first and latest measurements, with their days. */
export function bodyChange(rows: Weighed[], from: string, to: string) {
  const inside = rows.filter((r) => r.day >= from && r.day <= to).sort((a, b) => a.day.localeCompare(b.day));
  const last = inside[inside.length - 1];
  return last ? { first: inside[0], last, change: inside.length > 1 && inside[0].day !== last.day ? last.kg - inside[0].kg : null } : null;
}

/** The month to look back on: the one that is ending (its last three days), or has just ended (the next five). */
export function reviewMonth(today: string) {
  const month = monthOf(today);
  if (Number(today.slice(8)) <= 5) return moveMonth(month, -1);
  return today >= addDays(lastDay(month), -2) ? month : null;
}

/* ---- One exercise over time ---- */

export type StrengthPoint = { at: string; kg: number | null; reps: number };
export type ExerciseHistory = { key: string; name: string; name_en: string | null; measure: Result["measure"]; each: boolean; perSide: boolean; /** Oldest first. */ points: StrengthPoint[]; best: StrengthPoint; byWeight: boolean };
const better = (a: StrengthPoint, b: StrengthPoint) => (a.kg ?? 0) - (b.kg ?? 0) || a.reps - b.reps;
/**
 * The best working set of each exercise per workout, one line per variant. It is measured by weight as soon as one of its
 * sets has a weight; sets without one are then left out, not read as 0 kg.
 */
export function strengthHistory(sessions: Trained[]): ExerciseHistory[] {
  const found = new Map<string, { first: Result; points: Map<string, StrengthPoint[]> }>();
  for (const s of sessions) for (const r of resultsOf(s)) {
    if (!isWorking(r)) continue;
    const entry = found.get(r.variant) || { first: r, points: new Map<string, StrengthPoint[]>() };
    entry.points.set(s.performed_at, [...(entry.points.get(s.performed_at) || []), { at: s.performed_at, kg: r.kg && r.kg > 0 ? r.kg : null, reps: r.count }]);
    found.set(r.variant, entry);
  }
  return [...found.entries()].map(([key, { first, points }]) => {
    const byWeight = [...points.values()].flat().some((p) => p.kg !== null);
    const ordered = [...points.values()].map((sets) => sets.filter((s) => !byWeight || s.kg !== null)).filter((sets) => sets.length)
      .map((sets) => sets.reduce((a, b) => (better(b, a) > 0 ? b : a))).sort((a, b) => a.at.localeCompare(b.at));
    return { key, name: first.name, name_en: first.name_en, measure: first.measure, each: first.each, perSide: first.perSide, points: ordered, best: ordered.reduce((a, b) => (better(b, a) > 0 ? b : a)), byWeight };
  }).sort((a, b) => b.points[b.points.length - 1].at.localeCompare(a.points[a.points.length - 1].at));
}
