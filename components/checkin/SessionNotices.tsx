"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { playBadge, prepareCelebrations } from "@/lib/celebrate";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Notice = { id: string; status: string; recorded_at: string; checked_in_at: string | null; coach: string | null; charged: number; remaining: number | null; package_name: string | null; unread: boolean };

/** Recorded sessions the client has not seen yet. Numbers are those of the saved session. */
export default function SessionNotices({ onNew }: { onNew?: () => void }) {
  const { t, date, time } = useI18n();
  const [unread, setUnread] = useState<Notice[]>([]);
  const known = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("my_session_notices", { p_limit: 20 });
    if (error) return;
    const rows = ((data || []) as Notice[]).filter((n) => n.unread);
    const fresh = known.current ? rows.filter((n) => !known.current?.has(n.id)) : [];
    known.current = new Set([...(known.current || []), ...rows.map((n) => n.id)]);
    setUnread(rows);
    const [first] = fresh;
    if (!first) return;
    onNew?.();
    if (first.status !== "success" || first.remaining === null) return;
    const left = first.remaining;
    void prepareCelebrations().then(() => playBadge({ value: t("celebrate.sessionSaved"), label: t("notice.left", { count: left }), roll: { from: left + first.charged, to: left } }));
  }, [t, onNew]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    void Promise.resolve().then(load);
    const timer = window.setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [load]);

  if (!unread.length) return null;

  async function seen() {
    const newest = unread[0].recorded_at; // As the database wrote it, so the last one is included.
    setUnread([]);
    await supabase.rpc("mark_session_notices_seen", { p_until: newest });
  }

  return (
    <section aria-label={t("notice.title")} className="rounded-3xl border border-yellow-400/40 bg-[#141414] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-white">{t("notice.title")}</h2>
        <span className="rounded-full bg-yellow-400 px-2.5 py-0.5 text-sm font-black text-black">{unread.length}</span>
      </div>
      <ul className="mt-3 space-y-3">
        {unread.slice(0, 3).map((n) => {
          const at = n.checked_in_at || n.recorded_at;
          return (
            <li key={n.id} className="flex items-start justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="font-semibold text-white">{t(n.status === "no_show" ? "notice.noShow" : n.status === "late_cancel" ? "notice.lateCancel" : "notice.recorded")}</p>
                <p className="mt-0.5 text-zinc-300">{date(at, { weekday: "short", day: "numeric", month: "short" })} · {time(at)}{n.coach ? ` · ${n.coach}` : ""}</p>
                <p className="mt-0.5 text-zinc-400">{t(n.charged === 1 ? "notice.usedOne" : "notice.usedMany", { count: n.charged })}{n.package_name ? ` · ${n.package_name}` : ""}</p>
              </div>
              {n.remaining !== null ? <p className="shrink-0 text-right"><span className="block text-2xl font-semibold tabular-nums leading-none text-yellow-300">{n.remaining}</span><span className="text-xs text-zinc-400">{t("notice.leftLabel")}</span></p> : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={seen} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black">{t("notice.ok")}</button>
        <Link href="/client/history" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 px-3 text-center text-sm font-semibold text-white">{t("client.allHistory")}</Link>
      </div>
    </section>
  );
}
