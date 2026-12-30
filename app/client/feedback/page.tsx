"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import QrScanner from "@/components/checkin/QrScanner";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { KINDS, returnToFeedback, sendError, studioToken, type FeedbackKind } from "@/lib/studioCode";
import { supabase } from "@/lib/supabaseClient";

const isStudioCode = (text: string) => studioToken(text) !== null;
const main = "min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-40";

/** The code on the studio wall opens this: a review, a compliment, a complaint or a report, read by the admin only. */
export default function ClientFeedbackPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [step, setStep] = useState<"loading" | "scan" | "form" | "sent" | "staff">("loading");
  const [code, setCode] = useState("");
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState("");
  const [request, setRequest] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  // The key, not the words: the language can still switch right after opening.
  const [error, setError] = useState<MessageKey | "">("");

  async function use(token: string) {
    setError("");
    const { data, error: failure } = await supabase.rpc("studio_code_works", { p_code: token });
    if (failure || !data) {
      setError(failure ? "voice.failed" : "voice.codeOld");
      return setStep("scan");
    }
    setCode(token);
    setStep("form");
  }

  useEffect(() => {
    let alive = true;
    void (async () => {
      const token = new URLSearchParams(window.location.search).get("code") || "";
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) {
        returnToFeedback(token);
        return router.replace("/login");
      }
      if (role !== "client") return setStep("staff");
      if (token) await use(token);
      else setStep("scan");
    })();
    return () => { alive = false; };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the address this page was opened with
  }, [router]);

  async function send() {
    if (!kind) return;
    setBusy(true);
    setError("");
    const { error: failure } = await supabase.rpc("send_studio_feedback", { p_id: request, p_code: code, p_kind: kind, p_rating: kind === "review" ? rating : null, p_message: message.trim() || null });
    setBusy(false);
    if (failure) return setError(sendError(failure.message));
    setStep("sent");
  }
  function again() {
    setRequest(crypto.randomUUID());
    setKind(null);
    setRating(0);
    setMessage("");
    setStep("form");
  }

  return (
    <div>
      <PageTitle title={t("voice.title")} subtitle={t("voice.private")} />
      {error ? <p role="alert" className="mb-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-base leading-7 text-rose-100">{t(error)}</p> : null}
      {step === "loading" ? <PageSkeleton /> : null}
      {step === "staff" ? <p className="rounded-3xl border border-white/10 bg-fxa-surface p-5 text-base leading-7 text-zinc-200">{t("voice.staff")}</p> : null}
      {step === "scan" ? (
        <section>
          <p className="mb-3 text-base leading-7 text-zinc-200">{t("voice.scanHint")}</p>
          <QrScanner prefix="https://" accept={isStudioCode} onCode={(text) => void use(studioToken(text) || "")} />
        </section>
      ) : null}
      {step === "form" ? (
        <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="space-y-5">
          <div role="radiogroup" aria-label={t("voice.choose")}>
            <p className="mb-2 text-base font-semibold text-white">{t("voice.choose")}</p>
            <div className="grid grid-cols-2 gap-2">
              {KINDS.map((key) => (
                <button key={key} type="button" role="radio" aria-checked={kind === key} onClick={() => { setKind(key); setError(""); }} className={`min-h-[76px] rounded-2xl border px-3 py-2 text-left ${kind === key ? "border-yellow-400 bg-yellow-400/10" : "border-white/15 bg-fxa-surface"}`}>
                  <span className="block text-base font-semibold text-white">{t(`voice.kind.${key}`)}</span>
                  <span className="block text-sm leading-5 text-zinc-300">{t(`voice.hint.${key}`)}</span>
                </button>
              ))}
            </div>
          </div>
          {kind === "review" ? (
            <div role="radiogroup" aria-label={t("voice.rating")}>
              <p className="text-base font-semibold text-white">{t("voice.rating")}</p>
              <div className="mt-1 flex">
                {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={t("voice.stars", { count: n })} onClick={() => setRating(n)} className={`h-14 w-14 text-4xl leading-none ${n <= rating ? "text-yellow-400" : "text-zinc-600"}`}>★</button>)}
              </div>
            </div>
          ) : null}
          {kind ? (
            <>
              <label className="block text-base font-semibold text-white">{t(kind === "review" ? "voice.textOptional" : "voice.text")}
                <textarea rows={5} value={message} maxLength={2000} onChange={(event) => setMessage(event.target.value)} className="mt-2 w-full rounded-2xl border border-white/20 bg-black px-4 py-3 text-base font-normal leading-7 text-white outline-none focus:border-yellow-400" />
              </label>
              <button type="submit" disabled={busy || (kind === "review" ? !rating : !message.trim())} className={main}>{t(busy ? "common.saving" : "voice.send")}</button>
            </>
          ) : null}
        </form>
      ) : null}
      {step === "sent" ? (
        <section role="status" className="rounded-3xl border border-emerald-400/30 bg-emerald-400/[0.07] p-5">
          <p className="text-xl font-semibold text-emerald-100">{t("voice.sent")}</p>
          <p className="mt-2 text-base leading-7 text-zinc-200">{t("voice.sentHint")}</p>
          <Link href="/client" className={`${main} mt-4 flex items-center justify-center`}>{t("voice.home")}</Link>
          <button type="button" onClick={again} className="mt-2 min-h-12 w-full text-base font-semibold text-zinc-200 underline">{t("voice.again")}</button>
        </section>
      ) : null}
    </div>
  );
}
