"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, useState, useSyncExternalStore } from "react";
import AuthShell, { AuthError, AuthField, AuthSubmit, AuthTitle } from "@/components/auth/AuthShell";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

const never = () => () => {};
const ERRORS: Record<string, MessageKey> = { code: "forgot.wrongCode", locked: "forgot.locked", password: "forgot.passwordRule", weak: "forgot.weak" };

/** Forgotten password: ask for a code, then type it with a new password. A link from the message opens the second step. */
export default function ForgotPasswordPage() {
  const { t } = useI18n();
  const router = useRouter();
  const hasCode = useSyncExternalStore(never, () => new URLSearchParams(window.location.search).has("code"), () => false);
  const [chosen, setStep] = useState<"ask" | "code" | null>(null);
  const step = chosen ?? (hasCode ? "code" : "ask");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [sent, setSent] = useState<"email" | "staff" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  async function post(path: string, body: object) {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: response.ok, body: (await response.json().catch(() => ({}))) as { error?: string; byEmail?: boolean } };
  }

  async function ask(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await post("/api/client/password/ask", { email });
      if (result.ok) {
        setSent(result.body.byEmail ? "email" : "staff");
        setCode("");
        setStep("code");
      } else setError(result.body.error === "email" ? "forgot.badEmail" : "forgot.failed");
    } catch {
      setError("forgot.failed");
    }
    setBusy(false);
  }

  async function reset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await post("/api/client/password/reset", { email, code, password });
      if (!result.ok) {
        setError(ERRORS[result.body.error || ""] || "forgot.failed");
        return setBusy(false);
      }
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
      // The sign-in page opens the right home for clients and staff. Stays busy until then.
      router.replace(signInError ? "/login?reset=1" : "/login");
    } catch {
      setError("forgot.failed");
      setBusy(false);
    }
  }

  const emailField = <AuthField name="email" label={t("auth.email")} type="email" autoComplete="username" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} required />;
  const link = "inline-flex min-h-11 items-center font-bold text-fxa-accent underline underline-offset-4 disabled:opacity-50";
  return (
    <AuthShell>
      <AuthTitle>{t("forgot.title")}</AuthTitle>
      {step === "ask" ? (
        <form onSubmit={ask}>
          <p className="mt-3 text-base leading-6 text-zinc-300">{t("forgot.intro")}</p>
          {emailField}
          {error ? <AuthError>{t(error)}</AuthError> : null}
          <AuthSubmit busy={busy}>{t(busy ? "forgot.sending" : "forgot.send")}</AuthSubmit>
          <p className="mt-4"><button type="button" onClick={() => { setError(null); setStep("code"); }} className={link}>{t("forgot.haveCode")}</button></p>
        </form>
      ) : (
        <form onSubmit={reset}>
          <p role="status" className="mt-3 text-base leading-6 text-zinc-300">{t(sent === "email" ? "forgot.sentEmail" : sent === "staff" ? "forgot.sentStaff" : "forgot.typeCode")}</p>
          {emailField}
          <AuthField name="code" label={t("forgot.code")} inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={code} onChange={(e) => setCode(e.target.value)} required />
          <AuthField name="password" label={t("client.newPassword")} hint={t("auth.passwordRule")} type="password" minLength={8} maxLength={72} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
          {error ? <AuthError>{t(error)}</AuthError> : null}
          <AuthSubmit busy={busy}>{t(busy ? "client.passwordSaving" : "forgot.save")}</AuthSubmit>
          <p className="mt-4"><button type="button" disabled={busy} onClick={() => { setError(null); setSent(null); setStep("ask"); }} className={link}>{t("forgot.again")}</button></p>
        </form>
      )}
      <p className="mt-1"><Link href="/login" className={link}>{t("forgot.back")}</Link></p>
    </AuthShell>
  );
}
