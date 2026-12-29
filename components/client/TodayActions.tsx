"use client";

import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { TodayData } from "@/lib/today";

type Action = { key: string; label: string; href: string; done: boolean | null };

/** Up to four things for today, ticked from what is really recorded. Nothing here is required. */
export function TodayActions({ data, unread, survey, resume }: { data: TodayData | null; unread: number; survey: { id: string } | null; resume: boolean }) {
  const { t } = useI18n();
  if (!data) return <div className="h-48 animate-pulse rounded-3xl bg-white/[0.05]" aria-hidden="true" />;
  const done = (count: number | null) => (count === null ? null : count > 0);
  const actions: Action[] = [
    ...(unread ? [{ key: "chat", label: t(unread === 1 ? "today.readOne" : "today.readMany", { count: unread }), href: "/client/chat", done: false }] : []),
    ...(survey ? [{ key: "survey", label: t("fb.homeSurvey"), href: `/client/survey?survey=${survey.id}`, done: false }] : []),
    { key: "meal", label: t("today.logMeal"), href: "/client/nutrition?new=1", done: done(data.meals) },
    { key: "workout", label: t(resume ? "today.resumeWorkout" : "today.logWorkout"), href: resume ? "/client/workouts?resume=1" : "/client/workouts?new=1", done: resume ? false : done(data.workoutsToday) },
    { key: "activity", label: t("today.logActivity"), href: "/client/progress?log=activity", done: done(data.activity) },
    { key: "recovery", label: t("today.logRecovery"), href: "/client/progress?log=recovery", done: done(data.recovery) },
  ].slice(0, 4);
  return (
    <section aria-labelledby="today-actions" className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
      <h2 id="today-actions" className="text-base font-semibold text-white">{t("today.actions")}</h2>
      <p className="text-sm text-zinc-400">{t("today.optional")}</p>
      <ul className="mt-2 divide-y divide-white/[0.07]">
        {actions.map((action) => (
          <li key={action.key}>
            <Link href={action.href} prefetch className="flex min-h-14 items-center gap-3">
              <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${action.done ? "border-emerald-400 bg-emerald-400 text-black" : "border-white/30"}`}>{action.done ? "✓" : ""}</span>
              <span className={`min-w-0 flex-1 text-base ${action.done ? "text-zinc-300" : "font-semibold text-white"}`}>{action.label}{action.done ? <span className="sr-only"> · {t("today.done")}</span> : null}</span>
              <span aria-hidden="true" className="text-zinc-500">→</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

const LOGS: [string, MessageKey, string][] = [
  ["/client/nutrition?new=1", "home.logMeal", "M7 3v8a2 2 0 0 0 2 2v8M11 3v8M15.5 21V3c2.5 1.5 3.5 4 3.5 7.5S18 15 15.5 15"],
  ["/client/workouts?new=1", "home.logWorkout", "M4 9v6M8 7v10M16 7v10M20 9v6M8 12h8"],
  ["/client/progress?log=weight", "home.logWeight", "M4.5 5.5h15v14h-15zM8 9.5a5 5 0 0 1 8 0M12 12.5l1.5-3"],
  ["/client/progress?log=activity", "today.activity", "M4 19h4v-5H4zM10 19h4V9h-4zM16 19h4V4h-4z"],
  ["/client/progress?log=recovery", "today.recovery", "M19.5 14.5A8 8 0 0 1 9.500 4.500 8 8 0 1 0 19.500 14.500Z"],
];

/** Straight into each form. */
export function QuickLog() {
  const { t } = useI18n();
  return (
    <nav aria-label={t("home.quickLog")}>
      <h2 className="mb-2 text-base font-semibold text-white">{t("home.quickLog")}</h2>
      <div className="grid grid-cols-5 gap-1.5">
        {LOGS.map(([href, label, icon]) => (
          <Link key={href} href={href} prefetch className="flex min-h-[72px] flex-col items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.04] px-0.5 text-center text-xs font-semibold leading-tight text-white active:scale-[0.98]">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5 text-yellow-300" aria-hidden="true"><path d={icon} /></svg>
            {t(label)}
          </Link>
        ))}
      </div>
    </nav>
  );
}
