"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { addDays, businessDate, businessMonthRange, torontoInstant } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";

/** Figures the admin page already computes from clients, packages and purchases. */
export type OverviewBase = {
  activeClients: number;
  totalClients: number;
  totalSessionsLeft: number;
  totalDebt: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueSoonCount: number;
  renewSoonCount: number;
  newClientsThisMonth: number;
};

type Live = {
  sessionsBooked: number | null;
  sessionsDone: number | null;
  sessionsUpcoming: number | null;
  sessionsCancelled: number | null;
  weekSessions: number | null;
  revenueMonth: number | null;
  revenueLastMonth: number | null;
  staffTotal: number | null;
  staffCheckedIn: number | null;
  tasksOpen: number | null;
  tasksLate: number | null;
  reportsToday: number | null;
  leadsNew: number | null;
  demosAhead: number | null;
  leadsConverted: number | null;
  nutritionTracked: number | null;
  nutritionDue: number | null;
  nutritionDoneMonth: number | null;
  surveyAvg: number | null;
  openCases: number | null;
};

const STAFF_ROLES = ["trainer", "nutrition_coach", "manager", "marketing_manager"];
const OPEN_TASK_STATUSES = ["completed", "done", "cancelled"];

const count = (res: { count: number | null; error: unknown }) => (res.error ? null : res.count ?? 0);

async function loadLive(): Promise<Live> {
  const today = businessDate();
  const dayStart = torontoInstant(today)!;
  const dayEnd = torontoInstant(addDays(today, 1))!;
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  const weekStart = torontoInstant(addDays(today, -((weekday + 6) % 7)))!;
  const monthKey = today.slice(0, 7);
  const month = businessMonthRange(monthKey);
  const lastMonthDate = addDays(`${monthKey}-01`, -1);
  const nowIso = new Date().toISOString();
  const since90 = new Date(Date.now() - 90 * 86400000).toISOString();

  const [
    bookingsRes,
    weekRes,
    revenueRes,
    revenueLastRes,
    staffRes,
    checkinsRes,
    tasksOpenRes,
    tasksLateRes,
    reportsRes,
    leadsNewRes,
    demosRes,
    convertedRes,
    trackedRes,
    nutritionDueRes,
    followDoneRes,
    surveysRes,
    casesRes,
  ] = await Promise.all([
    supabase.from("bookings").select("status").gte("starts_at", dayStart).lt("starts_at", dayEnd),
    supabase.from("session_history").select("id", { count: "exact", head: true }).eq("status", "success").gte("created_at", weekStart).lt("created_at", dayEnd),
    supabase.from("business_transactions").select("amount").eq("transaction_type", "income").eq("report_group", "sales_revenue").eq("accounting_month", `${monthKey}-01`),
    supabase.from("business_transactions").select("amount").eq("transaction_type", "income").eq("report_group", "sales_revenue").eq("accounting_month", `${lastMonthDate.slice(0, 7)}-01`),
    supabase.from("profiles").select("id", { count: "exact", head: true }).in("role", STAFF_ROLES),
    supabase.from("staff_work_checkins").select("staff_id").eq("work_date", today),
    supabase.from("staff_tasks").select("id", { count: "exact", head: true }).not("status", "in", `(${OPEN_TASK_STATUSES.join(",")})`),
    supabase.from("staff_tasks").select("id", { count: "exact", head: true }).not("status", "in", `(${OPEN_TASK_STATUSES.join(",")})`).lt("due_at", nowIso),
    supabase.from("staff_work_reports").select("id", { count: "exact", head: true }).eq("work_date", today),
    supabase.from("leads").select("id", { count: "exact", head: true }).gte("created_at", month.startIso).lt("created_at", month.endIso),
    supabase.from("leads").select("id", { count: "exact", head: true }).gte("demo_at", nowIso),
    supabase.from("leads").select("id", { count: "exact", head: true }).gte("converted_at", month.startIso).lt("converted_at", month.endIso),
    supabase.from("nutrition_client_status").select("client_id", { count: "exact", head: true }),
    supabase.from("nutrition_client_status").select("client_id", { count: "exact", head: true }).lte("next_follow_at", nowIso),
    supabase.from("nutrition_follow_logs").select("id", { count: "exact", head: true }).gte("follow_date", `${monthKey}-01`),
    supabase.from("client_surveys").select("q1_rating, q2_rating, q3_rating").gte("submitted_at", since90),
    supabase.from("survey_red_flags").select("id", { count: "exact", head: true }).neq("status", "resolved"),
  ]);

  const bookings = bookingsRes.error ? null : ((bookingsRes.data || []) as { status: string }[]);
  const sum = (res: { data: unknown; error: unknown }) =>
    res.error ? null : ((res.data || []) as { amount: number | string | null }[]).reduce((total, row) => total + Number(row.amount || 0), 0);
  const ratings = surveysRes.error
    ? []
    : ((surveysRes.data || []) as { q1_rating: number | null; q2_rating: number | null; q3_rating: number | null }[])
        .flatMap((row) => [row.q1_rating, row.q2_rating, row.q3_rating])
        .filter((value): value is number => typeof value === "number");

  return {
    sessionsBooked: bookings ? bookings.filter((b) => b.status !== "cancelled").length : null,
    sessionsDone: bookings ? bookings.filter((b) => b.status === "completed").length : null,
    sessionsUpcoming: bookings ? bookings.filter((b) => b.status === "booked").length : null,
    sessionsCancelled: bookings ? bookings.filter((b) => b.status === "cancelled").length : null,
    weekSessions: count(weekRes),
    revenueMonth: sum(revenueRes),
    revenueLastMonth: sum(revenueLastRes),
    staffTotal: count(staffRes),
    staffCheckedIn: checkinsRes.error ? null : new Set(((checkinsRes.data || []) as { staff_id: string }[]).map((r) => r.staff_id)).size,
    tasksOpen: count(tasksOpenRes),
    tasksLate: count(tasksLateRes),
    reportsToday: count(reportsRes),
    leadsNew: count(leadsNewRes),
    demosAhead: count(demosRes),
    leadsConverted: count(convertedRes),
    nutritionTracked: count(trackedRes),
    nutritionDue: count(nutritionDueRes),
    nutritionDoneMonth: count(followDoneRes),
    surveyAvg: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
    openCases: count(casesRes),
  };
}

