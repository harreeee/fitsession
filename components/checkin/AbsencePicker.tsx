"use client";

import { useEffect, useState } from "react";
import ClientPicker from "@/components/ClientPicker";
import { useI18n } from "@/lib/i18n";
import { fetchMyClients } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Absence = "no_show" | "late_cancel";

/** No-show or late cancel: the client is not there, so nothing is scanned. */
export default function AbsencePicker({ onPick }: { onPick: (qrToken: string, status: Absence) => Promise<void> }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [id, setId] = useState("");
  const [status, setStatus] = useState<Absence>("no_show");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void fetchMyClients().then(({ data }) => { if (alive) setClients(data || []); });
    return () => { alive = false; };
  }, [open]);

  async function pick() {
    setBusy(true);
    setMessage("");
    const { data, error } = await supabase.from("clients").select("qr_token").eq("id", id).maybeSingle();
    if (error || !data?.qr_token) setMessage(error?.message || t("common.unavailable"));
    else await onPick(data.qr_token, status);
    setBusy(false);
  }

  return (
    <section className="mt-6 rounded-2xl border border-white/15 bg-[#141414] px-4">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-14 w-full items-center justify-between gap-3 text-left text-base font-semibold text-zinc-200"><span>{t("absence.title")}</span><span aria-hidden="true">{open ? "▴" : "▾"}</span></button>
      {open ? (
        <div className="pb-4">
          <div role="radiogroup" aria-label={t("absence.title")} className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
            {([["no_show", "scan.noShow"], ["late_cancel", "scan.lateCancel"]] as const).map(([value, label]) => (
              <button key={value} type="button" role="radio" aria-checked={status === value} onClick={() => setStatus(value)} className={`min-h-12 rounded-xl px-1 text-sm font-bold ${status === value ? "bg-white text-black" : "text-zinc-200"}`}>{t(label)}</button>
            ))}
          </div>
          <ClientPicker showLeft label={t("checkin.absent")} clients={clients} value={id} onChange={setId} />
          {message ? <p role="alert" className="mt-2 text-sm text-rose-200">{message}</p> : null}
          <button type="button" disabled={!id || busy} onClick={() => void pick()} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400 text-base font-bold text-yellow-300 disabled:opacity-40">{t("checkin.absentNext")}</button>
          <p className="mt-2 text-sm leading-6 text-zinc-300">{t("absence.hint")}</p>
        </div>
      ) : null}
    </section>
  );
}
