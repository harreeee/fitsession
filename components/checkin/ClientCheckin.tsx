"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import QrScanner from "@/components/checkin/QrScanner";
import { playBadge, prepareCelebrations } from "@/lib/celebrate";
import { checkinError, codeImage, STAFF_CODE } from "@/lib/checkin";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Code = { token: string; expires_at: string; image: string };
type Open = { id: string; status: "pending" | "verified"; coach: string | null; verified_at: string | null; record_due_at: string | null };
type View = { dual: boolean; code_ok: boolean; checkin: Open | null };

/**
 * The client's side of a check-in: show the code, then scan the coach's code. Clients on the old
 * way, or a database without this feature, get `children` instead.
 */
export default function ClientCheckin({ name, children }: { name: string; children: React.ReactNode }) {
  const { t, time } = useI18n();
  const [mode, setMode] = useState<"loading" | "old" | "dual">("loading");
  const [code, setCode] = useState<Code | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [screen, setScreen] = useState<"closed" | "code" | "scan">("closed");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const codeRef = useRef<Code | null>(null);
  const seen = useRef<string | null>(null);

  const issue = useCallback(async () => {
    const { data, error } = await supabase.rpc("issue_client_code");
    if (error) return setMode((m) => (m === "loading" ? "old" : m));
    if (!data?.dual) return setMode("old");
    const next = { token: data.token, expires_at: data.expires_at, image: await codeImage(data.token) };
    codeRef.current = next;
    setCode(next);
    setMode("dual");
  }, []);

  const refresh = useCallback(async () => {
    const { data, error } = await supabase.rpc("client_checkin", { p_token: codeRef.current?.token || null });
    if (error || !data) return;
    const view = data as View;
    if (!view.dual && !view.checkin) return setMode("old");
    setOpen(view.checkin);
    // The coach has just scanned: bring the next step to the front once.
    if (view.checkin?.status === "pending" && seen.current !== view.checkin.id) {
      seen.current = view.checkin.id;
      setMessage("");
      setScreen("scan");
    }
    // Used or out of date: have a fresh one ready, but not while the coach is waiting for a scan.
    if (view.dual && !view.code_ok && view.checkin?.status !== "pending") await issue();
  }, [issue]);

  useEffect(() => {
    void Promise.resolve().then(issue).then(refresh);
  }, [issue, refresh]);

  // Quick while something is happening, slow otherwise, and nothing in the background.
  const busy = screen !== "closed" || open?.status === "pending";
  useEffect(() => {
    if (mode !== "dual") return;
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const timer = window.setInterval(tick, busy ? 2500 : 15000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [mode, busy, refresh]);

  async function confirm(token: string) {
    setSending(true);
    setMessage("");
    const { data, error } = await supabase.rpc("confirm_checkin", { p_token: token });
    setSending(false);
    if (error) return setMessage(checkinError(error, t));
    setScreen("closed");
    void prepareCelebrations().then(() => playBadge({ value: t("checkin.done"), label: data?.coach ? t("checkin.withCoach", { name: data.coach }) : t("checkin.title") }));
    void refresh();
  }

  if (mode === "loading") return <div className="h-[120px] animate-pulse rounded-3xl bg-white/[0.06]" aria-hidden="true" />;
  if (mode === "old") return <>{children}</>;

  const pending = open?.status === "pending";
  return (
    <>
      {pending ? (
        <button type="button" onClick={() => { setMessage(""); setScreen("scan"); }} className="flex min-h-[112px] w-full flex-col items-start justify-center rounded-3xl bg-yellow-400 px-5 text-left text-black">
          <span className="text-lg font-black leading-6">{t("checkin.scanCoach")}</span>
          <span className="mt-1 text-sm">{t("checkin.scanCoachHint", { name: open?.coach || t("checkin.coach") })}</span>
        </button>
      ) : (
        <button type="button" onClick={() => setScreen("code")} className="flex w-full items-center gap-4 rounded-3xl text-left" aria-label={`${t("client.qrTitle")} · ${t("client.qrTapFull")}`}>
          <span className="block h-[120px] w-[120px] shrink-0 rounded-2xl bg-white p-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made on this phone */}
            {code ? <img src={code.image} alt={t("client.qrTitle")} className="h-[104px] w-[104px] rounded-xl object-contain" /> : null}
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-bold text-yellow-300">{t("client.qrTitle")}</span>
            <span className="mt-1 block text-xs leading-5 text-zinc-300">{t("checkin.clientHint")}</span>
            {code ? <span className="mt-1 block text-xs text-zinc-400">{t("checkin.validUntil", { time: time(code.expires_at) })}</span> : null}
          </span>
        </button>
      )}
      {open?.status === "verified" ? (
        <p role="status" className="mt-3 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-100">
          <b>{t("checkin.done")}</b> · {t("checkin.withCoachAt", { name: open.coach || t("checkin.coach"), time: time(open.verified_at) })}
        </p>
      ) : null}

      {/* In the body: the home animates its content, and a fixed layer inside it would not fill the screen. */}
      {screen !== "closed" ? createPortal(
        <div role="dialog" aria-modal="true" aria-label={t("checkin.title")} className="fixed inset-0 z-[2147482000] overflow-y-auto bg-black">
          <div className="mx-auto flex min-h-full w-full max-w-sm flex-col justify-center px-4 pb-8 pt-20">
            <button type="button" onClick={() => setScreen("closed")} className="fixed right-4 top-[max(16px,env(safe-area-inset-top))] z-10 flex h-12 w-12 items-center justify-center rounded-full border border-white/15 bg-[#141414] text-2xl text-white" aria-label={t("client.closeFull")}>×</button>
            {screen === "scan" ? (
              <>
                <h2 className="text-2xl font-semibold text-white">{t("checkin.scanCoach")}</h2>
                <p className="mb-5 mt-1 text-sm text-zinc-300">{t("checkin.scanCoachHint", { name: open?.coach || t("checkin.coach") })}</p>
                {sending ? <p role="status" className="rounded-3xl bg-[#141414] p-8 text-center text-white">{t("checkin.checking")}</p>
                  : message ? (
                    <div className="rounded-3xl border border-rose-400/30 bg-rose-400/10 p-5 text-center">
                      <p role="alert" className="text-base text-rose-100">{message}</p>
                      <button type="button" onClick={() => setMessage("")} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-black text-black">{t("checkin.scanAgain")}</button>
                    </div>
                  ) : <QrScanner prefix={STAFF_CODE} onCode={confirm} />}
              </>
            ) : (
              <div className="text-center">
                <h2 className="text-2xl font-semibold text-white">{name}</h2>
                <p className="mt-1 text-sm text-zinc-300">{t("checkin.showCoach")}</p>
                {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made on this phone */}
                {code ? <img src={code.image} alt={t("client.qrTitle")} className="mx-auto mt-6 w-full max-w-[340px] rounded-[30px] bg-white p-4" /> : null}
                {code ? <p className="mt-4 text-sm text-zinc-300">{t("checkin.validUntil", { time: time(code.expires_at) })}</p> : null}
              </div>
            )}
          </div>
        </div>,
        document.body,
      ) : null}
    </>
  );
}