const show = (value: number | null) => (value === null ? "–" : String(value));

type Stat = { value: string; label: string; tone?: string };

function DeptCard({ title, href, linkLabel, big, bigLabel, stats, note }: { title: string; href: string; linkLabel: string; big: string; bigLabel: string; stats: Stat[]; note?: string }) {
  return (
    <article className="flex flex-col rounded-3xl border border-white/[0.08] bg-[#101010] p-5">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-zinc-300">{title}</h3>
        <Link href={href} className="text-xs font-semibold text-yellow-300 hover:text-yellow-200">
          {linkLabel} →
        </Link>
      </div>
      <p className="mt-3 flex items-baseline gap-2">
        <span className="text-3xl font-bold tabular-nums text-white">{big}</span>
        <span className="text-sm text-zinc-500">{bigLabel}</span>
      </p>
      <dl className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-4">
        {stats.map((stat) => (
          <div key={stat.label}>
            <dt className="text-[11px] leading-4 text-zinc-500">{stat.label}</dt>
            <dd className={`mt-1 text-base font-semibold tabular-nums ${stat.tone || "text-zinc-100"}`}>{stat.value}</dd>
          </div>
        ))}
      </dl>
      {note ? <p className="mt-3 text-xs text-zinc-500">{note}</p> : null}
    </article>
  );
}

