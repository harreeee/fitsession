import { useEffect, useState } from "react";
import type { MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export type WithoutCode = { client_id: string; finished: number; last_at: string | null };
type Finished = { state: "done" | "already" | "none"; client_name: string; remaining?: number | null; days?: string[] };

/** Clients an admin marked: their session is finished without a scan. Empty until loaded, or when the database refuses. */
export function useWithoutCode(ready = true): Map<string, WithoutCode> {
  const [rows, setRows] = useState<Map<string, WithoutCode>>(new Map());
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    void supabase.rpc("clients_without_code").then(({ data }) => { if (alive && data) setRows(new Map((data as WithoutCode[]).map((row) => [row.client_id, row]))); });
    return () => { alive = false; };
  }, [ready]);
  return rows;
}

/** Finishes what is saved for this client; says what happened in one sentence. */
export async function finishWithoutCode(clientId: string, name: string, t: (key: MessageKey, values?: Record<string, string | number>) => string, explain: (error: { message: string; hint?: string | null }) => string) {
  const { data, error } = await supabase.rpc("finish_without_code", { p_client_id: clientId });
  if (error) return { ok: false, text: explain(error) };
  const done = data as Finished;
  if (done.state === "done") return { ok: true, text: t("nocode.done", { name, count: done.days?.length || 1, left: done.remaining ?? 0 }) };
  return { ok: false, text: t(done.state === "already" ? "nocode.already" : "nocode.nothing", { name }) };
}
