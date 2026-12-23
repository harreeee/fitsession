"use client";

import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";

const ITEMS = [
  { href: "/trainer/today", id: "Today", label: "trainer.navToday" },
  { href: "/trainer/clients", id: "Clients", label: "trainer.navClients" },
  { href: "/trainer/calendar", id: "Calendar", label: "trainer.navCalendar" },
  { href: "/coaching/library", id: "Library", label: "workout.openWorkouts" },
  { href: "/trainer/scan", id: "Scan", label: "trainer.navScan" },
] as const satisfies readonly { href: string; id: string; label: MessageKey }[];

/** One navigation row shared by all personal-trainer and online-coach screens. */
export default function TrainerNav({ active }: { active: (typeof ITEMS)[number]["id"] }) {
  const { t } = useI18n();
  return (
    <nav aria-label="Trainer" className="mb-4 grid grid-cols-5 gap-1.5 md:flex md:flex-wrap md:gap-2">
      {ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.id === active ? "page" : undefined}
          className={`flex min-h-[44px] items-center justify-center rounded-2xl border px-1 py-3 text-center text-xs font-semibold sm:text-sm transition md:px-5 ${
            item.id === active
              ? "border-yellow-400 bg-yellow-400 text-black"
              : "border-white/10 bg-white/[0.06] text-gray-200 hover:border-yellow-400/40"
          }`}
        >
          {t(item.label)}
        </Link>
      ))}
    </nav>
  );
}
