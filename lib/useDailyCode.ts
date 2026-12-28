"use client";

import { useEffect, useState } from "react";
import { businessDate } from "@/lib/businessTime";
import { codeImage } from "@/lib/checkin";
import { supabase } from "@/lib/supabaseClient";

/** Today's QR code as an image; a new one comes by itself after midnight in Toronto. Management passes a client id. */
export function useDailyCode(enabled: boolean, clientId?: string) {
  const [code, setCode] = useState<{ image: string; day: string } | null>(null);
  const day = code?.day;
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== "visible" || day === businessDate()) return;
      const { data } = await supabase.rpc("client_daily_code", clientId ? { p_client_id: clientId } : {});
      const next = data as { token: string; day: string } | null;
      if (!next?.token) return;
      const image = await codeImage(next.token);
      if (alive) setCode({ image, day: next.day });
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
  }, [enabled, clientId, day]);
  return code?.image || "";
}
