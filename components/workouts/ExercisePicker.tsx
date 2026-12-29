"use client";

import { useEffect, useState } from "react";
import { plainText } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { libraryName, type Exercise } from "@/lib/workouts";

const COLUMNS = "id, name, name_en, category, equipment, video_url, is_active";
// Shown at once the next time it opens, then read again: others add exercises too.
let cache: Exercise[] = [];

/** The chosen exercise as a field; tapping it opens the search below. */
export function ExerciseField({ name, onPick }: { name: string; onPick: (exercise: Exercise) => void }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  return (
    <div className="min-w-0 flex-1">
      <button type="button" aria-expanded={open} aria-label={`${t("workout.exercise")}: ${name || "—"}`} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border border-white/20 bg-black px-3 py-2 text-left text-base text-white"><span>{name || `${t("workout.exercise")}…`}</span><span aria-hidden="true" className="text-zinc-300">{open ? "▴" : "▾"}</span></button>
      {open ? <ExercisePicker onClose={() => setOpen(false)} onPick={(exercise) => { setOpen(false); onPick(exercise); }} /> : null}
    </div>
  );
}

/** Search the exercise library and take one, or create the one that is missing by its name. */
export default function ExercisePicker({ onPick, onClose, instead }: { onPick: (exercise: Exercise) => void; onClose: () => void; /** The exercise to replace: suggestions for it come first. */ instead?: { exerciseId: string | null; names?: string[] } }) {
  const { t, lang } = useI18n();
  const [list, setList] = useState<Exercise[]>(cache);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let alive = true;
    void supabase.from("workout_exercises").select(COLUMNS).eq("is_active", true).order("name").then(({ data }) => {
      if (!data) return;
      cache = data as Exercise[];
      if (alive) setList(cache);
    });
    return () => { alive = false; };
  }, []);
  const query = plainText(search.trim());
  const current = instead && list.find((x) => x.id === instead.exerciseId);
  // What the program names; without that, others for the same part of the body.
  const named = (instead?.names || []).map((n) => list.find((x) => x.name_en === n)).filter((x): x is Exercise => Boolean(x));
  const suggested = named.length ? named : current?.category ? list.filter((x) => x.category === current.category && x.id !== current.id).slice(0, 4) : [];
  const shown = (query ? list.filter((x) => plainText(`${x.name} ${x.name_en || ""}`).includes(query)) : list).slice(0, 60);
  const name = search.trim().replace(/\s+/g, " ").slice(0, 120);
  const exact = list.some((x) => [x.name, x.name_en || ""].some((other) => other.trim().toLowerCase() === name.toLowerCase()));

  async function create() {
    setBusy(true);
    setMessage("");
    const { data: auth } = await supabase.auth.getSession();
    let { data, error } = await supabase.from("workout_exercises").insert({ name, created_by: auth.session?.user.id ?? null }).select(COLUMNS).single();
    if (error?.code === "23505") {
      // Somebody added it meanwhile, or it was hidden from the library: use that one.
      ({ data, error } = await supabase.from("workout_exercises").select(COLUMNS).ilike("name", name.replace(/[\\%_]/g, "\\$&")).limit(1).single());
    }
    setBusy(false);
    if (error || !data) return setMessage(t("live.createFailed"));
    onPick(data as Exercise);
  }
  return (
    <div className="mt-2 rounded-xl border border-white/20 bg-[#141414] p-2">
      <div className="flex gap-2">
        <input type="search" autoFocus={!instead} value={search} maxLength={120} onChange={(e) => { setSearch(e.target.value); setMessage(""); }} aria-label={t("live.searchExercise")} placeholder={t("live.searchExercise")} className="min-h-12 w-full rounded-lg border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
        <button type="button" onClick={onClose} className="min-h-12 shrink-0 px-3 text-sm text-zinc-300">{t("common.cancel")}</button>
      </div>
      {!name && suggested.length ? (
        <div className="mt-2">
          <p className="px-1 text-sm font-semibold text-yellow-200">{t("swap.suggested")}</p>
          <div className="mt-1 flex flex-wrap gap-2">{suggested.map((x) => <button key={x.id} type="button" onClick={() => onPick(x)} className="min-h-12 rounded-xl border border-yellow-400/60 bg-yellow-400/10 px-3 text-left text-base font-semibold text-white">{libraryName(x, lang)}</button>)}</div>
        </div>
      ) : null}
      {name && !exact ? <button type="button" disabled={busy} onClick={() => void create()} className="mt-2 min-h-12 w-full rounded-lg border border-dashed border-yellow-400/60 px-3 py-2 text-left text-base font-semibold text-yellow-200 disabled:opacity-50">+ {t(busy ? "common.saving" : "live.create", { name })}</button> : null}
      {message ? <p role="alert" className="px-2 py-2 text-sm text-rose-200">{message}</p> : null}
      {!name ? <p className="px-2 pt-2 text-sm text-zinc-300">{t("live.createHint")}</p> : null}
      <ul className="mt-2 max-h-72 overflow-y-auto overscroll-contain">
        {shown.map((x) => <li key={x.id}><button type="button" onClick={() => onPick(x)} className="min-h-12 w-full rounded-lg px-2 py-2 text-left text-base text-white hover:bg-white/10">{libraryName(x, lang)}</button></li>)}
      </ul>
      {list.length && !shown.length ? <p className="px-2 py-4 text-sm text-zinc-300">{t("live.noExercise")}</p> : null}
    </div>
  );
}
