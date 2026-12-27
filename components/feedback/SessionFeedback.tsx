"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { isMissingFeedback, tagKey } from "@/lib/feedback";
import { useI18n } from "@/lib/i18n";
import { fetchAllPages } from "@/lib/paginate";
import type { StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Row = {
  session_history_id: string;
  client_id: string;
  staff_id: string | null;
  rating: number;
  tags: string[];
  comment: string | null;
  wants_contact: boolean;
  trainer_visible: boolean;
  created_at: string;
  clients: { full_name: string | null } | null;
  session_history: { created_at: string } | null;
};
const FEW = 5;
const field = "min-h-11 rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
export const average = (values: number[]) => (values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1) : "–");

/** What clients sent after their sessions in the last 30 days. */
export default function SessionFeedback({ staff }: { staff: StaffEntry[] }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [held, setHeld] = useState(0);
  const [error, setError] = useState("");
  const [coach, setCoach] = useState("");
  const [filter, setFilter] = useState<"all" | "low" | "comment">("all");

  const load = useCallback(async () => {
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const heldRes = await supabase.from("session_history").select("id", { count: "exact", head: true }).in("status", ["success", "completed"]).gte("created_at", since);
    try {
      const all = await fetchAllPages<Row & { id?: string }>((from, to) =>
        supabase
          .from("session_feedback")
          .select("session_history_id, client_id, staff_id, rating, tags, comment, wants_contact, trainer_visible, created_at, clients(full_name), session_history(created_at)")
          .gte("created_at", since)
          .order("created_at", { ascending: false })
          .order("session_history_id")
          .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>,
      );
      setRows(all);
      setHeld(heldRes.count || 0);
      setError("");
    } catch (failure) {
      const probe = await supabase.from("session_feedback").select("rating").limit(1);
      setError(isMissingFeedback(probe.error) ? t("fbAdmin.migration") : failure instanceof Error ? failure.message : String(failure));
    }
  }, [t]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function toggle(row: Row) {
    const { error: failure } = await supabase.rpc("set_feedback_visibility", { p_session_id: row.session_history_id, p_visible: !row.trainer_visible });
    if (failure) return setError(failure.message);
    void load();
  }

  if (error && !rows) return <p role="alert" className="rounded-2xl border border-amber-300/30 bg-amber-300/10 p-4 text-sm text-amber-100">{error}</p>;
  if (!rows) return <PageSkeleton />;
  const name = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "—";
  const coaches = [...new Set(rows.map((r) => r.staff_id))]
    .map((id) => ({ id, name: name(id), ratings: rows.filter((r) => r.staff_id === id).map((r) => r.rating) }))
    .sort((a, b) => b.ratings.length - a.ratings.length);
  const shown = rows.filter((r) => (!coach || r.staff_id === coach) && (filter === "all" || (filter === "low" ? r.rating <= 3 : Boolean(r.comment))));

  return (
    <div className="space-y-5">
      {error ? <p role="alert" className="text-sm text-rose-200">{error}</p> : null}
      <section className="rounded-3xl border border-white/10 bg-[#121212] p-4">
        <h2 className="text-lg font-semibold">{t("fbAdmin.last30")}</h2>
        <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
          {([["fbAdmin.average", average(rows.map((r) => r.rating))], ["fbAdmin.count", rows.length], ["fbAdmin.rate", held ? `${Math.round((rows.length / held) * 100)}%` : "–"], ["fbAdmin.low", rows.filter((r) => r.rating <= 2).length]] as const).map(([label, value]) => (
            <div key={label} className="flex flex-col-reverse"><dt className="text-sm text-zinc-300">{t(label)}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>
          ))}
        </dl>
        {coaches.length ? (
          <>
            <h3 className="mt-5 text-sm font-semibold text-zinc-300">{t("fbAdmin.byCoach")}</h3>
            <ul className="mt-1 divide-y divide-white/10">
              {coaches.map((c) => (
                <li key={c.id || "none"} className="flex min-h-11 items-center justify-between gap-3 text-sm">
                  <span>{c.name}{c.ratings.length < FEW ? <span className="text-zinc-400"> · {t("fbAdmin.fewReplies")}</span> : null}</span>
                  <span className="shrink-0 tabular-nums"><b>{average(c.ratings)}</b> <span className="text-zinc-400">({c.ratings.length})</span></span>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </section>

      <div className="flex flex-wrap gap-2">
        <select aria-label={t("fbAdmin.coach")} value={coach} onChange={(e) => setCoach(e.target.value)} className={field}>
          <option value="">{t("fbAdmin.allCoaches")}</option>
          {coaches.filter((c) => c.id).map((c) => <option key={c.id} value={c.id!}>{c.name}</option>)}
        </select>
        <select aria-label={t("fbAdmin.allRatings")} value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className={field}>
          <option value="all">{t("fbAdmin.allRatings")}</option>
          <option value="low">{t("fbAdmin.onlyLow")}</option>
          <option value="comment">{t("fbAdmin.onlyComment")}</option>
        </select>
      </div>
      {shown.length ? (
        <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-[#121212] px-4">
          {shown.slice(0, 200).map((r) => (
            <li key={r.session_history_id} className="py-4">
              <div className="flex items-baseline justify-between gap-3">
                <Link href={`/admin/clients/${r.client_id}`} className="min-w-0 truncate text-base font-semibold hover:text-yellow-300">{r.clients?.full_name || "—"}<ClientEmail id={r.client_id} /></Link>
                <span className={`shrink-0 text-lg font-semibold tabular-nums ${r.rating <= 2 ? "text-rose-300" : r.rating === 3 ? "text-amber-200" : "text-emerald-300"}`}>{r.rating}/5</span>
              </div>
              <p className="mt-0.5 text-sm text-zinc-400">{name(r.staff_id)} · {date(r.session_history?.created_at || r.created_at)}</p>
              {r.tags.length ? <p className="mt-1 text-sm text-zinc-300">{r.tags.map((tag) => t(tagKey(tag))).join(" · ")}</p> : null}
              {r.comment ? <p className="mt-2 whitespace-pre-wrap leading-6">{r.comment}</p> : null}
              {r.wants_contact ? <p className="mt-1 text-sm font-semibold text-amber-200">{t("fbAdmin.wantsContact")}</p> : null}
              {r.comment ? <button type="button" aria-pressed={r.trainer_visible} onClick={() => toggle(r)} className={`mt-1 min-h-11 text-sm font-semibold ${r.trainer_visible ? "text-emerald-300" : "text-yellow-300"}`}>{t(r.trainer_visible ? "fbAdmin.coachSees" : "fbAdmin.letCoach")}</button> : null}
            </li>
          ))}
        </ul>
      ) : <p className="rounded-3xl border border-white/10 p-8 text-center text-sm text-zinc-300">{t("fbAdmin.empty")}</p>}
    </div>
  );
}
