"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import { businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export const SCAN_NOW = "/trainer/scan?tab=scan&start=1";
type Row = { client_id: string; full_name: string; title: string; saved_at: string; day: string };

/** This coach's sessions of the last 7 days that are saved but not scanned, so none is forgotten. */
export default function SessionsToScan({ refresh = 0, onScan }: { refresh?: number; onScan?: () => void }) {
  const { t, time, date } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);
  const [message, setMessage] = useState("");
  useEffect(() => {
    let alive = true;
    void supabase.rpc("sessions_to_scan").then(({ data }) => { if (alive && data) setRows(data as Row[]); });
    return () => { alive = false; };
  }, [refresh]);

  async function skip(row: Row) {
    if (!window.confirm(t("live.confirmSkip", { name: row.full_name }))) return;
    const { error } = await supabase.rpc("skip_saved_session", { p_client_id: row.client_id, p_day: row.day });
    if (error) return setMessage(t("common.unavailable"));
    setRows((list) => list.filter((item) => item !== row));
  }

  if (!rows.length) return null;
  const today = businessDate();
  const action = "flex min-h-12 shrink-0 items-center rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black";
  return (
    <section aria-label={t("live.toScan")} className="mb-4 rounded-2xl border border-yellow-400/50 bg-yellow-400/10 p-4">
      <h2 className="text-base font-semibold text-yellow-100">{t("live.toScan")} ({rows.length})</h2>
      <p className="mt-1 text-sm leading-6 text-zinc-200">{t("live.toScanHint")}</p>
      {message ? <p role="alert" className="mt-1 text-sm text-rose-200">{message}</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={`${row.client_id}-${row.day}`} className="mt-3 flex items-center gap-3">
            <ClientAvatar id={row.client_id} name={row.full_name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-white">{row.full_name}</span>
              <span className={`block truncate text-sm ${row.day === today ? "text-zinc-200" : "font-semibold text-amber-200"}`}>{row.day === today ? time(row.saved_at) : date(row.saved_at, { day: "numeric", month: "short" })} · {row.title}</span>
              <button type="button" onClick={() => void skip(row)} className="min-h-11 text-sm text-zinc-300 underline">{t("live.skip")}</button>
            </span>
            {onScan ? <button type="button" onClick={onScan} className={action}>{t("live.scan")}</button> : <Link href={SCAN_NOW} className={action}>{t("live.scan")}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
