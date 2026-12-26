"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import GoalsView from "@/components/goals/GoalsView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";

// The client's goals, set by their coaches, and earlier ones. Read only.
export default function ClientGoalsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [ids, setIds] = useState<{ clientId: string; userId: string } | null>(null);
  const [error, setError] = useState("");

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
      setIds({ clientId, userId: user.id });
    })();
    return () => {
      alive = false;
    };
  }, [router, t]);

  return (
    <div>
      <PageTitle eyebrow={t("nav.progress")} title={t("goal.myGoals")} subtitle={t("goal.myGoalsHint")} />
      {error ? (
        <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>
      ) : ids ? (
        <GoalsView clientId={ids.clientId} userId={ids.userId} viewer="client" canSetGoals={false} canSetActivity={false} />
      ) : (
        <PageSkeleton />
      )}
    </div>
  );
}
