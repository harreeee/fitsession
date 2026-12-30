"use client";

import { useI18n, type MessageKey } from "@/lib/i18n";
import { libraryName, sortItems, type Exercise, type Template } from "@/lib/workouts";
import { blockLine, blockTargets, prescription, rowNotes, toBlocks, trackName, type Choice, type ItemPlan, type Place, type PlanBlock, type ProgramPlan, type SessionPlan } from "@/lib/workoutPlan";

/** Name, grouping and rest of a block. Coaches also see its notes and later targets. */
export function BlockHeader({ block, coach = false }: { block: PlanBlock; coach?: boolean }) {
  const { t } = useI18n();
  const line = blockLine(block, t);
  return (
    <div className="pt-1">
      <p className="text-sm font-semibold text-yellow-200">
        {block.block_name}
        {block.choose ? <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">{t("plan.optional")}</span> : null}
        {coach && block.optional ? <span className="ml-2 rounded-full bg-white/10 px-2 py-0.5 text-[11px] font-semibold text-zinc-300">{t("plan.optional")}</span> : null}
      </p>
      {line ? <p className="text-xs text-zinc-300">{line}</p> : null}
      {coach ? [...blockTargets(block, t), block.coach_note].filter(Boolean).map((note) => <p key={note} className="mt-0.5 text-xs text-zinc-400">{note}</p>) : null}
    </div>
  );
}

/** "Superset A · A1 → A2 back to back, then rest", above the first exercise of a group. */
export function GroupLine({ place }: { place: Place | null | undefined }) {
  const { t } = useI18n();
  if (!place?.first) return null;
  return <p className="mb-2 rounded-xl bg-yellow-400 px-3 py-2 text-sm font-bold text-black">{t(`plan.${place.kind}` as MessageKey)} {place.tag[0]} · {t("group.line", { tags: place.tags.join(" → ") })}</p>;
}
export const Tag = ({ place }: { place: Place | null | undefined }) => (place ? <span className="mr-2 rounded-md bg-yellow-400 px-1.5 py-0.5 text-sm font-bold text-black">{place.tag}</span> : null);

export function RowNotes({ plan }: { plan: ItemPlan | null | undefined }) {
  const { t } = useI18n();
  return plan ? rowNotes(plan, t).map((note) => <p key={note} className="mt-0.5 text-xs text-zinc-500">{note}</p>) : null;
}

/** How to do an exercise and how to train it here. Shown to everyone who trains it. */
export function RowGuide({ plan }: { plan: ItemPlan | null | undefined }) {
  const { lang } = useI18n();
  if (!plan?.how && !plan?.guide) return null;
  return (
    <>
      {plan.guide ? <p className="mt-1 text-sm font-medium leading-5 text-yellow-100">{plan.guide[lang]}</p> : null}
      {plan.how ? <p className="mt-0.5 text-sm leading-5 text-zinc-300">{plan.how[lang]}</p> : null}
    </>
  );
}

/** Extra work to tick: up to the number each group asks for. Nothing in it is required. */
export function ChooseRows<R extends { id: string; sets: number; reps: string; rest_seconds: number | null; plan?: ItemPlan | null }>({ groups, picked, done, name, onChange }: { groups: Choice<R>[]; picked: string[]; done?: (row: R) => boolean; name: (row: R) => string; onChange: (picked: string[]) => void }) {
  const { t } = useI18n();
  if (!groups.length) return null;
  const toggle = (rows: R[], on: boolean) => { const ids = rows.map((r) => r.id); onChange(on ? [...picked, ...ids] : picked.filter((id) => !ids.includes(id))); };
  const box = (key: string, rows: R[], on: boolean, disabled: boolean) => (
    <label key={key} className={`flex min-h-12 items-center gap-3 py-1 text-base ${disabled ? "text-zinc-500" : "text-white"}`}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => toggle(rows, e.target.checked)} className="h-6 w-6 shrink-0 accent-yellow-400" />
      <span className="min-w-0">{rows.map(name).join(" + ")}<span className="block text-sm text-zinc-400">{prescription(rows[0], t)}</span></span>
    </label>
  );
  return (
    <fieldset className="mt-4 rounded-2xl border border-white/20 p-3">
      <legend className="px-1 text-base font-semibold text-yellow-200">{t("gpp.title")}</legend>
      <p className="text-sm text-zinc-300">{t("gpp.hint")}</p>
      {groups.map(({ block, rows, count, whole }) => {
        const chosen = rows.filter((r) => picked.includes(r.id));
        const finished = done ? chosen.filter(done).length : 0;
        return (
          <div key={block.order} className="mt-3 border-t border-white/10 pt-2">
            <p className="flex justify-between gap-3 text-sm font-semibold text-zinc-200">
              <span>{block.block_name} · {whole ? t("plan.superset") : t("gpp.choose", { count, total: rows.length })}</span>
              <span className={finished === count ? "text-emerald-300" : "text-zinc-300"}>{finished === count ? t("gpp.done") : t("gpp.picked", { count: chosen.length, total: count })}</span>
            </p>
            {whole ? box("all", rows, chosen.length > 0, false) : rows.map((r) => box(r.id, [r], picked.includes(r.id), !picked.includes(r.id) && chosen.length >= count))}
          </div>
        );
      })}
    </fieldset>
  );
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
                {block && block.block_type !== "straight_set" ? `${n + 1}. ` : ""}{row.plan?.source_name || row.name} <span className="text-xs text-zinc-400">{prescription(row, t)}</span>
                {row.plan?.source_name && row.plan.source_name.toLowerCase() !== row.name.toLowerCase() ? <p className="text-sm text-zinc-400">{row.name}</p> : null}
                <RowGuide plan={row.plan} />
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
