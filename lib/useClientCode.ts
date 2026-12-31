"use client";

import { useEffect, useState } from "react";
import { codeImage } from "@/lib/checkin";
import { supabase } from "@/lib/supabaseClient";

/** The client's one QR code as an image. Tries again until it is there. Management passes a client id; another `version` reads it again. */
export function useClientCode(enabled: boolean, clientId?: string, version = 0) {
  const [code, setCode] = useState<{ image: string; key: string } | null>(null);
  const key = `${clientId || ""}:${version}`;
  const ready = code?.key === key;
  useEffect(() => {
    if (!enabled || ready) return;
    let alive = true;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await supabase.rpc("client_daily_code", clientId ? { p_client_id: clientId } : {});
      const token = (data as { token: string } | null)?.token;
      if (!token) return;
      const image = await codeImage(token);
      if (alive) setCode({ image, key });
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
  }, [enabled, ready, key, clientId]);
  return ready ? code!.image : "";
}
