"use client";

import { useEffect, useState } from "react";
import type { OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import { plainText } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { fromRoutine, type Routine } from "@/lib/myFitness";
import { supabase } from "@/lib/supabaseClient";
import { prescription, rowNames, trackName } from "@/lib/workoutPlan";
import { inLanguage } from "@/lib/workouts";

type Workout = { id: string; title: string; title_en: string | null; track: string | null; extra: boolean; exercises: number };
type Program = { name: string; title: string; title_en: string | null; goal: string | null; goal_en: string | null; weeks: number | null; days_per_week: number | null; workouts: Workout[] };
export type Mine = { id: string; title: string; title_en: string | null; own: boolean } | null;

/**
 * The library for someone who trains alone, a client or a trainer: choose a program and it is theirs,
 * or do just one of its workouts. `onProgram` returns an error text, or nothing when it has started.
 */
export default function LibraryStart({ current, onContinue, wanted, onProgram, onWorkout }: { current?: string; /** Opens the next workout of the current program. */ onContinue?: { label: string; open: () => void }; /** Program to show opened. */ wanted?: string | null; onProgram: (name: string, track: string | null) => Promise<string | void>; onWorkout: (workout: OwnWorkout) => void }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<{ mine: Mine; programs: Program[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState(wanted || "");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [details, setDetails] = useState<Record<string, Routine>>({});

  useEffect(() => {
    let alive = true;
    void supabase.rpc("library_to_train").then(({ data: rows, error }) => { if (!alive) return; if (error) setFailed(true); else setData(rows as { mine: Mine; programs: Program[] }); });
    return () => { alive = false; };
  }, []);

  async function detail(id: string) {
    if (details[id]) return details[id];
    const { data: row, error } = await supabase.rpc("library_workout", { p_template_id: id });
    if (error || !row) { setMessage(t("common.unavailable")); return null; }
    setDetails((all) => ({ ...all, [id]: row as Routine }));
    return row as Routine;
  }
  async function start(name: string, track: string | null) {
    setBusy(true);
    setMessage("");
    const problem = await onProgram(name, track);
    setBusy(false);
    if (problem) setMessage(problem);
  }
  async function single(id: string) {
    setBusy(true);
    setMessage("");
    const workout = await detail(id);
    setBusy(false);
    if (workout) onWorkout({ ...fromRoutine(workout, t, lang), routineId: null });
  }

  if (failed) return <p className="mt-3 text-base text-zinc-200">{t("common.unavailable")}</p>;
  if (!data) return <div className="mt-3 h-48 animate-pulse rounded-2xl bg-white/[0.06]" aria-hidden="true" />;
  const fromCoach = data.mine && !data.mine.own ? inLanguage(lang, data.mine.title, data.mine.title_en) : "";
  const query = plainText(search.trim());
  const shown = data.programs.filter((p) => !query || plainText(`${p.title} ${p.title_en || ""} ${p.goal || ""} ${p.goal_en || ""}`).includes(query));
  return (
    <div>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("pick.search")} placeholder={t("pick.search")} className="mt-3 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none placeholder:text-zinc-400 focus:border-yellow-400" />
      {fromCoach ? <p className="mt-3 rounded-xl border border-white/20 p-3 text-sm leading-6 text-zinc-200">{t("pick.coach", { name: fromCoach })}</p> : null}
      <ul className="mt-3 space-y-2">
        {shown.map((program) => {
          const main = program.workouts.filter((w) => !w.extra);
          const tracks = [...new Set(main.map((w) => w.track).filter((x): x is string => Boolean(x)))];
          const isOpen = open === program.name;
          const mine = current === program.name;
          return (
            <li key={program.name} className={`rounded-2xl border bg-black/40 ${isOpen ? "border-yellow-400/60" : "border-white/15"}`}>
              <button type="button" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? "" : program.name); setMessage(""); }} className="flex min-h-16 w-full items-center justify-between gap-3 px-4 py-3 text-left">
                <span className="min-w-0"><span className="block text-lg font-semibold leading-6 text-white">{inLanguage(lang, program.title, program.title_en)}</span><span className="block text-sm text-zinc-300">{[program.weeks ? t("pick.weeks", { count: program.weeks }) : "", t("my.days", { count: main.length })].filter(Boolean).join(" · ")}</span></span>
                <span aria-hidden="true" className="text-xl text-yellow-300">{isOpen ? "−" : "+"}</span>
              </button>
              {isOpen ? (
                <div className="px-4 pb-4">
                  {program.goal ? <p className="mb-3 whitespace-pre-line text-sm leading-6 text-zinc-200">{inLanguage(lang, program.goal, program.goal_en)}</p> : null}
                  {message ? <p role="alert" className="mb-3 rounded-xl border border-rose-400/40 bg-rose-400/10 p-3 text-sm text-rose-100">{message}</p> : null}
                  {mine ? (
                    <div className="grid gap-2"><p className="text-base font-semibold text-emerald-300">{t("pick.current")}</p>{onContinue ? <button type="button" onClick={onContinue.open} className="min-h-14 rounded-2xl bg-yellow-400 px-4 text-lg font-bold text-black">{onContinue.label}</button> : null}</div>
                  ) : fromCoach ? null : (
                    <div className="grid gap-2">{(tracks.length ? tracks : [null]).map((track) => <button key={track || "all"} type="button" disabled={busy} onClick={() => void start(program.name, track)} className="min-h-14 rounded-2xl bg-yellow-400 px-4 text-lg font-bold text-black disabled:opacity-50">{t(busy ? "common.loading" : "pick.start")}{track ? ` · ${trackName(track)}` : ""}</button>)}</div>
                  )}
                  <details className="mt-2" open={Boolean(fromCoach)}>
                    <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold text-yellow-300">{t("pick.oneOnly")}</summary>
                    <ul className="divide-y divide-white/10">
                      {program.workouts.map((w) => (
                        <li key={w.id} className="py-1">
                          <div className="flex items-center justify-between gap-3">
                            <details className="min-w-0 flex-1" onToggle={(e) => { if (e.currentTarget.open) void detail(w.id); }}>
                              <summary className="flex min-h-12 cursor-pointer items-center text-base text-white"><span>{inLanguage(lang, w.title, w.title_en)}{w.track ? ` · ${trackName(w.track)}` : ""}</span></summary>
                              <ul className="space-y-1 pb-2 text-sm text-zinc-300">{details[w.id]?.items.filter((i) => !i.plan?.block.choose).map((i) => <li key={i.id}>{rowNames(i, lang).title}{i.reps ? ` · ${prescription(i, t)}` : ""}</li>)}</ul>
                            </details>
                            <button type="button" disabled={busy} onClick={() => void single(w.id)} className="min-h-11 shrink-0 self-start rounded-xl border border-yellow-400/60 px-3 text-sm font-bold text-yellow-200 disabled:opacity-50">{t("prog.start")}</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </details>
                </div>
              ) : null}
            </li>
          );
        })}
        {!shown.length ? <li className="py-3 text-base text-zinc-300">{t("live.noWorkout")}</li> : null}
      </ul>
    </div>
  );
}
