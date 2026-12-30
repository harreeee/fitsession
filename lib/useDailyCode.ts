"use client";

import { useEffect, useState } from "react";
import { businessDate } from "@/lib/businessTime";
import { codeImage } from "@/lib/checkin";
import { supabase } from "@/lib/supabaseClient";

/**
 * The client's QR code as an image. A new one comes by itself after midnight in Toronto, unless an admin gave
 * this client a fixed code. Management passes a client id; `refresh` reads it again after a change.
 */
export function useDailyCode(enabled: boolean, clientId?: string, refresh = 0) {
  const [code, setCode] = useState<{ image: string; day: string; fixed: boolean; refresh: number } | null>(null);
  const day = code?.refresh === refresh ? code.day : undefined;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== "visible" || day === businessDate()) return;
      const { data } = await supabase.rpc("client_daily_code", clientId ? { p_client_id: clientId } : {});
      const next = data as { token: string; day: string; fixed?: boolean } | null;
      if (!next?.token) return;
      const image = await codeImage(next.token);
      if (alive) setCode({ image, day: next.day, fixed: Boolean(next.fixed), refresh });
    };
    void load();
    const timer = window.setInterval(() => void load(), 15000);
    const wake = () => void load();
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      alive = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
    };
  }, [enabled, clientId, day, refresh]);
  return { image: code?.image || "", fixed: Boolean(code?.fixed) };
}
