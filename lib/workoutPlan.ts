// The full prescription kept with a workout row (the `plan` column), and how it is written out.
// Rows without a plan are shown from sets, reps and rest as before.
import type { Language, MessageKey } from "@/lib/i18n";

type Range = { min: number; max: number };
type T = (key: MessageKey, values?: Record<string, string | number>) => string;

export type PlanBlock = {
  block_name: string;
  block_type: "straight_set" | "superset" | "triset" | "circuit";
  order: number;
  optional: boolean;
  coach_note?: string;
  rounds_range?: Range;
  rounds_regression?: number;
  rounds_progression_max?: number;
  round_targets_by_week?: number[];
  rest_between_exercises_seconds_range?: Range;
  rest_after_round_seconds_range?: Range;
};

export type ItemPlan = {
  block: PlanBlock;
  order: number;
  coach_note?: string;
  substitution_candidates_en?: string[];
  method_options?: { method: string; details?: string; note?: string; mini_reps?: string; activation_sets?: number; activation_reps_range?: number[]; mini_sets?: number; mini_rest_seconds_range?: number[] }[];
  prescription: { quantity_unit: "reps" | "seconds"; quantity_range: Range; per_side: boolean; rir_range?: Range; rest_after_set_seconds_range?: Range; duration_targets_by_week_seconds?: number[] };
  /** The values the row started with. A value a coach changed is shown instead of the range. */
  start: { sets: number; reps: string; rest_seconds: number | null };
};

export type SessionPlan = { session_key: string; order: number; coach_notes?: string[]; assessment_checklist?: string[]; optional_session?: { excluded_client_types: string[] } };

type Track = { track_key: string; sessions_per_week: number; weeks?: string[][]; repeat_week?: string[]; selection_rule?: string; requires_coach_approval?: boolean };
export type Program = {
  id: string;
  program_key: string;
  sort_order: number;
  name_vi: string;
  name_en: string;
  description_vi: string | null;
  description_en: string | null;
  goal_vi: string | null;
  goal_en: string | null;
  phase: string | null;
  duration_weeks: number | null;
  details: { target_profile?: string; entry_criteria?: string; review_or_exit_criteria?: string; coach_notes?: string[]; general_notes?: string[]; schedule?: { tracks: Track[]; note?: string }; variants?: { track_key: string; method_policy: string }[] };
};

type Row = { sets: number; reps: string; rest_seconds: number | null; plan?: ItemPlan | null };

const range = (r: Range) => (r.min === r.max ? `${r.min}` : `${r.min}–${r.max}`);

/** 45s; 5–8 min for longer times that are whole minutes. */
export function seconds(r: Range, t: T) {
  if (r.min >= 120 && r.min % 60 === 0 && r.max % 60 === 0) return `${range({ min: r.min / 60, max: r.max / 60 })} ${t("plan.min")}`;
  return `${range(r)}s`;
}

export const isGroup = (block: PlanBlock) => block.block_type !== "straight_set";
export const isTimed = (row: Row) => row.plan?.prescription.quantity_unit === "seconds" && row.reps === row.plan.start.reps;

/** "2 × 10–15 · RIR 3–4 · rest 75s". In a group the rounds and rests are in the block line. */
export function prescription(row: Row, t: T) {
  const { plan } = row;
  if (!plan) return `${row.sets} × ${row.reps}${row.rest_seconds ? ` · ${t("workout.restShort", { seconds: row.rest_seconds })}` : ""}`;
  const rx = plan.prescription;
  const reps = row.reps !== plan.start.reps ? row.reps : (rx.quantity_unit === "seconds" ? seconds(rx.quantity_range, t) : range(rx.quantity_range)) + (rx.per_side ? t("plan.perSide") : "");
  const group = isGroup(plan.block);
  const rest = row.rest_seconds !== plan.start.rest_seconds
    ? row.rest_seconds ? t("workout.restShort", { seconds: row.rest_seconds }) : ""
    : !group && rx.rest_after_set_seconds_range ? t("plan.rest", { value: seconds(rx.rest_after_set_seconds_range, t) }) : "";
  return [group && row.sets === plan.start.sets ? reps : `${row.sets} × ${reps}`, rx.rir_range ? `RIR ${range(rx.rir_range)}` : "", rest].filter(Boolean).join(" · ");
}

/** "Superset · 2 rounds · 0–30s between exercises · 75s after each round" */
export function blockLine(block: PlanBlock, t: T) {
  if (!isGroup(block)) return "";
  return [
    t(`plan.${block.block_type}` as MessageKey),
    block.rounds_range ? t("plan.rounds", { value: range(block.rounds_range) }) : "",
    block.rest_between_exercises_seconds_range ? t("plan.restBetween", { value: seconds(block.rest_between_exercises_seconds_range, t) }) : "",
    block.rest_after_round_seconds_range ? t("plan.restRound", { value: seconds(block.rest_after_round_seconds_range, t) }) : "",
  ].filter(Boolean).join(" · ");
}

const byWeek = (values: number[], t: T, unit = "") => values.map((v, i) => `${t("plan.weekShort", { n: i + 1 })} ${v}${unit}`).join(" · ");

/** What the coach may do later. None of it happens on its own. */
export function blockTargets(block: PlanBlock, t: T) {
  return [
    block.round_targets_by_week ? t("plan.roundTargets", { value: byWeek(block.round_targets_by_week, t) }) : "",
    block.rounds_progression_max ? t("plan.roundsUpTo", { count: block.rounds_progression_max }) : "",
    block.rounds_regression ? t("plan.roundsDown", { count: block.rounds_regression }) : "",
  ].filter(Boolean);
}

export function rowNotes(plan: ItemPlan, t: T) {
  const weeks = plan.prescription.duration_targets_by_week_seconds;
  return [
    plan.coach_note || "",
    weeks ? t("plan.timeTargets", { value: byWeek(weeks, t, "s") }) : "",
    plan.substitution_candidates_en?.length ? t("plan.substitutes", { value: plan.substitution_candidates_en.join(", ") }) : "",
    ...(plan.method_options || []).map((m) => {
      const numbers = m.activation_reps_range
        ? `${m.activation_sets} × ${m.activation_reps_range.join("–")} + ${m.mini_sets} mini-sets, ${t("plan.rest", { value: `${m.mini_rest_seconds_range?.join("–")}s` })}`
        : "";
      return `${t("plan.methodOff", { name: m.method === "myo_rep" ? "Myo Rep" : "Drop set" })} ${[numbers, m.mini_reps, m.details, m.note].filter(Boolean).join(" ")}`;
    }),
  ].filter(Boolean);
}

/** Neighbouring rows of one block together; a row without a plan stands alone. */
export function toBlocks<R extends Row>(rows: R[]) {
  const blocks: { block: PlanBlock | null; rows: R[] }[] = [];
  for (const row of rows) {
    const block = row.plan?.block ?? null;
    const last = blocks[blocks.length - 1];
    if (last && (block ? last.block?.order === block.order : last.block === null)) last.rows.push(row);
    else blocks.push({ block, rows: [row] });
  }
  return blocks;
}

/** After another exercise is chosen: the notes about the earlier one go, its place and numbers stay. */
export function forOtherExercise(plan: ItemPlan | null | undefined): ItemPlan | null {
  return plan ? { ...plan, coach_note: undefined, method_options: undefined, substitution_candidates_en: undefined } : null;
}

export const inLanguage = (lang: Language, vi: string | null | undefined, en: string | null | undefined) => (lang === "en" ? en || vi : vi || en) || "";
