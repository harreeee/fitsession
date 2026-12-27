"use client";

import Link from "next/link";
import TrainerNav from "@/components/TrainerNav";
import NutritionAlerts from "@/components/goals/NutritionAlerts";
import NutritionTabs from "@/components/goals/NutritionTabs";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { useI18n } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

export default function NoticesPage() {
  const access = useCoachingAccess();
  const { t } = useI18n();
  if (!access.ready) return <PageSkeleton />;
  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        {access.role === "admin" || access.role === "manager" ? <Link href="/admin" className="mb-4 inline-block text-sm font-semibold text-yellow-300">← Admin</Link> : <TrainerNav active="Today" />}
        {access.role === "trainer" ? null : <NutritionTabs active="notices" role={access.role} />}
        <PageTitle eyebrow={t("nav.nutrition")} title={t("goal.notices")} subtitle={t("goal.noticesHint")} />
        <NutritionAlerts />
      </div>
    </main>
  );
}
