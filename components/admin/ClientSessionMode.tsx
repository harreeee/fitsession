"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { SessionMode } from "@/lib/sessionMode";

/** Management sets whether a client trains online or offline: the default when their code is scanned. */
export default function ClientSessionMode({ value, canEdit, onSave, onSaved }: { value: SessionMode | null; canEdit: boolean; onSave: (mode: SessionMode | null) => Promise<{ error: { message: string } | null }>; onSaved: () => Promise<void> }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<SessionMode | "">(value || "");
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
      <label className="block">
        <span className="mb-1 block text-xs font-semibold uppercase tracking-widest text-sky-300">{t("mode.clientTitle")}</span>
        <span className="mb-2 block text-sm text-gray-300">{t("mode.clientBody")}</span>
        <select value={mode} disabled={!canEdit || busy} onChange={(event) => setMode(event.target.value as SessionMode | "")} className="w-full rounded-2xl border border-sky-400 bg-white px-4 py-3 text-sm text-black outline-none disabled:opacity-70 md:max-w-md">
          <option value="">{t("mode.unset")}</option>
          <option value="offline">{t("mode.offline")}</option>
          <option value="online">{t("mode.online")}</option>
        </select>
      </label>
      {canEdit ? (
        <button type="button" onClick={save} disabled={busy || mode === (value || "")} className="mt-3 min-h-12 rounded-2xl bg-sky-400 px-5 text-sm font-semibold text-black disabled:opacity-40">{t("mode.save")}</button>
      ) : null}
      {message ? <p role="status" className="mt-2 text-sm text-gray-200">{message}</p> : null}
    </div>
  );
}
