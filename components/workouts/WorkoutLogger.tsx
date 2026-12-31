"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { showLift, useLiftUnit } from "@/lib/liftUnit";
import { UnitSwitch } from "@/components/workouts/WeightInput";
import SortList from "@/components/SortList";
import SupersetAdder, { GroupButton } from "@/components/workouts/SupersetAdder";
import { blocksOf, joinAbove, splitOut, synced, withBlocks } from "@/lib/planEdit";
import ExercisePicker from "@/components/workouts/ExercisePicker";
import IconButton from "@/components/workouts/IconButton";
import LastAndNext from "@/components/workouts/LastAndNext";
import NoteChips from "@/components/workouts/NoteChips";
import { BlockHeader, ChooseRows, GroupLine, RowGuide, Tag, RowNotes } from "@/components/workouts/WorkoutPlan";
import { checkinError } from "@/lib/checkin";
import { goalOf, itemGoal, lastFor, lastOfExercise, nextWeights } from "@/lib/nextWeight";
import { plannedReps, type OnlineResult } from "@/lib/onlineTeaching";
import SetTable from "@/components/workouts/SetTable";
import BlockResultCard from "@/components/workouts/BlockResultCard";
import { RestTimer, WorkoutClock } from "@/components/workouts/WorkoutTimers";
import type { BlockResult } from "@/lib/analytics";
import { blockResult, type BlockEntry } from "@/lib/blockResults";
import { timedCards } from "@/lib/myFitness";
import { asLog, badNumber, mainRows, newRows, remembered, savedSet, segmentsOf, typed, type SetFacts } from "@/lib/setRows";
import { clockNow, clockResult, newClock, pauseClock, reopenClock, type Clock } from "@/lib/workoutClock";
import { choices, forOtherExercise, factsOf, groupOf, isGroup, isTimedBlock, methodLine, methodOf, places, prescription, repsBySet, restOf, rowNames, setCount, toBlocks, type PlanBlock } from "@/lib/workoutPlan";
import { inLanguage, sortItems, type ClientWorkout, type ClientWorkoutItem, type SavedSet, type SetLog } from "@/lib/workouts";
import {
  clearLocal,
  currentUserId,
  deleteServerDraft,
  loadServerDraft,
  readLocal,
  saveServerDraft,
  writeLocal,
  type DraftPayload,
  type DraftRow,
  type SessionExercise,
} from "@/lib/workoutDraft";

const AUTOSAVE_MS = 700;
const RETRY_MS = 5000;

type SaveState = "idle" | "saving" | "saved" | "offline" | "conflict";


/** Postgres does not keep key order in jsonb, so compare drafts in one fixed order. */
const sameDraft = (a: DraftPayload, b: DraftPayload) => JSON.stringify(sortedPayload(a)) === JSON.stringify(sortedPayload(b));
const sortedPayload = (payload: DraftPayload) => ({
  notes: payload.notes,
  order: payload.order || [],
  picks: [...(payload.picks || [])].sort(),
  changes: Object.entries(payload.changes || {}).sort(([a], [b]) => a.localeCompare(b)).map(([id, change]) => [id, change?.exercise_id ?? null]),
  rows: Object.keys(payload.rows).sort().map((id) => [id, payload.rows[id].map((row) => [row.kg, row.reps, row.kind || "", Boolean(row.done)])]),
  results: Object.entries(payload.results || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, r]) => [key, r.amount, r.extra || ""]),
  facts: Object.entries(payload.facts || {}).sort(([a], [b]) => a.localeCompare(b)).map(([key, f]) => [key, f.measure || "", f.loadPer || "", Boolean(f.perSide)]),
});

type Changes = Record<string, SessionExercise | null>;
/** The exercises of this session: the workout's own, with the coach's swaps, removals and additions. */
function sessionItems(workout: ClientWorkout, changes: Changes): ClientWorkoutItem[] {
  const own = sortItems(workout.client_workout_items);
  const ids = new Set(own.map((item) => item.id));
  const added = Object.entries(changes).filter((entry): entry is [string, SessionExercise] => Boolean(entry[1]) && !ids.has(entry[0]));
  return [
    ...own.filter((item) => changes[item.id] !== null).map((item) => (changes[item.id] ? { ...item, ...changes[item.id]!, plan: forOtherExercise(item.plan), video_url: null, target_kg: null, notes: null } : item)),
    ...added.map(([id, exercise], index) => ({ id, position: 1000 + index, ...exercise, video_url: null, sets: 3, reps: "10", rest_seconds: null, target_kg: null, notes: null, plan: null })),
  ];
}

