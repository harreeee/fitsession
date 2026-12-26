"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { torontoInstant } from "@/lib/businessTime";
import {
  changeTone,
  formatWeight,
  fromKg,
  lastNDays,
  readUnit,
  stepsByDay,
  torontoDay,
  type ActivityEntry,
  type WeightDirection,
  type WeightUnit,
} from "@/lib/progress";

type Data = {
  weights: { weight_kg: number; measured_at: string }[];
  steps: { day: string; steps: number | null }[];
  goalSteps: number | null;
  direction: WeightDirection | null;
  workoutsWeek: number;
  sessionsMonth: number;
};

const DAY = 86400000;

function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) return null;
  const w = 120;
  const h = 40;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const d = values.map((v, i) => `${i ? "L" : "M"}${((i / (values.length - 1)) * w).toFixed(1)},${(h - 4 - ((v - min) / span) * (h - 8)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="h-10 w-28" aria-hidden="true">
      <path d={d} fill="none" stroke="#fcb426" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Highlighted progress summary at the top of the client home. Only real data; empty states invite logging. */
export default function HomeProgressCard({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let alive = true;
    const today = torontoDay();
    const week = lastNDays(7, today);
    const since30 = new Date(Date.now() - 30 * DAY).toISOString();
    const since7 = new Date(Date.now() - 7 * DAY).toISOString();
    const monthStart = `${today.slice(0, 7)}-01`;
    void Promise.all([
      supabase.from("body_weight_entries").select("weight_kg, measured_at").eq("client_id", clientId).gte("measured_at", since30).order("measured_at"),
      supabase.from("activity_entries").select("activity_date, kind, steps").eq("client_id", clientId).eq("kind", "steps").gte("activity_date", week[0]),
      supabase.from("client_goals").select("daily_steps, weight_direction").eq("client_id", clientId).maybeSingle(),
      supabase.from("workout_sessions").select("id", { count: "exact", head: true }).eq("client_id", clientId).gte("performed_at", since7),
      supabase.from("session_history").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "success").gte("created_at", torontoInstant(monthStart) || `${monthStart}T00:00:00Z`),
    ]).then(([weightRes, stepRes, goalRes, workoutRes, sessionRes]) => {
      if (!alive) return;
      setUnit(readUnit());
      if (weightRes.error && stepRes.error) {
        setUnavailable(true);
        return;
      }
      const goal = goalRes.error ? null : (goalRes.data as { daily_steps: number | null; weight_direction: WeightDirection | null } | null);
      setData({
        weights: weightRes.error ? [] : ((weightRes.data || []) as { weight_kg: number; measured_at: string }[]),
        steps: stepsByDay((stepRes.error ? [] : stepRes.data || []) as ActivityEntry[], week),
        goalSteps: goal?.daily_steps ?? null,
        direction: goal?.weight_direction ?? null,
        workoutsWeek: workoutRes.error ? 0 : workoutRes.count || 0,
        sessionsMonth: sessionRes.error ? 0 : sessionRes.count || 0,
      });
    });
    return () => {
      alive = false;
    };
  }, [clientId]);

  if (unavailable) return null;

  const weights = data?.weights || [];
  const latest = weights[weights.length - 1];
  const first = weights[0];
  const delta = latest && first && weights.length > 1 ? Number(latest.weight_kg) - Number(first.weight_kg) : null;
  const tone = delta === null ? "neutral" : changeTone(delta, data?.direction);
  const toneClass = tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : "text-zinc-200";
  const todaySteps = data?.steps[data.steps.length - 1]?.steps ?? null;
  const goal = data?.goalSteps || null;
  const pct = goal && todaySteps !== null ? Math.min(100, Math.round((todaySteps / goal) * 100)) : null;
  const maxSteps = Math.max(goal || 0, ...(data?.steps || []).map((d) => d.steps || 0), 1);

  return (
    <section aria-labelledby="home-progress" className="rounded-[28px] border-2 border-yellow-400/60 bg-[radial-gradient(circle_at_top_left,_rgba(252,180,38,0.18),_transparent_45%),#0b0b0b] p-5 shadow-[0_0_40px_rgba(252,180,38,0.08)]">
      <div className="flex items-center justify-between gap-3">
        <h2 id="home-progress" className="text-lg font-semibold text-white">{t("home.progressTitle")}</h2>
        <Link href="/client/progress" className="rounded-xl bg-yellow-400 px-3 py-1.5 text-xs font-bold text-black">
          {t("home.progressOpen")}
        </Link>
      </div>

      {!data ? (
        <div className="mt-4 h-28 animate-pulse rounded-2xl bg-white/[0.05]" aria-hidden="true" />
      ) : (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Link href="/client/progress" className="rounded-2xl bg-black/40 p-3">
              <p className="text-[11px] uppercase tracking-widest text-zinc-500">{t("progress.weight")}</p>
              {latest ? (
                <>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{formatWeight(latest.weight_kg, unit)}</p>
                  {delta !== null ? (
                    <p className={`text-xs font-semibold tabular-nums ${toneClass}`}>
                      {delta > 0 ? "+" : ""}
                      {fromKg(delta, unit).toFixed(1)} {unit} · {t("home.last30")}
                    </p>
                  ) : (
                    <p className="text-xs text-zinc-500">{t("home.oneWeighIn")}</p>
                  )}
                  <Sparkline values={weights.map((w) => fromKg(Number(w.weight_kg), unit))} />
                </>
              ) : (
                <p className="mt-2 text-sm font-semibold text-yellow-300">{t("progress.addWeight")} →</p>
              )}
            </Link>

            <Link href="/client/progress" className="rounded-2xl bg-black/40 p-3">
              <p className="text-[11px] uppercase tracking-widest text-zinc-500">{t("progress.today")} · {t("progress.steps")}</p>
              {todaySteps !== null ? (
                <p className="mt-1 text-2xl font-semibold tabular-nums">{todaySteps.toLocaleString()}</p>
              ) : (
                <p className="mt-2 text-sm font-semibold text-yellow-300">{t("progress.addSteps")} →</p>
              )}
              {pct !== null ? (
                <>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t("progress.stepsGoal", { count: goal! })}>
                    <div className={`h-full rounded-full ${pct >= 100 ? "bg-emerald-400" : "bg-yellow-400"}`} style={{ width: `${pct}%` }} />
                  </div>
                  <p className="mt-1 text-[11px] text-zinc-500">{pct}% · {t("progress.stepsGoal", { count: goal!.toLocaleString() })}</p>
                </>
              ) : null}
              <div className="mt-2 flex h-8 items-end gap-1" aria-hidden="true">
                {data.steps.map((d) => (
                  <span
                    key={d.day}
                    className={`flex-1 rounded-sm ${d.steps === null ? "border border-dashed border-white/15" : goal && d.steps >= goal ? "bg-emerald-400" : "bg-yellow-400/80"}`}
                    style={{ height: d.steps === null ? 3 : `${Math.max(3, (d.steps / maxSteps) * 32)}px` }}
                  />
                ))}
              </div>
            </Link>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 text-center">
            <Link href="/client/workouts" className="rounded-2xl bg-black/40 p-3">
              <p className="text-2xl font-semibold tabular-nums text-yellow-300">{data.workoutsWeek}</p>
              <p className="text-[11px] text-zinc-400">{t("home.workoutsWeek")}</p>
            </Link>
            <Link href="/client/history" className="rounded-2xl bg-black/40 p-3">
              <p className="text-2xl font-semibold tabular-nums text-yellow-300">{data.sessionsMonth}</p>
              <p className="text-[11px] text-zinc-400">{t("home.sessionsMonth")}</p>
            </Link>
          </div>
        </>
      )}
    </section>
  );
}
