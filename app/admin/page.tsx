"use client";

import { loadOpenHolds, type PackageHold } from "@/lib/clientStatus";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import PasswordHelp from "@/components/admin/PasswordHelp";
import { AbsenceRequestsAlert } from "@/components/admin/AbsenceRequests";
import LockRequestsAlert from "@/components/admin/LockRequestsAlert";
import { StudioFeedbackAlert } from "@/components/feedback/StudioFeedback";
import FXABrandLogo from "@/components/FXABrandLogo";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabaseClient";
import { getCurrentUserRole } from "../../lib/checkUserRole";
import { businessDate, businessMonthRange } from "@/lib/businessTime";
import { useI18n, type MessageKey } from "@/lib/i18n";
import StudioOverview from "@/components/admin/StudioOverview";

type AdminRole = "admin" | "manager";
type ClientRow = {
  id: string;
  client_code: string | null;
  full_name: string;
  email: string | null;
  status: string | null;
  created_at: string | null;
};

type SessionPackageRow = {
  id: string;
  client_id: string;
  total_sessions: number | null;
  used_sessions: number | null;
  remaining_sessions: number | null;
  status: string | null;
  created_at: string | null;
};

type PurchaseRow = {
  id: string;
  client_id: string;
  plan_name: string | null;
  price: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  debt_deadline: string | null;
  purchase_type: string | null;
  status: string | null;
  created_at: string | null;
};

type ClientDebtSummary = {
  purchaseId: string;
  clientId: string;
  clientCode: string;
  clientName: string;
  clientEmail: string | null;
  planName: string;
  balanceDue: number;
  debtDeadline: string | null;
  daysLeft: number | null;
};

type LowSessionSummary = {
  clientId: string;
  clientCode: string;
  clientName: string;
  clientEmail: string | null;
  remainingSessions: number;
};

function toNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;
  const numberValue = Number(value);
  if (Number.isNaN(numberValue)) return null;
  return numberValue;
}

