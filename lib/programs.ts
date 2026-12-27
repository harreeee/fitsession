import type { ProgramPlan } from "@/lib/workoutPlan";
import type { WorkoutLevel, WorkoutMode } from "@/lib/workouts";

/** What a program is for and how to train it. `name` is the code kept on its workouts. */
export type Program = {
  name: string;
  title: string;
  title_en: string | null;
  goal: string | null;
  goal_en: string | null;
  how_to: string | null;
  how_to_en: string | null;
  position: number;
  /** Missing until migration 20261229100000 has run. The first goal is the main one. */
  goals?: ProgramGoal[];
  level?: WorkoutLevel | null;
  days_per_week?: number | null;
  weeks?: number | null;
  place?: ProgramPlace | null;
  /** Handbook programs only. */
  details?: ProgramPlan | null;
  best_for?: string | null;
  best_for_en?: string | null;
};

export const PROGRAM_GOALS = ["muscle", "strength", "fat_loss", "glutes", "arms_shoulders", "core", "cardio", "general"] as const;
export type ProgramGoal = (typeof PROGRAM_GOALS)[number];
export type ProgramPlace = "gym" | "home";
/** What a coach looks for. `days` is how many days a week the client can train. */
export type ProgramFilter = { goal: ProgramGoal | ""; level: WorkoutLevel | ""; days: number; place: ProgramPlace | "" };
export const NO_FILTER: ProgramFilter = { goal: "", level: "", days: 0, place: "" };

/**
 * Programs for this filter, best first. A program whose level, days or place is not filled in
 * stays, after those that are known to fit. `exact` is false when nothing fits everything:
 * then these are the programs with the right goal only.
 */
export function recommendPrograms(programs: Program[], filter: ProgramFilter) {
  const goalAt = (p: Program) => (filter.goal ? (p.goals || []).indexOf(filter.goal) : 0);
  const withGoal = programs.filter((p) => goalAt(p) >= 0);
  const clashes = (p: Program) => Boolean((filter.level && p.level && p.level !== filter.level) || (filter.days && p.days_per_week && p.days_per_week > filter.days) || (filter.place && p.place && p.place !== filter.place));
  const unknown = (p: Program) => [filter.level && !p.level, filter.days && !p.days_per_week, filter.place && !p.place].filter(Boolean).length;
  const spare = (p: Program) => (filter.days && p.days_per_week ? Math.abs(filter.days - p.days_per_week) : 0);
  const fitting = withGoal.filter((p) => !clashes(p));
  const exact = fitting.length > 0;
  const programsShown = (exact ? fitting : filter.goal ? withGoal : []).sort((a, b) => unknown(a) - unknown(b) || goalAt(a) - goalAt(b) || spare(a) - spare(b) || a.position - b.position);
  return { exact, programs: programsShown };
}

/* ---- The program a client is on ---- */

export type ProgramDay = { id: string; title: string; title_en: string | null; mode: WorkoutMode; counts: boolean; done_at: string | null; skipped: boolean };
export type ClientProgram = {
  id: string;
  title: string;
  title_en: string | null;
  source: string | null;
  status: "active" | "paused";
  cycle: number;
  end_after: number | null;
  updated_at: string;
  assigned_at: string;
  assigned_by: string | null;
  total: number;
  done: number;
  skipped: number;
  /** Every main workout of this cycle is done or skipped; `next_id` then opens the next cycle. */
  full: boolean;
  next_id: string | null;
  days: ProgramDay[];
  completed: number;
  last: { at: string; title: string; title_en: string | null } | null;
};
export type TrainingOverview = { client_id: string; program: ClientProgram | null; standalone: number; last_at: string | null; last_title: string | null; last_title_en: string | null };
export type PastProgram = { id: string; title: string; title_en: string | null; status: "completed" | "archived"; assigned_at: string; ended_at: string; updated_at: string; cycle: number; completed: number };
export type ProgramEvent = { id: number; at: string; action: string; detail: string | null; title: string; title_en: string | null; by: string | null };

/** The cycle that the next workout, or a skip, belongs to. */
export const openCycle = (p: Pick<ClientProgram, "cycle" | "full">) => (p.full ? p.cycle + 1 : p.cycle);
export const nextDay = (p: ClientProgram) => p.days.find((d) => d.id === p.next_id) || null;

export type OverviewFilter = "all" | "active" | "paused" | "standalone" | "none" | "unlogged";
export function matchesOverview(row: TrainingOverview | undefined, filter: OverviewFilter) {
  if (filter === "all") return true;
  if (!row) return false;
  if (filter === "unlogged") return !row.last_at;
  if (filter === "standalone") return !row.program && row.standalone > 0;
  if (filter === "none") return !row.program && row.standalone === 0;
  return row.program?.status === filter;
}

/** Library workouts of a program in training order: main ones first as the source has them, extras last. */
export function inTrainingOrder<T extends { title: string; program_day?: number | null; program_extra?: boolean }>(templates: T[]) {
  return [...templates].sort((a, b) => Number(Boolean(a.program_extra)) - Number(Boolean(b.program_extra)) || (a.program_day ?? 999) - (b.program_day ?? 999) || a.title.localeCompare(b.title, "vi", { numeric: true }));
}
