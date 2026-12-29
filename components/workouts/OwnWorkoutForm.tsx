"use client";

import { useEffect, useMemo, useState } from "react";
import { addDays, businessDate } from "@/lib/businessTime";
import { plain } from "@/lib/foods";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { unitName, useLiftUnit } from "@/lib/liftUnit";
import { torontoLocalToIso } from "@/lib/progress";
import WeightInput, { UnitSwitch } from "@/components/workouts/WeightInput";
import { supabase } from "@/lib/supabaseClient";
import { type SavedSet, type SetLog } from "@/lib/workouts";
import IconButton from "@/components/workouts/IconButton";
import LastAndNext from "@/components/workouts/LastAndNext";
import { goalOf, nextWeights } from "@/lib/nextWeight";
import { SET_GRID, setBadge, setInput } from "@/components/workouts/setInputs";

type Row = { kg: string; reps: string };
type LibraryExercise = { id: string; name: string; name_en: string | null };
/** `target` is what the program or routine asks for, shown above the sets. */
export type OwnExercise = { id: string | null; name: string; name_en: string | null; rows: Row[]; target?: string; title?: string; guide?: string; how?: string; video?: string; /** Reps of each set, when they differ. */ reps?: number[]; /** Reps asked for, such as "10" or "8–12". */ goal?: string; timed?: boolean; /** Library names to swap to. */ swaps?: string[]; /** Set for a ticked piece of extra work. */ option?: string };
/** Extra work to tick, as in a program's GPP. */
export type OwnOption = { name: string; count: number; whole: boolean; exercises: OwnExercise[] };
/** `sessionId` is set when an earlier workout is being changed. */
export type OwnWorkout = { requestId: string; sessionId: string | null; performedAt: string | null; title: string; day: string; exercises: OwnExercise[]; notes: string; routineId?: string | null; options?: OwnOption[] };

