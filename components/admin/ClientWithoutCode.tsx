"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import type { WithoutCode } from "@/lib/withoutCode";

/** For a client who hardly opens the app: the coach finishes their session without a scan. Only an admin turns it on. */
export default function ClientWithoutCode({ clientId, canEdit }: { clientId: string; canEdit: boolean }) {
  const { t, date } = useI18n();
  const [row, setRow] = useState<WithoutCode | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    void supabase.rpc("clients_without_code").then(({ data, error: failure }) => {
      if (!alive) return;
      setError(failure?.message || "");
      if (data) setRow((data as WithoutCode[]).find((item) => item.client_id === clientId) || null);
    });
    return () => { alive = false; };
  }, [clientId, tick]);

  async function change(on: boolean) {
    setBusy(true);
    const { error: failure } = await supabase.rpc("set_client_without_code", { p_client_id: clientId, p_on: on });
    setBusy(false);
    if (failure) return setError(failure.message);
    setTick((n) => n + 1);
  }

  return (
    <div>
      <label className="flex min-h-14 items-center justify-between gap-4">
        <span className="text-base font-semibold text-white">{t("nocode.title")}</span>
        <input type="checkbox" role="switch" checked={Boolean(row)} disabled={!canEdit || busy || row === undefined} onChange={(e) => void change(e.target.checked)} className="h-7 w-7 shrink-0 accent-yellow-400 disabled:opacity-50" />
      </label>
      <p className="text-sm leading-6 text-zinc-300">{t("nocode.hint")}</p>
      {row?.last_at ? <p className="mt-1 text-sm text-zinc-200">{t("nocode.used", { count: row.finished, date: date(row.last_at) })}</p> : null}
      {!canEdit ? <p className="mt-1 text-sm text-zinc-400">{t("nocode.adminOnly")}</p> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
    </div>
  );
}
