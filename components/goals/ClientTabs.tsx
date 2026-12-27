"use client";

import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";

export type ClientTab = "overview" | "goals" | "workouts" | "nutrition" | "progress" | "chat";

/** One menu for every staff screen about the same client. */
export default function ClientTabs({ clientId, active, adminSide }: { clientId: string; active: ClientTab; adminSide: boolean }) {
  const { t } = useI18n();
  const tabs: { id: ClientTab; href: string; label: MessageKey }[] = [
    { id: "overview", href: `/${adminSide ? "admin" : "trainer"}/clients/${clientId}`, label: "goal.tabOverview" },
    { id: "goals", href: `/coaching/clients/${clientId}/goals`, label: "goal.tabGoals" },
    { id: "workouts", href: `/coaching/clients/${clientId}`, label: "workout.openWorkouts" },
    { id: "nutrition", href: `/coaching/meals?client=${clientId}`, label: "nav.nutrition" },
    { id: "progress", href: `/coaching/clients/${clientId}/progress`, label: "nav.progress" },
    { id: "chat", href: `/coaching/chat/${clientId}`, label: "chat.tabName" },
  ];
  return (
    <nav aria-label={t("goal.clientMenu")} className="mb-4 flex justify-between gap-1 overflow-x-auto border-b sm:justify-start sm:gap-3 border-white/10">
      {tabs.map((tab) => (
        <Link key={tab.id} href={tab.href} aria-current={tab.id === active ? "page" : undefined} className={`flex min-h-11 shrink-0 items-center border-b-[3px] px-1 text-[13px] font-bold sm:px-2.5 sm:text-sm ${tab.id === active ? "border-yellow-400 text-yellow-300" : "border-transparent text-zinc-300"}`}>
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
