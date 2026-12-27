"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import TrainerNav from "@/components/TrainerNav";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import type { InboxRow } from "@/lib/chat";
import { plainText, useClientEmails } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

// Every chat this coach takes part in. A PT also sees their clients whose chat they may join.
export default function ChatInboxPage() {
  const access = useCoachingAccess();
  const { t, date } = useI18n();
  const [rows, setRows] = useState<InboxRow[] | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const emailOf = useClientEmails((rows || []).map((row) => row.client_id));

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("chat_inbox");
    if (error) { setMessage(t(/Access denied/.test(error.message) ? "chat.closed" : "chat.loadFailed")); setRows((old) => old || []); return; }
    setRows((data || []) as InboxRow[]);
  }, [t]);
  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void load(); }, 20000);
    return () => window.clearInterval(timer);
  }, [access.ready, load]);

  async function join(id: string) {
    setBusy(id);
    const { error } = await supabase.rpc("chat_set_joined", { p_client_id: id, p_joined: true });
    setMessage(error ? error.message : "");
    await load();
    setBusy("");
  }
  if (!access.ready) return <PageSkeleton />;
  const query = plainText(search.trim());
  const found = (rows || []).filter((row) => !query || plainText(`${row.full_name} ${emailOf(row.client_id)}`).includes(query));
  const open = found.filter((row) => row.joined);
  const closed = found.filter((row) => !row.joined);
  const name = (row: InboxRow) => (
    <>
      <ClientAvatar id={row.client_id} name={row.full_name} className="h-12 w-12 text-base" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold text-white">{row.full_name}</span>
        <ClientEmail id={row.client_id} className="text-zinc-300" />
        {row.last_at ? <span className={`block truncate text-sm ${row.unread ? "font-semibold text-white" : "text-zinc-400"}`}>{row.last_mine ? `${t("chat.you")}: ` : ""}{row.last_body || t(row.last_photo === "transform" ? "chat.transform" : "chat.photo")}</span> : null}
      </span>
    </>
  );

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {access.role === "admin" || access.role === "manager" ? <Link href="/admin" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link> : <TrainerNav active="Today" />}
        <PageTitle title={t("chat.staffTitle")} subtitle={t(access.role === "trainer" ? "chat.ptHint" : "chat.inboxHint")} />
        <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("picker.search")} placeholder={t("picker.search")} className="min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base outline-none focus:border-yellow-400" />
        {message ? <p role="alert" className="mt-3 text-base text-rose-200">{message}</p> : null}
        {!rows ? <p className="mt-6 text-base text-zinc-300">{t("common.loading")}</p> : (
          <>
            <ul className="mt-4 divide-y divide-white/10 rounded-2xl border border-white/15 bg-[#121212]">
              {open.map((row) => (
                <li key={row.client_id}>
                  <Link href={`/coaching/chat/${row.client_id}`} className="flex items-center gap-3 px-4 py-3">
                    {name(row)}
                    <span className="shrink-0 text-right text-sm text-zinc-300">{row.last_at ? date(row.last_at, { day: "numeric", month: "short" }) : null}{row.unread ? <b className="ml-auto mt-1 flex h-6 w-fit min-w-6 items-center justify-center rounded-full bg-rose-500 px-1.5 text-white">{row.unread}</b> : null}</span>
                  </Link>
                </li>
              ))}
              {open.length ? null : <li className="p-5 text-base text-zinc-300">{t("chat.inboxEmpty")}</li>}
            </ul>
            {closed.length ? (
              <section className="mt-6">
                <h2 className="text-lg font-semibold">{t("chat.notJoined")}</h2>
                <ul className="mt-2 divide-y divide-white/10 rounded-2xl border border-white/15 bg-[#121212]">
                  {closed.map((row) => <li key={row.client_id} className="flex items-center gap-3 px-4 py-3">{name(row)}<button type="button" disabled={busy === row.client_id} onClick={() => void join(row.client_id)} className="min-h-12 shrink-0 rounded-xl border border-yellow-400 px-4 text-sm font-bold text-yellow-300 disabled:opacity-50">{t("chat.join")}</button></li>)}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
