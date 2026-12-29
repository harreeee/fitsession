"use client";

import Link from "next/link";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useIsTrainer } from "@/lib/useIsTrainer";

export type StaffNavId = "home" | "today" | "session" | "library" | "fitness" | "scan";

const ITEMS: { id: StaffNavId; href: string; label: MessageKey; icon: string }[] = [
  { id: "home", href: "/trainer/scan", label: "nav.staffHome", icon: "M3.75 10.5 12 3.75l8.25 6.75v8.25a1.5 1.5 0 0 1-1.5 1.5h-13.5a1.5 1.5 0 0 1-1.5-1.5V10.5Z" },
  { id: "today", href: "/trainer/today", label: "nav.today", icon: "M6.75 3.75v3M17.25 3.75v3M4.5 8.25h15M5.25 5.25h13.5A1.5 1.5 0 0 1 20.25 6.75v12a1.5 1.5 0 0 1-1.5 1.5H5.25a1.5 1.5 0 0 1-1.5-1.5v-12a1.5 1.5 0 0 1 1.5-1.5Z" },
  { id: "session", href: "/coaching/session", label: "nav.session", icon: "M4 9v6M8 7v10M16 7v10M20 9v6M8 12h8" },
  { id: "library", href: "/coaching/library", label: "nav.library", icon: "M5 4.5h10.5L19 8v11.5H5zM8.5 11h7M8.5 14.5h7" },
  // Shown to trainers in place of the library, which stays on their home and in every workout.
  { id: "fitness", href: "/trainer/my-fitness", label: "nav.myFitness", icon: "M12 20s-7.5-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20ZM8 12.500h2l1.500-2.500 1.500 4 1-1.500h2" },
  { id: "scan", href: "/trainer/scan?tab=scan", label: "nav.scan", icon: "M4 4h6v6H4V4Zm10 0h6v6h-6V4ZM4 14h6v6H4v-6Zm10 0h2v2h-2zm4 0h2v2h-2zm-4 4h2v2h-2zm4 0h2v2h-2z" },
];

/**
 * Phone navigation shared by every PT / coach screen, including the scanner.
 * On the scanner, `onSelect` switches its own tabs instead of navigating.
 */
export default function StaffBottomNav({ active, onSelect }: { active?: StaffNavId; onSelect?: (id: StaffNavId) => boolean }) {
  const { t } = useI18n();
  const trainer = useIsTrainer();
  return (
    <nav aria-label="Staff" className="fixed inset-x-0 bottom-0 z-50 border-t border-white/10 bg-black/95 px-2 pb-[max(8px,env(safe-area-inset-bottom))] pt-2 backdrop-blur md:hidden">
      <div className="mx-auto grid max-w-md grid-cols-5 gap-1">
        {ITEMS.filter((item) => item.id !== (trainer ? "library" : "fitness")).map((item) => {
          const isActive = item.id === active;
          const className = `flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-[10px] font-bold transition-colors ${
            isActive ? "bg-yellow-400/10 text-yellow-400" : "text-zinc-400 active:text-zinc-200"
          }`;
          const icon = (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-6 w-6" aria-hidden="true">
              <path d={item.icon} />
            </svg>
          );
          return (
            <Link
              key={item.id}
              href={item.href}
              prefetch
              aria-current={isActive ? "page" : undefined}
              onClick={(event) => {
                if (onSelect?.(item.id)) event.preventDefault();
              }}
              className={className}
            >
              {icon}
              {t(item.label)}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
