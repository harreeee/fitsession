"use client";

import { useI18n } from "@/lib/i18n";
import { describeSets, recordedName, type SetLog, type WorkoutSession } from "@/lib/workouts";

/** Recorded workouts, newest first, with the sets grouped by exercise. */
export default function WorkoutHistory({
  sessions,
  titles,
  names,
}: {
  sessions: WorkoutSession[];
  titles: Map<string, string>;
  names?: Map<string, string>;
}) {
  const { t, lang, date: formatDay, time: formatClock } = useI18n();

  if (sessions.length === 0) {
    return <p className="rounded-2xl border border-white/10 bg-black/30 p-4 text-sm text-zinc-400">{t("workout.noHistory")}</p>;
  }

  return (
    <ul className="space-y-2">
      {sessions.map((session) => {
        const groups = new Map<string, SetLog[]>();
        for (const log of [...(session.workout_set_logs || [])].sort((a, b) => a.set_no - b.set_no)) {
          const name = recordedName(log, lang);
          groups.set(name, [...(groups.get(name) || []), log]);
        }
        const recorder = session.logged_by ? names?.get(session.logged_by) : undefined;
        return (
          <li key={session.id} className="rounded-2xl border border-white/[0.08] bg-black/30 p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-semibold text-white">{titles.get(session.client_workout_id) || "—"}</p>
              <p className="text-xs text-zinc-400">
                {formatDay(session.performed_at, { weekday: "short", day: "numeric", month: "short" })} · {formatClock(session.performed_at)}
              </p>
            </div>
            <p className="text-[11px] text-zinc-500">
              {session.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
              {recorder ? ` · ${t("workout.by", { name: recorder })}` : ""}
            </p>
            <ul className="mt-2 space-y-1 text-sm text-zinc-300">
              {[...groups.entries()].map(([name, logs]) => (
                <li key={name}>
                  <span className="text-zinc-100">{name}</span>: {describeSets(logs, t("workout.kg"))}
                </li>
              ))}
            </ul>
            {session.notes ? <p className="mt-2 text-xs text-zinc-400">{session.notes}</p> : null}
          </li>
        );
      })}
    </ul>
  );
}
