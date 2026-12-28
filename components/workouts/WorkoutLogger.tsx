"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { BlockHeader, RowNotes } from "@/components/workouts/WorkoutPlan";
import { checkinError } from "@/lib/checkin";
import { plannedReps, type OnlineResult } from "@/lib/onlineTeaching";
import { SET_GRID, setBadge, setInput } from "@/components/workouts/setInputs";
import { isTimed, prescription, toBlocks } from "@/lib/workoutPlan";
import { describeSets, inLanguage, recordedName, sortItems, type ClientWorkout, type SavedSet, type SetLog } from "@/lib/workouts";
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
} from "@/lib/workoutDraft";

const AUTOSAVE_MS = 700;
const RETRY_MS = 5000;

type SaveState = "idle" | "saving" | "saved" | "offline" | "conflict";

const emptyRows = (sets: number): DraftRow[] => Array.from({ length: sets }, () => ({ kg: "", reps: "" }));

const hint = (value: number | string | null | undefined) => (value === null || value === undefined ? "" : String(value));

/** Postgres does not keep key order in jsonb, so compare drafts in one fixed order. */
const sameDraft = (a: DraftPayload, b: DraftPayload) => JSON.stringify(sortedPayload(a)) === JSON.stringify(sortedPayload(b));
const sortedPayload = (payload: DraftPayload) => ({
  notes: payload.notes,
  rows: Object.keys(payload.rows).sort().map((id) => [id, payload.rows[id].map((row) => [row.kg, row.reps])]),
});

