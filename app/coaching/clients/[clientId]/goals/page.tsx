"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import ClientTabs from "@/components/goals/ClientTabs";
import GoalsView from "@/components/goals/GoalsView";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { fetchClientNames, fetchMyClients } from "@/lib/staffNames";
import { useI18n } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

// Staff view of one client's goals. The client's nutrition coach and admin set weight and nutrition;
// the assigned coaches set steps and cardio. The database enforces the same.
export default function StaffClientGoalsPage() {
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
  const canSetGoals = access.role === "admin" || (assigned && access.role === "nutrition_coach");

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {access.role === "admin" || isManager ? null : <TrainerNav active="Clients" />}
        <ClientTabs clientId={clientId} active="goals" adminSide={access.role === "admin" || isManager} />
        <PageTitle
          eyebrow={t("goal.tabGoals")}
          title={t("goal.clientGoals", { name: name || t("common.client") })}
        />
        {access.ready ? (
          <GoalsView clientId={clientId} userId={access.userId} viewer="staff" canSetGoals={canSetGoals} canSetActivity={canWrite} />
        ) : (
          <PageSkeleton />
        )}
      </div>
    </main>
  );
}
