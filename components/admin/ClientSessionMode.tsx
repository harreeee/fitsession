"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import ClientModePicker from "@/components/admin/ClientModePicker";
import type { ClientMode } from "@/lib/sessionMode";

/** Management sets how a client trains: the default when their code is scanned. */
export default function ClientSessionMode({ value, canEdit, onSave, onSaved }: { value: ClientMode | null; canEdit: boolean; onSave: (mode: ClientMode | null) => Promise<{ error: { message: string } | null }>; onSaved: () => Promise<void> }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<ClientMode | "">(value || "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    setBusy(true);
    setMessage("");
    const { error } = await onSave(mode || null);
    if (!error) await onSaved();
    setBusy(false);
    setMessage(error ? error.message : t("mode.saved"));
  }

  return (
    <div className="mt-6 border-t border-white/10 pt-5">
      <h3 className="mb-1 text-xs font-semibold uppercase tracking-widest text-sky-300">{t("mode.clientTitle")}</h3>
      <p className="mb-3 text-sm text-gray-300">{t("mode.clientBody")}</p>
      <ClientModePicker value={mode} disabled={!canEdit || busy} onChange={setMode} />
      {mode ? (canEdit ? <button type="button" disabled={busy} onClick={() => setMode("")} className="mt-1 block min-h-11 text-sm text-zinc-300 underline">{t("mode.clear")}</button> : null) : <p className="mt-2 text-sm text-zinc-300">{t("mode.unset")}</p>}
      {canEdit ? (
        <button type="button" onClick={save} disabled={busy || mode === (value || "")} className="mt-3 min-h-12 rounded-2xl bg-sky-400 px-5 text-sm font-semibold text-black disabled:opacity-40">{t("mode.save")}</button>
      ) : null}
      {message ? <p role="status" className="mt-2 text-sm text-gray-200">{message}</p> : null}
    </div>
  );
}
