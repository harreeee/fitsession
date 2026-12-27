"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Row = { week: string; staff_id: string | null; staff_name: string | null; sessions: number; clients: number; without_app: number; copied: number; with_workout: number };

/** Online sessions are recorded by the coach alone, so management sees the counts by coach and week. */
export default function OnlineReport() {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("online_session_report").then(({ data }) => { if (alive) setRows((data || []) as Row[]); });
    return () => { alive = false; };
  }, []);
  const weeks = [...new Set(rows.map((row) => row.week))];
  return (
    <section className="mt-6 rounded-3xl border border-white/10 bg-[#121212] p-4">
      <h2 className="text-lg font-semibold">{t("onlineReport.title")}</h2>
      <p className="mt-0.5 text-sm leading-6 text-zinc-300">{t("onlineReport.hint")}</p>
      {weeks.map((week) => (
        <div key={week} className="mt-4">
          <h3 className="text-sm font-semibold text-yellow-200">{t("onlineReport.week", { date: date(`${week}T12:00:00`, { day: "numeric", month: "short" }) })}</h3>
          <ul className="mt-1 divide-y divide-white/10">
            {rows.filter((row) => row.week === week).map((row) => (
              <li key={row.staff_id || "none"} className="flex items-center justify-between gap-4 py-3">
                <span className="min-w-0"><span className="block truncate text-base font-semibold">{row.staff_name || "—"}</span><span className="block text-sm text-zinc-300">{t("onlineReport.detail", { clients: row.clients, noApp: row.without_app, copied: row.copied, workout: row.with_workout })}</span></span>
                <b className="text-2xl tabular-nums text-sky-300">{row.sessions}</b>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {rows.length ? null : <p className="mt-3 text-base text-zinc-300">{t("onlineReport.empty")}</p>}
    </section>
  );
}
