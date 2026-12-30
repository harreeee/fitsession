// Training in numbers: this week, this month, all time, and a review of one month.
// Everything is worked out from recorded sets, by Toronto days. Weeks start on Monday.
import { addDays, businessDate } from "@/lib/businessTime";
import { strengthHistory, type StrengthPoint } from "@/lib/strength";
import type { SetLog, WorkoutSession } from "@/lib/workouts";

type Session = Pick<WorkoutSession, "performed_at" | "workout_set_logs">;
export type Totals = { workouts: number; days: number; sets: number; reps: number; /** kg × reps of every set with both. */ lifted: number };
export type Weighed = { day: string; kg: number };

const HELD = /plank|carry|hold|treadmill|walk|bike|rope|climber/i;
/** Seconds are not repetitions. Older records do not say which they are, so holds and very long sets are left out. */
const counted = (set: SetLog) => set.kind !== "time" && !HELD.test(`${set.exercise_name_en || ""} ${set.exercise_name}`) && (set.reps ?? 0) > 0 && set.reps! <= 60;

export const monthOf = (day: string) => day.slice(0, 7);
export function moveMonth(month: string, by: number) {
  const at = new Date(`${month}-15T12:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() + by);
  return at.toISOString().slice(0, 7);
}
export const lastDay = (month: string) => addDays(`${moveMonth(month, 1)}-01`, -1);
export const monday = (day: string) => addDays(day, -((new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7));

export function totals(sessions: Session[], from = "0000-00-00", to = "9999-99-99"): Totals {
  const inside = sessions.filter((s) => { const day = businessDate(s.performed_at); return day >= from && day <= to; });
  const sets = inside.flatMap((s) => s.workout_set_logs || []).filter((set) => set.weight_kg !== null || set.reps !== null);
  const real = sets.filter(counted);
  return {
    workouts: inside.length,
    days: new Set(inside.map((s) => businessDate(s.performed_at))).size,
    sets: sets.length,
    reps: real.reduce((sum, set) => sum + set.reps!, 0),
    lifted: real.reduce((sum, set) => sum + Number(set.weight_kg || 0) * set.reps!, 0),
  };
}

export function overview(sessions: Session[], today: string) {
  const week = monday(today), month = monthOf(today);
  const weeks = Array.from({ length: 8 }, (_, i) => { const from = addDays(week, (i - 7) * 7); return { from, ...totals(sessions, from, addDays(from, 6)) }; });
  const trained = new Set(sessions.map((s) => monday(businessDate(s.performed_at))));
  // A week that has just begun does not break the row yet.
  let streak = 0;
  for (let at = trained.has(week) ? week : addDays(week, -7); trained.has(at); at = addDays(at, -7)) streak++;
  return { week: weeks[7], lastWeek: weeks[6], month: totals(sessions, `${month}-01`, today), lastMonth: totals(sessions, `${moveMonth(month, -1)}-01`, lastDay(moveMonth(month, -1))), all: totals(sessions), weeks, streak };
}

export type Change = { name: string; name_en: string | null; from: StrengthPoint; to: StrengthPoint; record: boolean };
const order = (a: StrengthPoint, b: StrengthPoint) => (a.kg ?? 0) - (b.kg ?? 0) || a.reps - b.reps;

export function monthReview(sessions: Session[], month: string, today: string, weights: Weighed[] = []) {
  const start = `${month}-01`, end = lastDay(month), before = moveMonth(month, -1);
  const running = month === monthOf(today);
  // A month that is still running is compared with the same days of the month before.
  const upTo = running && addDays(`${before}-01`, Number(today.slice(8)) - 1) < lastDay(before) ? addDays(`${before}-01`, Number(today.slice(8)) - 1) : lastDay(before);
  const compared: Change[] = [];
  for (const h of strengthHistory(sessions)) {
    const earlier = h.points.filter((p) => businessDate(p.at) < start);
    const now = h.points.filter((p) => { const day = businessDate(p.at); return day >= start && day <= end; });
    // Against the last time before this month; for a new exercise, against its first time this month.
    const from = earlier[earlier.length - 1] || now[0];
    const rest = earlier.length ? now : now.slice(1);
    if (!from || !rest.length || HELD.test(`${h.name_en || ""} ${h.name}`)) continue;
    const to = rest.reduce((a, b) => (order(b, a) > 0 ? b : a));
    compared.push({ name: h.name, name_en: h.name_en, from, to, record: earlier.length > 0 && earlier.every((p) => order(to, p) > 0) });
  }
  const gain = (c: Change) => (c.from.kg && c.to.kg ? c.to.kg / c.from.kg - 1 : 0);
  const up = compared.filter((c) => order(c.to, c.from) > 0).sort((a, b) => gain(b) - gain(a) || b.to.reps - b.from.reps - (a.to.reps - a.from.reps));
  const inMonth = weights.filter((w) => w.day >= start && w.day <= end).sort((a, b) => a.day.localeCompare(b.day));
  const old = weights.filter((w) => w.day < start).sort((a, b) => b.day.localeCompare(a.day))[0];
  const first = old || inMonth[0], last = inMonth[inMonth.length - 1];
  return {
    running, now: totals(sessions, start, end), before: totals(sessions, `${before}-01`, upTo),
    compared: compared.length, up, same: compared.filter((c) => order(c.to, c.from) === 0).length, down: compared.filter((c) => order(c.to, c.from) < 0).length,
    records: up.filter((c) => c.record).length,
    weight: last ? { kg: last.kg, change: first && first !== last ? last.kg - first.kg : null } : null,
  };
}

/** The month to look back on: the one that is ending (its last three days), or has just ended (the next five). */
export function reviewMonth(today: string) {
  const month = monthOf(today);
  if (Number(today.slice(8)) <= 5) return moveMonth(month, -1);
  return today >= addDays(lastDay(month), -2) ? month : null;
}
