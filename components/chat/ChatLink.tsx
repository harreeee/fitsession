"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** Way into the chat with the number of unread messages. Hidden until the chat exists in the database. */
export default function ChatLink({ href }: { href: string }) {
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
  return (
    <Link href={href} className="mb-4 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-white/20 bg-[#141414] px-4 py-3 text-base font-semibold text-white">
      <span>{t("chat.staffTitle")}</span><span className="flex items-center gap-2">{badge}<span aria-hidden="true">→</span></span>
    </Link>
  );
}
