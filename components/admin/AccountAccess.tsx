"use client";

import { useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Made = { kind: "reset" | "activate"; code: string; email: string; emailed: boolean; link: string };
const ERRORS: Record<string, MessageKey> = { paused: "access.paused", no_email: "access.noEmail" };

/** A code that lets a client or a staff member set a new password, or a client activate the app the first time. */
export default function AccountAccess({ clientId, staffId, hasApp }: { clientId?: string; staffId?: string; hasApp: boolean }) {
  const { t } = useI18n();
  const [made, setMade] = useState<Made | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);
  const [copied, setCopied] = useState(false);
  const message = made ? t(made.kind === "reset" ? "access.messageReset" : "access.messageActivate", { code: made.code, link: made.link, email: made.email }) : "";

  async function create() {
    if (!window.confirm(t(hasApp ? "access.askReset" : "access.askActivate"))) return;
    setBusy(true);
    setError(null);
    setCopied(false);
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/admin/account-code", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` }, body: JSON.stringify(staffId ? { staff_id: staffId } : { client_id: clientId }) });
      const body = await response.json();
      if (response.ok) setMade(body as Made);
      else setError(ERRORS[body.error] || "access.failed");
    } catch {
      setError("access.failed");
    }
    setBusy(false);
  }

  return (
    <section id="access" className="mt-6 scroll-mt-24 border-t border-white/10 pt-5">
      <h3 className="text-lg font-bold text-white">{t("access.title")}</h3>
      <p className="mt-1 text-base leading-6 text-zinc-300">{t(hasApp ? "access.hintReset" : "access.hintActivate")}</p>
      <button type="button" disabled={busy} onClick={() => void create()} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400 px-4 text-base font-bold text-yellow-300 disabled:opacity-50">{t(busy ? "forgot.sending" : hasApp ? "access.reset" : "access.activate")}</button>
      {error ? <p role="alert" className="mt-3 text-base text-rose-200">{t(error)}</p> : null}
      {made ? (
        <div role="status" className="mt-3 rounded-2xl border border-white/15 bg-black/40 p-4">
          <p className={`text-base font-semibold ${made.emailed ? "text-emerald-200" : "text-amber-200"}`}>{t(made.emailed ? "access.emailed" : "access.notEmailed", { email: made.email })}</p>
          <p className="mt-2 select-all text-3xl font-bold tracking-[0.2em] text-white">{made.code}</p>
          <p className="mt-1 text-sm text-zinc-300">{t(made.kind === "reset" ? "access.validReset" : "access.validActivate")}</p>
          <button type="button" onClick={() => void navigator.clipboard.writeText(message).then(() => setCopied(true), () => setError("access.copyFailed"))} className="mt-3 min-h-12 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t(copied ? "access.copied" : "access.copy")}</button>
        </div>
      ) : null}
    </section>
  );
}
