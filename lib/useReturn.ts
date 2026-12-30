"use client";

import { useEffect, useRef } from "react";

/** Reads again when someone comes back to this screen: another tab or phone may have changed something meanwhile. */
export function useReturn(refresh: () => unknown, enabled = true) {
  const latest = useRef(refresh);
  useEffect(() => { latest.current = refresh; });
  useEffect(() => {
    if (!enabled) return;
    const back = () => { if (document.visibilityState === "visible") void latest.current(); };
    document.addEventListener("visibilitychange", back);
    return () => document.removeEventListener("visibilitychange", back);
  }, [enabled]);
}
