"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { isMissingGoalSchema, type NutritionAlert } from "@/lib/goals";

/**
 * Clients who ate more than 10% above their goal. `compact` shows a nutrition coach only the new
 * ones, and nothing at all when there are none; the full list is on /coaching/notices.
 */
export default function NutritionAlerts({ compact = false }: { compact?: boolean }) {
  const { t, date, time } = useI18n();
  const [role, setRole] = useState<string | null>(null);
  const [rows, setRows] = useState<NutritionAlert[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void getCurrentUserRole().then((r) => setRole(String(r.role)));
  }, []);
  const allowed = role === "nutrition_coach" || (role === "admin" && !compact);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc("my_nutrition_alerts");
    if (loadError) return setError(isMissingGoalSchema(loadError) ? t("goal.migrationMissing") : loadError.message);
    setError("");
    setRows((data || []) as NutritionAlert[]);
  }, [t]);

  useEffect(() => {
    if (!allowed) return;
    const tick = () => {
      if (document.visibilityState === "visible") void load();
    };
    void Promise.resolve().then(load);
    const timer = window.setInterval(tick, 60000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [allowed, load]);

  async function seen(id: string) {
    const { error: seenError } = await supabase.rpc("mark_nutrition_alert_seen", { p_alert_id: id });
    if (seenError) return setError(seenError.message);
    void load();
  }

  const unseen = (rows || []).filter((r) => !r.seen_at);
  if (compact) {
    if (!allowed || !unseen.length) return null;
    return (
      <Link href="/coaching/notices" className="mb-4 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-rose-400/40 bg-rose-400/10 px-4 py-3 text-sm font-semibold text-rose-100">
        <span>{unseen.length === 1 ? t("goal.noticeOne", { name: unseen[0].client_name }) : t("goal.noticeMany", { count: unseen.length })}</span>
        <span aria-hidden="true">→</span>
      </Link>
    );
  }
  if (role && !allowed) return <p className="text-sm text-zinc-300">{t("goal.noticeOnlyCoach")}</p>;
  if (error) return <p role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>;
  if (!rows) return <p className="text-sm text-zinc-400">{t("common.loading")}</p>;
  if (!rows.length) return <p className="text-sm text-zinc-300">{t("goal.noticeNone")}</p>;
  return (
    <ul className="space-y-3">
      {rows.map((r) => (
        <li key={r.id} className={`rounded-3xl border p-4 ${r.seen_at ? "border-white/10 bg-fxa-surface" : "border-rose-400/40 bg-rose-400/10"}`}>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="min-w-0 truncate text-lg font-semibold">{r.client_name}<ClientEmail id={r.client_id} /></h2>
            <p className="shrink-0 text-sm text-zinc-300">{date(r.day + "T12:00:00", { weekday: "short", day: "numeric", month: "short" })}, {time(r.created_at)}</p>
          </div>
          <p className="mt-1 text-xl font-bold text-rose-300">{t("goal.over", { count: Math.round(r.eaten_kcal - r.goal_kcal).toLocaleString() })}</p>
          <p className="mt-1 text-sm text-zinc-200">{t("goal.eatenOf", { eaten: Math.round(r.eaten_kcal).toLocaleString(), goal: r.goal_kcal.toLocaleString() })}</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link href={`/coaching/meals?client=${r.client_id}&day=${r.day}`} className="flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-yellow-400 px-3 text-sm font-bold text-black">{t("goal.openMeals")}</Link>
            {r.seen_at ? <p className="flex-1 text-center text-sm text-emerald-300">{t("goal.seen")}</p> : role === "nutrition_coach" ? <button type="button" onClick={() => seen(r.id)} className="min-h-12 flex-1 rounded-2xl border border-white/20 px-3 text-sm font-bold">{t("goal.markSeen")}</button> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}
