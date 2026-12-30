"use client";

import { pausedAccount } from "@/lib/clientStatus";
import { type FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { takeReturn } from "@/lib/studioCode";
import { useRouter } from "next/navigation";
import AuthShell, { AuthError, AuthField, AuthSubmit, AuthTitle } from "@/components/auth/AuthShell";
import { HOME_READY, playWelcome, prepareCelebrations } from "@/lib/celebrate";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { getHomePathForRole } from "@/lib/roleHomePath";
import { getRememberLoginPreference, setRememberLoginPreference, supabase } from "@/lib/supabaseClient";

// Homes that report HOME_READY, so the welcome can open onto a loaded page.
const WELCOME_ROLES = ["client", "trainer", "nutrition_coach"];
const never = () => () => {};

/** One sign-in for clients and staff: the role on the profile decides where each person goes. */
export default function LoginPage() {
  const { t, date } = useI18n();
  const [paused, setPaused] = useState<{ since: string | null } | null>(null);
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(true);
  const [error, setError] = useState<MessageKey | null>(null);
  const [choice, setChoice] = useState<boolean | null>(null);
  const savedChoice = useSyncExternalStore(never, getRememberLoginPreference, () => true);
  const remember = choice ?? savedChoice;
  const activated = useSyncExternalStore(
    never,
    () => new URLSearchParams(window.location.search).has("activated"),
    () => false,
  );

  const wasReset = useSyncExternalStore(
    never,
    () => new URLSearchParams(window.location.search).has("reset"),
    () => false,
  );

  useEffect(() => {
    let alive = true;
    void prepareCelebrations();
    router.prefetch("/client");
    router.prefetch("/trainer/scan");
    router.prefetch("/admin");

    async function restoreSavedSession() {
      try {
        const { data, error: sessionError } = await supabase.auth.getSession();
        if (!alive) return;
        if (sessionError || !data.session?.user) return setRestoring(false);

        // The same check the app pages use, so a session they reject cannot bounce back and forth.
        const { data: verified } = await supabase.auth.getUser();
        if (!alive) return;
        if (!verified.user) return setRestoring(false);

        const { data: profile, error: profileError } = await supabase
          .from("profiles")
          .select("role")
          .eq("id", verified.user.id)
          .maybeSingle();
        if (!alive) return;

        const destination = getHomePathForRole(profile?.role);
        if (profileError || destination === "/login") {
          await supabase.auth.signOut();
          if (!alive) return;
          if (!profileError) setError("auth.noRole");
          return setRestoring(false);
        }
        router.replace(takeReturn(destination));
      } catch (cause) {
        console.error("Could not restore saved login session:", cause);
        if (alive) setRestoring(false);
      }
    }
    void restoreSavedSession();

    return () => {
      alive = false;
    };
  }, [router]);

  async function handleSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    setPaused(null);

    try {
      setRememberLoginPreference(remember);
      const { data, error: signInError } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password,
      });
      if (signInError || !data.user) {
        setError(signInError?.code === "invalid_credentials" ? "auth.wrong" : "auth.failed");
        return setBusy(false);
      }

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role, full_name")
        .eq("id", data.user.id)
        .maybeSingle();
      const destination = getHomePathForRole(profile?.role);
      if (profileError || destination === "/login") {
        await supabase.auth.signOut();
        setError(profileError ? "auth.failed" : "auth.noRole");
        return setBusy(false);
      }

      if (profile?.role === "client") {
        const paused = await pausedAccount();
        if (paused) {
          await supabase.auth.signOut();
          setPaused(paused);
          return setBusy(false);
        }
      }

      if (WELCOME_ROLES.includes(profile?.role)) {
        const ready = new Promise((resolve) => window.addEventListener(HOME_READY, resolve, { once: true }));
        const name = (profile?.full_name || "").trim().split(/\s+/)[0] || "";
        void playWelcome({ greeting: t("client.welcome"), name, ready });
      }
      // Stays busy: the next page replaces this one.
      router.replace(takeReturn(destination));
    } catch (cause) {
      console.error("Sign-in failed:", cause);
      setError("auth.failed");
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      <AuthTitle>{t("auth.title")}</AuthTitle>
      {restoring ? (
        <p role="status" className="mt-5 min-h-[340px] text-base text-zinc-300">
          {t("auth.opening")}
        </p>
      ) : (
        <form onSubmit={handleSignIn}>
          {paused ? <p role="alert" className="mt-3 rounded-2xl border border-amber-300/40 bg-amber-300/10 p-4 text-base leading-6 text-amber-50"><b className="block">{t("paused.title")}</b>{t("paused.body")}{paused.since ? ` ${t("paused.since", { date: date(paused.since, { day: "numeric", month: "long", year: "numeric" }) })}` : ""}</p> : null}
          {wasReset && !error && !paused ? <p className="mt-3 text-base leading-6 text-yellow-300">{t("forgot.done")}</p> : null}
          {activated && !error ? <p className="mt-3 text-base leading-6 text-yellow-300">{t("auth.activated")}</p> : null}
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
            name="password"
            label={t("auth.password")}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
          <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 text-[15px] text-zinc-200">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => {
                setChoice(event.target.checked);
                setRememberLoginPreference(event.target.checked);
              }}
              className="h-5 w-5 shrink-0 accent-yellow-400"
            />
            {t("auth.remember")}
          </label>
          {error ? <AuthError>{t(error)}</AuthError> : null}
          <AuthSubmit busy={busy}>{t(busy ? "auth.signingIn" : "auth.signIn")}</AuthSubmit>

          <p className="mt-4">
            <Link href="/client/forgot" className="inline-flex min-h-11 items-center text-base font-bold text-fxa-accent underline underline-offset-4">
              {t("forgot.link")}
            </Link>
          </p>
          <p className="mt-1 text-base text-zinc-300">
            {t("auth.newClient")}{" "}
            <Link href="/client/activate" className="inline-block py-2 font-bold text-fxa-accent underline underline-offset-4">
              {t("auth.setUp")}
            </Link>
          </p>
          <p className="mt-1 text-sm text-zinc-400">{t("auth.help")}</p>
        </form>
      )}
    </AuthShell>
  );
}
