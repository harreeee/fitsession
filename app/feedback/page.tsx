"use client";

import { useState, useSyncExternalStore } from "react";
import FXABrandLogo from "@/components/FXABrandLogo";
import LanguageToggle from "@/components/LanguageToggle";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { isStudioToken, KINDS, sendFeedback, type FeedbackKind } from "@/lib/studioCode";

const never = () => () => {};
const field = "mt-2 w-full rounded-2xl border border-white/20 bg-black px-4 py-3 text-base font-normal leading-7 text-white outline-none placeholder:text-zinc-500 focus:border-yellow-400";

/** The code on the studio wall opens this in any phone's browser. No sign-in; nobody is recognised. */
export default function FeedbackPage() {
  const { t } = useI18n();
  // Null while the server draws the page, which does not know the address yet.
  const code = useSyncExternalStore<string | null>(never, () => new URLSearchParams(window.location.search).get("code") || "", () => null);
  const [kind, setKind] = useState<FeedbackKind | null>(null);
  const [rating, setRating] = useState(0);
  const [message, setMessage] = useState("");
  const [contact, setContact] = useState("");
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<MessageKey | null>(null);

  async function send() {
    if (!kind || !code || busy) return;
    // The same key until it is sent, so a retry never makes a second message.
    const id = request || crypto.randomUUID();
    setRequest(id);
    setBusy(true);
    setError(null);
    const problem = await sendFeedback({ id, code, kind, rating: kind === "review" ? rating : null, message: message.trim() || null, contact: contact.trim() || null });
    setBusy(false);
    if (problem) return setError(problem);
    setSent(true);
    window.scrollTo({ top: 0 });
  }
  function again() {
    setRequest("");
    setKind(null);
    setRating(0);
    setMessage("");
    setSent(false);
  }

  return (
    <main className="min-h-screen bg-fxa-ink pb-12 text-white">
      <header className="bg-[#fcb426] pb-6 pt-[max(16px,env(safe-area-inset-top))] text-black">
        <div className="mx-auto max-w-xl px-4">
          <div className="flex items-center justify-between"><FXABrandLogo className="h-6 !text-black" /><LanguageToggle inline /></div>
          <h1 className="mt-7 text-4xl font-black leading-none tracking-tight">{t("voice.title")}</h1>
          <p className="mt-3 text-base font-medium leading-6">{t("voice.private")}</p>
        </div>
      </header>
      <div className="mx-auto max-w-xl px-4 pt-6">
        {code !== null && !isStudioToken(code) ? <p role="alert" className="text-lg leading-8 text-zinc-100">{t("voice.noCode")}</p> : sent ? (
          <section role="status">
            <p className="text-3xl font-bold leading-tight">{t("voice.sent")}</p>
            <p className="mt-2 text-base leading-7 text-zinc-200">{t("voice.sentHint")}</p>
            <button type="button" onClick={again} className="mt-6 min-h-14 w-full rounded-2xl border border-white/25 text-base font-semibold">{t("voice.again")}</button>
          </section>
        ) : (
          <form onSubmit={(event) => { event.preventDefault(); void send(); }} className="space-y-6">
            <div role="radiogroup" aria-label={t("voice.choose")}>
              <p className="mb-2 text-base font-semibold">{t("voice.choose")}</p>
              <div className="grid grid-cols-2 gap-2">
                {KINDS.map((key) => (
                  <button key={key} type="button" role="radio" aria-checked={kind === key} onClick={() => { setKind(key); setError(null); }} className={`min-h-[76px] rounded-2xl border px-3 py-2 text-left ${kind === key ? "border-yellow-400 bg-yellow-400/10" : "border-white/15 bg-fxa-surface"}`}>
                    <span className="block text-base font-semibold">{t(`voice.kind.${key}`)}</span>
                    <span className="block text-sm leading-5 text-zinc-300">{t(`voice.hint.${key}`)}</span>
                  </button>
                ))}
              </div>
            </div>
            {kind === "review" ? (
              <div role="radiogroup" aria-label={t("voice.rating")}>
                <p className="text-base font-semibold">{t("voice.rating")}</p>
                <div className="mt-1 flex">
                  {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={t("voice.stars", { count: n })} onClick={() => setRating(n)} className={`h-14 w-14 text-4xl leading-none ${n <= rating ? "text-yellow-400" : "text-zinc-600"}`}>★</button>)}
                </div>
              </div>
            ) : null}
            {kind ? (
              <>
                <label className="block text-base font-semibold">{t(kind === "review" ? "voice.textOptional" : "voice.text")}
                  <textarea rows={5} value={message} maxLength={2000} onChange={(event) => setMessage(event.target.value)} className={field} />
                </label>
                <div>
                  <label className="block text-base font-semibold">{t("voice.contact")}
                    <input value={contact} maxLength={200} autoComplete="off" aria-describedby="contact-hint" onChange={(event) => setContact(event.target.value)} className={field} />
                  </label>
                  <p id="contact-hint" className="mt-1 text-sm leading-6 text-zinc-300">{t("voice.contactHint")}</p>
                </div>
                {error ? <p role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-base leading-7 text-rose-100">{t(error)}</p> : null}
                <button type="submit" disabled={busy || (kind === "review" ? !rating : !message.trim())} className="min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-40">{t(busy ? "voice.sending" : "voice.send")}</button>
              </>
            ) : null}
          </form>
        )}
      </div>
    </main>
  );
}
