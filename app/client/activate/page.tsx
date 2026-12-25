"use client";

import { type FormEvent, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import AuthShell, { AuthError, AuthField, AuthSubmit, AuthTitle } from "@/components/auth/AuthShell";
import { useI18n } from "@/lib/i18n";

export default function ClientActivatePage() {
  const { t } = useI18n();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleActivate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");

    try {
      const response = await fetch("/api/client/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, code, password }),
      });
      if (response.ok) return router.push("/login?activated=1");
      const result = await response.json();
      setError(result.error || t("auth.activateFailed"));
    } catch {
      setError(t("auth.activateFailed"));
    }
    setBusy(false);
  }

  return (
    <AuthShell>
      <AuthTitle>{t("auth.activateTitle")}</AuthTitle>
      <p className="mt-3 text-base leading-6 text-zinc-300">{t("auth.activateIntro")}</p>
      <form onSubmit={handleActivate}>
        <AuthField
          name="email"
          label={t("auth.email")}
          type="email"
          autoComplete="username"
          autoCapitalize="none"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
        <AuthField
          name="code"
          label={t("auth.code")}
          autoComplete="one-time-code"
          autoCapitalize="characters"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          required
        />
        <AuthField
          name="password"
          label={t("auth.newPassword")}
          hint={t("auth.passwordRule")}
          type="password"
          minLength={8}
          autoComplete="new-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
        {error ? <AuthError>{error}</AuthError> : null}
        <AuthSubmit busy={busy}>{t(busy ? "auth.activating" : "auth.activate")}</AuthSubmit>
        <p className="mt-5 text-base text-zinc-300">
          {t("auth.haveAccount")}{" "}
          <Link href="/login" className="inline-block py-2 font-bold text-fxa-accent underline underline-offset-4">
            {t("auth.signIn")}
          </Link>
        </p>
      </form>
    </AuthShell>
  );
}
