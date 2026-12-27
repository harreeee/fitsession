"use client";

import { useEffect, useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { PastProgram, ProgramEvent } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { inLanguage } from "@/lib/workouts";

/** Ended programs, and for staff who changed what. `onReopen` is left out for readers and while another program runs. */
export default function ProgramHistory({ clientId, version, onReopen }: { clientId: string; version: number; onReopen?: (program: PastProgram) => void }) {
  const { t, lang, date, time } = useI18n();
  const [data, setData] = useState<{ programs: PastProgram[]; events: ProgramEvent[] }>({ programs: [], events: [] });
  useEffect(() => {
    let alive = true;
    void supabase.rpc("client_program_history", { p_client_id: clientId }).then(({ data: result }) => { if (alive && result) setData(result); });
    return () => { alive = false; };
  }, [clientId, version]);
  const day = (value: string) => date(value, { day: "numeric", month: "short", year: "numeric" });
  if (!data.programs.length && !data.events.length) return null;
  return (
    <section className="mt-6">
      {data.programs.length ? (
        <>
          <h2 className="mb-2 text-lg font-semibold">{t("prog.history")}</h2>
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 bg-[#111] px-4">
            {data.programs.map((p) => (
              <li key={p.id} className="py-3">
                <p className="font-semibold">{inLanguage(lang, p.title, p.title_en)} <span className="font-normal text-zinc-400">· {t(`prog.status.${p.status}` as MessageKey)}</span></p>
                <p className="text-sm text-zinc-300">{t("prog.historyLine", { from: day(p.assigned_at), to: day(p.ended_at), count: p.completed })}</p>
                {onReopen ? <button type="button" onClick={() => onReopen(p)} className="min-h-11 text-sm font-semibold text-yellow-300">{t("prog.reopen")}</button> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {data.events.length ? (
        <details className="mt-3 rounded-2xl border border-white/10 px-4">
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">{t("prog.log")}</summary>
          <ul className="space-y-2 pb-4 text-sm leading-6 text-zinc-300">
            {data.events.map((e) => <li key={e.id}><span className="text-zinc-400">{day(e.at)} {time(e.at)}</span><br />{e.by || t("prog.someone")}: {t(`prog.event.${e.action}` as MessageKey)}{e.detail ? ` "${e.detail}"` : ""} · {inLanguage(lang, e.title, e.title_en)}</li>)}
          </ul>
        </details>
      ) : null}
    </section>
  );
}
