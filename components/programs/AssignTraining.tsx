"use client";

import { useState } from "react";
import ProgramFinder, { useProgramFacts } from "@/components/library/ProgramFinder";
import DayRows, { EndSelect, ExercisePreview, type DayDraft } from "@/components/programs/DayRows";
import { OptionalBlocks, ProgramDetails } from "@/components/workouts/WorkoutPlan";
import { useI18n } from "@/lib/i18n";
import { trackName } from "@/lib/workoutPlan";
import { assignWorkouts, newRequestId, programError } from "@/lib/programApi";
import { inTrainingOrder, NO_FILTER, type ClientProgram, type Program, type ProgramFilter } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { byProgram, inLanguage, type Exercise, type Template, type WorkoutMode } from "@/lib/workouts";

const field = "min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const main = "min-h-14 flex-1 rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-40";

/** One place to give training to a client: a whole program, or one or more single workouts. */
export default function AssignTraining({ clientId, current, templates, programs, exercises, preset, onDone, onClose }: {
  clientId: string;
  current: ClientProgram | null;
  templates: Template[];
  programs: Program[];
  exercises: Map<string, Exercise>;
  /** Program to open at once, chosen in the library. */
  preset?: string;
  /** `start` is the new workout to record now. */
  onDone: (start?: string) => void;
  onClose?: () => void;
}) {
  const { t, lang } = useI18n();
  const facts = useProgramFacts();
  const byId = new Map(templates.map((x) => [x.id, x]));
  // A program with tracks (GM, GM+) is given one track at a time; the coach always chooses which.
  const tracksOf = (name: string) => [...new Set(templates.filter((x) => x.program === name).map((x) => x.track_key).filter((x): x is string => Boolean(x)))].sort();
  const daysOf = (name: string, track: string | null) => templates.filter((x) => x.program === name && (tracksOf(name).length === 0 || x.track_key === track));
  const draftOf = (name: string, track: string | null = null): DayDraft[] =>
    inTrainingOrder(daysOf(name, track)).map((x) => ({ key: x.id, template_id: x.id, title: x.title, title_en: x.title_en || null, mode: "pt", counts: !x.program_extra, on: !x.plan?.optional_session }));
  const endOf = (name: string, track: string | null = null) => {
    // One cycle is one week only when the source trains every main workout once a week.
    const info = programs.find((p) => p.name === name);
    return info?.weeks && info.days_per_week === daysOf(name, track).filter((x) => !x.program_extra).length ? info.weeks : null;
  };
  const valid = preset && templates.some((x) => x.program === preset) ? preset : null;
  const [tab, setTab] = useState<"program" | "single">("program");
  const [filter, setFilter] = useState<ProgramFilter>(NO_FILTER);
  const [query, setQuery] = useState("");
  const [name, setName] = useState<string | null>(valid);
  const [track, setTrack] = useState<string | null>(null);
  const [optional, setOptional] = useState<Record<string, number[]>>({});
  const [rows, setRows] = useState<DayDraft[]>(() => (valid ? draftOf(valid) : []));
  const [end, setEnd] = useState<number | null>(() => (valid ? endOf(valid) : null));
  const [replace, setReplace] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [mode, setMode] = useState<WorkoutMode>("pt");
  // The same key until something was assigned, so a second tap or a retry never makes a second copy.
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const info = programs.find((p) => p.name === name);
  const chosen = rows.filter((r) => r.on);
  const text = query.trim().toLowerCase();
  const matches = (...parts: (string | null | undefined)[]) => !text || parts.filter(Boolean).join(" ").toLowerCase().includes(text);
  const titleOf = (code: string | null) => { const p = programs.find((x) => x.name === code); return inLanguage(lang, p?.title, p?.title_en) || code || t("lib.others"); };
  const shownPrograms = programs.filter((p) => matches(p.name, p.title, p.title_en, p.goal, p.goal_en));
  const counts = new Map(byProgram(templates).filter(([code]) => code && (shownPrograms.some((p) => p.name === code) || (!programs.some((p) => p.name === code) && matches(code)))).map(([code, group]) => [code as string, group.length]));

  function open(code: string | null) {
    setName(code);
    setError("");
    setReplace(false);
    setTrack(null);
    setRequestId(newRequestId());
    if (code) { setRows(draftOf(code)); setEnd(endOf(code)); }
  }
  function chooseTrack(next: string) {
    setTrack(next);
    setError("");
    setRequestId(newRequestId());
    setRows(draftOf(name!, next).map((r) => ({ ...r, mode })));
    setEnd(endOf(name!, next));
  }
  function setAllModes(next: WorkoutMode) {
    setMode(next);
    setRows((list) => list.map((r) => ({ ...r, mode: next })));
  }
  function fail(problem: { message: string; code?: string }) {
    const said = programError(problem);
    setError("key" in said ? t(said.key) : said.text);
  }

  async function assignProgram() {
    setBusy(true);
    setError("");
    const { error: problem } = await supabase.rpc("assign_client_program", {
      p_request_id: requestId, p_client_id: clientId, p_program: name, p_end_after: end, p_replace: current?.id ?? null,
      p_days: chosen.map((r) => ({ template_id: r.template_id, mode: r.mode, counts: r.counts, optional_blocks: r.optional || [] })),
    });
    setBusy(false);
    if (problem) return fail(problem);
    onDone();
  }
  async function assignSingles(start: boolean) {
    setBusy(true);
    setError("");
    const { ids, error: problem } = await assignWorkouts({ requestId, clientId, items: picked.map((id) => ({ template_id: id, mode, optional_blocks: optional[id] || [] })), confirmDuplicate: (titles) => window.confirm(t("prog.duplicate", { titles })) });
    setBusy(false);
    if (problem) return fail(problem);
    if (ids) onDone(start ? ids[0] : undefined);
  }

  const modes = (
    <div role="radiogroup" aria-label={t("prog.mode")} className="mt-3 grid grid-cols-2 gap-2">
      {(["pt", "self"] as const).map((m) => (
        <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setAllModes(m)} className={`min-h-14 rounded-xl border px-3 py-2 text-left text-sm ${mode === m ? "border-yellow-400 bg-yellow-400/10" : "border-white/15"}`}>
          <span className="block font-semibold">{t(m === "pt" ? "workout.modePt" : "workout.modeSelf")}</span>
          <span className="block text-zinc-400">{t(m === "pt" ? "workout.modePtHint" : "workout.modeSelfHint")}</span>
        </button>
      ))}
    </div>
  );

  return (
    <section className="mt-4 rounded-3xl border border-yellow-400/40 bg-[#111] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t("prog.assignTitle")}</h2>
        {onClose ? <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm text-zinc-300 underline">{t("common.cancel")}</button> : null}
      </div>
      {name === null ? (
        <>
          <div role="tablist" className="mt-2 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.06] p-1">
            {(["program", "single"] as const).map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setError(""); }} className={`min-h-11 rounded-xl text-sm font-semibold ${tab === id ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(id === "program" ? "prog.tabProgram" : "prog.tabSingle")}</button>)}
          </div>
          <input aria-label={t("prog.search")} placeholder={t("prog.search")} value={query} onChange={(e) => setQuery(e.target.value)} className={`${field} mt-3`} />
        </>
      ) : null}

      {name !== null ? (
        <>
          <button type="button" onClick={() => open(null)} className="min-h-11 text-sm font-semibold text-yellow-300">{t("prog.back")}</button>
          <h3 className="text-xl font-semibold leading-7">{titleOf(name)}</h3>
          {info ? (
            <>
              <p className="mt-1 text-sm leading-6 text-zinc-200">{inLanguage(lang, info.goal, info.goal_en)}</p>
              {facts(info) ? <p className="mt-1 text-sm text-zinc-300">{facts(info)}</p> : null}
              {info.how_to ? <p className="mt-1 text-sm leading-6 text-zinc-400">{inLanguage(lang, info.how_to, info.how_to_en)}</p> : null}
            </>
          ) : null}
          {info?.details ? <ProgramDetails details={info.details} sessionName={(key) => { const found = templates.find((x) => x.plan?.session_key === key); return found ? inLanguage(lang, found.title, found.title_en) : key; }} /> : null}
          {tracksOf(name).length ? (
            <div role="radiogroup" aria-label={t("plan.chooseTrack")} className="mt-3">
              <p className="text-sm font-semibold">{t("plan.chooseTrack")}</p>
              <div className="mt-1 grid grid-cols-2 gap-2">
                {tracksOf(name).map((key) => <button key={key} type="button" role="radio" aria-checked={track === key} onClick={() => chooseTrack(key)} className={`min-h-14 rounded-xl border px-3 text-lg font-bold ${track === key ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/25"}`}>{trackName(key)}</button>)}
              </div>
              {info?.details?.schedule?.tracks.filter((x) => x.track_key === track).map((x) => <p key={x.track_key} className="mt-2 text-sm leading-6 text-zinc-300">{x.selection_rule}</p>)}
            </div>
          ) : null}
          {modes}
          <h4 className="mt-4 font-semibold">{t("prog.days")}</h4>
          <p className={`mt-1 text-sm leading-6 ${rows.some((r) => r.counts && !byId.get(r.template_id || "")?.program_day) ? "text-amber-200" : "text-zinc-400"}`}>{t(rows.some((r) => r.counts && !byId.get(r.template_id || "")?.program_day) ? "prog.orderUnknown" : "prog.orderHint")}</p>
          <DayRows rows={rows} onChange={setRows} templates={byId} exercises={exercises} removable={false} />
          <EndSelect value={end} onChange={setEnd} />
          {current ? (
            <div className="mt-3 rounded-2xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm leading-6 text-amber-50">
              <p>{t("prog.replaceWarn", { title: inLanguage(lang, current.title, current.title_en), done: current.done, total: current.total, cycle: current.cycle })}</p>
              <label className="flex min-h-11 items-center gap-3 font-semibold"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="h-5 w-5 accent-yellow-400" />{t("prog.replaceYes")}</label>
            </div>
          ) : null}
          {error ? <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p> : null}
          <div className="mt-4 flex"><button type="button" disabled={busy || !chosen.some((r) => r.counts) || Boolean(current && !replace)} onClick={assignProgram} className={main}>{busy ? t("common.saving") : t("prog.assignProgram", { count: chosen.length })}</button></div>
        </>
      ) : tab === "program" ? (
        <div className="mt-4"><ProgramFinder programs={shownPrograms} counts={counts} filter={filter} onFilter={setFilter} onOpen={open} /></div>
      ) : (
        <>
          <div className="mt-2 max-h-[55vh] overflow-y-auto overscroll-contain">
            {byProgram(templates).map(([code, group]) => {
              const shown = inTrainingOrder(group.filter((x) => matches(x.title, x.title_en, x.goal, x.goal_en, titleOf(code))));
              return shown.length ? (
                <div key={code || "other"} className="mt-3">
                  <h3 className="text-sm font-semibold text-yellow-300">{titleOf(code)}</h3>
                  <ul>
                    {shown.map((x) => (
                      <li key={x.id} className="border-b border-white/10 py-1">
                        <label className="flex min-h-12 items-center gap-3">
                          <input type="checkbox" checked={picked.includes(x.id)} onChange={(e) => { setRequestId(newRequestId()); setPicked(e.target.checked ? [...picked, x.id].slice(0, 14) : picked.filter((id) => id !== x.id)); }} className="h-5 w-5 shrink-0 accent-yellow-400" />
                          <span className="min-w-0"><span className="block font-semibold leading-6">{inLanguage(lang, x.title, x.title_en)}</span>{x.goal ? <span className="block text-sm text-zinc-400">{inLanguage(lang, x.goal, x.goal_en)}</span> : null}</span>
                        </label>
                        {picked.includes(x.id) ? <div className="pl-8"><OptionalBlocks template={x} exercises={exercises} chosen={optional[x.id] || []} onChange={(blocks) => { setRequestId(newRequestId()); setOptional({ ...optional, [x.id]: blocks }); }} /><ExercisePreview template={x} exercises={exercises} /></div> : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null;
            })}
          </div>
          {picked.length ? modes : null}
          {error ? <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" disabled={busy || !picked.length} onClick={() => assignSingles(false)} className={main}>{busy ? t("common.saving") : t("prog.assignSingle", { count: picked.length })}</button>
            {picked.length === 1 ? <button type="button" disabled={busy} onClick={() => assignSingles(true)} className="min-h-14 flex-1 rounded-2xl border border-yellow-400/60 px-4 text-sm font-bold text-yellow-300">{t("prog.assignStart")}</button> : null}
          </div>
        </>
      )}
    </section>
  );
}
