"use client";

import FXABrandLogo from "@/components/FXABrandLogo";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** Shown instead of the whole app while the studio has paused this client. */
export default function PausedAccount({ since }: { since: string | null }) {
  const { t, date } = useI18n();
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-fxa-ink px-6 text-center text-white">
      <FXABrandLogo className="h-8" />
      <h1 className="mt-8 text-2xl font-bold">{t("paused.title")}</h1>
      <p className="mt-3 max-w-md text-base leading-7 text-zinc-200">{t("paused.body")}{since ? ` ${t("paused.since", { date: date(since, { day: "numeric", month: "long", year: "numeric" }) })}` : ""}</p>
      <button type="button" onClick={() => void supabase.auth.signOut().finally(() => window.location.replace("/login"))} className="mt-6 min-h-12 rounded-2xl border border-white/25 px-8 text-base font-semibold">{t("common.logout")}</button>
    </main>
  );
}
