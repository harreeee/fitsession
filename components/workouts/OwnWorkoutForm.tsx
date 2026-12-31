"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, businessDate } from "@/lib/businessTime";
import { plain } from "@/lib/foods";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useLiftUnit } from "@/lib/liftUnit";
import { torontoLocalToIso } from "@/lib/progress";
import { UnitSwitch } from "@/components/workouts/WeightInput";
import { supabase } from "@/lib/supabaseClient";
import { type SavedSet, type SetLog } from "@/lib/workouts";
import IconButton from "@/components/workouts/IconButton";
import LastAndNext from "@/components/workouts/LastAndNext";
import { goalOf, lastOfExercise, nextWeights } from "@/lib/nextWeight";
import SetTable from "@/components/workouts/SetTable";
import { GroupLine, Tag } from "@/components/workouts/WorkoutPlan";
import BlockResultCard from "@/components/workouts/BlockResultCard";
import { RestTimer, WorkoutClock } from "@/components/workouts/WorkoutTimers";
import type { BlockResult } from "@/lib/analytics";
import { blockResult, type BlockCard, type BlockEntry } from "@/lib/blockResults";
import { asLog, badNumber, mainRows, newRows, remembered, savedSet, type SetFacts, type SetRow } from "@/lib/setRows";
import { clockResult, newClock, pauseClock, reopenClock, type Clock } from "@/lib/workoutClock";
import { joinOwn, readGroups, savedGroups, sizedGroups, splitOwn, type SavedGroup } from "@/lib/planEdit";
import SupersetAdder, { GroupButton } from "@/components/workouts/SupersetAdder";
import { places, type Method, type PlanBlock } from "@/lib/workoutPlan";

type LibraryExercise = { id: string; name: string; name_en: string | null };
/** `target` is what the program or routine asks for, shown above the sets. */
export type OwnExercise = { id: string | null; name: string; name_en: string | null; rows: SetRow[]; /** Done back to back with its neighbours in the same group. */ group?: { id: string | number; kind: PlanBlock["block_type"] } | null; facts?: SetFacts; method?: Method | null; /** Rest after a set; false: the next exercise follows at once. */ rest?: number | null | false; /** The weight the program asks for. */ loadKg?: number; target?: string; title?: string; guide?: string; how?: string; video?: string; /** Reps of each set, when they differ. */ reps?: number[]; /** Reps asked for, such as "10" or "8–12". */ goal?: string; /** Library names to swap to. */ swaps?: string[]; /** Set for a ticked piece of extra work. */ option?: string };
/** Extra work to tick, as in a program's GPP. */
export type OwnOption = { name: string; count: number; whole: boolean; exercises: OwnExercise[] };
/** `sessionId` is set when an earlier workout is being changed. */
export type OwnWorkout = { requestId: string; sessionId: string | null; performedAt: string | null; title: string; day: string; exercises: OwnExercise[]; notes: string; routineId?: string | null; options?: OwnOption[]; /** Timed blocks, each with one result. */ blocks?: BlockCard[]; results?: Record<string, BlockEntry>; clock?: Clock | null };

export const newOwnWorkout = (exercises: OwnExercise[] = [], title = ""): OwnWorkout => ({
  requestId: crypto.randomUUID(), sessionId: null, performedAt: null, title, day: businessDate(), exercises, notes: "", clock: newClock(Date.now()),
});
const isEmpty = (w: OwnWorkout) => !w.title.trim() && !w.notes.trim() && !w.exercises.length && !w.blocks?.length;

// A new workout is kept on this phone until it is saved, so a call or a closed tab loses nothing.
const key = (userId: string) => `fxa-own-workout:${userId}`;
export function readOwnDraft(userId: string): OwnWorkout | null {
  try {
    const draft = JSON.parse(window.localStorage.getItem(key(userId)) || "null") as OwnWorkout | null;
    return draft?.requestId && Array.isArray(draft.exercises) && !isEmpty(draft) ? draft : null;
  } catch {
    return null;
  }
}
function writeOwnDraft(userId: string, workout: OwnWorkout | null) {
  try {
    if (workout && !isEmpty(workout)) window.localStorage.setItem(key(userId), JSON.stringify(workout));
    else window.localStorage.removeItem(key(userId));
  } catch {
    /* Private mode: the form still works while it is open. */
  }
}

