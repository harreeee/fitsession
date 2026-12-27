"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CHECKIN_COLUMNS, checkinState, timeLeft, type CheckinRow } from "@/lib/checkin";
import { useI18n } from "@/lib/i18n";
import { fetchClientNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

/**
 * A coach's checked-in clients whose session is not recorded yet, with the time left. After the
 * deadline a session does not count; that stays visible for a day so nobody is surprised.
 */
export default function OpenCheckins({ userId, refresh = 0, hideId, onOpen }: { userId: string; refresh?: number; hideId?: string | null; onOpen?: (id: string) => void }) {
  const { t, time } = useI18n();
  const [rows, setRows] = useState<CheckinRow[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("session_checkins").select(CHECKIN_COLUMNS).eq("staff_id", userId).in("status", ["pending", "verified"])
      .gte("created_at", new Date(Date.now() - 27 * 3600000).toISOString()).order("created_at");
    setNow(Date.now());
    if (error || !data) return;
    const list = data as unknown as CheckinRow[];
    setNames(await fetchClientNames(list.map((r) => r.client_id)));
    setRows(list);
  }, [userId]);

  useEffect(() => {
    void Promise.resolve().then(load);
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [load, refresh]);

  const shown = rows.filter((r) => r.id !== hideId).map((r) => ({ ...r, state: checkinState(r, now) }))
    .filter((r) => r.state !== "expired")
    .sort((a, b) => Number(a.state === "lapsed") - Number(b.state === "lapsed"));
  if (!shown.length) return null;
  const action = "flex min-h-12 shrink-0 items-center justify-center rounded-2xl px-4 text-sm font-black";

  return (
    <section aria-label={t("checkin.openTitle")} className="mb-5 rounded-3xl border border-yellow-400/40 bg-[#141414] p-4">
      <h2 className="text-lg font-semibold text-white">{t("checkin.openTitle")}</h2>
      <ul className="mt-2 divide-y divide-white/10">
        {shown.map((r) => {
          const label = t(r.state === "verified" ? "checkin.writeRecord" : "checkin.showCode");
          const soon = r.state === "verified" && Date.parse(r.record_due_at || "") - now < 45 * 60000;
          return (
            <li key={r.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="truncate font-semibold text-white">{names.get(r.client_id) || "—"}</p>
                <ClientEmail id={r.client_id} />
                <p className={`mt-0.5 text-sm ${r.state === "lapsed" || soon ? "text-rose-200" : "text-zinc-300"}`}>
                  {r.state === "verified" ? t("checkin.dueIn", { left: timeLeft(r.record_due_at, t, now), time: time(r.record_due_at) })
                    : r.state === "lapsed" ? t("checkin.lapsed", { time: time(r.record_due_at) }) : t("checkin.waiting")}
                </p>
              </div>
              {r.state === "lapsed" ? null : onOpen
                ? <button type="button" onClick={() => onOpen(r.id)} className={`${action} ${r.state === "verified" ? "bg-yellow-400 text-black" : "border border-white/20 text-white"}`}>{label}</button>
                : <Link href={`/trainer/scan?tab=scan&checkin=${r.id}`} className={`${action} ${r.state === "verified" ? "bg-yellow-400 text-black" : "border border-white/20 text-white"}`}>{label}</Link>}
            </li>
          );
        })}
      </ul>
      {shown.some((r) => r.state === "verified") ? <p className="mt-1 text-sm text-zinc-400">{t("checkin.openHint")}</p> : null}
    </section>
  );
}
