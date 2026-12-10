import Link from "next/link";

const ITEMS = [
  { href: "/trainer/today", label: "Today" },
  { href: "/trainer/clients", label: "Clients" },
  { href: "/trainer/calendar", label: "Calendar" },
  { href: "/trainer/scan", label: "Scan" },
] as const;

/** One navigation row shared by all personal-trainer screens. */
export default function TrainerNav({ active }: { active: (typeof ITEMS)[number]["label"] }) {
  return (
    <nav aria-label="Trainer" className="mb-4 flex flex-wrap gap-2">
      {ITEMS.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.label === active ? "page" : undefined}
          className={`min-h-[44px] rounded-2xl border px-5 py-3 text-sm font-semibold transition ${
            item.label === active
              ? "border-yellow-400 bg-yellow-400 text-black"
              : "border-white/10 bg-white/[0.06] text-gray-200 hover:border-yellow-400/40"
          }`}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
