"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import ProgressView from "@/components/progress/ProgressView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

// Staff view of one client's progress. Data visibility is decided by the database:
// assigned PT / nutrition coach, staff who trained the client recently, admin, manager.
export default function StaffClientProgressPage() {
  const access = useCoachingAccess();
  const { t } = useI18n();
  const { clientId } = useParams<{ clientId: string }>();
  const [name, setName] = useState("");

  useEffect(() => {
    if (!access.ready) return;
    void supabase
      .from("clients")
      .select("full_name")
      .eq("id", clientId)
      .maybeSingle()
      .then(({ data }) => setName((data as { full_name: string } | null)?.full_name || ""));
  }, [access.ready, clientId]);

  const isManager = access.role === "manager";

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {access.role === "admin" || isManager ? (
          <Link href={`/admin/clients/${clientId}`} className="mb-4 inline-block text-sm font-semibold text-yellow-300">← {t("workout.back")}</Link>
        ) : (
          <TrainerNav active="Clients" />
        )}
        <PageTitle
          eyebrow={t("nav.progress")}
          title={t("progress.clientProgress", { name: name || t("common.client") })}
          action={<Link href={`/coaching/clients/${clientId}`} className="text-sm font-semibold text-yellow-300">{t("workout.openWorkouts")} →</Link>}
        />
        {access.ready ? (
          <ProgressView clientId={clientId} userId={access.userId} viewer="staff" canWrite={!isManager} canSetGoals={!isManager} />
        ) : (
          <PageSkeleton />
        )}
      </div>
    </main>
  );
}
