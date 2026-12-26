import type { WorkoutLevel } from "@/lib/workouts";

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
