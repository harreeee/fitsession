"use client";

import { useI18n } from "@/lib/i18n";
import { blockText } from "@/components/progress/TrainingOverview";
import { clockText } from "@/lib/workoutClock";
import { Tag } from "@/components/workouts/WorkoutPlan";
import { readGroups } from "@/lib/planEdit";
import { places } from "@/lib/workoutPlan";
import { useLiftUnit } from "@/lib/liftUnit";
import { describeSets, recordedName, setsByExercise, type WorkoutSession } from "@/lib/workouts";

/** Recorded workouts, newest first, with the sets grouped by exercise. */
export default function WorkoutHistory({
  sessions,
  titles,
  names,
  own,
  program,
  personal,
}: {
  sessions: WorkoutSession[];
  titles: Map<string, string>;
  names?: Map<string, string>;
  /** For the client: change, repeat or remove a workout they recorded themselves. */
  own?: { onEdit: (session: WorkoutSession) => void; onRepeat: (session: WorkoutSession) => void; onDelete: (session: WorkoutSession) => void; onKeep?: (session: WorkoutSession) => void };
  /** The reader's private records: nobody else logged them, so nothing says who did. */
  personal?: boolean;
  /** Workouts that move a program forward; coaches can correct whether one record counts. */
  program?: { main: Set<string>; onCount?: (session: WorkoutSession, counted: boolean) => void };
}) {
  const { t, lang, date: formatDay, time: formatClock } = useI18n();
  useLiftUnit();

  if (sessions.length === 0) {
    return <p className="rounded-2xl border border-white/10 bg-black/30 p-4 text-sm text-zinc-400">{t("workout.noHistory")}</p>;
  }

  return (
    <ul className="space-y-2">
      {sessions.map((session) => {
        const groups = setsByExercise(session);
        const spots = places(readGroups(session.groups, groups.size));
        const alone = !session.client_workout_id;
        const inProgram = Boolean(session.program_cycle && session.client_workout_id && program?.main.has(session.client_workout_id));
        const recorder = session.logged_by ? names?.get(session.logged_by) : undefined;
        return (
          <li key={session.id} className="rounded-2xl border border-white/[0.08] bg-black/30 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold text-white">{session.client_workout_id ? titles.get(session.client_workout_id) || "—" : session.title}</p>
              <p className="text-xs text-zinc-400">
                {formatDay(session.performed_at, { weekday: "short", day: "numeric", month: "short" })} {alone ? "" : ` · ${formatClock(session.performed_at)}`}
              </p>
            </div>
            {personal ? null : <p className="text-[11px] text-zinc-500">
              {alone ? t("own.label") : session.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
              {recorder ? ` · ${t("workout.by", { name: recorder })}` : ""}
              {inProgram ? ` · ${session.program_counted ? t("prog.cycle", { count: session.program_cycle! }) : t("prog.notCounted")}` : ""}
            </p>}
            <ul className="mt-2 space-y-1 text-sm text-zinc-300">
              {[...groups.entries()].map(([name, logs], i) => (
                <li key={name}>
                  <Tag place={spots[i]} /><span className="text-zinc-100">{recordedName(logs[0], lang)}</span>: {describeSets(logs)}
                  {logs[0].planned ? <span className="block text-xs text-zinc-500">{t("history.planned", { value: logs[0].planned })}</span> : null}
                </li>
              ))}
            </ul>
            {session.results?.length ? <ul className="mt-1 text-sm text-zinc-300">{session.results.map((r, i) => <li key={i}><span className="text-zinc-100">{r.name}</span>: {blockText(r)}{r.measure === "rounds" ? ` ${t("measure.rounds").toLowerCase()}` : ""}</li>)}</ul> : null}
            {session.duration_seconds ? <p className="mt-1 text-xs text-zinc-400">{t("history.time", { time: clockText(session.duration_seconds) })}</p> : null}
            {session.notes ? <p className={`mt-2 whitespace-pre-line ${alone ? "text-sm text-zinc-300" : "text-xs text-zinc-400"}`}>{session.notes}</p> : null}
            {inProgram && program?.onCount ? <button type="button" onClick={() => program.onCount!(session, !session.program_counted)} className="min-h-11 text-sm text-zinc-300 underline">{t(session.program_counted ? "prog.uncount" : "prog.recount")}</button> : null}
            {own && alone ? (
              <div className="mt-1 flex flex-wrap gap-x-6 text-sm font-semibold">
                <button type="button" onClick={() => own.onEdit(session)} className="min-h-12 text-yellow-300">{t("workout.edit")}</button>
                {groups.size ? <button type="button" onClick={() => own.onRepeat(session)} className="min-h-12 text-yellow-300">{t("own.repeat")}</button> : null}
                {groups.size && own.onKeep ? <button type="button" onClick={() => own.onKeep!(session)} className="min-h-12 text-yellow-300">{t("my.keep")}</button> : null}
                <button type="button" onClick={() => own.onDelete(session)} className="ml-auto min-h-12 text-rose-200">{t("workout.remove")}</button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
