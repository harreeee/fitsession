"use client";

import { createContext, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { supabase } from "@/lib/supabaseClient";

/** Unread chat messages, asked for once for the whole client app. Null until known, or when there is no chat. */
const Unread = createContext<number | null>(null);
export const useUnreadChat = () => useContext(Unread);

export function UnreadChatProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const pathname = usePathname();
  const [unread, setUnread] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () => {
      if (document.visibilityState !== "visible") return;
      void supabase.rpc("chat_unread").then(({ data, error }) => { if (alive && !error) setUnread(Number(data) || 0); });
    };
    load();
    const timer = window.setInterval(load, 30000);
    document.addEventListener("visibilitychange", load);
    return () => { alive = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", load); };
  }, [enabled, pathname]);
  return <Unread.Provider value={enabled ? unread : null}>{children}</Unread.Provider>;
}

export function UnreadBadge({ count }: { count: number }) {
  return <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[11px] font-bold leading-none text-white">{count > 99 ? "99+" : count}</span>;
}
