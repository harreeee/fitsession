"use client";

import { useEffect, useRef, useState } from "react";
import { codeImage, type Checkin } from "@/lib/checkin";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** The coach's code, shown until the client has scanned it. */
export default function StaffCode({ checkin, onVerified, onClose, onCancel }: { checkin: Checkin; onVerified: () => void; onClose: () => void; onCancel: () => void }) {
  const { t, time } = useI18n();
  const [image, setImage] = useState("");
  const [expired, setExpired] = useState(false);
  const verified = useRef(onVerified);
  useEffect(() => {
    verified.current = onVerified;
  });

  useEffect(() => {
    let alive = true;
    if (checkin.token) void codeImage(checkin.token).then((url) => { if (alive) setImage(url); });
    return () => {
      alive = false;
    };
  }, [checkin.token]);

  useEffect(() => {
    let alive = true;
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await supabase.from("session_checkins").select("status").eq("id", checkin.id).maybeSingle();
      if (!alive) return;
      if (data?.status === "verified") {
        window.clearInterval(timer);
        navigator.vibrate?.([40, 40, 60]);
        verified.current();
      } else if (Date.parse(checkin.code_expires_at) <= Date.now()) setExpired(true);
    }, 2000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [checkin.id, checkin.code_expires_at]);

  return (
    <section className="mx-auto max-w-sm text-center">
      <p className="text-sm font-semibold text-yellow-300">{t("checkin.step2")}</p>
      <h2 className="mt-1 text-2xl font-semibold text-white">{t("checkin.letScan", { name: checkin.client_name })}</h2>
      {expired ? <p role="alert" className="mt-5 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-100">{t("checkin.err.code_expired")}</p> : (
        <>
          <div className="mx-auto mt-5 aspect-square w-full max-w-[320px] rounded-[28px] bg-white p-3">
            {/* eslint-disable-next-line @next/next/no-img-element -- a data URL made on this phone */}
            {image ? <img src={image} alt={t("checkin.staffCodeAlt")} className="h-full w-full" /> : null}
          </div>
          <p role="status" className="mt-4 flex items-center justify-center gap-2 text-sm text-zinc-200"><span className="h-2.5 w-2.5 animate-pulse rounded-full bg-yellow-400 motion-reduce:animate-none" />{t("checkin.waiting")} · {t("checkin.validUntil", { time: time(checkin.code_expires_at) })}</p>
          <p className="mt-1 text-sm text-zinc-400">{t("checkin.notCharged")}</p>
        </>
      )}
      {!checkin.staff_assigned ? <p className="mt-3 text-sm text-amber-200">{t("checkin.notYourClient")}</p> : null}
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-2xl border border-white/15 text-sm font-semibold text-white">{t("checkin.cancel")}</button>
        <button type="button" onClick={onClose} className="min-h-12 rounded-2xl border border-white/15 text-sm font-semibold text-white">{t("checkin.scanOther")}</button>
      </div>
    </section>
  );
}
