"use client";

import Link from "next/link";
import { useState } from "react";
import ClientEmail from "@/components/ClientEmail";
import { TermEditor } from "@/components/admin/PackageTerm";
import { addDays, businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export type LockRequest = {
  client_id: string; full_name: string; package_id: string; package_name: string | null; expires_at: string; no_expiry: boolean; starts_at: string | null;
  days_over: number; remaining: number; last_session_at: string | null; sessions_after: number; kept_until: string | null;
};
const button = "min-h-12 rounded-xl px-3 text-base font-bold disabled:opacity-50";

/** Clients whose package expired. They can still train; an admin extends, keeps for a while, or locks. */
export default function LockRequests({ rows, isAdmin, onChanged }: { rows: LockRequest[]; isAdmin: boolean; onChanged: (message: string) => void }) {
  const { t, date } = useI18n();
  const [open, setOpen] = useState<{ id: string; what: "extend" | "keep" } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState<{ id: string; text: string } | null>(null);
  const short = (value: string) => date(value.length === 10 ? `${value}T12:00:00` : value, { day: "numeric", month: "short", year: "numeric" });

  async function decide(row: LockRequest, decision: "keep" | "lock", days?: number) {
    let reason: string | null = null;
    if (decision === "lock") {
      reason = window.prompt([t("lock.ask", { name: row.full_name }), row.remaining > 0 ? t("lock.askLeft", { count: row.remaining }) : "", t("lock.askReason")].filter(Boolean).join("\n\n"), "");
      if (reason === null) return;
    }
    setBusy(row.client_id);
    setError(null);
    const until = days ? addDays(businessDate(), days) : null;
    const { error: failed } = await supabase.rpc("decide_package_lock", { p_client_id: row.client_id, p_expected: row.expires_at, p_decision: decision, p_keep_until: until, p_reason: reason?.trim() || null });
    setBusy("");
    if (failed) return setError({ id: row.client_id, text: /TERM_CHANGED/.test(failed.message) ? t("term.changed") : failed.message });
    setOpen(null);
    onChanged(decision === "lock" ? t("lock.locked", { name: row.full_name }) : t("lock.kept", { name: row.full_name, date: short(until!) }));
  }

  return (
    <ul className="mt-3 space-y-3">
      {rows.map((row) => (
        <li key={row.client_id} className="rounded-2xl border border-white/15 bg-[#111] p-4">
          <Link href={`/admin/clients/${row.client_id}`} className="text-lg font-bold hover:text-yellow-300">{row.full_name}</Link>
          <ClientEmail id={row.client_id} />
          <p className="mt-1 text-base font-semibold text-rose-200">{t("lock.over", { date: short(row.expires_at), count: row.days_over })}</p>
          <p className="text-base text-zinc-200">{t("trainer.remaining", { count: row.remaining })} · {row.last_session_at ? t("lock.last", { date: short(row.last_session_at) }) : t("lock.never")}</p>
          {row.sessions_after ? <p className="text-base font-semibold text-amber-200">{t("lock.after", { count: row.sessions_after })}</p> : null}
          {row.kept_until ? <p className="text-sm text-zinc-300">{t("lock.wasKept", { date: short(row.kept_until) })}</p> : null}
          {error?.id === row.client_id ? <p role="alert" className="mt-2 text-base text-rose-200">{error.text}</p> : null}
          {!isAdmin ? null : open?.id === row.client_id && open.what === "extend" ? (
            <TermEditor pkg={{ id: row.package_id, expires_at: row.expires_at, no_expiry: row.no_expiry, starts_at: row.starts_at }} onCancel={() => setOpen(null)} onSaved={() => { setOpen(null); onChanged(t("lock.extended", { name: row.full_name })); }} />
          ) : open?.id === row.client_id ? (
            <div className="mt-3">
              <p className="text-base text-zinc-200">{t("lock.keepHow")}</p>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {[7, 14, 30].map((days) => <button key={days} type="button" disabled={Boolean(busy)} onClick={() => void decide(row, "keep", days)} className={`${button} border border-white/25`}>{t("lock.days", { count: days })}</button>)}
                <button type="button" onClick={() => setOpen(null)} className={`${button} text-zinc-300`}>{t("common.cancel")}</button>
              </div>
            </div>
          ) : (
            <div className="mt-3 grid grid-cols-3 gap-2">
              <button type="button" disabled={Boolean(busy)} onClick={() => setOpen({ id: row.client_id, what: "extend" })} className={`${button} bg-yellow-400 text-black`}>{t("lock.extend")}</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => setOpen({ id: row.client_id, what: "keep" })} className={`${button} border border-white/25`}>{t("lock.keep")}</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => void decide(row, "lock")} className={`${button} border border-rose-300/50 text-rose-200`}>{t("lock.lock")}</button>
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}