/** Draft rows for the exercises the workout has now; extra typed sets are kept. */
function mergeRows(workout: ClientWorkout, saved?: Record<string, DraftRow[]>) {
  return Object.fromEntries(
    workout.client_workout_items.map((item) => {
      const rows = saved?.[item.id] || [];
      return [item.id, rows.length >= item.sets ? rows : [...rows, ...emptyRows(item.sets - rows.length)]];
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
  onSaved,
  onCancel,
}: {
  workout: ClientWorkout;
  lastSets: Map<string, SetLog[]>;
  /** Set for a client who trains online: finishing also uses one online session. */
  online?: { left: number };
  /** Coaches must write a note; which exercises were done is up to them. */
  noteRequired?: boolean;
  onSaved: (sets: SavedSet[], sessionId: string | null, used: OnlineResult | null) => void;
  onCancel: () => void;
}) {
  const { t, lang, time: formatClock } = useI18n();
  const items = sortItems(workout.client_workout_items);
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
        setRows(mergeRows(workout, source.rows));
        setNotes(source.notes || "");
        setResumed(true);
        setSaveState(useLocal ? "offline" : "saved");
        if (!useLocal && draft) setSavedAt(new Date(draft.updated_at));
        if (useLocal) {
          pending.current = local.payload;
          void flush();
        }
      }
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

  function store(nextRows: Record<string, DraftRow[]>, nextNotes: string) {
    setRows(nextRows);
    setNotes(nextNotes);
    if (closed.current) return;
    const payload = { rows: nextRows, notes: nextNotes };
    pending.current = payload;
    if (userId.current) writeLocal(workout.id, userId.current, { requestId: requestId.current, version: version.current, payload });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), AUTOSAVE_MS);
  }

  function update(itemId: string, index: number, field: keyof DraftRow, value: string) {
    store({ ...rows, [itemId]: rows[itemId].map((row, i) => (i === index ? { ...row, [field]: value.replace(",", ".") } : row)) }, notes);
  }

  function addSet(itemId: string) {
    if (rows[itemId].length < 20) store({ ...rows, [itemId]: [...rows[itemId], { kg: "", reps: "" }] }, notes);
  }

  function removeSet(itemId: string) {
    const list = rows[itemId];
    const last = list[list.length - 1];
    if (list.length > 1 && !last.kg && !last.reps) store({ ...rows, [itemId]: list.slice(0, -1) }, notes);
  }

  // Copies the first entered weight into the sets that have none.
  function copyWeight(itemId: string) {
    const kg = rows[itemId].find((row) => row.kg.trim())?.kg;
    if (kg) store({ ...rows, [itemId]: rows[itemId].map((row) => (row.kg.trim() ? row : { ...row, kg })) }, notes);
  }

  // Fills what is still empty with the prescribed reps and the last or planned weight; the coach corrects the rest.
  function fillAsPlanned() {
    store(Object.fromEntries(items.map((item) => [item.id, rows[item.id].map((row, index) => {
      const last = lastSets.get(item.id);
      const kg = last?.[index]?.weight_kg ?? last?.[0]?.weight_kg ?? item.target_kg;
      return { kg: row.kg.trim() || (kg == null ? "" : String(kg)), reps: row.reps.trim() || plannedReps(item.reps, index, isTimed(item)) };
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
    await flush();
    setSaving(false);
    onCancel();
  }

  async function save(deduct = false) {
    const sets = items.flatMap((item) =>
      rows[item.id]
        .map((row, index) => ({ item_id: item.id, set_no: index + 1, weight_kg: row.kg.trim() === "" ? null : Number(row.kg), reps: row.reps.trim() === "" ? null : Number(row.reps) }))
        .filter((set) => set.weight_kg !== null || set.reps !== null),
    );
    if (noteRequired && !notes.trim()) {
      noteBox.current?.focus();
      return setMessage(t("workout.needNote"));
    }
    if (sets.length === 0 && !noteRequired) return setMessage(t("workout.noSets"));
    if (sets.some((set) => (set.weight_kg !== null && !Number.isFinite(set.weight_kg)) || (set.reps !== null && !Number.isInteger(set.reps)))) {
      return setMessage(t("draft.invalidNumber"));
    }
    const skipped = items.filter((item) => rows[item.id].every((row) => !row.kg.trim() && !row.reps.trim()));
    if (skipped.length && !noteRequired && !window.confirm(t("draft.confirmSkipped", { names: skipped.map((item) => recordedName(item, lang)).join(", ") }))) return;

    setSaving(true);
    setMessage("");
    await flush();
    const { data, error } = await supabase.rpc(deduct ? "finish_online_workout" : "log_workout_session", {
      p_client_workout_id: workout.id,
      p_sets: sets,
      p_notes: notes.trim() || null,
      p_request_id: requestId.current,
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
    onSaved(
      sets.map((set) => {
        const item = items.find((row) => row.id === set.item_id)!;
        return { exercise_name: item.exercise_name, exercise_name_en: item.exercise_name_en, weight_kg: set.weight_kg, reps: isTimed(item) ? null : set.reps };
      }),
      used?.workout_session_id ?? (typeof data === "string" ? data : null),
      used,
    );
  }

  if (!ready) return <div className="h-64 animate-pulse rounded-3xl bg-white/[0.05]" aria-hidden="true" />;

  const stateText =
    saveState === "saving" ? t("draft.saving")
    : saveState === "saved" ? t("draft.saved", { time: savedAt ? formatClock(savedAt) : "" })
    : saveState === "offline" ? t("draft.offline")
    : saveState === "conflict" ? t("draft.conflict")
    : t("draft.idle");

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
      <p role="status" className={`mt-2 text-xs ${saveState === "offline" || saveState === "conflict" ? "font-semibold text-amber-200" : "text-zinc-400"}`}>{stateText}</p>
      {resumed ? (
        <p className="mt-2 flex items-center justify-between gap-3 rounded-2xl bg-yellow-400/[0.08] p-3 text-xs text-yellow-100">
          {t("draft.resumed")}
          <button type="button" onClick={discard} className="min-h-11 shrink-0 font-bold text-rose-300">{t("draft.discard")}</button>
        </p>
      ) : null}

      {online ? <button type="button" onClick={fillAsPlanned} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400/50 text-sm font-bold text-yellow-200">{t("online.fill")}</button> : null}

      <ol className="mt-4 space-y-4">
        {toBlocks(items).flatMap(({ block, rows: inBlock }) => inBlock.map((item, n) => {
          const last = lastSets.get(item.id);
          return (
            <li key={item.id} className="rounded-2xl border border-white/[0.08] bg-black/40 p-3">
              {block && n === 0 ? <div className="mb-3 border-b border-white/[0.08] pb-2"><BlockHeader block={block} coach={workout.mode === "pt"} /></div> : null}
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-white">{recordedName(item, lang)}</p>
                  <p className="text-xs text-zinc-400">
                    {prescription(item, t)}
                    {item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}
                    {item.notes ? ` · ${item.notes}` : ""}
                  </p>
                  {workout.mode === "pt" ? <RowNotes plan={item.plan} /> : null}
                  {last?.length ? <p className="mt-0.5 text-xs text-sky-300">{t("workout.last", { value: describeSets(last, t("workout.kg")) })}</p> : null}
                </div>
                {item.video_url ? (
                  <a href={item.video_url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-semibold text-yellow-300 underline">
                    {t("workout.watch")}
                  </a>
                ) : null}
              </div>
              <div className={SET_GRID}>
                <span>{t("plan.setNo")}</span>
                <span>{t("plan.weight")}</span>
                <span>{t(isTimed(item) ? "plan.seconds" : "workout.reps")}</span>
                {rows[item.id].map((row, index) => (
                  <div key={index} className="contents">
                    <span aria-hidden="true" className={setBadge(Boolean(row.kg || row.reps))}>{index + 1}</span>
                    <input
                      inputMode="decimal"
                      aria-label={`${recordedName(item, lang)} · ${index + 1} · ${t("workout.kg")}`}
                      value={row.kg}
                      placeholder={hint(last?.[index]?.weight_kg ?? item.target_kg)}
                      onChange={(event) => update(item.id, index, "kg", event.target.value)}
                      className={setInput(Boolean(row.kg))}
                    />
                    <input
                      inputMode="numeric"
                      aria-label={`${recordedName(item, lang)} · ${index + 1} · ${t(isTimed(item) ? "plan.seconds" : "workout.reps")}`}
                      value={row.reps}
                      placeholder={hint(last?.[index]?.reps ?? (/^\d+$/.test(item.reps) ? item.reps : null))}
                      onChange={(event) => update(item.id, index, "reps", event.target.value)}
                      className={setInput(Boolean(row.reps))}
                    />
                  </div>
                ))}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 text-xs font-semibold text-yellow-300">
                <button type="button" onClick={() => addSet(item.id)} className="min-h-11">+ {t("draft.addSet")}</button>
                <button type="button" onClick={() => copyWeight(item.id)} className="min-h-11">{t("draft.copyWeight")}</button>
                {rows[item.id].length > 1 && !rows[item.id][rows[item.id].length - 1].kg && !rows[item.id][rows[item.id].length - 1].reps ? (
                  <button type="button" onClick={() => removeSet(item.id)} className="min-h-11 text-zinc-400">{t("draft.removeSet")}</button>
                ) : null}
              </div>
            </li>
          );
        }))}
      </ol>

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

      {noteRequired ? <p className="mt-1 text-sm text-zinc-300">{t("workout.partialOk")}</p> : null}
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
      <button type="button" onClick={() => void save()} disabled={saving || saveState === "conflict"} className={`mt-3 min-h-12 w-full rounded-2xl text-sm font-bold disabled:opacity-50 ${online ? "border border-white/20 text-zinc-200" : "bg-yellow-400 text-black"}`}>
        {saving ? t("workout.saving") : t(online ? "online.saveOnly" : "workout.finish")}
      </button>
    </section>
  );
}