// Studio-wide picture for the owner: urgent alerts first, then one card per department.
export default function StudioOverview({ base, isAdmin }: { base: OverviewBase; isAdmin: boolean }) {
  const { t, money, date: formatDay } = useI18n();
  const [live, setLive] = useState<Live | null>(null);

  useEffect(() => {
    let alive = true;
    void loadLive().then((result) => {
      if (alive) setLive(result);
    });
    return () => {
      alive = false;
    };
  }, []);

  const monthName = formatDay(new Date(), { month: "long" });
  const red = "text-rose-300";
  const amber = "text-amber-300";
  const green = "text-emerald-300";

  const alerts: { text: string; href: string; tone: "red" | "amber" }[] = [];
  if (base.overdueCount > 0) alerts.push({ text: t("admin.alertOverdue", { count: base.overdueCount, amount: money(base.overdueAmount) }), href: "/admin/clients", tone: "red" });
  if (base.dueTodayCount > 0) alerts.push({ text: t("admin.alertDueToday", { count: base.dueTodayCount }), href: "/admin/clients", tone: "amber" });
  if (live?.openCases) alerts.push({ text: t("admin.alertRedFlags", { count: live.openCases }), href: "/admin/surveys", tone: "red" });
  // Only once the studio uses staff check-in, otherwise every day would raise this.
  if (live && live.staffCheckedIn && live.staffTotal && live.staffCheckedIn < live.staffTotal) {
    alerts.push({ text: t("admin.alertNotCheckedIn", { count: live.staffTotal - live.staffCheckedIn }), href: "/admin/work-tasks", tone: "amber" });
  }
  if (live?.tasksLate) alerts.push({ text: t("admin.alertTasksLate", { count: live.tasksLate }), href: "/admin/work-tasks", tone: "amber" });

  const conversion = live && live.leadsNew ? `${Math.round(((live.leadsConverted || 0) / live.leadsNew) * 100)}%` : "–";

  return (
    <div className="space-y-6">
      <section aria-labelledby="alerts-heading">
        <h2 id="alerts-heading" className="mb-3 text-[11px] font-semibold uppercase tracking-[0.25em] text-rose-300/80">
          {t("admin.alerts")}
        </h2>
        {alerts.length === 0 ? (
          <p className="rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.07] px-5 py-4 text-sm text-emerald-300">{t("admin.noAlerts")}</p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {alerts.map((alert) => (
              <li key={alert.text}>
                <Link
                  href={alert.href}
                  className={`inline-flex min-h-11 items-center rounded-2xl border px-4 text-sm font-semibold transition hover:brightness-125 ${
                    alert.tone === "red" ? "border-rose-500/35 bg-rose-500/10 text-rose-300" : "border-amber-500/30 bg-amber-500/[0.08] text-amber-300"
                  }`}
                >
                  {alert.text}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <DeptCard
          title={t("admin.cardSessions")}
          href="/admin/reports"
          linkLabel={t("admin.cardSessionsLink")}
          big={show(live?.sessionsBooked ?? null)}
          bigLabel={t("admin.booked")}
          stats={[
            { value: show(live?.sessionsDone ?? null), label: t("admin.done"), tone: green },
            { value: show(live?.sessionsUpcoming ?? null), label: t("admin.upcoming") },
            { value: show(live?.sessionsCancelled ?? null), label: t("admin.cancelled"), tone: amber },
          ]}
          note={live?.weekSessions !== null && live ? t("admin.weekSessions", { count: live.weekSessions ?? 0 }) : undefined}
        />
        <DeptCard
          title={t("admin.cardRevenue", { month: monthName })}
          href="/admin/revenue"
          linkLabel={t("admin.cardRevenueLink")}
          big={live?.revenueMonth === null || !live ? "–" : money(live.revenueMonth)}
          bigLabel={t("admin.collected")}
          stats={[
            { value: live?.revenueLastMonth === null || !live ? "–" : money(live.revenueLastMonth), label: t("admin.lastMonth") },
            { value: money(base.totalDebt), label: t("admin.openDebt"), tone: base.totalDebt > 0 ? red : undefined },
            { value: String(base.dueSoonCount), label: t("admin.dueWeek"), tone: base.dueSoonCount ? amber : undefined },
          ]}
          note={isAdmin ? t("admin.revenueNote") : undefined}
        />
        <DeptCard
          title={t("admin.cardClients")}
          href="/admin/clients"
          linkLabel={t("admin.cardClientsLink")}
          big={String(base.activeClients)}
          bigLabel={t("admin.activeLabel")}
          stats={[
            { value: String(base.newClientsThisMonth), label: t("admin.newThisMonth"), tone: green },
            { value: String(base.renewSoonCount), label: t("admin.renewSoon"), tone: base.renewSoonCount ? amber : undefined },
            { value: String(base.totalClients), label: t("admin.totalClients") },
          ]}
          note={t("admin.sessionsLeft", { count: base.totalSessionsLeft })}
        />
        <DeptCard
          title={t("admin.cardTeam")}
          href="/admin/work-tasks"
          linkLabel={t("admin.cardTeamLink")}
          big={live ? `${show(live.staffCheckedIn)}/${show(live.staffTotal)}` : "–"}
          bigLabel={t("admin.checkedIn")}
          stats={[
            { value: show(live?.tasksOpen ?? null), label: t("admin.tasksOpen") },
            { value: show(live?.tasksLate ?? null), label: t("admin.pastDue"), tone: live?.tasksLate ? amber : undefined },
            { value: show(live?.reportsToday ?? null), label: t("admin.reportsSent"), tone: green },
          ]}
        />
        <DeptCard
          title={t("admin.cardSales", { month: monthName })}
          href="/admin/leads"
          linkLabel={t("admin.cardSalesLink")}
          big={show(live?.leadsNew ?? null)}
          bigLabel={t("admin.newLeads")}
          stats={[
            { value: show(live?.demosAhead ?? null), label: t("admin.demosBooked") },
            { value: show(live?.leadsConverted ?? null), label: t("admin.converted"), tone: green },
            { value: conversion, label: t("admin.conversion") },
          ]}
        />
        <DeptCard
          title={t("admin.cardNutrition")}
          href="/nutrition"
          linkLabel={t("admin.cardNutritionLink")}
          big={show(live?.nutritionTracked ?? null)}
          bigLabel={t("admin.tracked")}
          stats={[
            { value: show(live?.nutritionDue ?? null), label: t("admin.followDue"), tone: live?.nutritionDue ? amber : undefined },
            { value: live?.surveyAvg ? `${live.surveyAvg.toFixed(1)}/5` : "–", label: t("admin.surveyScore"), tone: green },
            { value: show(live?.openCases ?? null), label: t("admin.openCases"), tone: live?.openCases ? red : undefined },
          ]}
          note={live?.nutritionDoneMonth !== null && live ? t("admin.followDone", { count: live.nutritionDoneMonth ?? 0 }) : undefined}
        />
      </section>
    </div>
  );
}
