"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** No-show or late cancel: the client is not there to show a code. Own clients on the new way only. */
export default function AbsencePicker({ onPick }: { onPick: (qrToken: string) => void }) {
  const { t } = useI18n();
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [id, setId] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    void supabase.rpc("my_checkin_clients").then(({ data }) => { if (alive) setClients((data || []) as { id: string; full_name: string }[]); });
    return () => {
      alive = false;
    };
  }, []);
  if (!clients.length) return null;

  async function pick() {
    const { data, error } = await supabase.from("clients").select("qr_token").eq("id", id).maybeSingle();
    if (error || !data?.qr_token) return setMessage(error?.message || t("common.unavailable"));
    onPick(data.qr_token);
  }

  return (
    <div className="mt-4 rounded-2xl border border-white/15 bg-[#141414] p-4">
      <label className="block text-sm font-semibold text-white">
        {t("checkin.absent")}
        <select value={id} onChange={(e) => setId(e.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white">
          <option value="">{t("checkin.chooseClient")}</option>
          {clients.map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
        </select>
      </label>
      {message ? <p role="alert" className="mt-2 text-sm text-rose-200">{message}</p> : null}
      <button type="button" disabled={!id} onClick={pick} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400 text-sm font-black text-yellow-300 disabled:opacity-40">{t("checkin.absentNext")}</button>
      <p className="mt-2 text-sm text-zinc-400">{t("checkin.absentHint")}</p>
    </div>
  );
}