const emptyRow = (): Row => ({ kg: "", reps: "" });
export const newOwnWorkout = (exercises: OwnExercise[] = [], title = ""): OwnWorkout => ({
  requestId: crypto.randomUUID(), sessionId: null, performedAt: null, title, day: businessDate(), exercises, notes: "",
});
const isEmpty = (w: OwnWorkout) => !w.title.trim() && !w.notes.trim() && !w.exercises.length;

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
  save: (workout: OwnWorkout, fields: { title: string; at: string | null; notes: string | null; exercises: unknown[] }) => Promise<{ id: string | null; error: string | null }>;
};
export const CLIENT_STORE: OwnStore = {
  hint: "own.hint",
  library: async () => ((await supabase.rpc("client_exercises")).data || []) as LibraryExercise[],
  save: async (workout, fields) => {
    const { data, error } = await supabase.rpc("save_own_workout", { p_request_id: workout.requestId, p_session_id: workout.sessionId, p_title: fields.title, p_performed_at: fields.at, p_notes: fields.notes, p_exercises: fields.exercises });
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
}: {
  userId: string;
  start: OwnWorkout;
  lastByName: Map<string, SetLog[]>;
  recent: { name: string; name_en: string | null }[];
  onSaved: (sets: SavedSet[], sessionId: string | null, changed: boolean) => void;
  onClose: () => void;
  store?: OwnStore;
}) {
  const { t, lang } = useI18n();
  const unit = useLiftUnit();
  const [workout, setWorkout] = useState(start);
  const [library, setLibrary] = useState<LibraryExercise[]>([]);
  const [query, setQuery] = useState("");
  const [swapping, setSwapping] = useState(-1);
  const [swapSearch, setSwapSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const editing = Boolean(workout.sessionId);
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
  const changeRows = (index: number, rows: Row[]) => change({ exercises: workout.exercises.map((e, i) => (i === index ? { ...e, rows } : e)) });
  const has = (name: string) => workout.exercises.some((e) => sameName(e.name, name) || sameName(e.name_en || "", name));

  function add(exercise: { id?: string | null; name: string; name_en: string | null }) {
    const known = library.find((l) => l.name === exercise.name);
    const name = exercise.name.trim().slice(0, 120);
    setQuery("");
    if (!name || has(name) || workout.exercises.length >= 30) return;
    const sets = Math.min(20, Math.max(1, lastByName.get(name)?.length || 3));
    change({ exercises: [...workout.exercises, { id: exercise.id ?? known?.id ?? null, name, name_en: exercise.name_en, rows: Array.from({ length: sets }, emptyRow) }] });
  }

  const libraryName = (e: { name: string; name_en: string | null }) => (lang === "en" ? e.name_en || e.name : e.name);
  const label = (e: { name: string; name_en: string | null; title?: string }) => e.title || libraryName(e);
  function pick(list: OwnExercise[], on: boolean) {
    const ids = list.map((e) => e.option);
    if (!on && workout.exercises.some((e) => e.option && ids.includes(e.option) && e.rows.some((r) => r.kg.trim() || r.reps.trim())) && !window.confirm(t("gpp.confirmRemove"))) return;
    change({ exercises: on ? [...workout.exercises, ...list] : workout.exercises.filter((e) => !e.option || !ids.includes(e.option)) });
  }
  const wanted = plain(query);
  const matches = useMemo(() => (wanted ? library.filter((e) => plain(`${e.name} ${e.name_en || ""}`).includes(wanted)).slice(0, 6) : []), [library, wanted]);
  const exact = library.some((e) => sameName(e.name, query) || sameName(e.name_en || "", query));
  const suggestions = recent.filter((e) => !has(e.name)).slice(0, 6);

  async function save() {
    const filled = workout.exercises.map((e) => ({ ...e, rows: e.rows.filter((r) => r.kg.trim() || r.reps.trim()) }));
    const numbers = filled.flatMap((e) => e.rows);
    if (numbers.some((r) => (r.kg.trim() && !(Number(r.kg) >= 0 && Number(r.kg) <= 1000)) || (r.reps.trim() && !(Number.isInteger(Number(r.reps)) && Number(r.reps) >= 0 && Number(r.reps) <= 200)))) {
      return setMessage(t("own.badNumber"));
    }
    const done = filled.filter((e) => e.rows.length);
    const skipped = filled.filter((e) => !e.rows.length);
    if (!done.length && !workout.notes.trim()) return setMessage(t("own.nothing"));
    if (skipped.length && !window.confirm(t("own.confirmSkipped", { names: skipped.map(label).join(", ") }))) return;
    if (!workout.day || workout.day > today) return setMessage(t("own.badDate"));

    // An unchanged day keeps its moment; today means now; an earlier day has no known hour, so noon.
    const kept = workout.performedAt && businessDate(workout.performedAt) === workout.day ? workout.performedAt : null;
    const at = kept || (workout.day === today ? new Date().toISOString() : torontoLocalToIso(`${workout.day}T12:00`));
    setBusy(true);
    setMessage("");
    const saved = await store.save(workout, {
      title: workout.title.trim() || t("own.defaultTitle"),
      at,
      notes: workout.notes.trim() || null,
      exercises: done.map((e) => ({ exercise_id: e.id, name: e.name, sets: e.rows.map((r) => ({ weight_kg: r.kg.trim() || null, reps: r.reps.trim() || null })) })),
    });
    setBusy(false);
    if (saved.error) return setMessage(`${t("own.notSaved")} ${saved.error}`);
    if (!editing) writeOwnDraft(userId, null);
    onSaved(
      done.flatMap((e) => e.rows.map((r) => ({ exercise_name: e.name, exercise_name_en: e.name_en, weight_kg: r.kg.trim() ? Number(r.kg) : null, reps: r.reps.trim() ? Number(r.reps) : null }))),
      saved.id,
      editing,
    );
  }

  function discard() {
    if (!window.confirm(t("own.confirmDiscard"))) return;
    writeOwnDraft(userId, null);
    onClose();
  }

  return (
    <section aria-label={t("own.title")}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm leading-6 text-zinc-300">{t(store.hint)}</p>
        <button type="button" onClick={onClose} className="min-h-12 shrink-0 rounded-xl border border-white/15 px-4 text-sm font-semibold text-white">{t(editing ? "workout.cancel" : "own.close")}</button>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]">
        <label className="min-w-0 text-sm text-zinc-300">{t("own.name")}
          <input value={workout.title} maxLength={120} placeholder={t("own.defaultTitle")} onChange={(e) => change({ title: e.target.value })} className={`${input} mt-1`} />
        </label>
        <label className="text-sm text-zinc-300">{t("workout.date")}
          <input type="date" value={workout.day} max={today} min={editing ? undefined : addDays(today, -31)} onChange={(e) => change({ day: e.target.value })} className={`${input} mt-1 [color-scheme:dark]`} />
        </label>
      </div>

      {workout.exercises.length ? <div className="mt-4 flex justify-end"><UnitSwitch /></div> : null}
      <ol className="mt-3 space-y-3">
        {workout.exercises.map((exercise, index) => {
          const last = lastByName.get(exercise.name);
          const next = nextWeights(last, exercise.rows.length, exercise.timed ? () => null : goalOf(exercise.goal, exercise.reps), unit);
          const firstKg = exercise.rows.find((r) => r.kg.trim())?.kg;
          return (
            <li key={`${exercise.name}-${index}`} className="rounded-3xl border border-white/10 bg-[#121212] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold text-white">{label(exercise)}</h3>
                  {exercise.title ? <p className="text-sm text-zinc-400">{libraryName(exercise)}</p> : null}
                  {exercise.target ? <p className="mt-0.5 text-sm text-zinc-300">{exercise.target}</p> : null}
                  {exercise.guide ? <p className="mt-1 text-sm font-medium leading-5 text-yellow-100">{exercise.guide}</p> : null}
                  {exercise.how ? <p className="mt-0.5 text-sm leading-5 text-zinc-300">{exercise.how}</p> : null}
                  {exercise.video ? <a href={exercise.video} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300 underline">{t("workout.watch")}</a> : null}
                  <LastAndNext last={last} next={next} />
                </div>
                <div className="flex shrink-0 gap-2">
                  {library.length ? <IconButton icon="swap" tone="gold" label={`${t("live.swap")}: ${label(exercise)}`} active={swapping === index} onClick={() => { setSwapSearch(""); setSwapping(swapping === index ? -1 : index); }} /> : null}
                  <IconButton icon="remove" label={`${t("workout.remove")} ${label(exercise)}`} onClick={() => { setSwapping(-1); change({ exercises: workout.exercises.filter((_, i) => i !== index) }); }} />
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
              <div className={SET_GRID}>
                <span aria-hidden="true">{t("plan.setNo")}</span><span>{t("lift.weight", { unit: unitName(unit) })}</span><span>{t(exercise.timed ? "plan.seconds" : "workout.reps")}</span>
                {exercise.rows.map((row, i) => (
                  <div key={i} className="contents">
                    <span aria-hidden="true" className={setBadge(Boolean(row.kg || row.reps))}>{i + 1}</span>
                    <WeightInput kg={row.kg} hintKg={next.kg[i]} label={`${label(exercise)} · ${i + 1}`} className={setInput(Boolean(row.kg))} onChange={(kg) => changeRows(index, exercise.rows.map((r, n) => (n === i ? { ...r, kg } : r)))} />
                    <input inputMode="numeric" value={row.reps} aria-label={`${label(exercise)} · ${i + 1} · ${t(exercise.timed ? "plan.seconds" : "workout.reps")}`} placeholder={String(exercise.reps?.[i] ?? (/^\d+$/.test(exercise.goal || "") ? exercise.goal : last?.[i]?.reps) ?? "")}
                      onChange={(e) => changeRows(index, exercise.rows.map((r, n) => (n === i ? { ...r, reps: e.target.value } : r)))} className={setInput(Boolean(row.reps))} />
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center gap-2">
                <IconButton icon="remove" label={t("draft.removeSet")} disabled={exercise.rows.length < 2} onClick={() => changeRows(index, exercise.rows.slice(0, -1))} />
                <span className="min-w-14 text-center text-sm font-semibold text-zinc-200">{t("sets.count", { count: exercise.rows.length })}</span>
                <IconButton icon="add" tone="gold" label={t("draft.addSet")} disabled={exercise.rows.length >= 20} onClick={() => changeRows(index, [...exercise.rows, emptyRow()])} />
                <span className="ml-auto"><IconButton icon="copyDown" label={t("draft.copyWeight")} disabled={!firstKg} onClick={() => changeRows(index, exercise.rows.map((r) => (r.kg.trim() ? r : { ...r, kg: firstKg! })))} /></span>
              </div>
            </li>
          );
        })}
      </ol>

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
        <label className="text-base font-semibold text-white">{t("own.addExercise")}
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
export function fromSession(session: { id: string; title: string | null; notes: string | null; performed_at: string; workout_set_logs: SetLog[] }, sets: Map<string, SetLog[]>, copy: boolean): OwnWorkout {
  const exercises = [...sets.values()].map((logs) => ({
    id: null, name: logs[0].exercise_name, name_en: logs[0].exercise_name_en,
    rows: logs.map((l) => (copy ? emptyRow() : { kg: l.weight_kg === null ? "" : String(Number(l.weight_kg)), reps: l.reps === null ? "" : String(l.reps) })),
  }));
  if (copy) return newOwnWorkout(exercises, session.title || "");
  return { requestId: crypto.randomUUID(), sessionId: session.id, performedAt: session.performed_at, title: session.title || "", day: businessDate(session.performed_at), exercises, notes: session.notes || "" };
}
