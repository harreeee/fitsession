"use client";

import Link from "next/link";
import { useI18n } from "@/lib/i18n";

const TABS = [
  { id: "clients", href: "/nutrition", label: "nut.clients" },
  { id: "meals", href: "/coaching/meals", label: "nut.meals" },
  { id: "notices", href: "/coaching/notices", label: "nut.notices" },
  { id: "foods", href: "/coaching/foods", label: "nut.foods" },
] as const;

/** One menu for the nutrition screens. Over-goal notices are for the nutrition coach and admin. */
export default function NutritionTabs({ active, role }: { active: (typeof TABS)[number]["id"]; role: string | null }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("nut.title")} className="mb-5 flex flex-wrap gap-x-1 border-b border-white/10">
      {TABS.filter((tab) => tab.id !== "notices" || role !== "manager").map((tab) => (
        <Link key={tab.id} href={tab.href} prefetch aria-current={tab.id === active ? "page" : undefined} className={`flex min-h-12 shrink-0 items-center border-b-[3px] px-3 text-sm font-bold ${tab.id === active ? "border-yellow-400 text-yellow-300" : "border-transparent text-zinc-300"}`}>
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
