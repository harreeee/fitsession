import { supabase } from "@/lib/supabaseClient";
import { torontoInstant } from "@/lib/businessTime";

export type WeightUnit = "kg" | "lb";
export type WeightSource = "client" | "coach" | "inbody" | "integration";
export type WeightDirection = "lose" | "gain" | "maintain";

export type WeightEntry = {
  id: string;
  client_id: string;
  measured_at: string;
  weight_kg: number;
  entered_unit: WeightUnit;
  source: WeightSource;
  notes: string | null;
  recorded_by: string | null;
};

export type ActivityEntry = {
  id: string;
  client_id: string;
  activity_date: string;
  kind: "steps" | "cardio";
  steps: number | null;
  distance_km: number | null;
  duration_min: number | null;
  cardio_type: string | null;
  notes: string | null;
  source: "client" | "coach" | "integration";
  recorded_by: string | null;
};

export type ClientGoals = {
  client_id: string;
  weight_direction: WeightDirection | null;
  target_weight_kg: number | null;
  daily_steps: number | null;
  weekly_cardio_min: number | null;
  notes: string | null;
};

export const KG_PER_LB = 0.45359237;
const UNIT_KEY = "fxa-weight-unit";
const DAY = 86400000;

export function toKg(value: number, unit: WeightUnit) {
  return unit === "lb" ? value * KG_PER_LB : value;
}
export function fromKg(kg: number, unit: WeightUnit) {
  return unit === "lb" ? kg / KG_PER_LB : kg;
}
export function formatWeight(kg: number | null | undefined, unit: WeightUnit) {
  if (kg === null || kg === undefined || !Number.isFinite(Number(kg))) return "–";
  return `${fromKg(Number(kg), unit).toFixed(1)} ${unit}`;
}

export function readUnit(): WeightUnit {
  try {
    return window.localStorage.getItem(UNIT_KEY) === "lb" ? "lb" : "kg";
  } catch {
    return "kg";
  }
}
export function saveUnit(unit: WeightUnit) {
  try {
    window.localStorage.setItem(UNIT_KEY, unit);
  } catch {
    /* Storage blocked: the choice lasts for this visit. */
  }
}

export type Range = "7" | "30" | "90" | "all";

/** Entries inside the range, oldest first (for charts). */
export function inRange(entries: WeightEntry[], range: Range, now = Date.now()) {
  const since = range === "all" ? -Infinity : now - Number(range) * DAY;
  return entries.filter((e) => Date.parse(e.measured_at) >= since).sort((a, b) => Date.parse(a.measured_at) - Date.parse(b.measured_at));
}

/**
 * Average of the entries in the last `days`, or null when there are fewer than
 * `minEntries` (a single weigh-in is not an average).
 */
