"use client";

import { useI18n } from "@/lib/i18n";
import { OptionalBlocks, PlanRows, SessionNotes } from "@/components/workouts/WorkoutPlan";
import { inLanguage, libraryName, sortItems, type Exercise, type Template, type WorkoutMode } from "@/lib/workouts";

/** One workout of a program while it is being put together. `id` is set for the client's own copy. */
export type DayDraft = { key: string; id?: string; template_id?: string; title: string; title_en: string | null; mode: WorkoutMode; counts: boolean; on: boolean; optional?: number[] };

export const moveRow = <T,>(rows: T[], index: number, by: -1 | 1) => {
  const next = [...rows];
  [next[index], next[index + by]] = [next[index + by], next[index]];
  return next;
};

export function ExercisePreview({ template, exercises }: { template: Template | undefined; exercises: Map<string, Exercise> }) {
  const { t, lang } = useI18n();
  if (!template?.workout_template_items?.length) return null;
  const items = sortItems(template.workout_template_items);
  return (
    <details>
      <summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: items.length })}</summary>
      {template.plan ? <div className="pb-2"><PlanRows rows={items.map((i) => { const e = exercises.get(i.exercise_id); return { ...i, name: e ? libraryName(e, lang) : "?" }; })} /><SessionNotes plan={template.plan} /></div> : <ol className="pb-2 text-sm leading-6 text-zinc-300">
        {items.map((i) => { const e = exercises.get(i.exercise_id); return <li key={i.id || i.position} className="flex justify-between gap-3"><span>{e ? libraryName(e, lang) : "?"}</span><span className="shrink-0 tabular-nums">{i.sets} × {i.reps}</span></li>; })}
      </ol>}
    </details>
  );
}

/** The workouts of a program with order, who records them and whether they count. */
export default function DayRows({ rows, onChange, templates, exercises, removable }: { rows: DayDraft[]; onChange: (rows: DayDraft[]) => void; templates: Map<string, Template>; exercises: Map<string, Exercise>; removable: boolean }) {
  const { t, lang } = useI18n();
  const patch = (index: number, change: Partial<DayDraft>) => onChange(rows.map((r, i) => (i === index ? { ...r, ...change } : r)));
  const arrow = "h-11 w-11 shrink-0 rounded-xl border border-white/15 text-lg disabled:opacity-30";
  return (
    <ol className="mt-3 space-y-2">
      {rows.map((row, index) => {
        const title = inLanguage(lang, row.title, row.title_en);
        return (
          <li key={row.key} className={`rounded-2xl border border-white/10 bg-black/40 p-3 ${row.on ? "" : "opacity-60"}`}>
            <div className="flex items-start gap-2">
              {removable ? <span className="min-w-0 flex-1 pt-2.5 font-semibold leading-6">{title}</span> : (
                <label className="flex min-h-11 min-w-0 flex-1 items-start gap-3 pt-2.5 font-semibold leading-6"><input type="checkbox" checked={row.on} aria-label={t("prog.include", { title })} onChange={(e) => patch(index, { on: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-yellow-400" />{title}</label>
              )}
              <button type="button" disabled={index === 0} aria-label={t("prog.up", { title })} onClick={() => onChange(moveRow(rows, index, -1))} className={arrow}>↑</button>
              <button type="button" disabled={index === rows.length - 1} aria-label={t("prog.down", { title })} onClick={() => onChange(moveRow(rows, index, 1))} className={arrow}>↓</button>
            </div>
            {row.on ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                <select aria-label={t("prog.modeDay", { title })} value={row.mode} onChange={(e) => patch(index, { mode: e.target.value as WorkoutMode })} className="min-h-11 rounded-xl border border-white/15 bg-black px-3 text-base">
                  <option value="pt">{t("workout.modePt")}</option>
                  <option value="self">{t("workout.modeSelf")}</option>
                </select>
                <label className="flex min-h-11 items-center gap-2 text-sm text-zinc-200"><input type="checkbox" checked={row.counts} onChange={(e) => patch(index, { counts: e.target.checked })} className="h-5 w-5 accent-yellow-400" />{t("prog.countsLabel")}</label>
                {removable ? <button type="button" aria-label={t("prog.remove", { title })} onClick={() => onChange(rows.filter((_, i) => i !== index))} className="ml-auto min-h-11 text-sm font-semibold text-rose-200">{t("workout.remove")}</button> : null}
              </div>
            ) : null}
            {row.on && row.template_id ? <OptionalBlocks template={templates.get(row.template_id)} exercises={exercises} chosen={row.optional || []} onChange={(optional) => patch(index, { optional })} /> : null}
            {row.template_id ? <ExercisePreview template={templates.get(row.template_id)} exercises={exercises} /> : null}
          </li>
        );
      })}
    </ol>
  );
}

export function EndSelect({ value, onChange, min = 1 }: { value: number | null; onChange: (value: number | null) => void; min?: number }) {
  const { t } = useI18n();
  const options = [...new Set([4, 6, 8, 10, 12, 16, value || 4])].filter((n) => n >= min).sort((a, b) => a - b);
  return (
    <label className="mt-3 block text-sm text-zinc-300">{t("prog.end")}
      <select value={value || ""} onChange={(e) => onChange(Number(e.target.value) || null)} className="mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white">
        <option value="">{t("prog.endNever")}</option>
        {options.map((n) => <option key={n} value={n}>{t("prog.endAfter", { count: n })}</option>)}
      </select>
    </label>
  );
}
