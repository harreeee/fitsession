// The full prescription kept with a workout row (the `plan` column), and how it is written out.
// Rows without a plan are shown from sets, reps and rest as before.
import type { MessageKey } from "@/lib/i18n";
import type { Measure, SetFacts } from "@/lib/setRows";

type Range = { min: number; max: number };
type T = (key: MessageKey, values?: Record<string, string | number>) => string;

export const TIMED_BLOCKS = ["emom", "amrap", "tabata", "interval", "for_time"] as const;
export const GROUP_BLOCKS = ["superset", "triset", "giant_set", "circuit"] as const;
export type BlockType = "straight_set" | (typeof GROUP_BLOCKS)[number] | (typeof TIMED_BLOCKS)[number];
export const BLOCK_ROLES = ["warmup", "main", "gpp", "functional", "cooldown"] as const;
export type BlockRole = (typeof BLOCK_ROLES)[number];
export type BlockTimer = { rounds?: number; work_seconds?: number; rest_seconds?: number; /** AMRAP length or For Time limit. */ total_seconds?: number };

export const METHODS = ["drop", "pyramid", "reverse_pyramid", "rest_pause", "cluster", "myo", "top_backoff"] as const;
/** How the sets of one exercise are done. `count` are the drops or short sets after the last set. */
export type Method = { type: (typeof METHODS)[number]; count?: number; percent?: number; reps?: number; rest_seconds?: number };

