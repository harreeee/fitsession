"use client";

import ClientPicker from "@/components/ClientPicker";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** The client is not there to show a code: absent, or training online. Own clients only. */
export default function AbsencePicker({ onPick, online = false }: { onPick: (qrToken: string) => void; online?: boolean }) {
  const { t } = useI18n();
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [id, setId] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    void supabase.rpc(online ? "my_online_clients" : "my_checkin_clients").then(({ data }) => { if (alive) setClients((data || []) as { id: string; full_name: string }[]); });
    return () => {
      alive = false;
    };
  }, [online]);
  if (!clients.length) return null;

  async function pick() {
    const { data, error } = await supabase.from("clients").select("qr_token").eq("id", id).maybeSingle();
    if (error || !data?.qr_token) return setMessage(error?.message || t("common.unavailable"));
    onPick(data.qr_token);
  }

  return (
    <div className="mt-4 rounded-2xl border border-white/15 bg-[#141414] p-4">
      <ClientPicker label={t(online ? "checkin.online" : "checkin.absent")} clients={clients} value={id} onChange={setId} />
      {message ? <p role="alert" className="mt-2 text-sm text-rose-200">{message}</p> : null}
      <button type="button" disabled={!id} onClick={pick} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400 text-sm font-black text-yellow-300 disabled:opacity-40">{t(online ? "checkin.onlineNext" : "checkin.absentNext")}</button>
      <p className="mt-2 text-sm text-zinc-400">{t(online ? "checkin.onlineHint" : "checkin.absentHint")}</p>
    </div>
  );
}
