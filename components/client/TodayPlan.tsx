"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import type { PlanItem } from "@/lib/today";
import { inLanguage } from "@/lib/workouts";

const button = "flex min-h-12 items-center justify-center rounded-2xl px-4 text-center text-base font-bold";

/** The one thing to do now, large; anything else for today stays one tap away below it. */
export default function TodayPlan({ items, workoutDone, ready, failed }: { items: PlanItem[]; workoutDone: boolean; ready: boolean; failed: boolean }) {
  const { t, lang, time } = useI18n();
  const text = (item: PlanItem): { label: string; title: string; hint: string; href: string; action: string } => {
    if (item.kind === "draft") return { label: t("today.unfinished"), title: item.workout ? inLanguage(lang, item.workout.title, item.workout.title_en) : t("own.title"), hint: t("today.unfinishedHint"), href: item.workout ? `/client/workouts?start=${item.workout.id}` : "/client/workouts?resume=1", action: t("today.resume") };
    if (item.kind === "booking") return { label: t("today.withPt"), title: `${time(item.booking.starts_at)} – ${time(item.booking.ends_at)}`, hint: item.booking.trainer_name ? t("client.with", { name: item.booking.trainer_name }) : t("client.trainerUnassigned"), href: "/client?qr=1", action: t("today.showQr") };
    const title = inLanguage(lang, item.workout.title, item.workout.title_en);
    if (item.kind === "withPt") return { label: t("today.nextWithPt"), title, hint: t("prog.waitForPt"), href: "/client/book", action: t("client.book") };
    return { label: t(item.program ? "today.programNext" : "today.assigned"), title, hint: t("today.selfHint"), href: `/client/workouts?start=${item.workout.id}`, action: t("today.start") };
  };
  const [first, ...rest] = items;
  const frame = (children: ReactNode, strong = true) => (
    <section aria-labelledby="today-plan" className={`rounded-3xl border p-4 ${strong ? "border-yellow-400/60 bg-yellow-400/[0.07]" : "border-white/10 bg-fxa-surface"}`}>
      <h2 id="today-plan" className="text-sm font-semibold text-yellow-300">{t("today.plan")}</h2>
      {children}
    </section>
  );
  if (!ready) return frame(<div className="mt-3 h-24 animate-pulse rounded-2xl bg-white/[0.06]" aria-hidden="true" />, false);
  if (!first) {
    return frame(
      <>
        <p className="mt-2 text-lg font-semibold text-white">{t(workoutDone ? "today.workoutDone" : failed ? "today.failed" : "today.empty")}</p>
        {workoutDone ? null : (
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Link href="/client/workouts?library=1" prefetch className={`${button} bg-yellow-400 text-black`}>{t("pick.title")}</Link>
            <Link href="/client/book" prefetch className={`${button} border border-white/20 text-white`}>{t("client.book")}</Link>
          </div>
        )}
      </>, false);
  }
  const main = text(first);
  return frame(
    <>
      <p className="mt-2 text-sm text-zinc-300">{main.label}</p>
      <p className="text-2xl font-semibold leading-8 text-white">{main.title}</p>
      <p className="mt-0.5 text-sm text-zinc-300">{main.hint}</p>
      <Link href={main.href} prefetch className={`${button} mt-4 min-h-14 w-full bg-yellow-400 text-black`}>{main.action}</Link>
      {rest.length ? (
        <ul className="mt-3 divide-y divide-white/10 border-t border-white/10">
          {rest.map((item, index) => {
            const row = text(item);
            return (
              <li key={`${item.kind}-${index}`}>
                <Link href={row.href} prefetch className="flex min-h-14 items-center justify-between gap-3 py-2">
                  <span className="min-w-0"><span className="block text-sm text-zinc-300">{row.label}</span><span className="block font-semibold text-white">{row.title}</span></span>
                  <span className="shrink-0 text-sm font-semibold text-yellow-300">{row.action} →</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>,
  );
}
