"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** Way into the chat with the number of unread messages. Hidden until the chat exists in the database. */
export default function ChatLink({ href, look }: { href: string; look: "icon" | "row" }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const [unread, setUnread] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      void supabase.rpc("chat_unread").then(({ data, error }) => { if (alive && !error) setUnread(Number(data) || 0); });
    };
    load();
    const timer = window.setInterval(load, 30000);
    document.addEventListener("visibilitychange", load);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [pathname]);

  if (unread === null) return null;
  const badge = unread ? <span className="flex h-6 min-w-6 items-center justify-center rounded-full bg-rose-500 px-1.5 text-sm font-bold text-white">{unread > 99 ? "99+" : unread}</span> : null;
  if (look === "icon") {
    return (
      <Link href={href} aria-label={unread ? t("chat.openUnread", { count: unread }) : t("chat.title")} className="relative flex h-12 w-12 items-center justify-center text-white">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true"><path d="M4 5.5h16v11H10l-4.5 3.5V16.500H4z" /></svg>
        {badge ? <span className="absolute right-0 top-0.5">{badge}</span> : null}
      </Link>
    );
  }
  return (
    <Link href={href} className="mb-4 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-white/20 bg-[#141414] px-4 py-3 text-base font-semibold text-white">
      <span>{t("chat.staffTitle")}</span><span className="flex items-center gap-2">{badge}<span aria-hidden="true">→</span></span>
    </Link>
  );
}
