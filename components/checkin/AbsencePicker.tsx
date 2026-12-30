"use client";

import { useCallback, useEffect, useState } from "react";
import ClientPicker from "@/components/ClientPicker";
import { absenceError, KIND_LABEL, type AbsenceKind, type AbsenceStatus } from "@/lib/absence";
import { useI18n } from "@/lib/i18n";
import { nowLocalInput, torontoLocalToIso } from "@/lib/progress";
import { fetchMyClients } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Mine = { id: string; full_name: string; kind: AbsenceKind; reason: string; absent_at: string; status: AbsenceStatus; admin_note: string | null };
const TONE: Record<AbsenceStatus, string> = { pending: "text-yellow-200", approved: "text-emerald-200", declined: "text-rose-200" };
const field = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** No-show or late cancel: the coach asks, an admin decides. Nothing is deducted before that. */
export default function AbsencePicker() {
  const { t, date, time } = useI18n();
  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [mine, setMine] = useState<Mine[]>([]);
  const [id, setId] = useState("");
  const [kind, setKind] = useState<AbsenceKind>("no_show");
  const [at, setAt] = useState("");
  const [reason, setReason] = useState("");
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.rpc("my_absence_requests");
    if (data) setMine(data as Mine[]);
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void fetchMyClients().then(({ data }) => { if (alive) setClients(data || []); });
    return () => { alive = false; };
  }, [open]);

  async function send() {
    const when = torontoLocalToIso(at);
    if (!when) return setMessage({ ok: false, text: t("absence.errTime") });
    // The same key until it is accepted, so a retry never makes a second request.
    const key = request || crypto.randomUUID();
    setRequest(key);
    setBusy(true);
    setMessage(null);
    const { data, error } = await supabase.rpc("request_absence", { p_id: key, p_client_id: id, p_kind: kind, p_reason: reason, p_absent_at: when });
    setBusy(false);
    if (error) return setMessage({ ok: false, text: absenceError(error, t) });
    setMessage({ ok: true, text: t(data === "approved" ? "absence.recorded" : "absence.sent") });
    setRequest("");
    setId("");
    setReason("");
    void load();
  }
  async function withdraw(row: Mine) {
    setBusy(true);
    const { error } = await supabase.rpc("cancel_absence_request", { p_id: row.id });
    setBusy(false);
    setMessage(error ? { ok: false, text: absenceError(error, t) } : null);
    void load();
  }

  const waiting = mine.filter((r) => r.status === "pending").length;
  return (
    <section className="mt-6 rounded-2xl border border-white/15 bg-[#141414] px-4">
      <button type="button" aria-expanded={open} onClick={() => { setOpen(!open); setAt(nowLocalInput()); }} className="flex min-h-14 w-full items-center justify-between gap-3 text-left text-base font-semibold text-zinc-200">
        <span>{t("absence.title")}{waiting ? <span className="block text-sm font-normal text-yellow-200">{t("absence.waiting", { count: waiting })}</span> : null}</span><span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open ? (
        <div className="pb-4">
          <p className="mb-3 text-sm leading-6 text-zinc-300">{t("absence.hint")}</p>
          <div role="radiogroup" aria-label={t("absence.title")} className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
            {(["no_show", "late_cancel"] as const).map((value) => (
              <button key={value} type="button" role="radio" aria-checked={kind === value} onClick={() => setKind(value)} className={`min-h-12 rounded-xl px-1 text-sm font-bold ${kind === value ? "bg-white text-black" : "text-zinc-200"}`}>{t(KIND_LABEL[value])}</button>
            ))}
          </div>
          <ClientPicker showLeft label={t("common.client")} clients={clients} value={id} onChange={setId} />
          <label className="mt-3 block text-sm text-zinc-300">{t("absence.when")}
            <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={`${field} [color-scheme:dark]`} />
          </label>
          <label className="mt-3 block text-sm text-zinc-300">{t("absence.reason")}
            <textarea rows={2} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} className={`${field} py-3 leading-6`} />
          </label>
          <button type="button" disabled={!id || !at || !reason.trim() || busy} onClick={() => void send()} className="mt-3 min-h-14 w-full rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-40">{t("absence.send")}</button>
          {message ? <p role={message.ok ? "status" : "alert"} className={`mt-3 text-base leading-7 ${message.ok ? "text-emerald-200" : "text-rose-200"}`}>{message.text}</p> : null}
          {mine.length ? (
            <>
              <h3 className="mt-5 text-sm font-semibold text-white">{t("absence.mine")}</h3>
              <ul className="divide-y divide-white/10">
                {mine.map((r) => (
                  <li key={r.id} className="py-3">
                    <div className="flex items-baseline justify-between gap-3"><p className="min-w-0 break-words text-base font-semibold text-white">{r.full_name}</p><p className={`shrink-0 text-sm font-semibold ${TONE[r.status]}`}>{t(`absence.status.${r.status}`)}</p></div>
                    <p className="text-sm text-zinc-300">{t(KIND_LABEL[r.kind])}, {date(r.absent_at)} {time(r.absent_at)}</p>
                    {r.admin_note ? <p className="text-sm text-zinc-200">{t("absence.adminSays", { note: r.admin_note })}</p> : null}
                    {r.status === "pending" ? <button type="button" disabled={busy} onClick={() => void withdraw(r)} className="min-h-11 text-sm text-zinc-300 underline">{t("absence.withdraw")}</button> : null}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
