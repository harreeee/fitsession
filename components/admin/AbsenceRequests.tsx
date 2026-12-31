"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ClientEmail from "@/components/ClientEmail";
import { absenceError, KIND_LABEL, type AbsenceKind, type AbsenceStatus } from "@/lib/absence";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export type AbsenceRequest = { id: string; client_id: string; full_name: string; coach: string | null; kind: AbsenceKind; reason: string; absent_at: string; created_at: string; booked_at: string | null; remaining: number | null; recorded_that_day: number; status: AbsenceStatus; admin_note: string | null; decided_at: string | null };

/** What coaches asked for. Approving records it and uses 1 session; declining changes nothing. */
export default function AbsenceRequests({ rows, onChanged }: { rows: AbsenceRequest[]; onChanged: (text: string) => void }) {
  const { t, date, time } = useI18n();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function decide(r: AbsenceRequest, approve: boolean) {
    setBusy(r.id);
    setErrors({});
    const { error } = await supabase.rpc("decide_absence", { p_id: r.id, p_approve: approve, p_note: notes[r.id] || null });
    setBusy("");
    if (error) return setErrors({ [r.id]: absenceError(error, t) });
    onChanged(t(approve ? "absence.approvedMsg" : "absence.declinedMsg", { name: r.full_name }));
  }

  const open = rows.filter((r) => r.status === "pending");
  const done = rows.filter((r) => r.status !== "pending");
  const facts = (r: AbsenceRequest) => (
    <>
      <Link href={`/admin/clients/${r.client_id}`} className="text-lg font-bold hover:text-yellow-300">{r.full_name}<ClientEmail id={r.client_id} /></Link>
      <p className="mt-1 text-base text-white">{t(KIND_LABEL[r.kind])}, {date(r.absent_at)} {time(r.absent_at)}</p>
      <p className="text-sm text-zinc-300">{t("absence.by", { name: r.coach || "—" })}</p>
      <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 text-zinc-100">{r.reason}</p>
    </>
  );
  return (
    <>
      <ul className="mt-3 space-y-3">
        {open.map((r) => (
          <li key={r.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
            {facts(r)}
            <p className="mt-2 text-sm text-zinc-300">{r.booked_at ? t("absence.booked", { time: time(r.booked_at) }) : t("absence.notBooked")} {t("absence.left", { count: r.remaining ?? 0 })}</p>
            {r.recorded_that_day ? <p className="mt-1 text-sm font-semibold text-amber-200">{t("absence.sameDay", { count: r.recorded_that_day })}</p> : null}
            <input aria-label={t("absence.note")} placeholder={t("absence.note")} maxLength={1000} value={notes[r.id] || ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} className="mt-3 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
            {errors[r.id] ? <p role="alert" className="mt-2 text-sm leading-6 text-rose-200">{errors[r.id]}</p> : null}
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <button type="button" disabled={Boolean(busy)} onClick={() => void decide(r, true)} className="min-h-14 rounded-2xl bg-yellow-400 px-3 text-base font-bold text-black disabled:opacity-50">{t("absence.approve")}</button>
              <button type="button" disabled={Boolean(busy)} onClick={() => void decide(r, false)} className="min-h-14 rounded-2xl border border-white/25 px-3 text-base font-semibold text-white disabled:opacity-50">{t("absence.decline")}</button>
            </div>
          </li>
        ))}
      </ul>
      {done.length ? (
        <details className="mt-5">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-zinc-300">{t("absence.decided", { count: done.length })}</summary>
          <ul className="divide-y divide-white/10 rounded-2xl border border-white/10 px-4">
            {done.map((r) => <li key={r.id} className="py-4">{facts(r)}<p className={`mt-1 text-sm font-semibold ${r.status === "approved" ? "text-emerald-200" : "text-rose-200"}`}>{t(`absence.status.${r.status}`)}{r.admin_note ? `: ${r.admin_note}` : ""}</p></li>)}
          </ul>
        </details>
      ) : null}
    </>
  );
}

/** On the admin home page. A manager gets nothing back from the database, so nothing shows. */
export function AbsenceRequestsAlert() {
  const { t } = useI18n();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("absence_requests_to_review").then(({ data }) => { if (alive) setCount(((data as AbsenceRequest[] | null) || []).filter((r) => r.status === "pending").length); });
    return () => { alive = false; };
  }, []);
  if (!count) return null;
  return <Link href="/admin/review?tab=absences" className="mb-6 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-yellow-400/60 bg-yellow-400/10 px-4 py-3 text-base font-bold text-yellow-100">{t("absence.alert", { count })} <span aria-hidden="true">→</span></Link>;
}
