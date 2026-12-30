// The one result of a timed block (EMOM, AMRAP, Tabata, intervals, For Time), as typed and as recorded.
import type { BlockResult } from "@/lib/analytics";
import { readTime } from "@/lib/workoutClock";
import { protocolOf, resultMeasure, timerLine, type PlanBlock } from "@/lib/workoutPlan";

export type BlockEntry = { amount: string; extra?: string };
export type BlockCard = { key: string; name: string; line: string; protocol: string; measure: "rounds" | "seconds"; lines: string[]; /** AMRAP also counts the reps of the round that was not finished. */ extra: boolean; first: boolean };
type T = Parameters<typeof timerLine>[1];

export const blockCard = (block: PlanBlock, rows: { exercise_id: string | null; reps: string; target_kg?: number | null }[], lines: string[], t: T, first = false): BlockCard =>
  ({ key: String(block.order), name: block.block_name, line: timerLine(block, t), protocol: protocolOf(block, rows), measure: resultMeasure(block), lines, extra: block.block_type === "amrap", first });

/** The recorded result, null when nothing was typed, "bad" when it is not a number or a time. */
export function blockResult(card: BlockCard, entry: BlockEntry | undefined): BlockResult | null | "bad" {
  if (!entry?.amount.trim()) return entry?.extra?.trim() ? "bad" : null;
  const amount = card.measure === "seconds" ? readTime(entry.amount) : Number(entry.amount);
  const extra = Number(entry.extra || 0);
  if (amount === null || !Number.isFinite(amount) || amount < 0 || amount > 100000 || (card.measure === "rounds" && !Number.isInteger(amount)) || !Number.isInteger(extra) || extra < 0) return "bad";
  return { name: card.name, protocol: card.protocol, measure: card.measure, amount, ...(extra ? { extra_reps: extra } : {}) };
}
