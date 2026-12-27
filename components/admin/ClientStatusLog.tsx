"use client";

import { useEffect, useState } from "react";
import { HOLD_COLUMNS, daysBetween, type PackageHold, type StatusLog } from "@/lib/clientStatus";
import { useI18n } from "@/lib/i18n";
import { fetchStaffNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Entry = { key: string; at: string; title: string; detail: string; who: string | null; tone: string };

/** When a client was paused or resumed, and every package hold: newest first. */
export default function ClientStatusLog({ clientId, status, refresh }: { clientId: string; status: string | null; refresh?: number }) {
  const { t, date, time } = useI18n();
  const [data, setData] = useState<{ log: StatusLog[]; holds: PackageHold[]; names: Map<string, string>; now: number } | null>(null);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const [logRes, holdRes] = await Promise.all([
        supabase.from("client_status_log").select("id, old_status, new_status, reason, changed_by, changed_at").eq("client_id", clientId).order("changed_at", { ascending: false }).limit(200),
        supabase.from("package_holds").select(HOLD_COLUMNS).eq("client_id", clientId).order("created_at", { ascending: false }).limit(200),
      ]);
      const log = (logRes.data || []) as StatusLog[];
      const holds = (holdRes.data || []) as PackageHold[];
      const names = await fetchStaffNames([...log.map((r) => r.changed_by), ...holds.flatMap((h) => [h.created_by, h.ended_by])]);
      if (alive) setData({ log, holds, names, now: Date.now() });
    })();
    return () => { alive = false; };
  }, [clientId, refresh]);

  if (!data) return <p className="text-sm text-zinc-300">{t("common.loading")}</p>;
  const day = (value: string) => date(value, { day: "numeric", month: "short", year: "numeric" });
  const entries: Entry[] = [
    ...data.log.map((row, index) => {
      const paused = row.new_status === "inactive";
      // A pause lasts until the next change, or until now.
      const until = index === 0 ? null : data.log[index - 1].changed_at;
      const length = paused ? t(until ? "status.pausedFor" : "status.pausedSoFar", { count: Math.max(0, Math.floor(((until ? Date.parse(until) : data.now) - Date.parse(row.changed_at)) / 86400000)) }) : "";
      return { key: row.id, at: row.changed_at, title: t(paused ? "status.logPaused" : "status.logResumed"), detail: [length, row.reason].filter(Boolean).join(" · "), who: row.changed_by, tone: paused ? "bg-rose-400" : "bg-emerald-400" };
    }),
    ...data.holds.flatMap((hold) => [
      { key: `${hold.id}-start`, at: hold.created_at, title: t("hold.logStart", { date: day(hold.starts_on) }), detail: [hold.planned_until ? t("hold.planned", { date: day(hold.planned_until) }) : "", hold.reason].filter(Boolean).join(" · "), who: hold.created_by, tone: "bg-sky-400" },
      ...(hold.ended_on && hold.ended_at ? [{ key: `${hold.id}-end`, at: hold.ended_at, title: t("hold.logEnd", { date: day(hold.ended_on) }), detail: hold.new_expires_at ? t("hold.logAdded", { count: daysBetween(hold.starts_on, hold.ended_on), date: day(hold.new_expires_at) }) : t("hold.days", { count: daysBetween(hold.starts_on, hold.ended_on) }), who: hold.ended_by, tone: "bg-sky-400" }] : []),
    ]),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  return (
    <div>
      {status === "inactive" && data.log[0]?.new_status !== "inactive" ? <p className="mb-3 text-sm text-amber-200">{t("status.unknownSince")}</p> : null}
      {entries.length ? (
        <ol className="space-y-4">
          {entries.map((entry) => (
            <li key={entry.key} className="flex gap-3">
              <span aria-hidden="true" className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${entry.tone}`} />
              <div className="min-w-0">
                <p className="text-base font-semibold text-white">{entry.title}</p>
                {entry.detail ? <p className="break-words text-sm text-zinc-200">{entry.detail}</p> : null}
                <p className="text-sm text-zinc-400">{day(entry.at)}, {time(entry.at)}{entry.who && data.names.get(entry.who) ? ` · ${data.names.get(entry.who)}` : ""}</p>
              </div>
            </li>
          ))}
        </ol>
      ) : <p className="text-sm text-zinc-300">{t("status.logEmpty")}</p>}
    </div>
  );
}