/** Puts the exercises in the coach's order; ones not in it yet come last. */
function inOrder(items: ClientWorkoutItem[], order: string[]) {
  if (!order.length) return items;
  const place = new Map(order.map((id, index) => [id, index]));
  return items.map((item, index) => ({ item, at: place.get(item.id) ?? order.length + index })).sort((a, b) => a.at - b.at).map(({ item }) => item);
}

/** What the coach wants kept from this session: rows ready for the client's workout or the library. */
export type KeptItem = Pick<ClientWorkoutItem, "id" | "exercise_id" | "exercise_name" | "exercise_name_en" | "video_url" | "sets" | "reps" | "rest_seconds" | "target_kg" | "notes" | "plan"> & { /** The plan is saved as it is here. */ structured: true };
export type AfterSave = { scan: boolean; keep: boolean; library: boolean; title: string; items: KeptItem[] };

/** Draft rows for the exercises the workout has now; extra typed sets are kept. */
function mergeRows(workout: ClientWorkout, saved?: Record<string, DraftRow[]>, changes: Changes = {}) {
  return Object.fromEntries(
    [...workout.client_workout_items, ...sessionItems(workout, changes).filter((item) => item.position >= 1000)].map((item) => {
      const rows = saved?.[item.id];
      if (!rows) return [item.id, newRows(setCount(item), methodOf(item.plan), item.plan?.warmup_sets)];
      const missing = setCount(item) - mainRows(rows).length;
      return [item.id, missing > 0 ? [...rows.filter((row) => row.kind === "warmup"), ...mainRows(rows), ...newRows(missing), ...rows.filter((row) => row.kind && row.kind !== "warmup")] : rows];
    }),
  );
}

/**
 * One screen to record a workout: kg and reps per set. Targets and last time's numbers are
 * shown as grey hints and never saved unless the coach enters or copies them. Every change
 * is stored as a draft, so leaving, reloading or losing the connection keeps the numbers.
 */
