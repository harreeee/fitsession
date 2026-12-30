"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** A QR code that does not change every day, for the clients an admin chooses. */
export default function FixedCode({ clientId, name, on, image, canEdit, onChanged }: { clientId: string; name: string; on: boolean; image: string; canEdit: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function change(next: boolean, renew = false) {
    if ((renew && !window.confirm(t("code.renewAsk"))) || (!next && !window.confirm(t("code.offAsk")))) return;
    setBusy(true);
    setError("");
    const { error: failure } = await supabase.rpc("set_client_fixed_code", { p_client_id: clientId, p_on: next, p_renew: renew });
    setBusy(false);
    if (failure) return setError(failure.message);
    onChanged();
  }
  if (!canEdit && !on) return null;
  return (
    <div className="mt-4 rounded-2xl border border-white/15 p-3 text-left">
      {canEdit ? (
        <>
          <label className="flex min-h-12 items-center gap-3 text-base font-semibold text-white"><input type="checkbox" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} className="h-6 w-6 shrink-0 accent-yellow-400" />{t("code.useFixed")}</label>
          <p className="text-sm leading-5 text-zinc-300">{t("code.hint")}</p>
        </>
      ) : null}
      {on && image ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <a href={image} download={`${name.replace(/[^\p{L}\p{N}]+/gu, "-") || "client"}-qr.png`} className="flex min-h-12 items-center rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("code.save")}</a>
          {canEdit ? <button type="button" disabled={busy} onClick={() => void change(true, true)} className="min-h-12 rounded-xl border border-white/20 px-4 text-sm font-semibold text-white disabled:opacity-50">{t("code.renew")}</button> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
    </div>
  );
}
