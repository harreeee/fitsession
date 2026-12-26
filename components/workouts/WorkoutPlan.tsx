"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { byProgram, libraryName, sortItems, type TemplateChoice } from "@/lib/workouts";
import { blockLine, blockTargets, inLanguage, prescription, rowNotes, toBlocks, type ItemPlan, type PlanBlock, type Program, type SessionPlan } from "@/lib/workoutPlan";

/** Name, grouping and rest of a block. Coaches also see its notes and later targets. */
export function BlockHeader({ block, coach = false }: { block: PlanBlock; coach?: boolean }) {
  const { t } = useI18n();
  const line = blockLine(block, t);
  return (
    <div className="pt-1">
      <p className="text-sm font-semibold text-yellow-200">
        {block.block_name}
        {coach && block.optional ? <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">{t("plan.optional")}</span> : null}
      </p>
      {line ? <p className="text-xs text-zinc-300">{line}</p> : null}
      {coach ? [...blockTargets(block, t), block.coach_note].filter(Boolean).map((note) => <p key={note} className="mt-0.5 text-xs text-zinc-400">{note}</p>) : null}
    </div>
  );
}

export function RowNotes({ plan }: { plan: ItemPlan | null | undefined }) {
  const { t } = useI18n();
  return plan ? rowNotes(plan, t).map((note) => <p key={note} className="mt-0.5 text-xs text-zinc-500">{note}</p>) : null;
}

export function SessionNotes({ plan }: { plan: SessionPlan | null | undefined }) {
  const { t } = useI18n();
  if (!plan) return null;
  const list = (title: string, lines?: string[]) => lines?.length ? (
    <div className="mt-2">
      <p className="text-xs font-semibold text-zinc-300">{title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-xs text-zinc-400">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>
  ) : null;
  return (
    <>
      {plan.optional_session ? <p className="mt-2 text-xs font-semibold text-amber-200">{t("plan.optionalSession", { types: plan.optional_session.excluded_client_types.join(", ") })}</p> : null}
      {list(t("plan.checklist"), plan.assessment_checklist)}
      {list(t("plan.coachNotes"), plan.coach_notes)}
    </>
  );
}

type PlanRow = { id?: string; name: string; sets: number; reps: string; rest_seconds: number | null; notes: string | null; plan?: ItemPlan | null };

/** Every row of a workout, grouped by block, for coaches. */
export function PlanRows({ rows }: { rows: PlanRow[] }) {
  const { t } = useI18n();
  return (
    <div className="space-y-3">
      {toBlocks(rows).map(({ block, rows: inBlock }, index) => (
        <div key={index}>
          {block ? <BlockHeader block={block} coach /> : null}
          <ol className="mt-1 space-y-1.5">
            {inBlock.map((row, n) => (
              <li key={row.id || n} className="text-sm text-zinc-200">
                {block && block.block_type !== "straight_set" ? `${n + 1}. ` : ""}{row.name} <span className="text-xs text-zinc-400">{prescription(row, t)}</span>
                {row.notes ? <p className="text-xs text-zinc-500">{row.notes}</p> : null}
                <RowNotes plan={row.plan} />
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

/** What a program is for, how it is scheduled, and its tracks. */
export function ProgramInfo({ program, sessionName }: { program: Program; sessionName: (key: string) => string }) {
  const { t, lang } = useI18n();
  const { details } = program;
  const fact = (label: string, value?: string | null) => value ? <p><span className="font-semibold text-zinc-300">{label}:</span> {value}</p> : null;
  return (
    <div className="mt-1 text-sm text-zinc-400">
      <p className="text-xs font-semibold text-yellow-300">{[program.phase, program.duration_weeks ? t("plan.weeks", { count: program.duration_weeks }) : ""].filter(Boolean).join(" · ")}</p>
      <p className="mt-1">{inLanguage(lang, program.description_vi, program.description_en)}</p>
      <p className="mt-1"><span className="font-semibold text-zinc-300">{t("plan.goal")}:</span> {inLanguage(lang, program.goal_vi, program.goal_en)}</p>
      <details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-2.5 font-semibold text-yellow-300">{t("plan.programDetails")}</summary>
        <div className="space-y-2 rounded-2xl border border-white/[0.08] p-3 text-xs">
          {details.schedule?.tracks.map((track) => {
            const variant = details.variants?.find((v) => v.track_key === track.track_key);
            return (
              <div key={track.track_key}>
                <p className="font-semibold text-zinc-200">
                  {variant ? track.track_key.replace("gm-plus", "GM+").replace("gm", "GM") : t("plan.schedule")} · {t("plan.perWeek", { count: track.sessions_per_week })}
                  {track.requires_coach_approval ? ` · ${t("plan.needsApproval")}` : ""}
                </p>
                {(track.weeks || [track.repeat_week || []]).map((week, i) => (
                  <p key={i}>{track.weeks ? `${t("plan.weekShort", { n: i + 1 })}: ` : ""}{week.map(sessionName).join(" → ")}</p>
                ))}
                {[track.selection_rule, variant?.method_policy].filter(Boolean).map((line) => <p key={line} className="text-zinc-500">{line}</p>)}
              </div>
            );
          })}
          {fact(t("plan.scheduleNote"), details.schedule?.note)}
          {fact(t("plan.target"), details.target_profile)}
          {fact(t("plan.entry"), details.entry_criteria)}
          {fact(t("plan.exit"), details.review_or_exit_criteria)}
          {[["plan.coachNotes", details.coach_notes], ["plan.generalNotes", details.general_notes]].map(([key, lines]) => lines?.length ? (
            <div key={key as string}>
              <p className="font-semibold text-zinc-300">{t(key as "plan.coachNotes")}</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">{(lines as string[]).map((line) => <li key={line}>{line}</li>)}</ul>
            </div>
          ) : null)}
        </div>
      </details>
    </div>
  );
}

/** Options of a workout picker, grouped by program. */
export function TemplateOptions({ templates }: { templates: TemplateChoice[] }) {
  const { lang } = useI18n();
  return byProgram(templates).map(([program, group]) => {
    const options = group.map((template) => <option key={template.id} value={template.id}>{inLanguage(lang, template.title, template.title_en)}</option>);
    const about = group[0].workout_programs;
    return program ? <optgroup key={program} label={about ? inLanguage(lang, about.name_vi, about.name_en) : program}>{options}</optgroup> : options;
  });
}

/** Shows the picked workout before it is given out, with its optional blocks to choose. */
export function TemplatePreview({ templateId, chosen, onChange }: { templateId: string; chosen: number[]; onChange: (blocks: number[]) => void }) {
  const { t, lang } = useI18n();
  const [loaded, setLoaded] = useState<{ id: string; plan: SessionPlan | null; rows: PlanRow[] } | null>(null);
  useEffect(() => {
    let open = true;
    void supabase
      .from("workout_templates")
      .select("id, plan, workout_template_items(id, position, sets, reps, rest_seconds, notes, plan, workout_exercises(name, name_en))")
      .eq("id", templateId)
      .maybeSingle()
      .then(({ data }) => {
        if (!open || !data) return;
        type Item = Omit<PlanRow, "name"> & { position: number; workout_exercises: { name: string; name_en: string | null } | null };
        const items = sortItems(data.workout_template_items as unknown as Item[]);
        setLoaded({ id: data.id, plan: data.plan as SessionPlan | null, rows: items.map((item) => ({ ...item, name: item.workout_exercises ? libraryName(item.workout_exercises, lang) : "?" })) });
      });
    return () => { open = false; };
  }, [templateId, lang]);
  if (!loaded || loaded.id !== templateId || !loaded.plan) return null;
  const optional = toBlocks(loaded.rows).filter(({ block }) => block?.optional);
  return (
    <div className="rounded-2xl border border-white/10 bg-black/40 p-3">
      <SessionNotes plan={loaded.plan} />
      {optional.length ? (
        <fieldset className="mt-2">
          <legend className="text-sm font-semibold text-zinc-200">{t("plan.chooseOptional")}</legend>
          {optional.map(({ block, rows }) => (
            <label key={block!.order} className="mt-1 flex min-h-11 items-center gap-3 text-sm text-zinc-300">
              <input type="checkbox" checked={chosen.includes(block!.order)} onChange={(e) => onChange(e.target.checked ? [...chosen, block!.order] : chosen.filter((b) => b !== block!.order))} className="h-5 w-5 shrink-0 accent-yellow-400" />
              <span>{block!.block_name}<span className="block text-xs text-zinc-400">{rows.map((row) => row.name).join(" · ")}</span></span>
            </label>
          ))}
        </fieldset>
      ) : null}
      <details className="mt-1">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-yellow-300">{t("plan.viewWorkout")}</summary>
        <PlanRows rows={loaded.rows} />
      </details>
    </div>
  );
}