function getTime(value: string | null | undefined) {
  if (!value) return 0;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

function getLatestByDate<T extends { created_at: string | null }>(rows: T[]) {
  if (rows.length === 0) return null;
  return [...rows].sort((a, b) => getTime(b.created_at) - getTime(a.created_at))[0];
}

function getDaysUntil(value: string | null) {
  if (!value) return null;
  const today = new Date();
  const deadline = new Date(`${value.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(deadline.getTime())) return null;
  today.setHours(0, 0, 0, 0);
  return Math.ceil((deadline.getTime() - today.getTime()) / 86400000);
}

function getDebtUrgency(daysLeft: number | null): "overdue" | "critical" | "warning" | "none" {
  if (daysLeft === null) return "none";
  if (daysLeft < 0) return "overdue";
  if (daysLeft === 0) return "critical";
  if (daysLeft <= 7) return "warning";
  return "none";
}

function getDebtBadge(daysLeft: number | null) {
  const urgency = getDebtUrgency(daysLeft);
  if (urgency === "overdue" || urgency === "critical") {
    return { pill: "bg-rose-500/15 text-rose-300 border-rose-500/30", dot: "bg-rose-400" };
  }
  if (urgency === "warning") {
    return { pill: "bg-amber-500/15 text-amber-300 border-amber-500/30", dot: "bg-amber-400" };
  }
  return { pill: "bg-zinc-700/40 text-zinc-400 border-zinc-600/30", dot: "bg-zinc-500" };
}

export default function AdminDashboardPage() {
  const router = useRouter();
  const { t, money, date: formatDay } = useI18n();
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [packages, setPackages] = useState<SessionPackageRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [holds, setHolds] = useState<Map<string, PackageHold>>(new Map());
  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [checkingMsg, setCheckingMsg] = useState("");
  const [currentRole, setCurrentRole] = useState<AdminRole | null>(null);

  const isAdmin = currentRole === "admin";
  const isManager = currentRole === "manager";

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push("/login");
  }

  async function fetchDashboardData() {
    setLoading(true);
    const [clientResult, packageResult, purchaseResult] = await Promise.all([
      supabase.from("clients").select("id, client_code, full_name, email, status, created_at").order("created_at", { ascending: false }),
      supabase.from("session_packages").select("id, client_id, total_sessions, used_sessions, remaining_sessions, status, created_at").order("created_at", { ascending: false }),
      supabase.from("client_purchases").select("id, client_id, plan_name, price, amount_paid, balance_due, debt_deadline, purchase_type, status, created_at").order("created_at", { ascending: false }),
    ]);

    if (clientResult.error) { alert(clientResult.error.message); setLoading(false); return; }
    if (packageResult.error) { alert(packageResult.error.message); setLoading(false); return; }
    if (purchaseResult.error) { alert(purchaseResult.error.message); setLoading(false); return; }

    setClients((clientResult.data || []) as ClientRow[]);
    setPackages((packageResult.data || []) as SessionPackageRow[]);
    setPurchases((purchaseResult.data || []) as PurchaseRow[]);
    setHolds(await loadOpenHolds());
    setLoading(false);
  }

  const dash = useMemo(() => {
    // Deactivated clients raise no debt or renewal here; their records are untouched.
    const current = clients.filter((client) => String(client.status || "").toLowerCase() !== "inactive");
    const activeClients = clients.filter((client) => String(client.status || "").toLowerCase() === "active").length;
    const totalSessionsLeft = current.reduce((sum, client) => {
      const latestPackage = getLatestByDate(packages.filter((packageRow) => packageRow.client_id === client.id));
      const total = toNumber(latestPackage?.total_sessions) ?? 0;
      const used = toNumber(latestPackage?.used_sessions) ?? 0;
      const savedRemaining = toNumber(latestPackage?.remaining_sessions);
      return sum + (savedRemaining !== null ? savedRemaining : Math.max(total - used, 0));
    }, 0);

    // One row per unpaid purchase, the same rows the revenue page lists.
    const byId = new Map(current.map((client) => [client.id, client]));
    const debtRows: ClientDebtSummary[] = purchases.flatMap((purchase) => {
      const client = byId.get(purchase.client_id);
      const balanceDue = toNumber(purchase.balance_due) ?? 0;
      if (!client || balanceDue <= 0) return [];
      return [{
        purchaseId: purchase.id,
        clientId: client.id,
        clientCode: client.client_code || "-",
        clientName: client.full_name,
        clientEmail: client.email,
        planName: purchase.plan_name || "-",
        balanceDue,
        debtDeadline: purchase.debt_deadline,
        daysLeft: getDaysUntil(purchase.debt_deadline),
      }];
    }).sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));

    const lowSessionRows: LowSessionSummary[] = current
      .map((client) => {
        const latestPackage = getLatestByDate(packages.filter((packageRow) => packageRow.client_id === client.id));
        if (!latestPackage || holds.has(client.id)) return null;
        const total = toNumber(latestPackage.total_sessions) ?? 0;
        const used = toNumber(latestPackage.used_sessions) ?? 0;
        const savedRemaining = toNumber(latestPackage.remaining_sessions);
        const remaining = savedRemaining !== null ? savedRemaining : Math.max(total - used, 0);
        if (remaining <= 0 || remaining > 10) return null;
        return {
          clientId: client.id,
          clientCode: client.client_code || "-",
          clientName: client.full_name,
          clientEmail: client.email,
          remainingSessions: remaining,
        };
      })
      .filter((row): row is LowSessionSummary => Boolean(row))
      .sort((a, b) => a.remainingSessions - b.remainingSessions);

    const totalDebt = debtRows.reduce((sum, row) => sum + row.balanceDue, 0);
    const overdueDebt = debtRows.filter((row) => row.daysLeft !== null && row.daysLeft < 0);
    const dueTodayDebt = debtRows.filter((row) => row.daysLeft === 0);
    const dueSoonDebt = debtRows.filter((row) => row.daysLeft !== null && row.daysLeft >= 0 && row.daysLeft <= 7);
    const noDeadlineDebt = debtRows.filter((row) => row.daysLeft === null);
    const overdueDebtAmount = overdueDebt.reduce((sum, row) => sum + row.balanceDue, 0);
    const dueSoonDebtAmount = dueSoonDebt.reduce((sum, row) => sum + row.balanceDue, 0);

    const monthStart = Date.parse(businessMonthRange(businessDate().slice(0, 7)).startIso);
    const newClientsThisMonth = clients.filter((client) => Date.parse(client.created_at || "") >= monthStart).length;

    return {
      newClientsThisMonth,
      activeClients,
      totalSessionsLeft,
      totalDebt,
      overdueDebtAmount,
      dueSoonDebtAmount,
      debtRows,
      lowSessionRows,
      overdueDebt,
      dueTodayDebt,
      dueSoonDebt,
      noDeadlineDebt,
    };
  }, [clients, packages, purchases, holds]);

  useEffect(() => {
    async function init() {
      const { user, role } = await getCurrentUserRole();
      if (!user) { setCheckingMsg("Redirecting..."); router.push("/login"); return; }
      if (role === "admin" || role === "manager") {
        setCurrentRole(role);
        setCheckingRole(false);
        await fetchDashboardData();
        return;
      }
      if (role === "trainer" || role === "nutrition_coach") { router.push("/trainer/scan"); return; }
      if (role === "client") { router.push("/client"); return; }
      await supabase.auth.signOut();
      router.push("/login");
    }
    init();
  }, [router]);

  if (checkingRole) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080808]">
        <div className="flex flex-col items-center gap-4">
          <div className="relative h-10 w-10">
            <div className="absolute inset-0 rounded-full border-2 border-white/10" />
            <div className="absolute inset-0 animate-spin rounded-full border-t-2 border-yellow-400" />
          </div>
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-zinc-500">{checkingMsg || t("common.checkingAccess")}</p>
        </div>
      </main>
    );
  }

  const roleLabel = isManager ? t("admin.roleManager") : t("admin.roleAdmin");

  const navActions: { href: string; label: MessageKey; icon: string; adminOnly: boolean }[] = [
    { href: "/admin/clients", label: "admin.navClients", icon: "👥", adminOnly: false },
    { href: "/admin/review", label: "review.title", icon: "🔎", adminOnly: false },
    { href: "/coaching/library", label: "nav.library", icon: "🏋️‍♀️", adminOnly: false },
    { href: "/nutrition", label: "admin.navNutrition", icon: "🥗", adminOnly: false },
    { href: "/coaching/chat", label: "chat.staffTitle", icon: "✉️", adminOnly: true },
    { href: "/admin/package-expiry", label: "admin.navExpiry", icon: "📅", adminOnly: false },
    { href: "/admin/leads", label: "admin.navLeads", icon: "🎯", adminOnly: false },
    { href: "/admin/revenue", label: "admin.navRevenue", icon: "💰", adminOnly: false },
    { href: "/admin/reports", label: "admin.navReports", icon: "📊", adminOnly: false },
    { href: "/admin/surveys", label: "admin.navSurveys", icon: "💬", adminOnly: false },
    { href: "/admin/clients/inactive", label: "admin.navInactive", icon: "🚫", adminOnly: false },
    { href: "/history", label: "admin.navHistory", icon: "🗂️", adminOnly: false },
    { href: isManager ? "/history/work" : "/admin/work-tasks", label: "admin.navWork", icon: "✅", adminOnly: false },
    { href: "/admin/membership-plans", label: "admin.navMembership", icon: "💳", adminOnly: true },
    { href: "/admin/trainers", label: "admin.navStaff", icon: "🏋️", adminOnly: true },
    { href: "/staff", label: "nav.staffTools", icon: "🧰", adminOnly: false },
  ];

  const visibleNavActions = navActions.filter((action) => isAdmin || !action.adminOnly);

  const debtLabel = (daysLeft: number | null) =>
    daysLeft === null
      ? t("admin.noDeadline")
      : daysLeft < 0
        ? t("admin.overdueDays", { count: Math.abs(daysLeft) })
        : daysLeft === 0
          ? t("admin.dueToday")
          : t("admin.dueInDays", { count: daysLeft });

  return (
    <main className="min-h-screen overflow-y-auto bg-[#080808] pb-24 text-white">
      <header className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#080808]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <FXABrandLogo className="h-6 sm:h-8" />
            <p className="hidden text-[10px] uppercase leading-none tracking-widest text-zinc-600 sm:block">{t("admin.dashboardOf", { role: roleLabel })}</p>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/admin/clients" className="rounded-xl bg-yellow-400 px-4 py-2 text-xs font-bold text-black transition hover:bg-yellow-300 active:scale-[0.97]">
              {t("admin.findClient")}
            </Link>
            <button type="button" onClick={handleLogout} className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-xs font-semibold text-zinc-400 transition hover:border-white/20 hover:text-white active:scale-[0.97]">
              {t("common.logout")}
            </button>
          </div>
        </div>
      </header>

      <div className="mx-auto max-w-7xl px-4 pt-6 md:px-6">
        <div className="mb-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.3em] text-zinc-600">
            {formatDay(new Date(), { weekday: "long", day: "numeric", month: "long" })} · {t("common.torontoTime")}
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-white md:text-3xl">{t("admin.overview")}</h1>
          {isManager ? (
            <p className="mt-3 rounded-2xl border border-amber-400/20 bg-amber-400/[0.07] px-4 py-3 text-sm leading-6 text-amber-200/80">{t("admin.managerMode")}</p>
          ) : null}
        </div>

        <PasswordHelp />
        <AbsenceRequestsAlert />
        <LockRequestsAlert />
        <StudioFeedbackAlert />
        <section className="mb-6">
          <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.25em] text-zinc-600">{t("admin.workCenter")}</h2>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
            {visibleNavActions.map(({ href, label, icon }) => (
              <Link key={href} href={href} className="flex min-h-12 items-center gap-2.5 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-4 py-3 text-sm font-semibold text-zinc-200 transition hover:border-yellow-400/30 hover:text-white active:scale-[0.97]">
                <span className="text-base" aria-hidden="true">{icon}</span>
                {t(label)}
              </Link>
            ))}
          </div>
        </section>

        {loading ? (
          <div className="flex items-center justify-center py-24">
            <div className="relative h-10 w-10" aria-label={t("common.loading")}>
              <div className="absolute inset-0 rounded-full border-2 border-white/10" />
              <div className="absolute inset-0 animate-spin rounded-full border-t-2 border-yellow-400" />
            </div>
          </div>
        ) : (
          <>
            <StudioOverview
              isAdmin={isAdmin}
              base={{
                activeClients: dash.activeClients,
                totalClients: clients.length,
                totalSessionsLeft: dash.totalSessionsLeft,
                totalDebt: dash.totalDebt,
                overdueCount: dash.overdueDebt.length,
                overdueAmount: dash.overdueDebtAmount,
                dueTodayCount: dash.dueTodayDebt.length,
                dueSoonCount: dash.dueSoonDebt.length,
                renewSoonCount: dash.lowSessionRows.length,
                newClientsThisMonth: dash.newClientsThisMonth,
              }}
            />

            <section className="mt-6 grid gap-5 lg:grid-cols-[1.4fr_1fr]">
              <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.03]">
                <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
                  <div>
                    <h2 className="text-lg font-bold text-white">{t("admin.collect")}</h2>
                    <p className="text-xs text-zinc-500">{t("admin.collectSub")}</p>
                  </div>
                  <Link href="/admin/revenue?tab=payables" className="shrink-0 text-xs font-semibold text-yellow-300">{t("common.seeAll")} →</Link>
                </div>
                <div className="p-4">
                  {dash.debtRows.length === 0 ? (
                    <p className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.07] p-5 text-center text-sm text-emerald-300">{t("admin.noDebt")}</p>
                  ) : (
                    <ul className="max-h-[440px] space-y-2 overflow-y-auto pr-1">
                      {dash.debtRows.slice(0, 10).map((row) => {
                        const urgency = getDebtUrgency(row.daysLeft);
                        const badge = getDebtBadge(row.daysLeft);
                        return (
                          <li key={row.purchaseId} className={`flex items-center justify-between gap-3 rounded-2xl border bg-black/25 p-3 ${urgency === "overdue" || urgency === "critical" ? "border-rose-500/25" : urgency === "warning" ? "border-amber-500/20" : "border-white/[0.06]"}`}>
                            <div className="min-w-0">
                              <p className="truncate font-semibold text-white">{row.clientName}</p>
                              {row.clientEmail ? <p className="truncate text-sm text-zinc-400">{row.clientEmail}</p> : null}
                              <p className="text-xs text-zinc-500">
                                <span className="font-mono">{row.clientCode}</span> · {row.planName}
                              </p>
                              <span className={`mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badge.pill}`}>
                                <span className={`h-1.5 w-1.5 rounded-full ${badge.dot}`} />
                                {debtLabel(row.daysLeft)}
                              </span>
                            </div>
                            <div className="shrink-0 text-right">
                              <p className="text-lg font-bold text-rose-300">{money(row.balanceDue)}</p>
                              <Link href={`/admin/revenue?tab=payables&debt=${row.purchaseId}`} className="mt-1 inline-block rounded-xl bg-yellow-400 px-3 py-1.5 text-xs font-bold text-black hover:bg-yellow-300">
                                {t("common.open")}
                              </Link>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>

              <div className="overflow-hidden rounded-3xl border border-white/[0.07] bg-white/[0.03]">
                <div className="flex items-center justify-between gap-4 border-b border-white/[0.06] px-5 py-4">
                  <div>
                    <h2 className="text-lg font-bold text-white">{t("admin.renewList")}</h2>
                    <p className="text-xs text-zinc-500">{t("admin.renewSub")}</p>
                  </div>
                  <Link href="/admin/package-expiry" className="shrink-0 text-xs font-semibold text-yellow-300">{t("common.seeAll")} →</Link>
                </div>
                <div className="p-4">
                  {dash.lowSessionRows.length === 0 ? (
                    <p className="rounded-2xl border border-emerald-500/20 bg-emerald-500/[0.07] p-5 text-center text-sm text-emerald-300">{t("admin.noRenew")}</p>
                  ) : (
                    <ul className="max-h-[440px] space-y-2 overflow-y-auto pr-1">
                      {dash.lowSessionRows.slice(0, 10).map((row) => {
                        const tone = row.remainingSessions <= 2 ? "text-rose-400" : row.remainingSessions <= 5 ? "text-amber-400" : "text-yellow-300";
                        return (
                          <li key={row.clientId}>
                            <Link href={`/admin/clients/${row.clientId}`} className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-black/25 p-3 hover:bg-black/40">
                              <div className="min-w-0">
                                <p className="truncate font-semibold text-white">{row.clientName}</p>
                                {row.clientEmail ? <p className="truncate text-sm text-zinc-400">{row.clientEmail}</p> : null}
                                <p className="font-mono text-xs text-zinc-500">{row.clientCode}</p>
                              </div>
                              <p className={`shrink-0 text-sm font-bold tabular-nums ${tone}`}>{t("admin.left", { count: row.remainingSessions })}</p>
                            </Link>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          </>
        )}

      </div>
    </main>
  );
}
