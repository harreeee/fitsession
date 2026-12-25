"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";

const TABS = [
  { id: "workouts", href: "/coaching/library", label: "library.tabWorkouts" },
  { id: "foods", href: "/coaching/foods", label: "library.tabFoods" },
  { id: "documents", href: "/coaching/documents", label: "library.tabDocuments" },
] as const;

/** The three staff libraries under one roof. */
export default function StaffLibraryTabs({ active }: { active: (typeof TABS)[number]["id"] }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("nav.library")} className="mb-4 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.05] p-1">
      {TABS.map((tab) => (
        <Link key={tab.id} href={tab.href} prefetch aria-current={tab.id === active ? "page" : undefined} className={`flex min-h-11 items-center justify-center rounded-xl px-1 text-center text-sm font-bold ${tab.id === active ? "bg-white text-black" : "text-zinc-300"}`}>
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
