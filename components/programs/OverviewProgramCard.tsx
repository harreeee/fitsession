"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import ProgramSummary from "@/components/programs/ProgramSummary";
import { useI18n } from "@/lib/i18n";
import { isMissingPrograms, loadTrainingOverview } from "@/lib/programApi";
import type { TrainingOverview } from "@/lib/programs";
import { loadOpenDraftIds } from "@/lib/workoutDraft";
import { inLanguage } from "@/lib/workouts";

/** On the client's overview: what they train next, and one button to start it. Managers read only. */
export default function OverviewProgramCard({ clientId, readOnly }: { clientId: string; readOnly: boolean }) {
  const { t, lang, date } = useI18n();
  const [row, setRow] = useState<TrainingOverview | null>(null);
  const [drafts, setDrafts] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");

  useEffect(() => {
    let alive = true;
    void Promise.all([loadTrainingOverview([clientId]), readOnly ? new Set<string>() : loadOpenDraftIds()]).then(([overview, open]) => {
      if (!alive) return;
      // Before migration 20261230100000 the page stays as it was.
      if (overview.error) return isMissingPrograms(overview.error) ? undefined : setError(overview.error.message);
      setRow(overview.data[0] || null);
      setDrafts(open);
    });
    return () => { alive = false; };
  }, [clientId, readOnly]);

  if (error) return <p role="alert" className="mb-5 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>;
  if (!row) return null;
  const page = `/coaching/clients/${clientId}`;
  const main = "flex min-h-14 flex-1 items-center justify-center rounded-2xl bg-yellow-400 px-5 text-center text-base font-bold text-black";
  const plain = "flex min-h-12 items-center justify-center rounded-2xl border border-white/20 px-4 text-sm font-semibold";
  const p = row.program;
  if (p) {
    return (
      <div className="mb-5">
        <ProgramSummary program={p} staff>
          <div className="mt-4 flex flex-wrap gap-2">
            {readOnly ? <Link href={page} className={plain}>{t("prog.view")}</Link> : (
              <>
                {p.status === "active" ? <Link href={`${page}?start=next`} className={`${main} basis-full sm:basis-auto`}>{t(p.next_id && drafts.has(p.next_id) ? "prog.continueDraft" : "prog.startNext")}</Link> : null}
                <Link href={page} className={`${plain} flex-1`}>{t("prog.other")}</Link>
                <Link href={`${page}?manage=1`} className={`${plain} flex-1`}>{t(p.status === "paused" ? "prog.resume" : "prog.manage")}</Link>
              </>
            )}
          </div>
        </ProgramSummary>
      </div>
    );
  }
  return (
    <section className="mb-5 rounded-3xl border border-white/15 bg-[#111] p-4 text-white md:p-5">
      <h2 className="text-xl font-semibold">{t("prog.none")}</h2>
      <p className="mt-1 text-sm text-zinc-300">{row.standalone ? t("prog.standaloneOnly", { count: row.standalone }) : t(readOnly ? "prog.noneReader" : "prog.noneHint")}</p>
      {row.last_at ? <p className="mt-1 text-sm text-zinc-400">{t("prog.lastRecorded")}: {inLanguage(lang, row.last_title, row.last_title_en)} · {date(row.last_at, { day: "numeric", month: "short" })}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {readOnly ? null : <Link href={`${page}?assign=1`} className={main}>{t("prog.assignCta")}</Link>}
        {row.standalone || readOnly ? <Link href={page} className={plain}>{t("workout.openWorkouts")}</Link> : null}
      </div>
    </section>
  );
}
