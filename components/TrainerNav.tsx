"use client";

import Link from "next/link";
import StaffBottomNav, { type StaffNavId } from "@/components/StaffBottomNav";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useIsTrainer } from "@/lib/useIsTrainer";

const ITEMS = [
  { href: "/trainer/today", id: "Today", label: "nav.today", mobile: "today" },
  { href: "/coaching/session", id: "Session", label: "nav.session", mobile: "session" },
  { href: "/trainer/clients", id: "Clients", label: "trainer.navClients", mobile: undefined },
  { href: "/trainer/calendar", id: "Calendar", label: "trainer.navCalendar", mobile: undefined },
  { href: "/coaching/library", id: "Library", label: "nav.library", mobile: "library" },
  { href: "/trainer/my-fitness", id: "MyFitness", label: "nav.myFitness", mobile: "fitness" },
  { href: "/coaching/meals", id: "Meals", label: "nav.mealReview", mobile: undefined },
  { href: "/trainer/scan", id: "Scan", label: "nav.scan", mobile: "scan" },
] as const satisfies readonly { href: string; id: string; label: MessageKey; mobile: StaffNavId | undefined }[];

/** Navigation for PT and online-coach screens: tabs on desktop, bottom bar on phones. */
export default function TrainerNav({ active }: { active: (typeof ITEMS)[number]["id"] }) {
  const { t } = useI18n();
  const trainer = useIsTrainer();
  const current = ITEMS.find((item) => item.id === active);
  return (
    <>
      <nav aria-label="Trainer" className="mb-4 hidden flex-wrap gap-2 md:flex">
        {ITEMS.filter((item) => trainer || item.id !== "MyFitness").map((item) => (
          <Link
            key={item.href}
            href={item.href}
            prefetch
            aria-current={item.id === active ? "page" : undefined}
            className={`flex min-h-[44px] items-center justify-center rounded-2xl border px-5 py-3 text-sm font-semibold transition-colors ${
              item.id === active
                ? "border-yellow-400 bg-yellow-400 text-black"
                : "border-white/10 bg-white/[0.06] text-gray-200 hover:border-yellow-400/40"
            }`}
          >
            {t(item.label)}
          </Link>
        ))}
      </nav>
      <StaffBottomNav active={current?.mobile} />
    </>
  );
}