export default function WorkoutLogger({
  workout,
  lastSets,
  online,
  noteRequired,
  scan,
  noCode,
  oneOff,
  onSaved,
  onCancel,
}: {
  workout: ClientWorkout;
  lastSets: Map<string, SetLog[]>;
  /** Set for a client who trains online: finishing also uses one online session. */
  online?: { left: number };
  /** Coaches must write a note; which exercises were done is up to them. */
  noteRequired?: boolean;
  /** The client's code ends the session: offer saving and opening the camera in one tap. */
  scan?: boolean;
  /** This client was marked by an admin: finishing needs recorded exercises instead of a scan. */
  noCode?: boolean;
  /** Chosen for this session only, so keeping it makes a new workout for the client. */
  oneOff?: boolean;
  onSaved: (sets: SavedSet[], sessionId: string | null, used: OnlineResult | null, after: AfterSave) => void | Promise<void>;
  onCancel: () => void;
}) {
  const { t, lang, time: formatClock } = useI18n();
  const unit = useLiftUnit();
  const [changes, setChanges] = useState<Changes>({});
  const [order, setOrder] = useState<string[]>([]);
  const [sorting, setSorting] = useState(false);
  const [picks, setPicks] = useState<string[]>([]);
  const [clock, setClock] = useState<Clock | null>(null);
  const [results, setResults] = useState<Record<string, BlockEntry>>({});
  const [ownFacts, setOwnFacts] = useState<Record<string, Partial<SetFacts>>>({});
  const [blocks, setBlocks] = useState<Record<string, PlanBlock>>({});
  /** Names of the superset being added, by row. */
  const [adding, setAdding] = useState<string[]>([]);
  const planned = withBlocks(inOrder(sessionItems(workout, changes), order), blocks);
  // EMOM, AMRAP and the like have one result for the block, not sets for each exercise.
  const everything = planned.filter((item) => !isTimedBlock(item.plan?.block));
  const cards = timedCards(planned, t, lang);
  // Extra work (GPP) is part of the session only when it was ticked.
  const extra = everything.filter((item) => item.plan?.block.choose);
  const items = [...everything.filter((item) => !item.plan?.block.choose), ...extra.filter((item) => picks.includes(item.id))];
  const isDone = (id: string) => rows[id].some((row) => row.kg.trim() || row.reps.trim());
  const lastOf = (item: ClientWorkoutItem) => (changes[item.id] ? lastOfExercise(lastSets, item) : lastFor(lastSets, item));
  /** How an exercise is counted: as the program says, held as last time, unless changed here. */
  const factsFor = (item: ClientWorkoutItem): SetFacts => { const plan = factsOf(item); return { ...plan, ...(plan.measure === "reps" && !plan.perSide ? remembered(lastOf(item)) : {}), ...(plan.warmup ? { warmup: true } : {}), ...ownFacts[item.id] }; };
  const timed = (item: ClientWorkoutItem) => factsFor(item).measure !== "reps";
  const [picking, setPicking] = useState("");
  const [keep, setKeep] = useState(false);
  const [library, setLibrary] = useState(false);
  const [title, setTitle] = useState(workout.title);
  const [rows, setRows] = useState<Record<string, DraftRow[]>>(() => mergeRows(workout));
  const [notes, setNotes] = useState("");
  const [ready, setReady] = useState(false);
  const [resumed, setResumed] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  const userId = useRef<string | null>(null);
  const requestId = useRef("");
  const version = useRef(0);
  const pending = useRef<DraftPayload | null>(null);
  const unconfirmed = useRef<DraftPayload | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const closed = useRef(false);
  // Lets a finished or failed save start the next one.
  const next = useRef<() => Promise<void>>(async () => {});
  // A finish whose answer was lost may still have used the session.
  const unsure = useRef(false);
  const noteBox = useRef<HTMLTextAreaElement>(null);

  // Sends the newest numbers. One request at a time, so versions stay in order.
  const flush = useCallback((): Promise<void> => {
    window.clearTimeout(timer.current);
    if (running.current) return running.current.then(() => (pending.current && !closed.current ? next.current() : undefined));
    const payload = pending.current;
    if (!payload || closed.current) return Promise.resolve();
    pending.current = null;
    setSaveState("saving");
    const task = (async () => {
      const { data, error } = await saveServerDraft(workout.id, requestId.current, version.current, payload);
      if (closed.current) return;
      if (!error) {
        version.current = Number(data);
        unconfirmed.current = null;
        setSavedAt(new Date());
        setSaveState("saved");
        if (!pending.current && userId.current) clearLocal(workout.id, userId.current);
        return;
      }
      if (/DRAFT_CHANGED/.test(error.message)) {
        // An earlier save may have arrived although its answer was lost: then the server
        // holds exactly those numbers, and the newest ones continue from there.
        const sent = unconfirmed.current;
        const { draft } = sent && userId.current ? await loadServerDraft(workout.id, userId.current) : { draft: null };
        if (sent && draft?.request_id === requestId.current && draft.version === version.current + 1 && sameDraft(draft.payload, sent)) {
          version.current = draft.version;
          unconfirmed.current = null;
          pending.current ||= payload;
          timer.current = window.setTimeout(() => void next.current(), 0);
          return;
        }
        closed.current = true;
        setSaveState("conflict");
        return;
      }
      unconfirmed.current = payload;
      pending.current ||= payload;
      setSaveState("offline");
      timer.current = window.setTimeout(() => void next.current(), RETRY_MS);
    })().finally(() => {
      running.current = null;
    });
    running.current = task;
    return task;
  }, [workout.id]);
  useEffect(() => {
    next.current = flush;
  }, [flush]);

  // Opens an unfinished draft of this workout, if there is one.
  useEffect(() => {
    let alive = true;
    closed.current = false;
    void (async () => {
      const uid = await currentUserId();
      if (!alive || !uid) return;
      userId.current = uid;
      const local = readLocal(workout.id, uid);
      const { draft } = await loadServerDraft(workout.id, uid);
      if (!alive) return;
      // Numbers typed offline continue the same draft; otherwise the server copy wins.
      const useLocal = local && (!draft ? true : draft.request_id === local.requestId && draft.version === local.version);
      const source = useLocal ? local.payload : draft?.payload;
      requestId.current = (useLocal ? local.requestId : draft?.request_id) || crypto.randomUUID();
      version.current = draft?.version ?? 0;
      if (source) {
        setChanges(source.changes || {});
        setOrder(source.order || []);
        setPicks(source.picks || []);
        setBlocks(source.blocks || {});
        setRows(mergeRows(workout, source.rows, source.changes));
        setNotes(source.notes || "");
        setResults(source.results || {});
        setOwnFacts(source.facts || {});
        setResumed(true);
        setSaveState(useLocal ? "offline" : "saved");
        if (!useLocal && draft) setSavedAt(new Date(draft.updated_at));
        if (useLocal) {
          pending.current = local.payload;
          void flush();
        }
      }
      setClock(source?.clock ? reopenClock(source.clock, Date.now()) : newClock(Date.now()));
      setReady(true);
    })();
    const online = () => void flush();
    const hide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hide);
    return () => {
      alive = false;
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hide);
      void flush();
    };
  }, [workout, flush]);

  function store(nextRows: Record<string, DraftRow[]>, nextNotes: string, nextChanges: Changes = changes, nextOrder: string[] = order, nextPicks: string[] = picks, more: { blocks?: Record<string, PlanBlock>; clock?: Clock | null; results?: Record<string, BlockEntry>; facts?: Record<string, Partial<SetFacts>> } = {}) {
    const nextClock = more.clock === undefined ? clock : more.clock;
    const nextBlocks = more.blocks || blocks;
    setBlocks(nextBlocks);
    const nextResults = more.results || results, nextFacts = more.facts || ownFacts;
    setClock(nextClock);
    setResults(nextResults);
    setOwnFacts(nextFacts);
    setRows(nextRows);
    setPicks(nextPicks);
    setOrder(nextOrder);
    setChanges(nextChanges);
    setNotes(nextNotes);
    if (closed.current) return;
    const payload: DraftPayload = { rows: nextRows, notes: nextNotes, ...(Object.keys(nextChanges).length ? { changes: nextChanges } : {}), ...(nextOrder.length ? { order: nextOrder } : {}), ...(nextPicks.length ? { picks: nextPicks } : {}), ...(Object.keys(nextBlocks).length ? { blocks: nextBlocks } : {}), ...(nextClock ? { clock: { ...nextClock, seen: clockNow() } } : {}), ...(Object.keys(nextResults).length ? { results: nextResults } : {}), ...(Object.keys(nextFacts).length ? { facts: nextFacts } : {}) };
    pending.current = payload;
    if (userId.current) writeLocal(workout.id, userId.current, { requestId: requestId.current, version: version.current, payload });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  // A saved draft does not keep the order in which exercises were added, so the order is written down.
  const orderWith = (next: Changes) => inOrder(sessionItems(workout, next), order).map((item) => item.id);
  // Only this session: the client's program keeps its own exercise.
  function takeExercise(id: string, exercise: SessionExercise) {
    const key = id === "new" ? `x-${crypto.randomUUID()}` : id;
    const nextChanges = { ...changes, [key]: exercise };
    store({ ...rows, [key]: id === "new" ? newRows(3) : newRows(mainRows(rows[id]).length, methodOf(workout.client_workout_items.find((x) => x.id === id)?.plan)) }, notes, nextChanges, id === "new" ? orderWith(nextChanges) : order);
    setPicking("");
  }
  /** A new exercise, back to back with the one added just before it. */
  function takeForSuperset(exercise: SessionExercise) {
    const key = `x-${crypto.randomUUID()}`, nextChanges = { ...changes, [key]: exercise };
    const list = withBlocks(inOrder(sessionItems(workout, nextChanges), order), blocks);
    const at = list.findIndex((item) => item.id === key), above = adding[adding.length - 1];
    const joined = above && list[at - 1]?.id === above ? joinAbove(list, at) : null;
    const sets = above && rows[above] ? mainRows(rows[above]).length : 3;
    store({ ...rows, [key]: newRows(sets) }, notes, nextChanges, orderWith(nextChanges), picks, joined ? { blocks: blocksOf(joined) } : {});
    setAdding([...adding, key]);
  }
  /** Joins with the exercise shown above it, or takes it out of its group. */
  const regroup = (id: string, change: typeof joinAbove) => store(rows, notes, changes, order, picks, { blocks: blocksOf(change(planned, planned.findIndex((item) => item.id === id))) });
  const aboveOf = (id: string) => { const above = planned[planned.findIndex((item) => item.id === id) - 1]; return above && !isTimedBlock(above.plan?.block) && !above.plan?.block.choose ? above : null; };
  function leaveOut(id: string) {
    const next = { ...changes };
    if (workout.client_workout_items.some((item) => item.id === id)) next[id] = null;
    else delete next[id];
    store(rows, notes, next);
  }
  function putBack() {
    store(rows, notes, Object.fromEntries(Object.entries(changes).filter(([, change]) => change)));
  }

  /** Last time and the weight for now, for any exercise done before. A weight the coach planned comes first. */
  const nextOf = (item: ClientWorkoutItem) => nextWeights(item.target_kg === null ? lastOf(item) : undefined, mainRows(rows[item.id]).length, changes[item.id] ? goalOf(item.reps) : itemGoal(item), unit);

  // Fills what is still empty with the prescribed reps and the planned or suggested weight; the coach corrects the rest.
  function fillAsPlanned() {
    store(Object.fromEntries(items.map((item) => [item.id, rows[item.id].map((row, index) => {
      const before = rows[item.id].filter((r) => r.kind === "warmup").length;
      if (row.kind) return row;
      const kg = item.target_kg ?? item.plan?.prescription.load_kg ?? nextOf(item).kg[index - before];
      return { kg: row.kg.trim() || (kg == null ? "" : String(kg)), reps: row.reps.trim() || String(repsBySet(item)?.[index - before] ?? plannedReps(item.reps, index - before, timed(item))) };
    })])), notes);
  }

  async function discard() {
    if (!window.confirm(t("draft.confirmDiscard"))) return;
    closed.current = true;
    pending.current = null;
    window.clearTimeout(timer.current);
    if (running.current) await running.current;
    if (userId.current) {
      const { error } = await deleteServerDraft(workout.id, userId.current);
      if (error) {
        closed.current = false;
        setMessage(error.message);
        return;
      }
      clearLocal(workout.id, userId.current);
    }
    onCancel();
  }

  async function close() {
    setSaving(true);
    // Closed is paused: the time until it is opened again is not training. Nothing typed yet leaves no draft.
    if (clock && (resumed || pending.current || version.current)) store(rows, notes, changes, order, picks, { clock: pauseClock(clock, clockNow()) });
    await flush();
    setSaving(false);
    onCancel();
  }

  async function save(deduct = false, thenScan = false) {
    const sets = items.flatMap((item) =>
      rows[item.id]
        .map((row, index) => ({ row, key: item.id, set_no: index + 1, ...savedSet(row, factsFor(item)) }))
        .filter(({ row }) => typed(row))
        .map(({ row, ...set }) => ({ ...set, bad: badNumber(row, set.measure || "reps") })),
    );
    const entries = cards.map((card) => blockResult(card, results[card.key]));
    if (entries.includes("bad")) return setMessage(t("block.bad"));
    const scored = entries.filter((r): r is BlockResult => r !== null && r !== "bad");
    const seconds = clockResult(clock, clockNow());
    if (noteRequired && !notes.trim()) {
      noteBox.current?.focus();
      return setMessage(t("workout.needNote"));
    }
    if (thenScan && noCode && !sets.length && !scored.length) return setMessage(t("nocode.needContent"));
    if (sets.length === 0 && !scored.length && !noteRequired) return setMessage(t("workout.noSets"));
    if (sets.some((set) => set.bad)) {
      return setMessage(t("draft.invalidNumber"));
    }
    const skipped = items.filter((item) => rows[item.id].every((row) => !row.kg.trim() && !row.reps.trim()));
    if (skipped.length && !noteRequired && !window.confirm(t("draft.confirmSkipped", { names: skipped.map((item) => rowNames(item, lang).title).join(", ") }))) return;

    setSaving(true);
    setMessage("");
    await flush();
    const { data, error } = await supabase.rpc(deduct ? "finish_online_workout" : "log_workout_session", {
      p_client_workout_id: workout.id,
      p_sets: sets.map(({ key, set_no, weight_kg, reps, measure, amount, kind, load_per, per_side }) => ({ set_no, weight_kg, reps, measure, amount, kind, load_per, per_side, key })).map(({ key, ...set }) => (changes[key] ? { ...set, item_id: null, exercise_id: changes[key]!.exercise_id } : { ...set, item_id: key })),
      p_notes: notes.trim() || null,
      p_request_id: requestId.current,
      p_extra: seconds || scored.length ? { ...(seconds ? { duration_seconds: seconds } : {}), ...(scored.length ? { results: scored } : {}) } : null,
    });
    let used = deduct && !error ? (data as OnlineResult) : null;
    if (deduct && error && !error.code) unsure.current = true;
    if (!deduct && !error && unsure.current) {
      const { data: row } = await supabase.from("workout_sessions").select("session_history_id").eq("id", String(data)).maybeSingle();
      if (row?.session_history_id) used = { workout_session_id: String(data), remaining: null, online_left: null, offline_left: null };
    }
    setSaving(false);
    if (error) {
      // The draft stays; the same request id makes a second try safe.
      setMessage(`${t("draft.notFinished")} ${checkinError(error, t)}`);
      return;
    }
    closed.current = true;
    pending.current = null;
    window.clearTimeout(timer.current);
    if (userId.current) clearLocal(workout.id, userId.current);
    await onSaved(
      sets.map((set) => {
        const item = items.find((row) => row.id === set.key)!;
        return { exercise_id: item.exercise_id, exercise_name: item.exercise_name, exercise_name_en: item.exercise_name_en, ...asLog(set) };
      }),
      used?.workout_session_id ?? (typeof data === "string" ? data : null),
      used,
      { scan: thenScan, keep, library, title: title.trim() || workout.title, items: everything.map((item) => {
        const filled = mainRows(rows[item.id]).filter(typed);
        const same = !changes[item.id];
        const kg = filled.find((row) => row.kg.trim())?.kg;
        const reps = filled.find((row) => row.reps.trim())?.reps;
        const row = { sets: same ? item.sets : Math.max(1, filled.length || item.sets), reps: same ? item.reps : reps || item.reps, rest_seconds: item.rest_seconds, plan: item.plan };
        // An added or swapped exercise keeps its place in a superset.
        const plan = same ? item.plan : item.plan && isGroup(item.plan.block) ? synced({ ...row, plan: { ...item.plan, built: true } }).plan : null;
        return { id: same ? item.id : "", structured: true, exercise_id: item.exercise_id, exercise_name: item.exercise_name, exercise_name_en: item.exercise_name_en, video_url: item.video_url, rest_seconds: item.rest_seconds, notes: item.notes, plan,
          sets: row.sets, reps: row.reps, target_kg: kg ? Number(kg) : item.target_kg };
      }) },
    );
  }

  if (!ready) return <div className="h-64 animate-pulse rounded-3xl bg-white/[0.05]" aria-hidden="true" />;

  const stateText =
    saveState === "saving" ? t("draft.saving")
    : saveState === "saved" ? t("draft.saved", { time: savedAt ? formatClock(savedAt) : "" })
    : saveState === "offline" ? t("draft.offline")
    : saveState === "conflict" ? t("draft.conflict")
    : t("draft.idle");

  const list = (part: ClientWorkoutItem[]) => { const place = places(part.map(groupOf)); return (
    <ol className="mt-4 space-y-4">
        {toBlocks(part).flatMap(({ block, rows: inBlock }) => inBlock.map((item, n) => {
          const last = lastOf(item);
          const next = nextOf(item);
          const names = rowNames(item, lang);
          const spot = place[part.indexOf(item)];
          const method = methodOf(item.plan);
          const extraLine = methodLine(item.plan, t);
          const video = item.video_url || item.plan?.source_video;
          return (
            <li key={item.id} className={`rounded-2xl border bg-black/40 p-3 ${spot ? `border-yellow-400/60 ${spot.first ? "" : "!mt-0 rounded-t-none border-t-0"} ${spot.last ? "" : "!mb-0 rounded-b-none"}` : "border-white/[0.08]"}`}>
              <GroupLine place={spot} />
              {block && n === 0 && !(isGroup(block) && (inBlock.length < 2 || !(block.block_name || block.coach_note || block.rounds_range || block.rest_between_exercises_seconds_range || block.rest_after_round_seconds_range))) ? <div className="mb-3 border-b border-white/[0.08] pb-2"><BlockHeader block={block} coach={workout.mode === "pt"} /></div> : null}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-white"><Tag place={spot} />{names.title}</p>
                  {names.library ? <p className="text-sm text-zinc-400">{names.library}</p> : null}
                  <p className="text-sm text-zinc-300">
                    {prescription(item, t)}
                    {item.target_kg !== null ? ` · ${showLift(item.target_kg)}` : ""}
                    {item.notes ? ` · ${item.notes}` : ""}
                  </p>
                  {extraLine ? <p className="text-sm font-semibold text-yellow-200">{extraLine}</p> : null}
                  <RowGuide plan={item.plan} />
                  {workout.mode === "pt" && !changes[item.id] ? <RowNotes plan={item.plan && { ...item.plan, substitution_candidates_en: undefined }} /> : null}
                  <LastAndNext last={last} next={next} />
                </div>
                {noteRequired ? (
                  <div className="flex shrink-0 gap-2">
                    <IconButton icon="swap" tone="gold" label={`${t("live.swap")}: ${names.title}`} active={picking === item.id} onClick={() => setPicking(picking === item.id ? "" : item.id)} />
                    <IconButton icon="remove" label={`${t("live.leaveOut")}: ${names.title}`} onClick={() => (item.plan?.block.choose ? store(rows, notes, changes, order, picks.filter((id) => id !== item.id)) : leaveOut(item.id))} />
                  </div>
                ) : null}
              </div>
              {video ? <a href={video} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300 underline">{t("workout.watch")}</a> : null}
              {picking === item.id ? <ExercisePicker instead={{ exerciseId: item.exercise_id, names: workout.client_workout_items.find((own) => own.id === item.id)?.plan?.substitution_candidates_en }} onClose={() => setPicking("")} onPick={(x) => takeExercise(item.id, { exercise_id: x.id, exercise_name: x.name, exercise_name_en: x.name_en })} /> : null}
              {noteRequired && !item.plan?.block.choose && picking !== item.id ? <GroupButton grouped={Boolean(spot)} first={!aboveOf(item.id)} name={names.title} onJoin={() => regroup(item.id, joinAbove)} onSplit={() => regroup(item.id, splitOut)} /> : null}
              <SetTable
                name={names.title}
                rows={rows[item.id]}
                facts={factsFor(item)}
                method={segmentsOf(method) || method ? method : null}
                rest={restOf(item, Boolean(spot), Boolean(spot?.last))}
                kgHint={(set) => item.target_kg ?? item.plan?.prescription.load_kg ?? next.kg[set]}
                repsHint={(set) => repsBySet(item)?.[set] ?? (/^\d+$/.test(item.reps) ? item.reps : last?.[set]?.reps ?? last?.[set]?.amount)}
                onFacts={(facts) => store(rows, notes, changes, order, picks, { facts: { ...ownFacts, [item.id]: { ...ownFacts[item.id], ...facts } } })}
                onRows={(changed) => store({ ...rows, [item.id]: changed }, notes)}
              />
            </li>
          );
        }))}
        </ol>
  ); };

  const blockCards = (first: boolean) => cards.filter((card) => card.first === first).map((card) => <div key={card.key} className="mt-4"><BlockResultCard card={card} entry={results[card.key]} onChange={(entry) => store(rows, notes, changes, order, picks, { results: { ...results, [card.key]: entry } })} /></div>);

  return (
    <section className="rounded-3xl border border-yellow-400/30 bg-[#101010] p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white">{inLanguage(lang, workout.title, workout.title_en)}</h2>
          <p className="mt-1 text-xs text-zinc-400">{t("workout.recordHint")}</p>
        </div>
        <button type="button" onClick={close} disabled={saving} className="min-h-11 shrink-0 rounded-xl border border-white/10 px-3 text-sm text-zinc-300">
          {t("draft.close")}
        </button>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <p role="status" className={`min-w-0 text-xs ${saveState === "offline" || saveState === "conflict" ? "font-semibold text-amber-200" : "text-zinc-400"}`}>{stateText}</p>
        <UnitSwitch />
      </div>
      {clock ? <div className="mt-2 flex justify-end"><WorkoutClock clock={clock} onChange={(next) => store(rows, notes, changes, order, picks, { clock: next })} /></div> : null}
      <RestTimer />
      {resumed ? (
        <p className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-yellow-400/[0.08] p-3 text-xs text-yellow-100">
          {t("draft.resumed")}
          <button type="button" onClick={discard} className="min-h-11 shrink-0 font-bold text-rose-300">{t("draft.discard")}</button>
        </p>
      ) : null}

      {(online || scan) && workout.client_workout_items.length ? <button type="button" onClick={fillAsPlanned} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400/50 text-sm font-bold text-yellow-200">{t("online.fill")}</button> : null}

      {noteRequired ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button type="button" aria-expanded={picking === "top"} onClick={() => setPicking(picking === "top" ? "" : "top")} className="min-h-12 rounded-2xl border border-white/20 px-2 text-sm font-bold text-white">+ {t("live.addExercise")}</button>
            <button type="button" aria-pressed={sorting} disabled={items.length < 2} onClick={() => setSorting(!sorting)} className={`min-h-12 rounded-2xl border px-2 text-sm font-bold disabled:opacity-40 ${sorting ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20 text-white"}`}>{sorting ? t("sort.done") : `↕ ${t("sort.start")}`}</button>
          </div>
          {picking === "top" ? <ExercisePicker onClose={() => setPicking("")} onPick={(x) => takeExercise("new", { exercise_id: x.id, exercise_name: x.name, exercise_name_en: x.name_en })} /> : null}
          {sorting ? <><p className="mt-3 text-sm text-zinc-300">{t("sort.hint")}</p><SortList items={items.map((item) => ({ id: item.id, name: rowNames(item, lang).title }))} onChange={(ids) => store(rows, notes, changes, ids)} /></> : null}
        </>
      ) : null}

      {sorting ? null : <>
        {blockCards(true)}
        {list(items.filter((item) => !item.plan?.block.choose))}
        {blockCards(false)}
        <ChooseRows groups={choices(extra)} picked={picks} done={(item) => isDone(item.id)} name={(item) => rowNames(item, lang).title} onChange={(next) => store(rows, notes, changes, order, next)} />
        {list(items.filter((item) => item.plan?.block.choose))}
      </>}

      {noteRequired && !sorting ? (
        <div className="mt-3">
          {items.length ? null : <p className="mb-2 text-base text-zinc-200">{t("live.empty")}</p>}
          <div className="grid grid-cols-2 gap-2">
            <button type="button" aria-expanded={picking === "new"} onClick={() => setPicking(picking === "new" ? "" : "new")} className="min-h-14 rounded-2xl border border-dashed border-yellow-400/60 px-2 text-base font-semibold text-yellow-200">+ {t("live.addExercise")}</button>
            <button type="button" aria-expanded={picking === "set"} onClick={() => { setAdding([]); setPicking(picking === "set" ? "" : "set"); }} className="min-h-14 rounded-2xl border border-dashed border-yellow-400/60 px-2 text-base font-semibold text-yellow-200">+ {t("superset.add")}</button>
          </div>
          {picking === "set" ? (
            <SupersetAdder names={adding.flatMap((id) => { const item = items.find((x) => x.id === id); return item ? [rowNames(item, lang).title] : []; })} onDone={() => { setPicking(""); setAdding([]); }}>
              <ExercisePicker key={adding.length} onClose={() => { setPicking(""); setAdding([]); }} onPick={(x) => takeForSuperset({ exercise_id: x.id, exercise_name: x.name, exercise_name_en: x.name_en })} />
            </SupersetAdder>
          ) : null}
          {picking === "new" ? <ExercisePicker onClose={() => setPicking("")} onPick={(x) => takeExercise("new", { exercise_id: x.id, exercise_name: x.name, exercise_name_en: x.name_en })} /> : null}
          {Object.values(changes).some((change) => change === null) ? <button type="button" onClick={putBack} className="min-h-11 text-sm text-zinc-300 underline">{t("live.putBack")}</button> : null}
        </div>
      ) : null}

      <label className="mt-4 block text-sm text-zinc-300">
        {t(noteRequired ? "workout.noteRequired" : "workout.notes")}
        <textarea
          ref={noteBox}
          aria-required={noteRequired}
          placeholder={noteRequired ? t("workout.noteHint") : undefined}
          value={notes}
          onChange={(event) => store(rows, event.target.value.slice(0, 2000))}
          rows={2}
          className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400"
        />
      </label>

      {noteRequired ? <NoteChips value={notes} onChange={(text) => store(rows, text.slice(0, 2000))} /> : null}
      {noteRequired ? <p className="mt-2 text-sm text-zinc-300">{t("workout.partialOk")}</p> : null}
      {oneOff !== undefined && items.length > 0 && (oneOff || order.length || Object.keys(changes).length) ? (
        <fieldset className="mt-4 rounded-2xl border border-white/15 p-3">
          <legend className="px-1 text-sm font-semibold text-zinc-200">{t("live.keepTitle")}</legend>
          {([[keep, setKeep, oneOff ? "live.keepNew" : "live.keepChanged"], [library, setLibrary, "live.keepLibrary"]] as const).map(([on, set, label]) => (
            <label key={label} className="flex min-h-12 items-center gap-3 text-base text-white"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} className="h-6 w-6 accent-yellow-400" />{t(label)}</label>
          ))}
          {library || (keep && oneOff) ? <label className="mt-1 block text-sm text-zinc-200">{t("live.keepName")}<input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" /></label> : null}
        </fieldset>
      ) : null}
      {message ? (
        <p role="alert" className="mt-3 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">
          {message}
        </p>
      ) : null}

      {online && online.left > 0 ? (
        <button type="button" onClick={() => void save(true)} disabled={saving || saveState === "conflict"} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-3 text-base font-bold text-black disabled:opacity-50">
          {saving ? t("workout.saving") : t("online.finish")}
        </button>
      ) : null}
      {online ? <p className="mt-2 text-center text-sm text-zinc-300">{t(online.left > 0 ? "online.leftBefore" : "online.usedUp", { count: online.left })}</p> : null}
      {scan ? (
        <button type="button" onClick={() => void save(false, true)} disabled={saving || saveState === "conflict"} className={`mt-4 min-h-14 w-full rounded-2xl px-3 text-base font-bold disabled:opacity-50 ${online ? "border border-yellow-400 text-yellow-200" : "bg-yellow-400 text-black"}`}>
          {saving ? t("workout.saving") : t(noCode ? "nocode.finish" : online ? "live.saveScanOffline" : "live.saveScan")}
        </button>
      ) : null}
      {scan && noCode ? <p className="mt-2 text-center text-sm text-zinc-300">{t("nocode.finishHint")}</p> : null}
      <button type="button" onClick={() => void save()} disabled={saving || saveState === "conflict"} className={`mt-3 min-h-12 w-full rounded-2xl text-sm font-bold disabled:opacity-50 ${online || scan ? "border border-white/20 text-zinc-200" : "bg-yellow-400 text-black"}`}>
        {saving ? t("workout.saving") : t(scan && noCode ? "nocode.saveOnly" : scan ? "live.saveOnly" : online ? "online.saveOnly" : "workout.finish")}
      </button>
    </section>
  );
}