/** Where the workout is kept. A client's own workouts by default; a trainer's private ones otherwise. */
export type OwnStore = {
  hint: MessageKey;
  library: () => Promise<LibraryExercise[]>;
  save: (workout: OwnWorkout, fields: { title: string; at: string | null; notes: string | null; exercises: unknown[]; extra: { duration_seconds?: number; results?: BlockResult[]; groups?: SavedGroup[] } | null }) => Promise<{ id: string | null; error: string | null }>;
};
export const CLIENT_STORE: OwnStore = {
  hint: "own.hint",
  library: async () => ((await supabase.rpc("client_exercises")).data || []) as LibraryExercise[],
  save: async (workout, fields) => {
    const { data, error } = await supabase.rpc("save_own_workout", { p_request_id: workout.requestId, p_session_id: workout.sessionId, p_title: fields.title, p_performed_at: fields.at, p_notes: fields.notes, p_exercises: fields.exercises, p_extra: fields.extra });
    return { id: typeof data === "string" ? data : null, error: error?.message || null };
  },
};

const input = "min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none placeholder:text-zinc-500 focus:border-yellow-400";
const sameName = (a: string, b: string) => plain(a) === plain(b);

/** A workout done alone, by a client or by a trainer: any exercises, or just a note. */
export default function OwnWorkoutForm({
  userId,
  start,
  lastByName,
  recent,
  onSaved,
  onClose,
  store = CLIENT_STORE,
  blockBest,
}: {
  userId: string;
  start: OwnWorkout;
  lastByName: Map<string, SetLog[]>;
  recent: { id?: string | null; name: string; name_en: string | null }[];
  onSaved: (sets: SavedSet[], sessionId: string | null, changed: boolean) => void;
  onClose: () => void;
  store?: OwnStore;
  /** The best earlier result of a timed block, in words. */
  blockBest?: (protocol: string) => string | undefined;
}) {
  const { t, lang } = useI18n();
  const unit = useLiftUnit();
  // The time away from a workout that was left open is not training.
  const [workout, setWorkout] = useState(() => (start.clock && !start.sessionId ? { ...start, clock: reopenClock(start.clock, Date.now()) } : start));
  const [library, setLibrary] = useState<LibraryExercise[]>([]);
  const [query, setQuery] = useState("");
  const [swapping, setSwapping] = useState(-1);
  const [swapSearch, setSwapSearch] = useState("");
  /** The superset being added: its exercises by name, or null. */
  const [adding, setAdding] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const editing = Boolean(workout.sessionId);
  const factsFor = (e: OwnExercise): SetFacts => e.facts || remembered(lastOfExercise(lastByName, { exercise_id: e.id, exercise_name: e.name }));
  const today = businessDate();

  useEffect(() => {
    let alive = true;
    void store.library().then((list) => { if (alive) setLibrary(list); });
    return () => {
      alive = false;
    };
  }, [store]);

  function change(patch: Partial<OwnWorkout>) {
    const next = { ...workout, ...patch };
    setWorkout(next);
    setMessage("");
    if (!next.sessionId) writeOwnDraft(userId, next);
  }
  const changeRows = (index: number, rows: SetRow[]) => change({ exercises: workout.exercises.map((e, i) => (i === index ? { ...e, rows } : e)) });
  const has = (name: string) => workout.exercises.some((e) => sameName(e.name, name) || sameName(e.name_en || "", name));

  function add(exercise: { id?: string | null; name: string; name_en: string | null }) {
    const known = library.find((l) => l.name === exercise.name);
    const name = exercise.name.trim().slice(0, 120);
    setQuery("");
    if (!name || has(name) || workout.exercises.length >= 30) return;
    const sets = Math.min(20, Math.max(1, lastOfExercise(lastByName, { exercise_id: exercise.id ?? known?.id, exercise_name: name })?.filter((log) => !log.kind).length || 3));
    const above = adding?.length ? workout.exercises.findIndex((e) => e.name === adding[adding.length - 1]) : -1;
    const at = above < 0 ? workout.exercises.length : above + 1;
    const list = [...workout.exercises.slice(0, at), { id: exercise.id ?? known?.id ?? null, name, name_en: exercise.name_en, rows: newRows(sets), facts: remembered(lastOfExercise(lastByName, { exercise_id: exercise.id ?? known?.id, exercise_name: name })) }, ...workout.exercises.slice(at)];
    change({ exercises: above < 0 ? list : joinOwn(list, at, crypto.randomUUID()) });
    if (adding) setAdding([...adding, name]);
  }

  const libraryName = (e: { name: string; name_en: string | null }) => (lang === "en" ? e.name_en || e.name : e.name);
  const label = (e: { name: string; name_en: string | null; title?: string }) => e.title || libraryName(e);
  function pick(list: OwnExercise[], on: boolean) {
    const ids = list.map((e) => e.option);
    if (!on && workout.exercises.some((e) => e.option && ids.includes(e.option) && e.rows.some((r) => r.kg.trim() || r.reps.trim())) && !window.confirm(t("gpp.confirmRemove"))) return;
    change({ exercises: on ? [...workout.exercises, ...list] : workout.exercises.filter((e) => !e.option || !ids.includes(e.option)) });
  }
  const blockCards = (first: boolean) => (workout.blocks || []).filter((b) => b.first === first).map((b) => <div key={b.key} className="mt-3"><BlockResultCard card={b} entry={workout.results?.[b.key]} last={blockBest?.(b.protocol)} onChange={(entry) => change({ results: { ...workout.results, [b.key]: entry } })} /></div>);
  const place = places(workout.exercises.map((e) => e.group));
  const wanted = plain(query);
  const matches = useMemo(() => (wanted ? library.filter((e) => plain(`${e.name} ${e.name_en || ""}`).includes(wanted)).slice(0, 6) : []), [library, wanted]);
  const exact = library.some((e) => sameName(e.name, query) || sameName(e.name_en || "", query));
  const suggestions = recent.filter((e) => !has(e.name)).slice(0, 6);

  async function save() {
    const filled = workout.exercises.map((e) => ({ ...e, rows: e.rows.filter((r) => r.kg.trim() || r.reps.trim()) }));
    if (filled.some((e) => e.rows.some((r) => badNumber(r, factsFor(e).measure)))) return setMessage(t("own.badNumber"));
    const results = (workout.blocks || []).map((b) => blockResult(b, workout.results?.[b.key]));
    if (results.includes("bad")) return setMessage(t("block.bad"));
    const scored = results.filter((r): r is BlockResult => r !== null && r !== "bad");
    const done = filled.filter((e) => e.rows.length);
    const skipped = filled.filter((e) => !e.rows.length);
    if (!done.length && !scored.length && !workout.notes.trim()) return setMessage(t("own.nothing"));
    if (skipped.length && !window.confirm(t("own.confirmSkipped", { names: skipped.map(label).join(", ") }))) return;
    if (!workout.day || workout.day > today) return setMessage(t("own.badDate"));

    // An unchanged day keeps its moment; today means now; an earlier day has no known hour, so noon.
    const kept = workout.performedAt && businessDate(workout.performedAt) === workout.day ? workout.performedAt : null;
    const at = kept || (workout.day === today ? new Date().toISOString() : torontoLocalToIso(`${workout.day}T12:00`));
    // An earlier day has no clock: its time is not known.
    const seconds = !editing && workout.day === today ? clockResult(workout.clock, Date.now()) : null;
    // Places are counted over the exercises as saved; the same exercise twice is saved as one, so then none are kept.
    const backToBack = new Set(done.map((e) => e.id || plain(e.name))).size === done.length ? savedGroups(done) : [];
    const groups = backToBack.length || editing ? backToBack : null;
    setBusy(true);
    setMessage("");
    const saved = await store.save(workout, {
      title: workout.title.trim() || t("own.defaultTitle"),
      at,
      notes: workout.notes.trim() || null,
      exercises: done.map((e) => ({ exercise_id: e.id, name: e.name, ...(e.target ? { planned: e.target.slice(0, 200) } : {}), sets: e.rows.map((r) => savedSet(r, factsFor(e))) })),
      extra: seconds || scored.length || groups ? { ...(seconds ? { duration_seconds: seconds } : {}), ...(scored.length ? { results: scored } : {}), ...(groups ? { groups } : {}) } : null,
    });
    setBusy(false);
    if (saved.error) return setMessage(`${t("own.notSaved")} ${saved.error}`);
    if (!editing) writeOwnDraft(userId, null);
    onSaved(
      done.flatMap((e) => e.rows.map((r) => ({ exercise_id: e.id, exercise_name: e.name, exercise_name_en: e.name_en, ...asLog(savedSet(r, factsFor(e))) }))),
      saved.id,
      editing,
    );
  }

  function close() {
    if (workout.clock && !editing) writeOwnDraft(userId, { ...workout, clock: pauseClock(workout.clock, Date.now()) });
    onClose();
  }

  function discard() {
    if (!window.confirm(t("own.confirmDiscard"))) return;
    writeOwnDraft(userId, null);
    onClose();
  }

  const addBox = (
    <>
        <label className="text-base font-semibold text-white">{t(adding ? "superset.search" : "own.addExercise")}
          <input type="search" enterKeyHint="done" value={query} maxLength={120} placeholder={t("own.searchExercise")} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const hit = library.find((l) => sameName(l.name, query) || sameName(l.name_en || "", query)); if (query.trim()) add(hit || { name: query, name_en: null }); } }}
            className={`${input} mt-2 font-normal`} />
        </label>
        {query.trim() ? (
          <ul className="mt-2 divide-y divide-white/10">
            {matches.map((e) => (
              <li key={e.id}><button type="button" disabled={has(e.name)} onClick={() => add(e)} className="flex min-h-12 w-full items-center justify-between gap-3 text-left text-base text-white disabled:text-zinc-500">{label(e)}<span className="text-sm font-semibold text-yellow-300">{has(e.name) ? t("own.added") : `+ ${t("own.add")}`}</span></button></li>
            ))}
            {!exact ? <li><button type="button" disabled={has(query)} onClick={() => add({ name: query, name_en: null })} className="min-h-12 w-full text-left text-base font-semibold text-yellow-300 disabled:text-zinc-500">+ {t("own.addTyped", { name: query.trim() })}</button></li> : null}
          </ul>
        ) : suggestions.length ? (
          <div className="mt-3 flex flex-wrap gap-2" aria-label={t("own.recent")}>
            {suggestions.map((e) => <button key={e.name} type="button" onClick={() => add(e)} className="min-h-12 rounded-full border border-white/20 px-4 text-sm font-semibold text-white">+ {label(e)}</button>)}
          </div>
        ) : null}
    </>
  );

  return (
    <section aria-label={t("own.title")}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm leading-6 text-zinc-300">{t(store.hint)}</p>
        <button type="button" onClick={close} className="min-h-12 shrink-0 rounded-xl border border-white/15 px-4 text-sm font-semibold text-white">{t(editing ? "workout.cancel" : "own.close")}</button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="min-w-0 text-sm text-zinc-300">{t("own.name")}
          <input value={workout.title} maxLength={120} placeholder={t("own.defaultTitle")} onChange={(e) => change({ title: e.target.value })} className={`${input} mt-1`} />
        </label>
        <label className="text-sm text-zinc-300">{t("workout.date")}
          <input type="date" value={workout.day} max={today} min={editing ? undefined : addDays(today, -31)} onChange={(e) => change({ day: e.target.value })} className={`${input} mt-1 [color-scheme:dark]`} />
        </label>
      </div>

      <div className="mt-4 flex items-center justify-between gap-3">{workout.clock && !editing && workout.day === today ? <WorkoutClock clock={workout.clock} onChange={(clock) => change({ clock })} /> : <span />}{workout.exercises.length ? <UnitSwitch /> : null}</div>
      <RestTimer />
      {blockCards(true)}
      <ol className="mt-3 space-y-3">
        {workout.exercises.map((exercise, index) => {
          const last = lastOfExercise(lastByName, { exercise_id: exercise.id, exercise_name: exercise.name });
          const next = nextWeights(last, mainRows(exercise.rows).length, factsFor(exercise).measure !== "reps" ? () => null : goalOf(exercise.goal, exercise.reps), unit);
          const spot = place[index];
          return (
            <li key={`${exercise.name}-${index}`} className={`rounded-3xl border bg-[#121212] p-4 ${spot ? `border-yellow-400/60 ${spot.first ? "" : "!mt-0 rounded-t-none border-t-0"} ${spot.last ? "" : "!mb-0 rounded-b-none"}` : "border-white/10"}`}>
              <GroupLine place={spot} />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white"><Tag place={spot} />{label(exercise)}</h3>
                  {exercise.title ? <p className="text-sm text-zinc-400">{libraryName(exercise)}</p> : null}
                  {exercise.target ? <p className="mt-0.5 text-sm text-zinc-300">{exercise.target}</p> : null}
                  {exercise.guide ? <p className="mt-1 text-sm font-medium leading-5 text-yellow-100">{exercise.guide}</p> : null}
                  {exercise.how ? <p className="mt-0.5 text-sm leading-5 text-zinc-300">{exercise.how}</p> : null}
                  {exercise.video ? <a href={exercise.video} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300 underline">{t("workout.watch")}</a> : null}
                  <LastAndNext last={last} next={next} />
                </div>
                <div className="flex shrink-0 gap-2">
                  {library.length ? <IconButton icon="swap" tone="gold" label={`${t("live.swap")}: ${label(exercise)}`} active={swapping === index} onClick={() => { setSwapSearch(""); setSwapping(swapping === index ? -1 : index); }} /> : null}
                  <IconButton icon="remove" label={`${t("workout.remove")} ${label(exercise)}`} onClick={() => { setSwapping(-1); change({ exercises: sizedGroups(workout.exercises.filter((_, i) => i !== index)) }); }} />
                </div>
              </div>
              {swapping === index ? (
                <div className="mt-2">
                  <input type="search" value={swapSearch} onChange={(e) => setSwapSearch(e.target.value)} aria-label={t("edit.swapTo")} placeholder={t("edit.swapTo")} className={input} />
                  <div className="mt-2 flex flex-wrap gap-2">
                    {library.filter((l) => !has(l.name) && (swapSearch.trim() ? plain(`${l.name} ${l.name_en || ""}`).includes(plain(swapSearch)) : l.name_en && exercise.swaps?.includes(l.name_en))).slice(0, 8).map((l) => <button key={l.id} type="button" onClick={() => { setSwapping(-1); change({ exercises: workout.exercises.map((e, i) => (i === index ? { ...e, id: l.id, name: l.name, name_en: l.name_en, title: undefined, how: undefined, video: undefined } : e)) }); }} className="min-h-12 rounded-xl border border-yellow-400/60 bg-yellow-400/10 px-3 text-left text-base font-semibold text-white">{libraryName(l)}</button>)}
                  </div>
                </div>
              ) : null}
              {exercise.option || swapping === index ? null : <GroupButton grouped={Boolean(spot)} first={index === 0 || Boolean(workout.exercises[index - 1].option)} name={label(exercise)} onJoin={() => change({ exercises: joinOwn(workout.exercises, index, crypto.randomUUID()) })} onSplit={() => change({ exercises: splitOwn(workout.exercises, index, crypto.randomUUID()) })} />}
              <SetTable
                name={label(exercise)}
                rows={exercise.rows}
                facts={factsFor(exercise)}
                method={exercise.method}
                rest={spot && !spot.last ? false : exercise.rest === false ? null : exercise.rest}
                kgHint={(set) => exercise.loadKg ?? next.kg[set]}
                repsHint={(set) => exercise.reps?.[set] ?? (/^\d+$/.test(exercise.goal || "") ? exercise.goal : last?.[set]?.reps ?? last?.[set]?.amount)}
                onFacts={(facts) => change({ exercises: workout.exercises.map((e, i) => (i === index ? { ...e, facts: { ...factsFor(e), ...facts, ...(facts.measure ? { unclassified: false } : {}) } } : e)) })}
                onRows={(rows) => changeRows(index, rows)}
              />
            </li>
          );
        })}
      </ol>

      {blockCards(false)}
      {workout.options?.length ? (
        <fieldset className="mt-3 rounded-3xl border border-white/20 p-4">
          <legend className="px-1 text-base font-semibold text-yellow-200">{t("gpp.title")}</legend>
          <p className="text-sm text-zinc-300">{t("gpp.hint")}</p>
          {workout.options.map((group) => {
            const chosen = workout.exercises.filter((e) => group.exercises.some((x) => x.option === e.option));
            const finished = chosen.filter((e) => e.rows.some((r) => r.kg.trim() || r.reps.trim())).length;
            return (
              <div key={group.name} className="mt-3 border-t border-white/10 pt-2">
                <p className="flex justify-between gap-3 text-sm font-semibold text-zinc-200"><span>{group.name} · {group.whole ? t("plan.superset") : t("gpp.choose", { count: group.count, total: group.exercises.length })}</span><span className={finished === group.count ? "text-emerald-300" : "text-zinc-300"}>{finished === group.count ? t("gpp.done") : t("gpp.picked", { count: chosen.length, total: group.count })}</span></p>
                {(group.whole ? [group.exercises] : group.exercises.map((e) => [e])).map((list) => {
                  const on = chosen.some((e) => e.option === list[0].option);
                  const full = !on && chosen.length >= group.count;
                  return <label key={list[0].option} className={`flex min-h-12 items-center gap-3 py-1 text-base ${full ? "text-zinc-500" : "text-white"}`}><input type="checkbox" checked={on} disabled={full} onChange={(e) => pick(list, e.target.checked)} className="h-6 w-6 shrink-0 accent-yellow-400" /><span>{list.map(label).join(" + ")}<span className="block text-sm text-zinc-400">{list[0].target}</span></span></label>;
                })}
              </div>
            );
          })}
        </fieldset>
      ) : null}

      <div className="mt-3 rounded-3xl border border-white/10 bg-[#121212] p-4">
        {adding ? <SupersetAdder names={adding.map((name) => { const e = workout.exercises.find((x) => x.name === name); return e ? label(e) : name; })} onDone={() => { setAdding(null); setQuery(""); }}><div className="mt-2">{addBox}</div></SupersetAdder> : (
          <>
            {addBox}
            <button type="button" disabled={workout.exercises.length > 28} onClick={() => { setAdding([]); setQuery(""); }} className="mt-3 min-h-14 w-full rounded-2xl border border-dashed border-yellow-400/60 text-base font-semibold text-yellow-200">+ {t("superset.add")}</button>
          </>
        )}
      </div>

      <label className="mt-5 block text-base font-semibold text-white">{t("workout.notes")}
        <textarea value={workout.notes} maxLength={2000} rows={3} placeholder={t("own.notesHint")} onChange={(e) => change({ notes: e.target.value })} className={`${input} mt-2 py-3 font-normal leading-6`} />
      </label>

      {message ? <p role="alert" className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-100">{message}</p> : null}
      <button type="button" disabled={busy} onClick={save} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 text-base font-black text-black disabled:opacity-50">{t(busy ? "workout.saving" : editing ? "own.saveChanges" : "workout.finish")}</button>
      {!editing && !isEmpty(workout) ? <button type="button" onClick={discard} className="mt-2 min-h-12 w-full text-sm font-semibold text-rose-200">{t("draft.discard")}</button> : null}
    </section>
  );
}

/** Turns a recorded own workout back into the form, with its numbers or as a fresh copy. */
export function fromSession(session: { id: string; groups?: SavedGroup[] | null; title: string | null; notes: string | null; performed_at: string; workout_set_logs: SetLog[] }, sets: Map<string, SetLog[]>, copy: boolean): OwnWorkout {
  const groups = session.groups ? readGroups(session.groups, sets.size) : null;
  const exercises = [...sets.values()].map((logs, i) => ({
    ...(groups ? { group: groups[i] } : {}),
    id: logs[0].exercise_id ?? null, name: logs[0].exercise_name, name_en: logs[0].exercise_name_en,
    facts: { ...remembered(logs), ...(!copy && logs.some((l) => !l.measure && l.reps !== null) ? { unclassified: true } : {}) },
    rows: logs.map((l): SetRow => ({ kg: copy || l.weight_kg === null ? "" : String(Number(l.weight_kg)), reps: copy || (l.amount ?? l.reps) === null ? "" : String(l.amount ?? l.reps), ...(l.kind ? { kind: l.kind } : {}) })),
  }));
  if (copy) return newOwnWorkout(exercises, session.title || "");
  return { requestId: crypto.randomUUID(), sessionId: session.id, performedAt: session.performed_at, title: session.title || "", day: businessDate(session.performed_at), exercises, notes: session.notes || "" };
}
