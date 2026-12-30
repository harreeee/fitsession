"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import CheckinAdmin from "@/components/checkin/CheckinAdmin";
import Cases from "@/components/feedback/Cases";
import SessionFeedback from "@/components/feedback/SessionFeedback";
import StudioFeedback from "@/components/feedback/StudioFeedback";
import Surveys from "@/components/feedback/Surveys";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { fetchStaffDirectory, type StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

const TABS = [
  { id: "feedback", label: "fbAdmin.tabFeedback" },
  { id: "wall", label: "voice.tab" },
  { id: "surveys", label: "fbAdmin.tabSurveys" },
  { id: "cases", label: "fbAdmin.tabCases" },
  { id: "coach", label: "fbAdmin.tabCoach" },
  { id: "checkin", label: "fbAdmin.tabCheckin" },
] as const;

export default function FeedbackPage() {
  return <Suspense fallback={<PageSkeleton />}><FeedbackAdmin /></Suspense>;
}

/** Client feedback, surveys, follow-up cases, coach self-ratings and check-in rules under one roof. */
function FeedbackAdmin() {
  const router = useRouter();
  const { t } = useI18n();
  const asked = useSearchParams().get("tab");
  const tab = TABS.find((item) => item.id === asked)?.id || "feedback";
  const [role, setRole] = useState("");
  const [staff, setStaff] = useState<StaffEntry[]>([]);
  const [open, setOpen] = useState(0);

  useEffect(() => {
    void getCurrentUserRole().then(async ({ role: current }) => {
      if (current !== "admin" && current !== "manager") return router.push("/login");
      const [people, cases] = await Promise.all([fetchStaffDirectory(), supabase.from("survey_red_flags").select("id", { count: "exact", head: true }).neq("status", "resolved")]);
      setStaff(people.data || []);
      setOpen(cases.count || 0);
      setRole(current);
    });
  }, [router]);

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-6">
      <div className="mx-auto max-w-4xl">
        <Link href="/admin" className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link>
        <PageTitle title={t("fbAdmin.title")} subtitle={t("fbAdmin.subtitle")} />
        <nav aria-label={t("fbAdmin.title")} className="mb-5 flex flex-wrap gap-x-1 border-b border-white/10">
          {TABS.filter((item) => item.id !== "wall" || role === "admin").map((item) => (
            <Link key={item.id} href={`/admin/surveys?tab=${item.id}`} scroll={false} aria-current={tab === item.id ? "page" : undefined} className={`flex min-h-12 shrink-0 items-center border-b-[3px] px-3 text-sm font-bold ${tab === item.id ? "border-yellow-400 text-yellow-300" : "border-transparent text-zinc-300"}`}>
              {t(item.label)}{item.id === "cases" && open ? <span className="ml-2 rounded-full bg-rose-400 px-2 text-xs text-black">{open}</span> : null}
            </Link>
          ))}
        </nav>
        {!role ? <PageSkeleton />
          : tab === "feedback" ? <SessionFeedback staff={staff} />
          : tab === "wall" && role === "admin" ? <StudioFeedback />
          : tab === "surveys" || tab === "wall" ? <Surveys staff={staff} />
          : tab === "cases" ? <Cases staff={staff} onCount={setOpen} />
          : <CheckinAdmin key={tab} view={tab === "coach" ? "ratings" : "checkin"} role={role} />}
      </div>
    </main>
  );
}
