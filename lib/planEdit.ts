// Editing the structure of a library workout: groups, timed blocks, methods. Rows an import brought keep their own
// words and numbers; only what a coach changes is changed.
import type { BlockType, ItemPlan, PlanBlock } from "@/lib/workoutPlan";
import { GROUP_BLOCKS, isGroup, isTimedBlock } from "@/lib/workoutPlan";
import type { TemplateItem } from "@/lib/workouts";

type Item = TemplateItem;
const LIST = /^\d+(\s*[-/]\s*\d+){2,}$/;

/** The reps as written: "8-12" is a range, "12-10-8" a set for each number, anything else is kept as text. */
export function readReps(reps: string) {
  const text = reps.trim(), one = /^\d+$/.exec(text), range = /^(\d+)\s*[-–]\s*(\d+)$/.exec(text);
  if (one) return { quantity_range: { min: Number(text), max: Number(text) } };
  if (range) return { quantity_range: { min: Number(range[1]), max: Number(range[2]) } };
  if (LIST.test(text)) { const by = text.split(/[-/]/).map(Number); return { quantity_range: { min: Math.min(...by), max: Math.max(...by) }, text, reps_by_set: by.slice(0, 20) }; }
  return { quantity_range: { min: 0, max: 0 }, text };
}

const freshOrder = (items: Item[]) => Math.max(0, ...items.map((i) => i.plan?.block.order || 0)) + 1;
/** Rows made here are marked, so their prescription follows the boxes; imported ones keep the text of their source. */
export function withPlan(items: Item[], index: number): Item[] {
  if (items[index].plan) return items;
  const item = items[index];
  const plan: ItemPlan = { block: { block_name: "", block_type: "straight_set", order: freshOrder(items), optional: false }, order: 1, built: true, prescription: { quantity_unit: "reps", per_side: false, ...readReps(item.reps) }, start: { sets: item.sets, reps: item.reps, rest_seconds: item.rest_seconds } };
  return items.map((x, i) => (i === index ? { ...x, plan } : x));
}
/** After the boxes changed: a row made here says exactly what they say. */
export function synced(item: Item): Item {
  if (!item.plan?.built) return item;
  const rx = { ...item.plan.prescription, reps_by_set: undefined, text: undefined };
  const read = readReps(item.reps);
  // One number for each set means the numbers say how many sets there are.
  const sets = read.reps_by_set ? 1 : item.sets;
  return { ...item, sets, plan: { ...item.plan, prescription: { ...rx, ...read }, start: { sets, reps: item.reps, rest_seconds: item.rest_seconds } } };
}
export const patchPlan = (items: Item[], index: number, patch: (plan: ItemPlan) => ItemPlan): Item[] => withPlan(items, index).map((x, i) => (i === index ? synced({ ...x, plan: patch(x.plan!) }) : x));

/** Neighbours of one block, as positions. */
export function blockAt(items: Item[], index: number) {
  const order = items[index].plan?.block.order;
  if (order === undefined) return [index];
  let from = index, to = index;
  while (from > 0 && items[from - 1].plan?.block.order === order) from--;
  while (to < items.length - 1 && items[to + 1].plan?.block.order === order) to++;
  return Array.from({ length: to - from + 1 }, (_, i) => from + i);
}
/** Blocks are numbered in the order they stand, and a block that was cut in two becomes two. */
export function renumber(items: Item[]): Item[] {
  let order = 0, last: number | undefined;
  return items.map((item, i) => {
    if (!item.plan) { last = undefined; return item; }
    if (i === 0 || item.plan.block.order !== last) order++;
    last = item.plan.block.order;
    return item.plan.block.order === order ? item : { ...item, plan: { ...item.plan, block: { ...item.plan.block, order } } };
  });
}
const sized = (type: BlockType, count: number): BlockType => (count < 2 && (GROUP_BLOCKS as readonly string[]).includes(type) ? "straight_set" : ["superset", "triset", "giant_set"].includes(type) ? (count === 2 ? "superset" : count === 3 ? "triset" : "giant_set") : type);
/** The type of a group follows how many exercises it has. */
export function resized(items: Item[]): Item[] {
  return items.map((item, i) => {
    if (!item.plan || !isGroup(item.plan.block)) return item;
    const type = sized(item.plan.block.block_type, blockAt(items, i).length);
    return type === item.plan.block.block_type ? item : { ...item, plan: { ...item.plan, block: { ...item.plan.block, block_type: type } } };
  });
}
/** This exercise is done back to back with the one above it. */
export function joinAbove(list: Item[], index: number): Item[] {
  let items = withPlan(withPlan(list, index - 1), index);
  const above = items[index - 1].plan!.block;
  const group: PlanBlock = isGroup(above) || isTimedBlock(above) ? above : { ...above, order: freshOrder(items), block_type: "superset", choose: undefined };
  items = items.map((x, i) => (i === index || (i === index - 1 && group !== above) ? { ...x, plan: { ...x.plan!, block: group } } : x));
  return resized(renumber(items));
}
/** This exercise stands alone again; what was below it in the group stays together. */
export function splitOut(items: Item[], index: number): Item[] {
  const block = items[index].plan?.block;
  if (!block) return items;
  const alone: PlanBlock = { block_name: "", block_type: "straight_set", order: freshOrder(items), optional: block.optional, ...(block.role ? { role: block.role } : {}) };
  const members = blockAt(items, index);
  const rest = freshOrder(items) + 1;
  return resized(renumber(items.map((x, i) => (i === index ? { ...x, plan: { ...x.plan!, block: alone } } : members.includes(i) && i > index ? { ...x, plan: { ...x.plan!, block: { ...x.plan!.block, order: rest } } } : x))));
}
/** One change for every exercise of a block. */
export function patchBlock(list: Item[], index: number, patch: Partial<PlanBlock>): Item[] {
  const items = withPlan(list, index);
  const members = blockAt(items, index);
  return resized(items.map((x, i) => (members.includes(i) ? { ...x, plan: { ...x.plan!, block: { ...x.plan!.block, ...patch } } } : x)));
}
export const moved = (items: Item[], from: number, to: number) => { const next = [...items]; next.splice(to, 0, ...next.splice(from, 1)); return resized(renumber(next)); };

/* ---- Weeks and days of a program ---- */

type Day = { id: string; title: string; title_en?: string | null; program_day?: number | null };
const NAMED = /^(Tuần|Week) \d+ · (Ngày|Day) \d+$/;
export const dayName = (day: number, perWeek: number) => { const week = Math.floor((day - 1) / perWeek) + 1, n = ((day - 1) % perWeek) + 1; return { title: `Tuần ${week} · Ngày ${n}`, title_en: `Week ${week} · Day ${n}` }; };
/** New places for the workouts in this order. Names like "Tuần 2 · Ngày 3" follow their place; names a coach gave stay. */
export const arranged = (days: Day[], perWeek: number) => days.map((d, i) => ({ id: d.id, day: i + 1, title: NAMED.test(d.title) ? dayName(i + 1, perWeek).title : d.title, title_en: d.title_en && NAMED.test(d.title_en) ? dayName(i + 1, perWeek).title_en : d.title_en ?? null }));
export const weeksOf = <D extends Day>(days: D[], perWeek: number) => Array.from({ length: Math.ceil(days.length / perWeek) }, (_, w) => days.slice(w * perWeek, (w + 1) * perWeek));
