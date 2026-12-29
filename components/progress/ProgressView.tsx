"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import WeightPanel from "@/components/progress/WeightPanel";
import ActivityPanel from "@/components/progress/ActivityPanel";
import { MeasurementsPanel, RecoveryPanel } from "@/components/progress/BodyPanels";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { useI18n } from "@/lib/i18n";
import {
  isMissingProgressSchema,
  loadProgress,
  readUnit,
  type ActivityEntry,
  type ClientGoals,
  type WeightEntry,
  type WeightUnit,
} from "@/lib/progress";

/**
 * Weight and activity for one client. Used by the client (own data) and by coaching staff (the
 * client's data; staff can log on the client's behalf). Goals are set in GoalsView.
 */
export default function ProgressView({ clientId, viewer, userId, canWrite, log, strength }: { clientId: string; viewer: "client" | "staff"; userId: string | null; canWrite: boolean; log?: string | null; strength?: ReactNode }) {
  const { t } = useI18n();
  const [weights, setWeights] = useState<WeightEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [goals, setGoals] = useState<ClientGoals | null>(null);
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [weightRes, activityRes, goalRes] = await loadProgress(clientId);
    const failure = weightRes.error || activityRes.error || goalRes.error;
    if (failure) {
      setError(isMissingProgressSchema(failure) ? t("progress.migrationMissing") : failure.message);
      setLoading(false);
      return;
    }
    setWeights((weightRes.data || []) as WeightEntry[]);
    setActivity((activityRes.data || []) as ActivityEntry[]);
    setGoals((goalRes.data as ClientGoals | null) || null);
    setLoading(false);
  }, [clientId, t]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setUnit(readUnit());
      return load();
    });
  }, [load]);

  useEffect(() => {
    if (!loading && log) document.getElementById(`progress-${log}`)?.scrollIntoView();
  }, [loading, log]);

  if (loading) return <PageSkeleton />;
  if (error) return <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>;

  return (
    <div className="space-y-4">
      {viewer === "client" ? (
        <Link href="/client/goals" className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-yellow-400/40 px-4 text-sm font-bold text-yellow-200">
          {t("goal.myGoals")} <span aria-hidden="true">→</span>
        </Link>
      ) : null}
      {strength}
      <div id="progress-weight" className="scroll-mt-24"><WeightPanel openNew={log === "weight"} clientId={clientId} entries={weights} goals={goals} unit={unit} onUnit={setUnit} viewer={viewer} userId={userId} canWrite={canWrite} onChanged={load} /></div>
      <div id="progress-activity" className="scroll-mt-24"><ActivityPanel openNew={log === "activity"} clientId={clientId} entries={activity} goals={goals} viewer={viewer} userId={userId} canWrite={canWrite} onChanged={load} /></div>
      <MeasurementsPanel clientId={clientId} viewer={viewer} userId={userId} canWrite={canWrite} />
      <div id="progress-recovery" className="scroll-mt-24"><RecoveryPanel clientId={clientId} viewer={viewer} /></div>
    </div>
  );
}
