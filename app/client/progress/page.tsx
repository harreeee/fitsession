"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import ProgressView from "@/components/progress/ProgressView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import StrengthPanel from "@/components/progress/StrengthPanel";
import { loadWorkoutSessions, type WorkoutSession } from "@/lib/workouts";

// The client's own progress: weight, activity and the goals their coach set.
export default function ClientProgressPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; userId: string } | null>(null);
  const [error, setError] = useState("");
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
      const { data: recorded } = await loadWorkoutSessions(clientId, 100);
      if (alive) setSessions((recorded || []) as WorkoutSession[]);
    })();
    return () => {
      alive = false;
    };
  }, [router, t]);

  return (
    <div>
      <PageTitle eyebrow={t("nav.progress")} title={t("progress.title")} subtitle={t("progress.subtitle")} />
      {error ? (
        <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>
      ) : ids ? (
        <ProgressView clientId={ids.clientId} userId={ids.userId} viewer="client" canWrite log={log} strength={<StrengthPanel sessions={sessions} />} />
      ) : (
        <PageSkeleton />
      )}
    </div>
  );
}
