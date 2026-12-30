"use client";

import { useEffect, useState, type ReactNode } from "react";
import { plainText } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { rowNames } from "@/lib/workoutPlan";
import type { ClientWorkoutItem } from "@/lib/workouts";
import IconButton from "@/components/workouts/IconButton";

export type Choice = { id: string; name: string; name_en: string | null };
const field = "min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** One exercise of a program someone follows alone, with a pencil to change it in their own copy. */
export default function EditExercise({ dayId, item, library, onSaved, children }: { dayId: string; item: ClientWorkoutItem; library: () => Promise<Choice[]>; onSaved: () => Promise<unknown>; children: ReactNode }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const title = rowNames(item, lang).title;
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">{children}</div>
        <IconButton icon="edit" tone="gold" label={t("edit.exercise", { name: title })} active={open} onClick={() => setOpen(!open)} />
      </div>
      {open ? <Editor dayId={dayId} item={item} library={library} onSaved={async () => { await onSaved(); setOpen(false); }} /> : null}
    </>
  );
}

function Editor({ dayId, item, library, onSaved }: { dayId: string; item: ClientWorkoutItem; library: () => Promise<Choice[]>; onSaved: () => Promise<void> }) {
  const { t, lang } = useI18n();
  const [list, setList] = useState<Choice[]>([]);
  const [chosen, setChosen] = useState<{ id: string | null; label: string }>({ id: item.exercise_id, label: rowNames(item, lang).title });
  const [search, setSearch] = useState("");
  const [sets, setSets] = useState(String(item.sets));
  const [reps, setReps] = useState(item.reps);
  const [following, setFollowing] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let alive = true;
    void library().then((rows) => { if (alive) setList(rows); });
    return () => { alive = false; };
  }, [library]);
  const nameOf = (x: Choice) => (lang === "en" ? x.name_en || x.name : x.name);
  const query = plainText(search.trim());
  const swaps = item.plan?.substitution_candidates_en || [];
  const shown = query ? list.filter((x) => plainText(`${x.name} ${x.name_en || ""}`).includes(query)).slice(0, 8) : list.filter((x) => x.name_en && swaps.includes(x.name_en));

  async function send(remove: boolean) {
    if (remove && !window.confirm(t("edit.confirmRemove", { name: chosen.label }))) return;
    setBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("edit_my_program_exercise", { p_day_id: dayId, p_item_id: item.id, p_exercise_id: chosen.id, p_sets: Number(sets) || 0, p_reps: reps.trim(), p_remove: remove, p_following: following });
    if (error) { setBusy(false); return setMessage(error.message); }
    await onSaved();
  }
  return (
    <div className="mt-2 space-y-3 rounded-2xl border border-yellow-400/40 bg-black/60 p-3">
      <p className="text-base font-semibold text-white">{chosen.label}</p>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("edit.swapTo")} placeholder={t("edit.swapTo")} className={field} />
      {!query && shown.length ? <p className="text-sm font-semibold text-yellow-200">{t("swap.suggested")}</p> : null}
      {shown.length ? <div className="flex flex-wrap gap-2">{shown.map((x) => <button key={x.id} type="button" onClick={() => { setChosen({ id: x.id, label: nameOf(x) }); setSearch(""); }} className={`min-h-12 rounded-xl border px-3 text-left text-base font-semibold ${chosen.id === x.id ? "border-yellow-400 bg-yellow-400 text-black" : "border-yellow-400/60 bg-yellow-400/10 text-white"}`}>{nameOf(x)}</button>)}</div>
        : query && list.length ? <p className="text-sm text-zinc-300">{t("live.noExercise")}</p> : null}
      <div className="grid grid-cols-2 gap-3">
        <label className="text-sm text-zinc-300">{t("edit.sets")}<input inputMode="numeric" value={sets} onChange={(e) => setSets(e.target.value.replace(/\D/g, "").slice(0, 2))} className={`${field} mt-1`} /></label>
        <label className="text-sm text-zinc-300">{t("workout.reps")}<input value={reps} maxLength={20} onChange={(e) => setReps(e.target.value)} className={`${field} mt-1`} /></label>
      </div>
      <label className="flex min-h-12 items-center gap-3 text-sm leading-5 text-zinc-200"><input type="checkbox" checked={following} onChange={(e) => setFollowing(e.target.checked)} className="h-6 w-6 shrink-0 accent-yellow-400" />{t("edit.following")}</label>
      {message ? <p role="alert" className="text-sm text-rose-200">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void send(false)} className="min-h-12 flex-1 rounded-xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-50">{t(busy ? "common.saving" : "common.save")}</button>
        <button type="button" disabled={busy} onClick={() => void send(true)} className="min-h-12 rounded-xl border border-rose-300/40 px-4 text-sm font-semibold text-rose-200 disabled:opacity-50">{t("workout.remove")}</button>
      </div>
    </div>
  );
}