export type PlanBlock = {
  block_name: string;
  block_type: BlockType;
  /** What the block is for. Warm-ups and cool-downs are not working sets. */
  role?: BlockRole;
  /** The clock of a timed block. */
  timer?: BlockTimer;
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
  /** Made in the builder: its prescription follows the boxes of the form. */
  built?: boolean;
  method?: Method;
  warmup_sets?: number;
  /** Seconds down, pause, up, pause: "3-1-1-0". */
  tempo?: string;
  pause_seconds?: number;
  method_options?: { method: string; details?: string; note?: string; mini_reps?: string; activation_sets?: number; activation_reps_range?: number[]; mini_sets?: number; mini_rest_seconds_range?: number[] }[];
  prescription: { quantity_unit: Measure; load_kg?: number; quantity_range: Range; per_side: boolean; rir_range?: Range; rest_after_set_seconds_range?: Range; duration_targets_by_week_seconds?: number[];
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

export const isGroup = (block: PlanBlock) => (GROUP_BLOCKS as readonly string[]).includes(block.block_type);
/** EMOM, AMRAP and the like: the block has one result, its exercises have no sets to fill in. */
export const isTimedBlock = (block: PlanBlock | null | undefined) => Boolean(block && (TIMED_BLOCKS as readonly string[]).includes(block.block_type));
/** What is counted in the row. A changed number does not change what it counts. */
export const measureOf = (row: { plan?: ItemPlan | null }): Measure => row.plan?.prescription.quantity_unit || "reps";
export const isSupport = (row: { plan?: ItemPlan | null }) => ["warmup", "cooldown"].includes(row.plan?.block.role || "");

/** How a row is counted, before anyone changes it. */
export const factsOf = (row: { plan?: ItemPlan | null }): SetFacts => ({ measure: measureOf(row), ...(row.plan?.prescription.per_side ? { perSide: true } : {}), ...(isSupport(row) ? { warmup: true } : {}) });
/** The rest after a set; none between exercises of a group. */
export function restOf(row: Row, inGroup: boolean, lastInGroup: boolean): number | null | false {
  if (inGroup && !lastInGroup) return row.plan?.block.rest_between_exercises_seconds_range?.min || false;
  return row.rest_seconds || row.plan?.prescription.rest_after_set_seconds_range?.min || row.plan?.block.rest_after_round_seconds_range?.min || null;
}

/** The method of a row; for imported programs it is read from their own words, such as "three consecutive drops … by 5%". */
export function methodOf(plan: ItemPlan | null | undefined): Method | null {
  if (plan?.method) return plan.method;
  const found = /(one|two|three|four|five|\d)\s+(?:consecutive\s+)?drops?\b[^.]*?(\d+)\s*%/i.exec(plan?.guide?.en || "");
  if (!found) return null;
  const word = ["one", "two", "three", "four", "five"].indexOf(found[1].toLowerCase()) + 1;
  return { type: "drop", count: word || Number(found[1]), percent: Number(found[2]) };
}
/** "Drop set: 3 × −5% · tempo 3-1-1-0", for methods and details the builder added. */
export function methodLine(plan: ItemPlan | null | undefined, t: T) {
  const m = plan?.method;
  return [
    m ? t(`method.${m.type}` as MessageKey) + (m.type === "drop" ? `: ${m.count || 1} × −${m.percent || 20}%` : m.type === "top_backoff" ? `: −${m.percent || 10}%` : ["rest_pause", "cluster", "myo"].includes(m.type) ? `: ${m.count || 3} × ${m.reps || "?"} · ${t("plan.rest", { value: `${m.rest_seconds || 15}s` })}` : "") : "",
    plan?.warmup_sets ? t("method.warmups", { count: plan.warmup_sets }) : "",
    plan?.tempo ? `Tempo ${plan.tempo}` : "",
    plan?.pause_seconds ? t("method.pause", { count: plan.pause_seconds }) : "",
  ].filter(Boolean).join(" · ");
}
/** "AMRAP · 10 min", "Tabata · 8 × 20s/10s" */
export function timerLine(block: PlanBlock, t: T) {
  const c = block.timer || {};
  const name = t(`plan.${block.block_type}` as MessageKey);
  const total = c.total_seconds ? (c.total_seconds % 60 ? `${c.total_seconds}s` : `${c.total_seconds / 60} ${t("plan.min")}`) : "";
  if (block.block_type === "amrap") return [name, total].filter(Boolean).join(" · ");
  if (block.block_type === "for_time") return [name, c.rounds ? t("plan.rounds", { value: c.rounds }) : "", total ? t("plan.cap", { value: total }) : ""].filter(Boolean).join(" · ");
  return [name, `${c.rounds || "?"} × ${c.work_seconds || 60}s${c.rest_seconds ? ` / ${c.rest_seconds}s` : ""}`].join(" · ");
}
/** Two results are comparable only when this is the same: the same clock, exercises and targets. */
export const protocolOf = (block: PlanBlock, rows: { exercise_id: string | null; reps: string; target_kg?: number | null }[]) =>
  [block.block_type, block.timer?.rounds || 0, block.timer?.work_seconds || 0, block.timer?.rest_seconds || 0, block.timer?.total_seconds || 0, ...rows.map((r) => `${r.exercise_id}x${r.reps}${r.target_kg ? `@${r.target_kg}` : ""}`)].join(":");
export const resultMeasure = (block: PlanBlock) => (block.block_type === "for_time" ? "seconds" as const : "rounds" as const);

/** "2 × 10–15 · RIR 3–4 · rest 75s". In a group the rounds and rests are in the block line. */
export function prescription(row: Row, t: T) {
  const { plan } = row;
  if (!plan) return `${row.sets} × ${row.reps}${row.rest_seconds ? ` · ${t("workout.restShort", { seconds: row.rest_seconds })}` : ""}`;
  const rx = plan.prescription;
  const changed = row.reps !== plan.start.reps;
  const unit = rx.quantity_unit === "seconds" ? "s" : rx.quantity_unit === "meters" ? " m" : "";
  const reps = changed ? `${row.reps}${/^\d+$/.test(row.reps) ? unit : ""}` : rx.text || (rx.quantity_unit === "seconds" ? seconds(rx.quantity_range, t) : rx.quantity_unit === "meters" ? `${range(rx.quantity_range)} m` : rx.quantity_unit === "rounds" ? t("plan.rounds", { value: range(rx.quantity_range) }) : range(rx.quantity_range)) + (rx.per_side ? t("plan.perSide") : "");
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
  if (isTimedBlock(block)) return timerLine(block, t);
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
  return plan ? { ...plan, coach_note: undefined, method_options: undefined, substitution_candidates_en: undefined, source_name: undefined, how: undefined, source_video: undefined, prescription: { ...plan.prescription, load_kg: undefined } } : null;
}

