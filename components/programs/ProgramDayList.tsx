"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";
import type { ClientProgram, ProgramDay } from "@/lib/programs";
import { inLanguage } from "@/lib/workouts";

/** The workouts of the current cycle in order, each with its state. `actions` adds what this reader may do. */
export default function ProgramDayList({ program, details, actions, hideMode }: { program: ClientProgram; /** For the client, who may record any of them. */ hideMode?: boolean; details?: (day: ProgramDay) => ReactNode; actions?: (day: ProgramDay, state: "done" | "next" | "skipped" | "open") => ReactNode }) {
  const { t, lang, date } = useI18n();
  // "Tuần 2 · Ngày 3": a program written week by week is shown week by week, the current one open.
  const weekOf = (d: ProgramDay) => /^(?:Tuần|Week) (\d+) · /.exec(d.title)?.[1] || "";
  const weeks = program.days.length > 7 && program.days.every(weekOf) ? [...new Set(program.days.map(weekOf))] : [""];
  const list = (week: string) => (
    <ol className="mt-3 space-y-2">
      {program.days.map((d, index) => {
        if (week && weekOf(d) !== week) return null;
        const state = d.id === program.next_id ? "next" : d.done_at ? "done" : d.skipped ? "skipped" : "open";
        const tag = state === "next" ? t("prog.nextTag") : d.done_at ? t("prog.doneOn", { date: date(d.done_at, { day: "numeric", month: "short" }) }) : d.skipped ? t("prog.skippedTag") : "";
        return (
          <li key={d.id} className={`rounded-2xl border p-3 ${state === "next" ? "border-yellow-400/60 bg-yellow-400/[0.06]" : "border-white/10 bg-[#111]"}`}>
            <div className="flex items-start justify-between gap-3">
              <p className="font-semibold leading-6"><span className="text-zinc-400">{index + 1}.</span> {inLanguage(lang, d.title, d.title_en)}</p>
              {tag ? <span className={`shrink-0 text-sm font-semibold ${state === "next" ? "text-yellow-300" : d.done_at ? "text-emerald-300" : "text-zinc-400"}`}>{tag}</span> : null}
            </div>
            {hideMode ? (d.counts ? null : <p className="text-sm text-zinc-400">{t("prog.extraTag")}</p>) : <p className="text-sm text-zinc-400">{t(d.mode === "pt" ? "workout.modePt" : "workout.modeSelf")}{d.counts ? "" : ` · ${t("prog.extraTag")}`}</p>}
            {details?.(d)}
            {actions?.(d, state)}
          </li>
        );
      })}
    </ol>
  );
  if (weeks.length < 2) return list("");
  return (
    <div className="mt-3 space-y-2">
      {weeks.map((week) => {
        const days = program.days.filter((d) => weekOf(d) === week);
        return (
          <details key={`${week}-${days.some((d) => d.id === program.next_id)}`} open={days.some((d) => d.id === program.next_id)} className="rounded-2xl border border-white/15 px-3 pb-1">
            <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 text-base font-semibold text-white"><span>{t("prog.week", { count: week })}</span><span className="text-sm font-normal text-zinc-300">{t("prog.progress", { done: days.filter((d) => d.done_at).length, total: days.length })}</span></summary>
            {list(week)}
          </details>
        );
      })}
    </div>
  );
}
