"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import { plainText, useClientEmails } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { onlineLeft, type OnlineClient } from "@/lib/onlineTeaching";
import { supabase } from "@/lib/supabaseClient";

type Row = OnlineClient;

/** Clients who train online: one tap opens the session record. Nothing is asked of the client. */
export default function OnlineClients({ refresh, onPick }: { refresh: number; onPick: (qrToken: string) => Promise<void> }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");
  const emailOf = useClientEmails((rows || []).map((row) => row.id));

  useEffect(() => {
    let alive = true;
    void supabase.rpc("online_session_clients").then(({ data, error }) => {
      if (!alive) return;
      setRows((data || []) as Row[]);
      setMessage(error ? error.message : "");
    });
    return () => { alive = false; };
  }, [refresh]);

  async function pick(row: Row) {
    setBusy(row.id);
    setMessage("");
    const { data, error } = await supabase.from("clients").select("qr_token").eq("id", row.id).maybeSingle();
    if (error || !data?.qr_token) setMessage(error?.message || t("common.unavailable"));
    else await onPick(data.qr_token);
    setBusy("");
  }

  if (!rows) return <p className="mt-6 text-base text-zinc-300">{t("common.loading")}</p>;
  const query = plainText(search.trim());
  const shown = query ? rows.filter((row) => plainText(`${row.full_name} ${emailOf(row.id)}`).includes(query)) : rows;

  return (
    <section aria-label={t("online.title")} className="mt-5">
      <h3 className="text-lg font-semibold text-white">{t("online.title")}</h3>
      <Link href="/coaching/session" className="mt-3 flex min-h-14 items-center justify-between rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black"><span>{t("online.teach")}</span><span aria-hidden="true">→</span></Link>
      <p className="mt-4 text-sm leading-6 text-zinc-300">{t("online.hint")}</p>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("picker.search")} placeholder={t("picker.search")} className="mt-3 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
      {message ? <p role="alert" className="mt-3 text-sm text-rose-200">{message}</p> : null}
      <ul className="mt-3 divide-y divide-white/10 overflow-hidden rounded-2xl border border-white/15 bg-[#121212]">
        {shown.map((row) => {
          const left = onlineLeft(row);
          const coaches = [row.pt ? `PT ${row.pt}` : "", row.nc ? `NC ${row.nc}` : ""].filter(Boolean).join(" · ");
          return (
            <li key={row.id}>
              <button type="button" disabled={Boolean(busy) || left <= 0} onClick={() => void pick(row)} className="flex w-full items-center gap-3 px-3 py-3 text-left hover:bg-white/5 disabled:opacity-60">
                <ClientAvatar id={row.id} name={row.full_name} className="h-11 w-11 text-sm" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold text-white">{row.full_name}</span>
                  {emailOf(row.id) ? <span className="block truncate text-sm text-zinc-300">{emailOf(row.id)}</span> : null}
                  <span className="block truncate text-sm text-zinc-400">{coaches || t("online.noCoach")}{row.last_at ? ` · ${t("online.last", { date: date(row.last_at, { day: "numeric", month: "short" }) })}` : ""}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className={`block text-xl font-bold tabular-nums ${left <= 0 ? "text-rose-300" : "text-sky-300"}`}>{busy === row.id ? "…" : left}</span>
                  <span className="block text-sm text-zinc-300">{t(left <= 0 ? "online.none" : row.online_left === null ? "online.left" : "online.leftOnline")}</span>
                  {row.offline_left !== null ? <span className="block text-sm text-zinc-400">{t("online.offlineCount", { count: row.offline_left })}</span> : null}
                </span>
              </button>
            </li>
          );
        })}
        {shown.length ? null : <li className="p-5 text-base text-zinc-300">{t(rows.length ? "picker.none" : "online.empty")}</li>}
      </ul>
      <p className="mt-3 text-sm leading-6 text-zinc-400">{t("online.missing")}</p>
    </section>
  );
}
