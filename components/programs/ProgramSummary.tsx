"use client";

import type { ReactNode } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { nextDay, type ClientProgram } from "@/lib/programs";
import { inLanguage } from "@/lib/workouts";

/** What a client is training now: program, cycle, progress, last and next workout. Used by staff and the client. */
export default function ProgramSummary({ program, staff, children }: { program: ClientProgram; staff: boolean; children?: ReactNode }) {
  const { t, lang, date } = useI18n();
  const next = nextDay(program);
  const day = (value: string) => date(value, { day: "numeric", month: "short", year: "numeric" });
  const paused = program.status === "paused";
  return (
    <section className={`rounded-3xl border bg-[#111] p-4 text-white md:p-5 ${paused ? "border-white/15" : "border-yellow-400/50"}`}>
      <p className="text-sm text-zinc-300">{t("prog.current")}{paused ? ` · ${t("prog.status.paused" as MessageKey)}` : ""}</p>
      <h2 className="mt-0.5 text-xl font-semibold leading-7">{inLanguage(lang, program.title, program.title_en)}</h2>
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 text-sm">
        <span className="font-semibold">{program.full ? t("prog.cycleDone", { count: program.cycle }) : program.end_after ? t("prog.cycleOf", { count: program.cycle, total: program.end_after }) : t("prog.cycle", { count: program.cycle })}</span>
        <span>{t("prog.progress", { done: program.done, total: program.total })}{program.skipped ? ` · ${t("prog.skipped", { count: program.skipped })}` : ""}</span>
      </p>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={program.total} aria-valuenow={program.done} aria-label={t("prog.progress", { done: program.done, total: program.total })} className="mt-2 flex gap-1">
        {program.days.filter((d) => d.counts).map((d) => <span key={d.id} className={`h-2.5 flex-1 rounded-full ${d.done_at ? "bg-yellow-400" : d.skipped ? "bg-zinc-500" : "bg-white/15"}`} />)}
      </div>
      <p className="mt-3 text-sm text-zinc-400">{t("prog.next")}</p>
      <p className="text-lg font-semibold leading-6 text-yellow-300">{next ? inLanguage(lang, next.title, next.title_en) : t("prog.notYet")}</p>
      {children}
      <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        <div><dt className="text-zinc-400">{t("prog.last")}</dt><dd>{program.last ? `${inLanguage(lang, program.last.title, program.last.title_en)} · ${date(program.last.at, { day: "numeric", month: "short" })}` : t("prog.notYet")}</dd></div>
        <div><dt className="text-zinc-400">{t("prog.totalDone")}</dt><dd>{program.completed}</dd></div>
      </dl>
      {staff && program.assigned_by ? <p className="mt-3 text-sm text-zinc-400">{t("prog.assignedBy", { name: program.assigned_by, date: day(program.assigned_at) })}</p> : null}
    </section>
  );
}
