"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import MyFeedbackCard from "@/components/MyFeedbackCard";
import StaffBottomNav from "@/components/StaffBottomNav";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { StaffAccessSnapshot } from "@/lib/staffAccess";
import { staffFetch } from "@/lib/staffFetch";
import { supabase } from "@/lib/supabaseClient";

type Tool = { href: string; label: MessageKey; hint: MessageKey };

/** Only tools this person can open. Permissions are checked again on every page and in the database. */
function sections(access: StaffAccessSnapshot): { title: MessageKey; tools: Tool[] }[] {
  const admin = access.role === "admin";
  const management = admin || access.role === "manager";
  const coach = access.role === "trainer" || access.role === "nutrition_coach";
  const only = (show: boolean, ...tools: Tool[]) => (show ? tools : []);
  return [
    {
      title: "staff.sec.clients" as const,
      tools: [
        ...only(coach, { href: "/trainer/scan", label: "staff.scan", hint: "staff.scanHint" }, { href: "/trainer/today", label: "staff.today", hint: "staff.todayHint" }),
        ...only(coach || admin, { href: "/coaching/session", label: "staff.session", hint: "staff.sessionHint" }),
        ...only(coach || management, { href: management ? "/admin/clients" : "/trainer/clients", label: "staff.clients", hint: "staff.clientsHint" }),
        ...only(coach && access.canViewClients, { href: "/staff/clients", label: "staff.roster", hint: "staff.rosterHint" }),
        ...only(coach || management, { href: "/coaching/library", label: "staff.library", hint: "staff.libraryHint" }, { href: "/coaching/documents", label: "staff.documents", hint: "staff.documentsHint" }),
      ],
    },
    {
      title: "staff.sec.nutrition" as const,
      tools: [
        ...only(management || access.role === "nutrition_coach", { href: "/nutrition", label: "nut.title", hint: "staff.nutritionHint" }),
        ...only(coach || management, { href: "/coaching/meals", label: "nut.meals", hint: "staff.mealsHint" }),
        ...only(admin || access.role === "nutrition_coach", { href: "/coaching/notices", label: "nut.notices", hint: "staff.noticesHint" }),
      ],
    },
    {
      title: "staff.sec.studio" as const,
      tools: [
        ...only(management, { href: "/admin", label: "staff.admin", hint: "staff.adminHint" }, { href: "/admin/surveys", label: "fbAdmin.title", hint: "staff.feedbackHint" }),
        ...only(access.canViewBookedCalendar, { href: "/staff/booked-calendar", label: "staff.booked", hint: "staff.bookedHint" }),
        ...only(coach && access.canViewRevenue, { href: "/staff/revenue", label: "staff.revenue", hint: "staff.revenueHint" }),
        ...only(access.canManagePermissions, { href: "/admin/staff-permissions", label: "staff.permissions", hint: "staff.permissionsHint" }),
      ],
    },
    {
      title: "staff.sec.mine" as const,
      tools: [
        ...only(access.role === "trainer", { href: "/trainer/calendar", label: "staff.schedule", hint: "staff.scheduleHint" }),
        { href: admin ? "/admin/work-tasks" : access.role === "manager" ? "/history/work" : "/work", label: "staff.work" as const, hint: "staff.workHint" as const },
        ...only(coach || management, { href: "/history", label: "staff.history", hint: "staff.historyHint" }),
      ],
    },
  ].filter((section) => section.tools.length > 0);
}

export default function StaffToolsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [access, setAccess] = useState<StaffAccessSnapshot | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void staffFetch<StaffAccessSnapshot>("/api/staff/access")
      .then(setAccess)
      .catch((err) => {
        const message = err instanceof Error ? err.message : "Access check failed.";
        setError(message);
        if (/sign in/i.test(message)) router.push("/login");
      });
  }, [router]);

  const coach = access?.role === "trainer" || access?.role === "nutrition_coach";
  const roleKey: MessageKey | null = access?.role === "admin" ? "admin.roleAdmin" : access?.role === "manager" ? "admin.roleManager" : null;
  return (
    <main className="min-h-screen bg-black px-4 pb-28 pt-6 text-white md:p-8">
      <div className="mx-auto max-w-4xl">
        <PageTitle
          title={t("nav.staffTools")}
          subtitle={access ? [access.fullName, roleKey ? t(roleKey) : access.role === "trainer" ? "PT" : access.role === "nutrition_coach" ? t("nut.coach") : ""].filter(Boolean).join(" · ") : t("staff.subtitle")}
          action={<button type="button" onClick={() => void supabase.auth.signOut().then(() => router.push("/login"))} className="min-h-11 text-sm text-zinc-300">{t("common.logout")}</button>}
        />
        {error ? <p role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {access ? (
          <div className="grid gap-6 md:grid-cols-2">
            {sections(access).map((section) => (
              <section key={section.title}>
                <h2 className="mb-2 text-lg font-semibold">{t(section.title)}</h2>
                <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-[#121212] px-4">
                  {section.tools.map((tool) => (
                    <li key={tool.href}>
                      <Link href={tool.href} className="flex min-h-16 items-center justify-between gap-3 py-3 hover:text-yellow-300">
                        <span className="min-w-0"><span className="block font-semibold">{t(tool.label)}</span><span className="block text-sm text-zinc-400">{t(tool.hint)}</span></span>
                        <span aria-hidden="true" className="text-zinc-500">→</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
            {coach ? <MyFeedbackCard className="rounded-3xl border border-white/10 bg-[#121212] p-4" /> : null}
          </div>
        ) : error ? null : <PageSkeleton />}
      </div>
      {coach ? <StaffBottomNav /> : null}
    </main>
  );
}
