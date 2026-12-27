"use client";

import { useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { assignWorkouts, newRequestId, programError } from "@/lib/programApi";
import { OptionalBlocks, PlanRows, SessionNotes } from "@/components/workouts/WorkoutPlan";
import { inLanguage, isSupportWork, libraryName, sortItems, type Exercise, type Template, type WorkoutMode } from "@/lib/workouts";

type Client = { id: string; full_name: string };
const button = "min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold";
const field = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** One library workout: what it is for, its exercises, and giving it to a client. `clients` is null for readers. */
export default function TemplateCard({ template, program, exercises, clients, onEdit, onDuplicate, onAssigned }: { template: Template; program?: string; exercises: Map<string, Exercise>; clients: Client[] | null; onEdit?: () => void; onDuplicate?: () => void; onAssigned: (client: Client) => void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [optional, setOptional] = useState<number[]>([]);
  const [clientId, setClientId] = useState("");
  const [mode, setMode] = useState<WorkoutMode>("pt");
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const items = sortItems(template.workout_template_items);
  const main = items.filter((i) => !isSupportWork(exercises.get(i.exercise_id)));
  const support = items.filter((i) => isSupportWork(exercises.get(i.exercise_id)));
  const title = inLanguage(lang, template.title, template.title_en);
  const goal = inLanguage(lang, template.goal, template.goal_en);
  const original = template.source?.original_title;

  async function assign() {
    const client = clients?.find((c) => c.id === clientId);
    if (!client) return;
    setBusy(true);
    setError("");
    const { ids, error: failure } = await assignWorkouts({ requestId, clientId: client.id, items: [{ template_id: template.id, mode, optional_blocks: optional }], confirmDuplicate: (titles) => window.confirm(t("prog.duplicate", { titles })) });
    setBusy(false);
    if (failure) {
      const said = programError(failure);
      return setError("key" in said ? t(said.key) : said.text);
    }
    if (!ids) return;
    setRequestId(newRequestId());
    setAssigning(false);
    setOptional([]);
    setClientId("");
    onAssigned(client);
  }

  const list = (rows: typeof items) => (
    <ol className="mt-1 divide-y divide-white/10">
      {rows.map((item, index) => {
        const exercise = exercises.get(item.exercise_id);
        return (
          <li key={item.id || index} className="py-2 text-sm">
            <div className="flex justify-between gap-3">
              <span className="font-semibold">{exercise ? libraryName(exercise, lang) : "?"}</span>
              <span className="shrink-0 tabular-nums text-zinc-300">{item.sets} × {item.reps}{item.rest_seconds ? ` · ${t("workout.restShort", { seconds: item.rest_seconds })}` : ""}</span>
            </div>
            {item.notes ? <p className="mt-0.5 leading-5 text-zinc-400">{item.notes}</p> : null}
            {exercise?.video_url ? <a href={exercise.video_url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-yellow-300 underline">{t("workout.watch")}</a> : null}
          </li>
        );
      })}
    </ol>
  );

  return (
    <li className="rounded-3xl border border-white/10 bg-[#111] p-4">
      {program ? <p className="text-sm font-semibold text-yellow-300">{program}</p> : null}
      <h3 className="text-lg font-semibold leading-6">{title}{template.status === "draft" ? <span className="ml-2 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-semibold text-amber-200">{t("plan.draft")}</span> : null}</h3>
      {template.plan ? <p className="mt-1 text-sm leading-6 text-zinc-300">{inLanguage(lang, template.description, template.description_en)}</p> : null}
      {goal ? <p className="mt-1 text-sm text-zinc-200">{goal}</p> : null}
      <p className="mt-1 text-sm text-zinc-400">{[t("workout.itemsCount", { count: items.length }), template.minutes ? t("lib.minutesShort", { count: template.minutes }) : "", template.level ? t(`workout.level.${template.level}` as MessageKey) : ""].filter(Boolean).join(" · ")}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {clients && template.status !== "draft" ? <button type="button" aria-expanded={assigning} onClick={() => setAssigning(!assigning)} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("lib.assign")}</button> : null}
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={button}>{t(open ? "lib.hideList" : "lib.view")}</button>
        {onEdit ? <button type="button" onClick={onEdit} className={`${button} text-zinc-300`}>{t("workout.edit")}</button> : null}
        {onDuplicate ? <button type="button" onClick={onDuplicate} className={`${button} text-zinc-300`}>{t("workout.duplicate")}</button> : null}
      </div>

      {assigning && clients ? (
        <div className="mt-4 border-t border-white/10 pt-4">
          {clients.length ? (
            <>
              <label className="block text-sm text-zinc-300">{t("lib.assignTo", { title })}
                <select value={clientId} onChange={(e) => { setClientId(e.target.value); setRequestId(newRequestId()); }} className={field}>
                  <option value="">{t("common.client")}…</option>
                  {clients.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
                </select>
              </label>
              <OptionalBlocks template={template} exercises={exercises} chosen={optional} onChange={(blocks) => { setOptional(blocks); setRequestId(newRequestId()); }} />
              <div role="radiogroup" aria-label={t("workout.mode")} className="mt-3 grid grid-cols-2 gap-2">
                {(["pt", "self"] as const).map((m) => (
                  <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`min-h-14 rounded-xl border px-3 py-2 text-left text-sm ${mode === m ? "border-yellow-400 bg-yellow-400/10" : "border-white/15"}`}>
                    <span className="block font-semibold">{t(m === "pt" ? "workout.modePt" : "workout.modeSelf")}</span>
                    <span className="block text-zinc-400">{t(m === "pt" ? "workout.modePtHint" : "workout.modeSelfHint")}</span>
                  </button>
                ))}
              </div>
              {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
              <button type="button" disabled={!clientId || busy} onClick={assign} className="mt-3 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-40">{t(busy ? "common.saving" : "workout.assignButton")}</button>
            </>
          ) : <p className="text-sm text-zinc-300">{t("lib.noClients")}</p>}
        </div>
      ) : null}

      {open ? (
        <div className="mt-4 border-t border-white/10 pt-3">
          {template.plan ? <><PlanRows rows={items.map((i) => { const e = exercises.get(i.exercise_id); return { ...i, name: e ? libraryName(e, lang) : "?" }; })} /><SessionNotes plan={template.plan} /></> : <>
          {main.length ? <><h4 className="text-sm font-semibold text-yellow-300">{t("lib.main")}</h4>{list(main)}</> : null}
          {support.length ? <><h4 className="mt-3 text-sm font-semibold text-yellow-300">{t("lib.warmup")}</h4>{list(support)}</> : null}
          {template.description ? <details className="mt-2"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t("lib.instructions")}</summary><p className="whitespace-pre-wrap text-sm leading-6 text-zinc-300">{template.description}</p></details> : null}
          </>}
          {original && original !== template.title ? <p className="mt-2 text-sm text-zinc-400">{t("lib.original", { title: original })}</p> : null}
        </div>
      ) : null}
    </li>
  );
}
