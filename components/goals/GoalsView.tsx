"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import ActivityGoals from "@/components/goals/ActivityGoals";
import MacroSplit from "@/components/goals/MacroSplit";
import NutritionGoalForm from "@/components/goals/NutritionGoalForm";
import WeightGoalForm from "@/components/goals/WeightGoalForm";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { isMissingGoalSchema, loadGoals, splitGoals, weightProgress, type NutritionGoal, type WeightGoal } from "@/lib/goals";
import { formatWeight, fromKg, latestPair, loadProgress, readUnit, type ActivityEntry, type ClientGoals, type WeightEntry, type WeightUnit } from "@/lib/progress";

type Data = { weightGoals: WeightGoal[]; nutritionGoals: NutritionGoal[]; weights: WeightEntry[]; activity: ActivityEntry[]; activityGoals: ClientGoals | null };

/**
 * All goals of one client. The nutrition coach (or admin) sets weight and nutrition; the assigned
 * coaches set steps and cardio; the client and everyone else read.
 */
export default function GoalsView({ clientId, userId, viewer, canSetGoals, canSetActivity }: { clientId: string; userId: string | null; viewer: "client" | "staff"; canSetGoals: boolean; canSetActivity: boolean }) {
  const { t, date, lang } = useI18n();
  const [data, setData] = useState<Data | null>(null);
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [editing, setEditing] = useState<"weight" | "nutrition" | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [goals, [weightRes, activityRes, goalRes]] = await Promise.all([loadGoals(clientId), loadProgress(clientId)]);
    const failure = goals.error || weightRes.error || activityRes.error || goalRes.error;
    if (failure) return setError(isMissingGoalSchema(failure) ? t("goal.migrationMissing") : failure.message);
    setError("");
    setData({
      weightGoals: goals.weight,
      nutritionGoals: goals.nutrition,
      weights: (weightRes.data || []) as WeightEntry[],
      activity: (activityRes.data || []) as ActivityEntry[],
      activityGoals: (goalRes.data as ClientGoals | null) || null,
    });
  }, [clientId, t]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setUnit(readUnit());
      return load();
    });
  }, [load]);

  if (error) return <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>;
  if (!data) return <PageSkeleton />;

  const weight = splitGoals(data.weightGoals);
  const nutrition = splitGoals(data.nutritionGoals);
  const { latest } = latestPair(data.weights);
  const latestKg = latest ? Number(latest.weight_kg) : null;
  const saved = () => {
    setEditing(null);
    void load();
  };
  const day = (value: string) => date(value + "T12:00:00", { day: "numeric", month: "short", year: "numeric" });
  const period = (g: { starts_on: string; ended_on: string | null }) => t("goal.period", { from: day(g.starts_on), to: g.ended_on ? day(g.ended_on) : "" });
  const past = [
    ...weight.past.map((g) => ({ id: g.id, ended: g.ended_on!, when: period(g), reached: g.reached, name: `${t(`progress.goal.${g.direction}` as MessageKey)}: ${formatWeight(g.target_weight_kg, unit)}` })),
    ...nutrition.past.map((g) => ({ id: g.id, ended: g.ended_on!, when: period(g), reached: false, name: `${t("goal.nutrition")}: ${g.kcal.toLocaleString()} kcal` })),
  ].sort((a, b) => b.ended.localeCompare(a.ended));
  const action = (which: "weight" | "nutrition", has: boolean) =>
    canSetGoals ? (
      <button type="button" onClick={() => setEditing(which)} className="min-h-11 shrink-0 px-1 text-sm font-bold text-yellow-300">{t(has ? "progress.edit" : "goal.set")}</button>
    ) : viewer === "staff" ? (
      <span className="shrink-0 text-sm text-zinc-400">{t("goal.viewOnly")}</span>
    ) : null;

  return (
    <div className="space-y-4">
      {editing === "weight" ? (
        <WeightGoalForm clientId={clientId} goal={weight.current} latestKg={latestKg} unit={unit} onClose={() => setEditing(null)} onSaved={saved} />
      ) : (
        <WeightGoalCard goal={weight.current} latest={latest} unit={unit} action={action("weight", Boolean(weight.current))} since={weight.current ? day(weight.current.starts_on) : ""} />
      )}

      {editing === "nutrition" ? (
        <NutritionGoalForm clientId={clientId} goal={nutrition.upcoming ?? nutrition.current} onClose={() => setEditing(null)} onSaved={saved} />
      ) : (
        <section className="rounded-3xl bg-fxa-surface p-4">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <h2 className="text-base font-semibold">{t("goal.nutritionDaily")}</h2>
            {action("nutrition", Boolean(nutrition.current || nutrition.upcoming))}
          </div>
          {nutrition.current ? (
            <>
              <p className="mb-3 text-2xl font-bold tabular-nums">{nutrition.current.kcal.toLocaleString()} kcal</p>
              <MacroSplit goal={nutrition.current} />
              {nutrition.current.weekdays.length < 7 ? <p className="mt-3 text-sm text-zinc-300">{t("goal.onDays", { days: nutrition.current.weekdays.map((d) => date(`2026-06-0${d}T12:00:00`, { weekday: lang === "vi" ? "narrow" : "short" })).join(", ") })}</p> : null}
            </>
          ) : (
            <p className="text-sm text-zinc-400">{t("goal.noNutrition")}</p>
          )}
          {nutrition.upcoming ? (
            <p className="mt-3 rounded-2xl bg-black/40 p-3 text-sm text-zinc-200">{t("goal.upcoming", { kcal: nutrition.upcoming.kcal.toLocaleString(), date: day(nutrition.upcoming.starts_on) })}</p>
          ) : null}
          <Link href={viewer === "client" ? "/client/nutrition" : `/coaching/meals?client=${clientId}`} className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-yellow-300">{t(viewer === "client" ? "goal.seeToday" : "goal.seeMeals")} →</Link>
        </section>
      )}

      <ActivityGoals clientId={clientId} userId={userId} goals={data.activityGoals} activity={data.activity} canEdit={canSetActivity} onSaved={load} />

      {past.length ? (
        <section>
          <h2 className="text-lg font-semibold">{t("goal.past")}</h2>
          <ul className="divide-y divide-white/10">
            {past.map((g) => (
              <li key={g.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0"><p className="font-semibold">{g.name}</p><p className="mt-0.5 text-sm text-zinc-400">{g.when}</p></div>
                <p className={`shrink-0 text-sm font-semibold ${g.reached ? "text-emerald-300" : "text-zinc-400"}`}>{t(g.reached ? "goal.reached" : "goal.ended")}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

function WeightGoalCard({ goal, latest, unit, action, since }: { goal: WeightGoal | null; latest: WeightEntry | null; unit: WeightUnit; action: React.ReactNode; since: string }) {
  const { t } = useI18n();
  if (!goal) {
    return (
      <section className="rounded-3xl bg-fxa-surface p-4">
        <div className="flex min-h-11 items-center justify-between gap-3"><h2 className="text-base font-semibold">{t("goal.weight")}</h2>{action}</div>
        <p className="text-sm text-zinc-400">{t("goal.noWeight")}</p>
      </section>
    );
  }
  const now = latest ? Number(latest.weight_kg) : null;
  const progress = weightProgress(goal, now);
  const amount = (kg: number) => `${fromKg(Math.abs(kg), unit).toFixed(1)} ${unit}`;
  const moved = progress && now !== null && Math.abs(progress.movedKg) >= 0.05 ? (goal.direction === "lose") === progress.movedKg > 0 ? "goal.lost" : "goal.gained" : null;
  const reached = progress ? progress.done >= 1 : false;
  return (
    <section className="rounded-3xl border border-yellow-400/40 bg-fxa-surface p-4">
      <div className="flex min-h-11 items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t(`progress.goal.${goal.direction}` as MessageKey)}: {formatWeight(goal.target_weight_kg, unit)}</h2>
        {action}
      </div>
      <div className="flex items-end justify-between gap-3">
        <p className="fxa-display text-6xl">{now === null ? "–" : fromKg(now, unit).toFixed(1)} <span className="text-2xl normal-case">{unit}</span></p>
        <p className="text-right text-sm text-zinc-300">{moved ? <strong className="block text-base text-yellow-300">{t(moved, { amount: amount(progress!.movedKg) })}</strong> : null}{t("goal.since", { date: since })}</p>
      </div>
      {progress ? (
        <>
          <div role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress.done * 100)} aria-label={t("goal.weight")} className="relative mt-4 h-4">
            <div className="absolute inset-x-0 top-0.5 h-3 overflow-hidden rounded-full bg-white/15"><div className="h-3 rounded-full bg-yellow-400" style={{ width: `${progress.done * 100}%` }} /></div>
            {progress.milestoneAt !== null ? <span aria-hidden="true" className="absolute top-0 h-4 w-1 -translate-x-1/2 bg-white" style={{ left: `${progress.milestoneAt * 100}%` }} /> : null}
          </div>
          <div className="mt-1 flex justify-between text-sm tabular-nums text-zinc-300"><span>{formatWeight(goal.start_weight_kg, unit)}</span><span>{formatWeight(goal.target_weight_kg, unit)}</span></div>
          {now !== null ? <p className="mt-2 text-sm text-zinc-200">{reached ? t("goal.targetReached") : t(progress.next === Number(goal.target_weight_kg) ? "goal.leftToTarget" : "goal.leftToMilestone", { amount: amount(progress.leftKg), weight: formatWeight(progress.next, unit) })}</p> : <p className="mt-2 text-sm text-zinc-400">{t("progress.noWeight")}</p>}
        </>
      ) : goal.direction !== "maintain" ? <p className="mt-3 text-sm text-zinc-400">{t("goal.noStart")}</p> : null}
    </section>
  );
}
