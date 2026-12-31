// Editing the structure of a library workout: groups, timed blocks, methods. Rows an import brought keep their own
// words and numbers; only what a coach changes is changed.
import type { BlockType, ItemPlan, PlanBlock } from "@/lib/workoutPlan";
import { GROUP_BLOCKS, isGroup, isTimedBlock } from "@/lib/workoutPlan";

/** A row of any workout: of the library, of a client, or of the session going on. */
export type Item = { sets: number; reps: string; rest_seconds: number | null; plan?: ItemPlan | null };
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
export function withPlan<I extends Item>(items: I[], index: number): I[] {
  if (items[index].plan) return items;
  const item = items[index];
  const plan: ItemPlan = { block: { block_name: "", block_type: "straight_set", order: freshOrder(items), optional: false }, order: 1, built: true, prescription: { quantity_unit: "reps", per_side: false, ...readReps(item.reps) }, start: { sets: item.sets, reps: item.reps, rest_seconds: item.rest_seconds } };
  return items.map((x, i) => (i === index ? { ...x, plan } : x));
}
/** After the boxes changed: a row made here says exactly what they say. */
export function synced<I extends Item>(item: I): I {
  if (!item.plan?.built) return item;
  const rx = { ...item.plan.prescription, reps_by_set: undefined, text: undefined };
  const read = readReps(item.reps);
  // One number for each set means the numbers say how many sets there are.
  const sets = read.reps_by_set ? 1 : item.sets;
  return { ...item, sets, plan: { ...item.plan, prescription: { ...rx, ...read }, start: { sets, reps: item.reps, rest_seconds: item.rest_seconds } } };
}
export const patchPlan = <I extends Item>(items: I[], index: number, patch: (plan: ItemPlan) => ItemPlan): I[] => withPlan(items, index).map((x, i) => (i === index ? synced({ ...x, plan: patch(x.plan!) }) : x));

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
export function renumber<I extends Item>(items: I[]): I[] {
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
export function resized<I extends Item>(items: I[]): I[] {
  return items.map((item, i) => {
    if (!item.plan || !isGroup(item.plan.block)) return item;
    const type = sized(item.plan.block.block_type, blockAt(items, i).length);
    return type === item.plan.block.block_type ? item : { ...item, plan: { ...item.plan, block: { ...item.plan.block, block_type: type } } };
  });
}
/** This exercise is done back to back with the one above it. */
export function joinAbove<I extends Item>(list: I[], index: number): I[] {
  let items = withPlan(withPlan(list, index - 1), index);
  const above = items[index - 1].plan!.block;
  const group: PlanBlock = isGroup(above) || isTimedBlock(above) ? above : { ...above, order: freshOrder(items), block_type: "superset", choose: undefined };
  items = items.map((x, i) => (i === index || (i === index - 1 && group !== above) ? { ...x, plan: { ...x.plan!, block: group } } : x));
  return resized(renumber(items));
}
/** This exercise stands alone again; what was below it in the group stays together. */
export function splitOut<I extends Item>(items: I[], index: number): I[] {
  const block = items[index].plan?.block;
  if (!block) return items;
  const alone: PlanBlock = { block_name: "", block_type: "straight_set", order: freshOrder(items), optional: block.optional, ...(block.role ? { role: block.role } : {}) };
  const members = blockAt(items, index);
  const rest = freshOrder(items) + 1;
  return resized(renumber(items.map((x, i) => (i === index ? { ...x, plan: { ...x.plan!, block: alone } } : members.includes(i) && i > index ? { ...x, plan: { ...x.plan!, block: { ...x.plan!.block, order: rest } } } : x))));
}
/** One change for every exercise of a block. */
export function patchBlock<I extends Item>(list: I[], index: number, patch: Partial<PlanBlock>): I[] {
  const items = withPlan(list, index);
  const members = blockAt(items, index);
  return resized(items.map((x, i) => (members.includes(i) ? { ...x, plan: { ...x.plan!, block: { ...x.plan!.block, ...patch } } } : x)));
}
export const moved = <I extends Item>(items: I[], from: number, to: number) => { const next = [...items]; next.splice(to, 0, ...next.splice(from, 1)); return resized(renumber(next)); };

/** Two new rows done back to back, after the rest. */
export const addGroup = <I extends Item>(items: I[], first: I, second: I): I[] => joinAbove([...items, first, second], items.length + 1);
/** One more row at the end of the group this row is in. */
export function addToGroup<I extends Item>(items: I[], index: number, row: I): I[] {
  const end = blockAt(items, index).at(-1)! + 1;
  return joinAbove([...items.slice(0, end), row, ...items.slice(end)], end);
}
/** Rows with the groups made in this session, by row id. */
export const withBlocks = <I extends Item & { id: string }>(items: I[], blocks: Record<string, PlanBlock>): I[] =>
  items.map((item, i) => (blocks[item.id] ? { ...item, plan: { ...withPlan(items, i)[i].plan!, block: blocks[item.id] } } : item));
/** The groups to remember after a change: every row whose block is not the one it came with. */
export const blocksOf = (items: (Item & { id: string })[]): Record<string, PlanBlock> => Object.fromEntries(items.flatMap((item) => (item.plan ? [[item.id, item.plan.block]] : [])));

/* ---- Groups of a workout done alone ---- */

export type OwnGroup = { id: string | number; kind: BlockType } | null | undefined;
export type SavedGroup = { kind: BlockType; at: number[] };
/** Neighbours with one id belong together; the name follows how many they are, and one alone is no group. */
export function sizedGroups<E extends { group?: OwnGroup }>(list: E[]): E[] {
  const result: E[] = [];
  for (let i = 0; i < list.length; ) {
    const group = list[i].group;
    let end = i + 1;
    while (group && end < list.length && list[end].group?.id === group.id) end++;
    for (let n = i; n < end; n++) result.push(group ? { ...list[n], group: end - i > 1 ? { ...group, kind: sized(group.kind, end - i) } : null } : list[n]);
    i = end;
  }
  return result;
}
export function joinOwn<E extends { group?: OwnGroup }>(list: E[], index: number, id: string): E[] {
  const group = list[index - 1].group || { id, kind: "superset" as const };
  return sizedGroups(list.map((e, i) => (i === index || i === index - 1 ? { ...e, group } : e)));
}
export function splitOwn<E extends { group?: OwnGroup }>(list: E[], index: number, id: string): E[] {
  const old = list[index].group?.id;
  let below = true;
  return sizedGroups(list.map((e, i) => {
    if (i === index) return { ...e, group: null };
    if (i < index) return e;
    below = below && e.group?.id === old;
    return below && e.group ? { ...e, group: { ...e.group, id } } : e;
  }));
}
export function savedGroups(list: { group?: OwnGroup }[]): SavedGroup[] {
  const found: (SavedGroup & { id: string | number })[] = [];
  list.forEach((e, i) => {
    if (!e.group) return;
    const last = found[found.length - 1];
    if (last && last.id === e.group.id && last.at[last.at.length - 1] === i - 1) last.at.push(i);
    else found.push({ id: e.group.id, kind: e.group.kind, at: [i] });
  });
  return found.filter((g) => g.at.length > 1).map(({ kind, at }) => ({ kind: sized(kind, at.length), at }));
}
/** The group of each exercise of a recorded workout. */
export const readGroups = (saved: SavedGroup[] | null | undefined, count: number): OwnGroup[] =>
  Array.from({ length: count }, (_, i) => { const at = (saved || []).findIndex((g) => g.at.includes(i)); return at < 0 ? null : { id: at + 1, kind: saved![at].kind }; });

/* ---- Weeks and days of a program ---- */

type Day = { id: string; title: string; title_en?: string | null; program_day?: number | null };
const NAMED = /^(Tuần|Week) \d+ · (Ngày|Day) \d+$/;
export const dayName = (day: number, perWeek: number) => { const week = Math.floor((day - 1) / perWeek) + 1, n = ((day - 1) % perWeek) + 1; return { title: `Tuần ${week} · Ngày ${n}`, title_en: `Week ${week} · Day ${n}` }; };
/** New places for the workouts in this order. Names like "Tuần 2 · Ngày 3" follow their place; names a coach gave stay. */
export const arranged = (days: Day[], perWeek: number) => days.map((d, i) => ({ id: d.id, day: i + 1, title: NAMED.test(d.title) ? dayName(i + 1, perWeek).title : d.title, title_en: d.title_en && NAMED.test(d.title_en) ? dayName(i + 1, perWeek).title_en : d.title_en ?? null }));
export const weeksOf = <D extends Day>(days: D[], perWeek: number) => Array.from({ length: Math.ceil(days.length / perWeek) }, (_, w) => days.slice(w * perWeek, (w + 1) * perWeek));
