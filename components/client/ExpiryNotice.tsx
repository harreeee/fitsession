"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";
import { daysUntil, EXPIRING_DAYS } from "@/lib/packageStatus";

/** Tells the client in time that their package is about to expire, or has expired. */
export default function ExpiryNotice({ expiresAt, remaining }: { expiresAt: string | null | undefined; remaining: number }) {
  const { t, date } = useI18n();
  const left = daysUntil(expiresAt);
  if (left === null || remaining <= 0 || left > EXPIRING_DAYS) return null;
  const day = date(`${expiresAt!.slice(0, 10)}T12:00:00`, { day: "numeric", month: "long", year: "numeric" });
  const urgent = left <= 3;
  return (
    <section role="status" className={`rounded-2xl border p-4 ${urgent ? "border-rose-300/60 bg-rose-400/10" : "border-amber-300/60 bg-amber-300/10"}`}>
      <h2 className="text-lg font-bold text-white">{left < 0 ? t("expiry.over") : left === 0 ? t("expiry.today") : t("expiry.soon", { count: left })}</h2>
      <p className="mt-1 text-base leading-7 text-zinc-100">{t(left < 0 ? "expiry.overBody" : "expiry.soonBody", { date: day, count: remaining })}</p>
      <Link href="/client/chat" className="mt-1 inline-flex min-h-11 items-center text-base font-bold text-yellow-300">{t("expiry.contact")} →</Link>
    </section>
  );
}
