"use client";

import Link from "next/link";
import { useState } from "react";
import { businessDate } from "@/lib/businessTime";
import { reviewMonth } from "@/lib/trainingStats";
import { useI18n } from "@/lib/i18n";
import { averageLogged, changeTone, formatWeight, fromKg, readUnit } from "@/lib/progress";
import type { TodayData } from "@/lib/today";

/** The last days in four numbers. A dash is "nothing recorded"; a zero is a real zero. */
export default function WeekSummary({ data }: { data: TodayData | null }) {
  const { t, date } = useI18n();
  const [looking] = useState(() => reviewMonth(businessDate()));
  if (!data) return <div className="h-44 animate-pulse rounded-3xl bg-white/[0.05]" aria-hidden="true" />;
  const unit = readUnit();
  const weights = data.weights || [];
  const latest = weights[weights.length - 1];
  const delta = weights.length > 1 ? Number(latest.weight_kg) - Number(weights[0].weight_kg) : null;
  const tone = delta === null ? "neutral" : changeTone(delta, data.direction);
  const steps = data.steps ? averageLogged(data.steps.map((d) => d.steps)) : null;
  const logged = data.steps?.filter((d) => d.steps !== null).length || 0;
  const unread = t("common.unavailable");
  const cells = [
    { href: "/client/workouts", label: t("today.weekWorkouts"), value: data.workoutsWeek ?? "–", note: data.workoutsWeek === null ? unread : t("today.last7") },
    { href: "/client/history", label: t("today.monthSessions"), value: data.sessionsMonth ?? "–", note: data.sessionsMonth === null ? unread : t("today.thisMonth") },
    { href: "/client/progress", label: t("today.avgSteps"), value: steps === null ? "–" : Math.round(steps).toLocaleString(), note: data.steps === null ? unread : logged ? `${t("today.daysLogged", { count: logged })}${data.goalSteps ? ` · ${t("progress.stepsGoal", { count: data.goalSteps.toLocaleString() })}` : ""}` : t("today.nothingYet") },
    { href: "/client/progress", label: t("progress.weight"), value: latest ? formatWeight(latest.weight_kg, unit) : "–", note: data.weights === null ? unread : delta !== null ? `${delta > 0 ? "+" : ""}${fromKg(delta, unit).toFixed(1)} ${unit} · ${t("home.last30")}` : latest ? t("home.oneWeighIn") : t("today.nothingYet"), tone },
  ];
  return (
    <section aria-labelledby="today-week" className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="today-week" className="text-base font-semibold text-white">{t("today.week")}</h2>
        <Link href="/client/progress" prefetch className="flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("home.progressOpen")} →</Link>
      </div>
      {looking && data.workoutsWeek !== null ? <Link href={`/client/progress?month=${looking}`} prefetch className="mb-2 flex min-h-12 items-center justify-between gap-3 rounded-2xl border border-yellow-400/50 px-3 text-base font-semibold text-yellow-200">{t("review.open", { month: date(`${looking}-15T12:00:00Z`, { month: "long" }) })}<span aria-hidden="true">→</span></Link> : null}
      <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-3">
        {cells.map((cell) => (
          <Link key={cell.label} href={cell.href} prefetch className="min-w-0 border-t border-white/10 pt-2">
            <p className="text-sm text-zinc-300">{cell.label}</p>
            <p className="text-2xl font-semibold tabular-nums text-white">{cell.value}</p>
            <p className={`text-xs ${cell.tone === "good" ? "text-emerald-300" : cell.tone === "bad" ? "text-rose-300" : "text-zinc-400"}`}>{cell.note}</p>
          </Link>
        ))}
      </div>
    </section>
  );
}
