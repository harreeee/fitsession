"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProgressView from "@/components/progress/ProgressView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import TrainingOverview from "@/components/progress/TrainingOverview";
import StrengthPanel from "@/components/progress/StrengthPanel";
import NutritionSummary from "@/components/progress/NutritionSummary";
import { loadGoals, nutritionGoalOn, type NutritionGoal } from "@/lib/goals";
import { clientMeals, type MealStore } from "@/lib/mealStore";
import LoadFailed from "@/components/ui/LoadFailed";
import { useReturn } from "@/lib/useReturn";
import { loadTrainingOverview } from "@/lib/programApi";
import { inLanguage, loadAllSessions, type WorkoutSession } from "@/lib/workouts";

// The client's own progress: weight, activity and the goals their coach set.
export default function ClientProgressPage() {
  const router = useRouter();
  const { t, lang } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; userId: string } | null>(null);
  const [error, setError] = useState("");
  const [program, setProgram] = useState<{ title: string; done: number; total: number } | null>(null);
  const [asked] = useState(() => { const month = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("month"); return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null; });
  /** Null until they are read: neither waiting nor a failure is "no training". */
  const [sessions, setSessions] = useState<WorkoutSession[] | null>(null);
  const [failed, setFailed] = useState("");
  const [goals, setGoals] = useState<{ store: MealStore; on: (day: string) => NutritionGoal | null } | null>(null);

  const read = useCallback(async (clientId: string, alive: () => boolean = () => true) => {
    const [recorded, training, targets] = await Promise.all([loadAllSessions(clientId), loadTrainingOverview([clientId]), loadGoals(clientId)]);
    if (!alive()) return;
    const failure = recorded.error || training.error || targets.error;
    setFailed(failure ? failure.message : "");
    if (!targets.error) setGoals((old) => ({ store: old?.store || clientMeals(clientId), on: (day) => nutritionGoalOn(targets.nutrition, day) }));
    if (recorded.error) return;
    setSessions(recorded.data);
    const mine = training.data[0]?.program;
    setProgram(mine ? { title: inLanguage(lang, mine.title, mine.title_en), done: mine.done, total: mine.total } : null);
  }, [lang]);
  useReturn(() => { if (ids) void read(ids.clientId); }, Boolean(ids));
  // From "Quick log": the form that was asked for is open.
  const [log] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("log")));

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/client");
      const { data } = await supabase.from("clients").select("id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      const clientId = (data as { id: string } | null)?.id;
      if (!clientId) return setError(t("client.noAccount"));
      if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
      setIds({ clientId, userId: user.id });
      await read(clientId, () => alive);
      if (alive && asked) window.setTimeout(() => document.getElementById("month-review")?.scrollIntoView(), 300);
    })();
    return () => {
      alive = false;
    };
  }, [router, t, read, asked]);

  return (
    <div>
      <PageTitle eyebrow={t("nav.progress")} title={t("progress.title")} subtitle={t("progress.subtitle")} />
      {error ? (
        <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>
      ) : ids ? (
        <ProgressView clientId={ids.clientId} userId={ids.userId} viewer="client" canWrite log={log} strength={({ weights, measured }) => (
          <>
            {failed ? <LoadFailed detail={failed} onRetry={() => read(ids.clientId)} /> : null}
            {sessions ? <TrainingOverview sessions={sessions} weights={weights} measured={measured} month={asked} program={program} nutrition={goals ? (span) => <NutritionSummary store={goals.store} targetOn={goals.on} span={span} /> : undefined}><StrengthPanel sessions={sessions} /></TrainingOverview> : failed ? null : <PageSkeleton />}
          </>
        )} />
      ) : (
        <PageSkeleton />
      )}
    </div>
  );
}