export function averageKg(entries: WeightEntry[], days: number, minEntries = 3, now = Date.now()) {
  const values = entries.filter((e) => Date.parse(e.measured_at) >= now - days * DAY).map((e) => Number(e.weight_kg));
  if (values.length < minEntries) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Latest and previous entries by measurement time. */
export function latestPair(entries: WeightEntry[]) {
  const sorted = [...entries].sort((a, b) => Date.parse(b.measured_at) - Date.parse(a.measured_at));
  return { latest: sorted[0] || null, previous: sorted[1] || null };
}

/**
 * How to colour a change: only "good"/"bad" when the client has a goal direction.
 * Without a goal, a change is shown neutrally.
 */
export function changeTone(deltaKg: number, direction: WeightDirection | null | undefined): "good" | "bad" | "neutral" {
  if (!direction || Math.abs(deltaKg) < 0.05) return "neutral";
  if (direction === "maintain") return Math.abs(deltaKg) <= 0.5 ? "good" : "neutral";
  if (direction === "lose") return deltaKg < 0 ? "good" : "bad";
  return deltaKg > 0 ? "good" : "bad";
}

/**
 * A new weigh-in that takes the client to the target weight their coach set, or null.
 * Counts only the newest entry, only when crossing the target, and only for a believable
 * step from the last one, so a typing slip such as 26 for 62 is not celebrated.
 */
export function reachedWeightGoal(
  before: Pick<WeightEntry, "measured_at" | "weight_kg">[],
  saved: { measured_at: string; weight_kg: number },
  goals: Pick<ClientGoals, "weight_direction" | "target_weight_kg"> | null,
) {
  const target = Number(goals?.target_weight_kg || 0);
  const direction = goals?.weight_direction;
  if (!target || (direction !== "lose" && direction !== "gain") || !before.length) return null;
  const sorted = [...before].sort((a, b) => Date.parse(a.measured_at) - Date.parse(b.measured_at));
  const previous = sorted[sorted.length - 1];
  const from = Number(previous.weight_kg);
  if (Date.parse(saved.measured_at) < Date.parse(previous.measured_at)) return null;
  if (Math.abs(saved.weight_kg - from) > from * 0.08) return null;
  const crossed = direction === "lose" ? from > target && saved.weight_kg <= target : from < target && saved.weight_kg >= target;
  if (!crossed) return null;
  // Measured from the heaviest entry when losing and the lightest when gaining.
  const sign = direction === "lose" ? 1 : -1;
  const first = sorted.reduce((a, b) => (sign * Number(b.weight_kg) > sign * Number(a.weight_kg) ? b : a));
  return { from, to: saved.weight_kg, changeKg: Math.abs(saved.weight_kg - Number(first.weight_kg)), since: first.measured_at };
}

/** Local calendar date (YYYY-MM-DD) in Toronto for a Date. */
export function torontoDay(date = new Date()) {
  return date.toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
}

export function lastNDays(n: number, today = torontoDay()) {
  const days: string[] = [];
  const base = new Date(`${today}T12:00:00Z`);
  for (let i = n - 1; i >= 0; i--) days.push(new Date(base.getTime() - i * DAY).toISOString().slice(0, 10));
  return days;
}

/** Steps per day (summing several entries on one day); days without entries stay null, not 0. */
const STEP_SOURCE_ORDER = ["client", "coach", "integration"];

/** One effective step total per day: the client's own total wins, then a coach entry, then a device. Never summed. */
export function effectiveSteps(entries: ActivityEntry[], day: string): ActivityEntry | null {
  const rows = entries.filter((e) => e.kind === "steps" && e.activity_date === day);
  rows.sort((a, b) => STEP_SOURCE_ORDER.indexOf(a.source) - STEP_SOURCE_ORDER.indexOf(b.source));
  return rows[0] ?? null;
}

export function stepsByDay(entries: ActivityEntry[], days: string[]) {
  return days.map((day) => {
    const row = effectiveSteps(entries, day);
    return { day, steps: row ? Number(row.steps || 0) : null, source: row?.source ?? null };
  });
}

export function cardioMinutes(entries: ActivityEntry[], days: string[]) {
  const set = new Set(days);
  return entries.filter((e) => e.kind === "cardio" && set.has(e.activity_date)).reduce((sum, e) => sum + Number(e.duration_min || 0), 0);
}

/** Average over days that have data only, so missing days are not counted as zero. */
export function averageLogged(values: (number | null)[]) {
  const logged = values.filter((v): v is number => v !== null);
  if (!logged.length) return null;
  return Math.round(logged.reduce((a, b) => a + b, 0) / logged.length);
}

/** Datetime-local input value (Toronto) for now. */
export function nowLocalInput() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const get = (type: string) => parts.find((p) => p.type === type)?.value || "00";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** Convert a Toronto datetime-local value (YYYY-MM-DDTHH:mm) to an ISO instant. */
export function torontoLocalToIso(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?/.test(value)) return null;
  const [day, time = "00:00"] = value.split("T");
  const [h, m] = time.split(":").map(Number);
  return torontoInstant(day, h * 60 + m);
}

export function isMissingProgressSchema(error: { message?: string; code?: string } | null | undefined) {
  if (!error) return false;
  return error.code === "42P01" || error.code === "PGRST205" || /body_weight|activity_entries|client_goals|schema cache/i.test(error.message || "");
}

export async function loadProgress(clientId: string) {
  const since = new Date(Date.now() - 400 * DAY).toISOString().slice(0, 10);
  return Promise.all([
    supabase.from("body_weight_entries").select("id, client_id, measured_at, weight_kg, entered_unit, source, notes, recorded_by").eq("client_id", clientId).order("measured_at", { ascending: false }).limit(1000),
    supabase.from("activity_entries").select("id, client_id, activity_date, kind, steps, distance_km, duration_min, cardio_type, notes, source, recorded_by").eq("client_id", clientId).gte("activity_date", since).order("activity_date", { ascending: false }).limit(2000),
    supabase.from("client_goals").select("client_id, weight_direction, target_weight_kg, daily_steps, weekly_cardio_min, notes").eq("client_id", clientId).maybeSingle(),
    supabase.from("body_measurements").select("id, measured_at, metric, value_cm, entered_unit, source, notes").eq("client_id", clientId).order("measured_at", { ascending: false }).limit(1000),
  ]);
}
