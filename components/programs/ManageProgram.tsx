"use client";

import { useState } from "react";
import DayRows, { EndSelect, type DayDraft } from "@/components/programs/DayRows";
import { useI18n } from "@/lib/i18n";
import { programError } from "@/lib/programApi";
import { inTrainingOrder, type ClientProgram, type Program } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { byProgram, inLanguage, type ClientWorkout, type Exercise, type Template } from "@/lib/workouts";

/** Order, who records, extra work, added and removed workouts, pause and end. Exercises are edited in each workout. */
export default function ManageProgram({ program, singles, templates, programs, exercises, onSaved, onSwitch, onClose }: {
  program: ClientProgram;
  /** The client's workouts outside the program, which can join it. */
  singles: ClientWorkout[];
  templates: Template[];
  programs: Program[];
  exercises: Map<string, Exercise>;
  onSaved: (message: string, keepOpen?: boolean) => void;
  onSwitch: () => void;
  onClose: () => void;
}) {
  const { t, lang } = useI18n();
  const [rows, setRows] = useState<DayDraft[]>(() => program.days.map((d) => ({ key: d.id, id: d.id, title: d.title, title_en: d.title_en, mode: d.mode, counts: d.counts, on: true })));
  const [end, setEnd] = useState(program.end_after);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = inLanguage(lang, program.title, program.title_en);
  const free = singles.filter((w) => !rows.some((r) => r.id === w.id));
  const button = "min-h-12 rounded-2xl border border-white/20 px-4 text-sm font-semibold disabled:opacity-40";

  async function run(name: string, args: Record<string, unknown>) {
    setBusy(true);
    setError("");
    const { error: problem } = await supabase.rpc(name, { p_id: program.id, p_expected_updated_at: program.updated_at, ...args });
    setBusy(false);
    if (!problem) return onSaved(t("prog.saved"));
    const said = programError(problem);
    const text = "key" in said ? t(said.key) : said.text;
    if (/PROGRAM_CHANGED/.test(problem.message)) return onSaved(text);
    setError(text);
  }
  const setStatus = (status: string, question?: string) => (!question || window.confirm(question) ? void run("set_client_program_status", { p_status: status }) : undefined);

  function add(value: string) {
    const [kind, id] = value.split(":");
    const single = kind === "own" ? singles.find((w) => w.id === id) : undefined;
    const template = kind === "lib" ? templates.find((x) => x.id === id) : undefined;
    if (single) setRows([...rows, { key: single.id, id: single.id, title: single.title, title_en: single.title_en || null, mode: single.mode, counts: true, on: true }]);
    if (template) setRows([...rows, { key: `${template.id}-${rows.length}-${Date.now()}`, template_id: template.id, title: template.title, title_en: template.title_en || null, mode: "pt", counts: !template.program_extra, on: true }]);
  }

  return (
    <section className="mt-3 rounded-3xl border border-white/15 bg-[#111] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{t("prog.editTitle")}</h2>
        <button type="button" onClick={onClose} className="min-h-11 px-2 text-sm text-zinc-300 underline">{t("common.cancel")}</button>
      </div>
      <DayRows rows={rows} onChange={setRows} templates={new Map(templates.map((x) => [x.id, x]))} exercises={exercises} removable />
      <label className="mt-3 block text-sm text-zinc-300">{t("prog.add")}
        <select value="" disabled={rows.length >= 14} onChange={(e) => add(e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white">
          <option value="">…</option>
          {free.length ? <optgroup label={t("prog.addOwn")}>{free.map((w) => <option key={w.id} value={`own:${w.id}`}>{inLanguage(lang, w.title, w.title_en)}</option>)}</optgroup> : null}
          {byProgram(templates).map(([code, group]) => {
            const info = programs.find((p) => p.name === code);
            return <optgroup key={code || "other"} label={`${t("prog.addLibrary")}: ${inLanguage(lang, info?.title, info?.title_en) || code || t("lib.others")}`}>{inTrainingOrder(group).map((x) => <option key={x.id} value={`lib:${x.id}`}>{inLanguage(lang, x.title, x.title_en)}</option>)}</optgroup>;
          })}
        </select>
      </label>
      <EndSelect value={end} onChange={setEnd} min={program.cycle} />
      {error ? <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p> : null}
      <button type="button" disabled={busy || !rows.some((r) => r.counts)} onClick={() => run("save_client_program", { p_end_after: end, p_days: rows.map((r) => ({ id: r.id ?? null, template_id: r.template_id ?? null, mode: r.mode, counts: r.counts })) })} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-40">{t(busy ? "common.saving" : "common.save")}</button>
      <div className="mt-4 grid grid-cols-2 gap-2 border-t border-white/10 pt-4">
        <button type="button" disabled={busy} onClick={() => setStatus(program.status === "paused" ? "active" : "paused")} className={button}>{t(program.status === "paused" ? "prog.resume" : "prog.pause")}</button>
        <button type="button" disabled={busy} onClick={onSwitch} className={button}>{t("prog.switch")}</button>
        <button type="button" disabled={busy} onClick={() => setStatus("completed", t("prog.confirmComplete", { title }))} className={button}>{t("prog.complete")}</button>
        <button type="button" disabled={busy} onClick={() => setStatus("archived", t("prog.confirmArchive", { title }))} className={`${button} text-rose-200`}>{t("prog.archive")}</button>
      </div>
    </section>
  );
}
