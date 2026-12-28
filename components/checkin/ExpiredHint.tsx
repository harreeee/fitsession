"use client";

import { useEffect, useState } from "react";
import { businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

/** While recording: the package is past its date. The session can be saved; the admin has the request. */
export default function ExpiredHint({ clientId }: { clientId: string }) {
  const { t, date } = useI18n();
  const [found, setFound] = useState<{ id: string; at: string } | null>(null);
  useEffect(() => {
    if (!clientId) return;
    let alive = true;
    void supabase.from("session_packages").select("expires_at, status, created_at").eq("client_id", clientId).order("created_at", { ascending: false }).then(({ data }) => {
      const list = (data || []) as { expires_at: string | null; status: string }[];
      const at = (list.find((row) => row.status === "active") ?? list[0])?.expires_at;
      if (alive) setFound(at && at.slice(0, 10) < businessDate() ? { id: clientId, at } : null);
    });
    return () => { alive = false; };
  }, [clientId]);
  if (!found || found.id !== clientId) return null;
  return <p role="status" className="mb-4 rounded-2xl border border-amber-300/50 bg-amber-300/10 p-3 text-base leading-6 text-amber-50">{t("expiry.staff", { date: date(`${found.at.slice(0, 10)}T12:00:00`, { day: "numeric", month: "short", year: "numeric" }) })}</p>;
}
