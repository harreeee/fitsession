"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Split = { remaining: number; online_left: number | null; offline_left: number | null };

/** Mix package: how many of the sessions left are online and how many offline. Admin sets or moves them. */
export default function PackageSplit({ clientId, isAdmin, refresh }: { clientId: string; isAdmin: boolean; refresh: number }) {
  const { t } = useI18n();
  const [split, setSplit] = useState<Split | null>(null);
  const [online, setOnline] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    void supabase.rpc("package_split", { p_client_id: clientId }).then(({ data }) => {
      const row = ((data || []) as Split[])[0] || null;
      if (!alive) return;
      setSplit(row);
      setOnline(row?.online_left === null || !row ? "" : String(row.online_left));
    });
    return () => { alive = false; };
  }, [clientId, refresh, tick]);

  if (!split) return null;
  const value = Number(online);
  const valid = online.trim() !== "" && Number.isInteger(value) && value >= 0 && value <= split.remaining;

  async function save() {
    setBusy(true);
    const { error } = await supabase.rpc("set_package_split", { p_client_id: clientId, p_online: value });
    setBusy(false);
    setMessage(error ? { text: error.message, bad: true } : { text: t("common.saved") });
    if (!error) setTick((n) => n + 1);
  }

  return (
    <section aria-label={t("split.title")} className={`mb-6 rounded-3xl border p-4 md:p-5 ${split.online_left === null ? "border-amber-300/60 bg-amber-300/10" : "border-white/20 bg-[#121212]"}`}>
      <h2 className="text-lg font-semibold text-white">{t("split.title")}</h2>
      {split.online_left === null
        ? <p className="mt-1 text-base text-amber-100">{t("split.missing", { count: split.remaining })}</p>
        : <p className="mt-1 text-xl font-bold text-white">{t("split.now", { online: split.online_left, offline: split.offline_left ?? 0 })}</p>}
      {isAdmin ? (
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm text-zinc-200">{t("split.onlineLeft")}
            <input type="number" inputMode="numeric" min={0} max={split.remaining} value={online} onChange={(e) => setOnline(e.target.value)} className="mt-1 block min-h-12 w-32 rounded-xl border border-white/20 bg-black px-3 text-base text-white" />
          </label>
          <p className="min-h-12 content-center text-base text-zinc-200">{t("split.offlineLeft")}: <b className="text-white">{valid ? split.remaining - value : "—"}</b></p>
          <button type="button" disabled={busy || !valid || value === split.online_left} onClick={save} className="min-h-12 rounded-xl bg-yellow-400 px-5 text-sm font-bold text-black disabled:opacity-40">{busy ? t("common.saving") : t("common.save")}</button>
        </div>
      ) : null}
      {message ? <p role={message.bad ? "alert" : "status"} className={`mt-2 text-sm ${message.bad ? "text-rose-200" : "text-emerald-200"}`}>{message.text}</p> : null}
    </section>
  );
}
