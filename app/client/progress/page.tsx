"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProgressView from "@/components/progress/ProgressView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import TrainingOverview from "@/components/progress/TrainingOverview";
import { businessDate } from "@/lib/businessTime";
import type { Weighed } from "@/lib/analytics";
import StrengthPanel from "@/components/progress/StrengthPanel";
import { loadTrainingOverview } from "@/lib/programApi";
import { inLanguage, loadAllSessions, type WorkoutSession } from "@/lib/workouts";

// The client's own progress: weight, activity and the goals their coach set.
export default function ClientProgressPage() {
  const router = useRouter();
  const { t, lang } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; userId: string } | null>(null);
  const [error, setError] = useState("");
  const [program, setProgram] = useState<{ title: string; done: number; total: number } | null>(null);
  const [weights, setWeights] = useState<Weighed[]>([]);
  const [asked] = useState(() => { const month = typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("month"); return month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? month : null; });
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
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
      const { data: recorded } = await loadAllSessions(clientId);
      const { data: training } = await loadTrainingOverview([clientId]);
      const mine = (training || [])[0]?.program;
      if (alive && mine) setProgram({ title: inLanguage(lang, mine.title, mine.title_en), done: mine.done, total: mine.total });
      const { data: scale } = await supabase.from("body_weight_entries").select("measured_at, weight_kg").eq("client_id", clientId).order("measured_at", { ascending: false }).limit(1000);
      if (alive) setWeights(((scale || []) as { measured_at: string; weight_kg: number }[]).map((w) => ({ day: businessDate(w.measured_at), kg: Number(w.weight_kg) })));
      if (alive) setSessions((recorded || []) as WorkoutSession[]);
      if (alive && asked) window.setTimeout(() => document.getElementById("month-review")?.scrollIntoView(), 300);
    })();
    return () => {
      alive = false;
    };
  }, [router, t, lang, asked]);

  return (
    <div>
      <PageTitle eyebrow={t("nav.progress")} title={t("progress.title")} subtitle={t("progress.subtitle")} />
      {error ? (
        <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>
      ) : ids ? (
        <ProgressView clientId={ids.clientId} userId={ids.userId} viewer="client" canWrite log={log} strength={<TrainingOverview sessions={sessions} weights={weights} month={asked} program={program}><StrengthPanel sessions={sessions} /></TrainingOverview>} />
      ) : (
        <PageSkeleton />
      )}
    </div>
  );
}
