"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import { checkinError } from "@/lib/checkin";
import { finishWithoutCode, useWithoutCode } from "@/lib/withoutCode";
import { businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export const SCAN_NOW = "/trainer/scan?tab=scan&start=1";
type Row = { client_id: string; full_name: string; title: string; saved_at: string; day: string };

/** This coach's sessions of the last 7 days that are saved but not scanned, so none is forgotten. */
export default function SessionsToScan({ refresh = 0, onScan, scanning = false, showEmpty = false }: { refresh?: number; onScan?: () => void; /** The camera is on: a list to read, without scan buttons. */ scanning?: boolean; /** Says so when nothing waits. */ showEmpty?: boolean }) {
  const { t, time, date } = useI18n();
  const [rows, setRows] = useState<Row[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [message, setMessage] = useState("");
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  const free = useWithoutCode();
  useEffect(() => {
    let alive = true;
    void supabase.rpc("sessions_to_scan").then(({ data, error }) => {
      if (!alive) return;
      setState(error ? "failed" : "ready");
      if (data) setRows(data as Row[]);
    });
    return () => { alive = false; };
  }, [refresh, tick]);

  async function skip(row: Row) {
    if (!window.confirm(t("live.confirmSkip", { name: row.full_name }))) return;
    const { error } = await supabase.rpc("skip_saved_session", { p_client_id: row.client_id, p_day: row.day });
    if (error) return setMessage(t("common.unavailable"));
    setRows((list) => list.filter((item) => item !== row));
  }

  /** All saved days of a client who needs no code. */
  async function finish(row: Row) {
    setBusy(true);
    setMessage("");
    setDone("");
    const result = await finishWithoutCode(row.client_id, row.full_name, t, (error) => checkinError(error, t));
    setBusy(false);
    if (result.ok) setDone(result.text);
    else setMessage(result.text);
    setTick((n) => n + 1);
  }

  if (!rows.length && done) return <p role="status" className="my-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-base leading-7 text-emerald-100">{done}</p>;
  if (!rows.length) {
    if (!showEmpty || state === "loading") return null;
    return <p role={state === "failed" ? "alert" : undefined} className={`mt-5 rounded-2xl border border-white/10 p-4 text-sm leading-6 ${state === "failed" ? "text-rose-200" : "text-zinc-300"}`}>{t(state === "failed" ? "live.toScanFailed" : "live.toScanNone")}</p>;
  }
  const today = businessDate();
  const action = "flex min-h-12 shrink-0 items-center rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black";
  return (
    <section aria-label={t("live.toScan")} className={`${showEmpty ? "mt-5" : "mb-4"} rounded-2xl border border-yellow-400/50 bg-yellow-400/10 p-4`}>
      <h2 className="text-base font-semibold text-yellow-100">{t("live.toScan")} ({rows.length})</h2>
      <p className="mt-1 text-sm leading-6 text-zinc-200">{t("live.toScanHint")}</p>
      {done ? <p role="status" className="mt-1 text-sm text-emerald-200">{done}</p> : null}
      {message ? <p role="alert" className="mt-1 text-sm text-rose-200">{message}</p> : null}
      <ul>
        {rows.map((row) => (
          <li key={`${row.client_id}-${row.day}`} className="mt-3 flex items-center gap-3">
            <ClientAvatar id={row.client_id} name={row.full_name} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-semibold text-white">{row.full_name}</span>
              <span className={`block truncate text-sm ${row.day === today ? "text-zinc-200" : "font-semibold text-amber-200"}`}>{row.day === today ? time(row.saved_at) : date(row.saved_at, { day: "numeric", month: "short" })} · {row.title}</span>
              <button type="button" onClick={() => void skip(row)} className="min-h-11 text-sm text-zinc-300 underline">{t(free.has(row.client_id) ? "nocode.skip" : "live.skip")}</button>
            </span>
            {free.has(row.client_id) ? <button type="button" disabled={busy} onClick={() => void finish(row)} className={`${action} max-w-[8.5rem] text-center leading-5 disabled:opacity-50`}>{t("nocode.finishShort")}</button> : scanning ? null : onScan ? <button type="button" onClick={onScan} className={action}>{t("live.scan")}</button> : <Link href={SCAN_NOW} className={action}>{t("live.scan")}</Link>}
          </li>
        ))}
      </ul>
    </section>
  );
}
