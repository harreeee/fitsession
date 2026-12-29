"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export const SCAN_NOW = "/trainer/scan?tab=scan&start=1";

/** This coach's sessions that are saved but not scanned, so none is forgotten. */
export default function SessionsToScan({ refresh = 0, onScan }: { refresh?: number; onScan?: () => void }) {
  const { t, time } = useI18n();
  const [rows, setRows] = useState<{ client_id: string; full_name: string; title: string; saved_at: string }[]>([]);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("sessions_to_scan").then(({ data }) => { if (alive && data) setRows(data); });
    return () => { alive = false; };
  }, [refresh]);
  if (!rows.length) return null;
  const action = "flex min-h-12 shrink-0 items-center rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black";
  return (
    <section aria-label={t("live.toScan")} className="mb-4 rounded-2xl border border-yellow-400/50 bg-yellow-400/10 p-4">
      <h2 className="text-base font-semibold text-yellow-100">{t("live.toScan")}</h2>
      <ul>
        {rows.map((row) => (
          <li key={row.client_id} className="mt-3 flex items-center gap-3">
            <ClientAvatar id={row.client_id} name={row.full_name} />
            <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-white">{row.full_name}</span><span className="block truncate text-sm text-zinc-200">{row.title} · {time(row.saved_at)}</span></span>
            {onScan ? <button type="button" onClick={onScan} className={action}>{t("live.scan")}</button> : <Link href={SCAN_NOW} className={action}>{t("live.scan")}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
