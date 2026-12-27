"use client";

import { useI18n } from "@/lib/i18n";
import { libraryName, sortItems, type Exercise, type Template } from "@/lib/workouts";
import { blockLine, blockTargets, prescription, rowNotes, toBlocks, trackName, type ItemPlan, type PlanBlock, type ProgramPlan, type SessionPlan } from "@/lib/workoutPlan";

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

function NoteList({ title, lines }: { title: string; lines?: string[] }) {
  return lines?.length ? (
    <div className="mt-2">
      <p className="text-sm font-semibold text-zinc-200">{title}</p>
      <ul className="mt-1 list-disc space-y-1 pl-4 text-sm leading-6 text-zinc-400">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </div>
  ) : null;
}

export function SessionNotes({ plan }: { plan: SessionPlan | null | undefined }) {
  const { t } = useI18n();
  return plan ? <><NoteList title={t("plan.checklist")} lines={plan.assessment_checklist} /><NoteList title={t("plan.coachNotes")} lines={plan.coach_notes} /></> : null;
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

/** Schedule, tracks and criteria of a handbook program. */
export function ProgramDetails({ details, sessionName }: { details: ProgramPlan; sessionName: (key: string) => string }) {
  const { t } = useI18n();
  const fact = (label: string, value?: string | null) => value ? <p><span className="font-semibold text-zinc-100">{label}:</span> {value}</p> : null;
  return (
    <details className="mt-1">
      <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-yellow-300">{t("plan.programDetails")}</summary>
      <div className="space-y-2 rounded-2xl border border-white/10 p-3 text-sm leading-6 text-zinc-300">
        {details.schedule?.tracks.map((track) => {
          const variant = details.variants?.find((v) => v.track_key === track.track_key);
          return (
            <div key={track.track_key}>
              <p className="font-semibold text-zinc-100">
                {variant ? trackName(track.track_key) : t("plan.schedule")} · {t("plan.perWeek", { count: track.sessions_per_week })}
                {track.requires_coach_approval ? ` · ${t("plan.needsApproval")}` : ""}
              </p>
              {(track.weeks || [track.repeat_week || []]).map((week, i) => (
                <p key={i}>{track.weeks ? `${t("plan.weekShort", { n: i + 1 })}: ` : ""}{week.map(sessionName).join(" → ")}</p>
              ))}
              {[track.selection_rule, variant?.method_policy].filter(Boolean).map((line) => <p key={line} className="text-zinc-400">{line}</p>)}
            </div>
          );
        })}
        {fact(t("plan.scheduleNote"), details.schedule?.note)}
        {fact("Phase", details.phase?.replace(/^Phase /, ""))}
        {fact(t("plan.entry"), details.entry_criteria)}
        {fact(t("plan.exit"), details.review_or_exit_criteria)}
        <NoteList title={t("plan.coachNotes")} lines={details.coach_notes} />
        <NoteList title={t("plan.generalNotes")} lines={details.general_notes} />
      </div>
    </details>
  );
}

/** The optional blocks of a library workout; none is included unless the coach chooses it. */
export function OptionalBlocks({ template, exercises, chosen, onChange }: { template: Template | undefined; exercises: Map<string, Exercise>; chosen: number[]; onChange: (blocks: number[]) => void }) {
  const { t, lang } = useI18n();
  const optional = toBlocks(sortItems(template?.workout_template_items || [])).filter(({ block }) => block?.optional);
  if (!template?.plan) return null;
  return (
    <>
      {template.plan.optional_session ? <p className="mt-1 text-sm font-semibold text-amber-200">{t("plan.optionalSession", { types: template.plan.optional_session.excluded_client_types.join(", ") })}</p> : null}
      {optional.length ? (
        <fieldset className="mt-2">
          <legend className="text-sm font-semibold text-zinc-200">{t("plan.chooseOptional")}</legend>
          {optional.map(({ block, rows }) => (
            <label key={block!.order} className="flex min-h-11 items-center gap-3 py-1 text-sm text-zinc-200">
              <input type="checkbox" checked={chosen.includes(block!.order)} onChange={(e) => onChange(e.target.checked ? [...chosen, block!.order] : chosen.filter((b) => b !== block!.order))} className="h-5 w-5 shrink-0 accent-yellow-400" />
              <span>{block!.block_name}<span className="block text-zinc-400">{rows.map((row) => { const e = exercises.get(row.exercise_id); return e ? libraryName(e, lang) : "?"; }).join(" · ")}</span></span>
            </label>
          ))}
        </fieldset>
      ) : null}
    </>
  );
}
