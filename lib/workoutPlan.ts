// The full prescription kept with a workout row (the `plan` column), and how it is written out.
// Rows without a plan are shown from sets, reps and rest as before.
import type { MessageKey } from "@/lib/i18n";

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
  /** Extra work after the main exercises: tick up to this many of its rows, or none. */
  choose?: number;
};
type TwoLanguages = { vi: string; en: string };

export type ItemPlan = {
  block: PlanBlock;
  order: number;
  coach_note?: string;
  substitution_candidates_en?: string[];
  /** The name the program uses, when the library calls the exercise something else. */
  source_name?: string;
  /** How to do the exercise, and how to train it here. Both are for whoever trains. */
  how?: TwoLanguages;
  guide?: TwoLanguages;
  /** The program's own video, for a library exercise without one. */
  source_video?: string;
  method_options?: { method: string; details?: string; note?: string; mini_reps?: string; activation_sets?: number; activation_reps_range?: number[]; mini_sets?: number; mini_rest_seconds_range?: number[] }[];
  prescription: { quantity_unit: "reps" | "seconds"; quantity_range: Range; per_side: boolean; rir_range?: Range; rest_after_set_seconds_range?: Range; duration_targets_by_week_seconds?: number[];
    /** The notation of the source, such as 6-8-10-12-10-8-6 or 6RM, and the reps of each set to record. */
    text?: string; reps_by_set?: number[]; rpe?: number };
  /** The values the row started with. A value a coach changed is shown instead of the range. */
  start: { sets: number; reps: string; rest_seconds: number | null };
};

export type SessionPlan = { session_key: string; order: number; coach_notes?: string[]; assessment_checklist?: string[]; optional_session?: { excluded_client_types: string[] } };

/** Schedule, tracks and criteria of a program, as the handbook gives them. */
export type ProgramPlan = {
  phase?: string;
  entry_criteria?: string;
  review_or_exit_criteria?: string;
  coach_notes?: string[];
  general_notes?: string[];
  schedule?: { tracks: { track_key: string; sessions_per_week: number; weeks?: string[][]; repeat_week?: string[]; selection_rule?: string; requires_coach_approval?: boolean }[]; note?: string };
  variants?: { track_key: string; method_policy: string }[];
};

export const trackName = (key: string) => (key === "gm-plus" ? "GM+" : key.toUpperCase());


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
  const reps = row.reps !== plan.start.reps ? row.reps : rx.text || (rx.quantity_unit === "seconds" ? seconds(rx.quantity_range, t) : range(rx.quantity_range)) + (rx.per_side ? t("plan.perSide") : "");
  const group = isGroup(plan.block);
  const rest = row.rest_seconds !== plan.start.rest_seconds
    ? row.rest_seconds ? t("workout.restShort", { seconds: row.rest_seconds }) : ""
    : !group && rx.rest_after_set_seconds_range ? t("plan.rest", { value: seconds(rx.rest_after_set_seconds_range, t) }) : "";
  return [group && plan.block.rounds_range && row.sets === plan.start.sets ? reps : `${row.sets} × ${reps}`, rx.rir_range ? `RIR ${range(rx.rir_range)}` : "", rx.rpe ? `RPE ${rx.rpe}` : "", rest].filter(Boolean).join(" · ");
}

const unchanged = (row: Row) => Boolean(row.plan && row.sets === row.plan.start.sets && row.reps === row.plan.start.reps);
/** The reps of every set when they differ, as in a Pyramid: one line to fill in for each. */
export const repsBySet = (row: Row) => (unchanged(row) && row.plan?.prescription.reps_by_set) || null;
export const setCount = (row: Row) => repsBySet(row)?.length || row.sets;

type Named = { exercise_name: string; exercise_name_en: string | null; plan?: ItemPlan | null };
/** The program's name for the exercise first, and the library's below it when that is another one. */
export function rowNames(row: Named, lang: "vi" | "en") {
  const library = lang === "en" ? row.exercise_name_en || row.exercise_name : row.exercise_name;
  const source = row.plan?.source_name;
  return { title: source || library, library: source && source.toLowerCase() !== library.toLowerCase() ? library : "" };
}

/** The rows of a block of which some are chosen, one entry per block. */
export type Choice<R> = { block: PlanBlock; rows: R[]; count: number; /** Ticked together, as a superset. */ whole: boolean };
export function choices<R extends Row>(rows: R[]): Choice<R>[] {
  return toBlocks(rows.filter((row) => row.plan?.block.choose)).map(({ block, rows: list }) => ({ block: block!, rows: list, count: block!.choose!, whole: isGroup(block!) && list.length === block!.choose }));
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

export type Place = { tag: string; first: boolean; last: boolean; tags: string[]; kind: PlanBlock["block_type"] };
/** Exercises done back to back get A1, A2; the next group B1, B2. Null for one that stands alone. */
export function places(groups: ({ id: string | number; kind: PlanBlock["block_type"] } | null | undefined)[]): (Place | null)[] {
  const result: (Place | null)[] = groups.map(() => null);
  let letter = 0;
  for (let i = 0; i < groups.length; ) {
    let end = i + 1;
    while (groups[i] && end < groups.length && groups[end]?.id === groups[i]!.id) end++;
    if (end - i > 1) {
      const name = String.fromCharCode(65 + letter++);
      const tags = Array.from({ length: end - i }, (_, n) => `${name}${n + 1}`);
      tags.forEach((tag, n) => { result[i + n] = { tag, tags, first: n === 0, last: i + n === end - 1, kind: groups[i]!.kind }; });
    }
    i = end;
  }
  return result;
}
export const groupOf = (row: { plan?: ItemPlan | null }) => (row.plan && isGroup(row.plan.block) ? { id: row.plan.block.order, kind: row.plan.block.block_type } : null);

/** After another exercise is chosen: the notes about the earlier one go, its place and numbers stay. */
export function forOtherExercise(plan: ItemPlan | null | undefined): ItemPlan | null {
  return plan ? { ...plan, coach_note: undefined, method_options: undefined, substitution_candidates_en: undefined, source_name: undefined, how: undefined, source_video: undefined } : null;
}

