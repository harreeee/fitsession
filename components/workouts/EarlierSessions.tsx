"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Row = { id: string; created_at: string; status: string | null; session_topic: string | null; session_content: string | null; trainer_note: string | null; trainer_id: string | null };

/** What the client did in the last sessions, whoever coached them. The newest is open. */
export default function EarlierSessions({ clientId }: { clientId: string }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  useEffect(() => {
    let alive = true;
    void supabase.from("session_history").select("id, created_at, status, session_topic, session_content, trainer_note, trainer_id").eq("client_id", clientId).or("session_type.is.null,session_type.eq.training").order("created_at", { ascending: false }).limit(20).then(async ({ data, error }) => {
      if (!alive) return;
      setFailed(Boolean(error));
      const list = (data || []) as Row[];
      setRows(list);
      const staff = await fetchStaffNames([...new Set(list.map((row) => row.trainer_id).filter((id): id is string => Boolean(id)))]);
      if (alive) setNames(staff);
    });
    return () => { alive = false; };
  }, [clientId]);
  if (!rows) return null;
  return (
    <section aria-label={t("live.earlier")} className="rounded-2xl border border-white/15 bg-[#111] p-4">
      <h2 className="text-base font-semibold text-white">{t("live.earlier")}</h2>
      {!rows.length ? <p className="mt-2 text-sm text-zinc-300">{t(failed ? "common.unavailable" : "live.noEarlier")}</p> : null}
      {(all ? rows : rows.slice(0, 1)).map((row, index) => (
        <details key={row.id} open={index === 0} className="mt-2 border-t border-white/10 pt-1">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm">
            <span className="min-w-0 truncate font-semibold text-zinc-100">{row.status === "no_show" ? t("scan.noShow") : row.status === "late_cancel" ? t("scan.lateCancel") : row.session_topic || t("record.defaultTopic")}</span>
            <span className="shrink-0 text-zinc-300">{date(row.created_at, { day: "numeric", month: "short" })}{names.get(row.trainer_id || "") ? ` · ${names.get(row.trainer_id || "")}` : ""}</span>
          </summary>
          <p className="whitespace-pre-line pb-2 text-sm leading-6 text-zinc-200">{[row.session_content, row.trainer_note].filter(Boolean).join("\n") || t("live.noNote")}</p>
        </details>
      ))}
      {rows.length > 1 && !all ? <button type="button" onClick={() => setAll(true)} className="mt-1 min-h-11 text-sm font-semibold text-yellow-300">{t("live.moreEarlier", { count: rows.length - 1 })}</button> : null}
    </section>
  );
}
