"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import ProgressView from "@/components/progress/ProgressView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { fetchClientNames, fetchMyClients } from "@/lib/staffNames";
import { useI18n } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

// Staff view of one client's progress. Every coach may look; only the assigned PT or nutrition
// coach and the admin may change something. The database enforces the same.
export default function StaffClientProgressPage() {
  const access = useCoachingAccess();
  const { t } = useI18n();
  const { clientId } = useParams<{ clientId: string }>();
  const [name, setName] = useState("");
  const [assigned, setAssigned] = useState(false);

  useEffect(() => {
    if (!access.ready) return;
    void fetchClientNames([clientId]).then((names) => setName(names.get(clientId) || ""));
    void fetchMyClients().then(({ data }) => setAssigned(data.some((c) => c.id === clientId && c.relation === "assigned")));
  }, [access.ready, clientId]);

  const isManager = access.role === "manager";
  const canWrite = access.role === "admin" || (assigned && !isManager);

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
          <ProgressView clientId={clientId} userId={access.userId} viewer="staff" canWrite={canWrite} canSetGoals={canWrite} />
        ) : (
          <PageSkeleton />
        )}
      </div>
    </main>
  );
}
