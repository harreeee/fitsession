"use client";
import { loadOpenHolds, type PackageHold } from "@/lib/clientStatus";
import ClientAvatar from "@/components/ClientAvatar";
import { plainText } from "@/lib/clientCards";
import type { ClientMode } from "@/lib/sessionMode";
import FXABrandLogo from "@/components/FXABrandLogo";
import { businessDate, currentPackage as selectCurrentPackage, toCalendarDate } from "@/lib/businessTime";

import { isMissingPrograms, loadTrainingOverview } from "@/lib/programApi";
import { matchesOverview, nextDay, type OverviewFilter, type TrainingOverview } from "@/lib/programs";
import { inLanguage } from "@/lib/workouts";
import { useI18n, type MessageKey } from "@/lib/i18n";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import {
  canAddClients,
  canDeleteClients,
  isAdminOrManager,
  normalizeRole,
  type AppRole,
} from "../../../lib/role";

type ClientRow = {
  id: string;
  client_code: string | null;
  full_name: string;
  email: string | null;
  session_mode: ClientMode | null;
  status: string | null;
  client_source: string | null;
  client_source_other: string | null;
  assigned_trainer_id: string | null;
  assigned_nutrition_coach_id: string | null;
  created_at: string | null;
};

type SessionPackageRow = {
  id: string;
  client_id: string;
  total_sessions: number | null;
  used_sessions: number | null;
  remaining_sessions: number | null;
  status: string | null;
  starts_at: string | null;
  expires_at: string | null;
  no_expiry: boolean | null;
  package_name: string | null;
  package_value: number | null;
  created_at: string | null;
};

type PurchaseRow = {
  id: string;
  client_id: string;
  plan_name: string | null;
  session_count: number | null;
  price: number | null;
  amount_paid: number | null;
  balance_due: number | null;
  debt_deadline: string | null;
  purchase_type: string | null;
  status: string | null;
  created_at: string | null;
};

type StaffProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
};

type ClientTableRow = {
  id: string;
  clientCode: string;
  purchaseDate: string | null;
  expireDate: string | null;
  noExpiry: boolean;
  name: string;
  email: string;
  mode: ClientMode | null;
  hasPt: boolean;
  hasNc: boolean;
  debtId: string;
  assignedTrainer: string;
  assignedNutritionCoach: string;
  totalSessions: number;
  usedSessions: number;
  remainingSessions: number;
  status: string;
  packageType: string;
  packageValue: number | null;
  amountPaid: number | null;
  balanceDue: number | null;
  purchaseType: string;
  source: string;
  program: string;
  nextWorkout: string;
  lastWorkout: string | null;
};

type SortKey =
  | "clientCode"
  | "purchaseDate"
  | "expireDate"
  | "name"
  | "assignedTrainer"
  | "assignedNutritionCoach"
  | "totalSessions"
  | "usedSessions"
  | "remainingSessions"
  | "status"
  | "packageType"
  | "packageValue"
  | "amountPaid"
  | "balanceDue"
  | "purchaseType"
  | "source"
  | "program"
  | "nextWorkout"
  | "lastWorkout";

type SortDirection = "asc" | "desc";

const CLIENT_SOURCE_LABELS: Record<string, string> = {
  coach: "Coach",
  google: "Google",
  facebook: "Facebook",
  instagram: "Instagram",
  direct_lead_walk_in: "Walk In",
  referral_lead: "Referral",
  other: "Other",
};

const PURCHASE_TYPE_LABELS: Record<string, string> = {
  new: "New",
  renew: "Renew",
  renewal: "Renew",
};

const SORTS: [SortKey, MessageKey][] = [
  ["clientCode", "dir.code"],
  ["name", "dir.client"],
  ["remainingSessions", "dir.remaining"],
  ["expireDate", "dir.expires"],
  ["balanceDue", "dir.debtCol"],
  ["purchaseDate", "dir.bought"],
  ["assignedTrainer", "dir.team"],
  ["lastWorkout", "prog.colLast"],
  ["packageValue", "dir.value"],
  ["source", "dir.source"],
];

/** The questions this page is opened for, one tap each. */
const QUICK = ["all", "debt", "low", "expired", "noPt"] as const;
type Quick = (typeof QUICK)[number];
const LOW = 10;
const isExpired = (row: ClientTableRow) => Boolean(row.expireDate && row.expireDate.slice(0, 10) < businessDate());
const matchesQuick = (row: ClientTableRow, quick: Quick) =>
  quick === "all" ||
  (quick === "debt" && (row.balanceDue || 0) > 0) ||
  (quick === "low" && row.remainingSessions <= LOW) ||
  (quick === "expired" && isExpired(row)) ||
  (quick === "noPt" && !row.hasPt);

const OVERVIEW_FILTERS: OverviewFilter[] = ["all", "active", "standalone", "none", "unlogged", "paused"];

function toNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;

  const numericValue = Number(value);

  if (Number.isNaN(numericValue)) return null;

  return numericValue;
}

function formatDate(value: string | null) {
  if (!value) return "-";

  const date = toCalendarDate(value);

  if (!date) return "-";

  return date.toLocaleDateString("en-CA", {
    timeZone: "America/Toronto",
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  });
}

function formatMoney(value: number | null) {
  if (value === null || Number.isNaN(Number(value))) return "-";

  return `$${Number(value).toLocaleString("en-CA", {
    maximumFractionDigits: 0,
  })}`;
}

function getTime(value: string | null) {
  if (!value) return 0;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return 0;

  return date.getTime();
}

function getLatestByDate<T extends { created_at: string | null }>(rows: T[]) {
  if (rows.length === 0) return null;

  return [...rows].sort(
    (a, b) => getTime(b.created_at) - getTime(a.created_at)
  )[0];
}

function compareString(a: string, b: string) {
  return a.toLowerCase().localeCompare(b.toLowerCase());
}

function compareNumbers(a: number | null, b: number | null) {
  return (a ?? -1) - (b ?? -1);
}

function getClientSourceLabel(
  source: string | null,
  sourceOther: string | null
) {
  if (!source) return "-";

  if (source === "other") {
    return sourceOther ? `Other: ${sourceOther}` : "Other";
  }

  return CLIENT_SOURCE_LABELS[source] || source;
}

function getPurchaseTypeLabel(value: string | null) {
  if (!value) return "-";

  const cleanValue = value.toLowerCase();

  return PURCHASE_TYPE_LABELS[cleanValue] || value;
}

function getStatusLabel(status: string | null, remainingSessions: number) {
  if (status && status !== "-") return status;

  return remainingSessions > 0 ? "active" : "inactive";
}

function getSortValue(row: ClientTableRow, key: SortKey) {
  return row[key];
}

function calculateTotalSessions(
  latestPackage: SessionPackageRow | null,
  latestPurchase: PurchaseRow | null
) {
  return (
    toNumber(latestPackage?.total_sessions) ??
    toNumber(latestPurchase?.session_count) ??
    0
  );
}

function calculateRemainingSessions(
  latestPackage: SessionPackageRow | null,
  totalSessions: number
) {
  const savedRemaining = toNumber(latestPackage?.remaining_sessions);

  if (savedRemaining !== null) {
    return savedRemaining;
  }

  const usedSessions = toNumber(latestPackage?.used_sessions) ?? 0;

  return Math.max(totalSessions - usedSessions, 0);
}

function calculateUsedSessions(
  latestPackage: SessionPackageRow | null,
  totalSessions: number,
  remainingSessions: number
) {
  const savedUsed = toNumber(latestPackage?.used_sessions);

  if (savedUsed !== null) {
    return savedUsed;
  }

  return Math.max(totalSessions - remainingSessions, 0);
}

function calculatePackageValue(
  latestPackage: SessionPackageRow | null,
  latestPurchase: PurchaseRow | null
) {
  return (
    toNumber(latestPackage?.package_value) ?? toNumber(latestPurchase?.price)
  );
}

export default function AdminClientsPage() {
  const router = useRouter();

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [packages, setPackages] = useState<SessionPackageRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [staffProfiles, setStaffProfiles] = useState<StaffProfileRow[]>([]);

  const { t, lang, date } = useI18n();
  const showDate = (value: string | null) => (value ? date(value, { day: "numeric", month: "short", year: "numeric" }) : "-");
  const [holds, setHolds] = useState<Map<string, PackageHold>>(new Map());
  const [quick, setQuick] = useState<Quick>("all");
  const [openRow, setOpenRow] = useState("");
  // null until loaded; the program columns and filter stay hidden before migration 20261230100000.
  const [overview, setOverview] = useState<Map<string, TrainingOverview> | null>(null);
  const [overviewFilter, setOverviewFilter] = useState<OverviewFilter>("all");

  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("clientCode");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const [userRole, setUserRole] = useState<AppRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [checkingMessage, setCheckingMessage] = useState("Checking access...");
  const [deletingClientId, setDeletingClientId] = useState<string | null>(null);

  const showDeleteButton = canDeleteClients(userRole);
  const showAddClientButton = canAddClients(userRole);

  async function fetchClientsPageData() {
    setLoading(true);

    const [clientsResult, packagesResult, purchasesResult, staffResult] =
      await Promise.all([
        supabase
          .from("clients")
          .select(
            "id, client_code, full_name, email, session_mode, status, client_source, client_source_other, assigned_trainer_id, assigned_nutrition_coach_id, created_at"
          )
          .or("status.is.null,status.neq.inactive")
          .order("client_code", { ascending: true }),

        supabase
          .from("session_packages")
          .select(
            "id, client_id, total_sessions, used_sessions, remaining_sessions, status, starts_at, expires_at, no_expiry, package_name, package_value, created_at"
          )
          .order("created_at", { ascending: false }),

        supabase
          .from("client_purchases")
          .select(
            "id, client_id, plan_name, session_count, price, amount_paid, balance_due, debt_deadline, purchase_type, status, created_at"
          )
          .order("created_at", { ascending: false }),

        supabase
          .from("profiles")
          .select("id, full_name, email, role")
          .in("role", ["trainer", "nutrition_coach", "deactivated"])
          .order("full_name", { ascending: true }),
      ]);

    if (clientsResult.error) {
      alert(clientsResult.error.message);
      setLoading(false);
      return;
    }

    if (packagesResult.error) {
      alert(packagesResult.error.message);
      setLoading(false);
      return;
    }

    if (purchasesResult.error) {
      alert(purchasesResult.error.message);
      setLoading(false);
      return;
    }

    if (staffResult.error) {
      alert(staffResult.error.message);
      setLoading(false);
      return;
    }

    const activeClientRows = ((clientsResult.data || []) as ClientRow[]).filter(
      (client) => String(client.status || "").trim().toLowerCase() !== "inactive"
    );

    setClients(activeClientRows);
    // One summary row per client; no set logs are loaded. The table does not wait for it.
    void loadTrainingOverview(activeClientRows.map((client) => client.id)).then(({ data, error }) => {
      if (!error) setOverview(new Map(data.map((row) => [row.client_id, row])));
      else if (!isMissingPrograms(error)) console.error("training_overview error:", error.message);
    });
    setPackages((packagesResult.data || []) as SessionPackageRow[]);
    setPurchases((purchasesResult.data || []) as PurchaseRow[]);
    setStaffProfiles((staffResult.data || []) as StaffProfileRow[]);
    void loadOpenHolds().then(setHolds);
    setLoading(false);
  }

  async function deleteClient(clientId: string, clientName: string) {
    if (!canDeleteClients(userRole)) {
      alert("Only admins can delete clients.");
      return;
    }

    const confirmed = window.confirm(
      `Delete ${clientName}? This will permanently remove the client and related records.`
    );

    if (!confirmed) return;

    const doubleConfirmed = window.confirm(
      "This cannot be undone. Are you sure you want to delete this client?"
    );

    if (!doubleConfirmed) return;

    setDeletingClientId(clientId);

    const deleteSteps = [
      {
        table: "session_history",
        action: supabase
          .from("session_history")
          .delete()
          .eq("client_id", clientId),
      },
      {
        table: "bookings",
        action: supabase.from("bookings").delete().eq("client_id", clientId),
      },
      {
        table: "client_debts",
        action: supabase
          .from("client_debts")
          .delete()
          .eq("client_id", clientId),
      },
      {
        table: "client_purchases",
        action: supabase
          .from("client_purchases")
          .delete()
          .eq("client_id", clientId),
      },
      {
        table: "session_packages",
        action: supabase
          .from("session_packages")
          .delete()
          .eq("client_id", clientId),
      },
    ];

    for (const step of deleteSteps) {
      const { error } = await step.action;

      if (error) {
        alert(`${step.table}: ${error.message}`);
        setDeletingClientId(null);
        return;
      }
    }

    const { error: clientDeleteError } = await supabase
      .from("clients")
      .delete()
      .eq("id", clientId);

    if (clientDeleteError) {
      alert(clientDeleteError.message);
      setDeletingClientId(null);
      return;
    }

    setClients((currentClients) =>
      currentClients.filter((client) => client.id !== clientId)
    );

    setPackages((currentPackages) =>
      currentPackages.filter((packageRow) => packageRow.client_id !== clientId)
    );

    setPurchases((currentPurchases) =>
      currentPurchases.filter((purchase) => purchase.client_id !== clientId)
    );

    setDeletingClientId(null);
    alert("Client deleted.");
  }

  const staffNameMap = useMemo(() => {
    const map = new Map<string, string>();

    staffProfiles.forEach((staff) => {
      map.set(staff.id, staff.full_name || staff.email || "Unnamed Staff");
    });

    return map;
  }, [staffProfiles]);

  const tableRows = useMemo<ClientTableRow[]>(() => {
    return clients
      .filter(
        (client) => String(client.status || "").trim().toLowerCase() !== "inactive"
      )
      .map((client) => {
      const clientPackages = packages.filter(
        (packageRow) => packageRow.client_id === client.id
      );

      const clientPurchases = purchases.filter(
        (purchase) => purchase.client_id === client.id
      );

      const latestPackage = selectCurrentPackage(clientPackages);

      const purchaseWithDebt = clientPurchases.find(
        (purchase) => Number(purchase.balance_due || 0) > 0
      );

      const latestPurchase =
        purchaseWithDebt || getLatestByDate(clientPurchases);

      const totalSessions = calculateTotalSessions(
        latestPackage,
        latestPurchase
      );

      const remainingSessions = calculateRemainingSessions(
        latestPackage,
        totalSessions
      );

      const usedSessions = calculateUsedSessions(
        latestPackage,
        totalSessions,
        remainingSessions
      );

      const packageValue = calculatePackageValue(latestPackage, latestPurchase);

      const amountPaid = clientPurchases.filter(p => !["failed","cancelled"].includes(p.status || "")).reduce((sum,p) => sum + Number(p.amount_paid || 0),0);

      const balanceDue = clientPurchases.filter(p => !["failed","cancelled"].includes(p.status || "")).reduce((sum,p) => sum + Number(p.balance_due || 0),0);

      const status = getStatusLabel(client.status, remainingSessions);
      const training = overview?.get(client.id);
      const current = training?.program;
      const upcoming = current && nextDay(current);

      return {
        id: client.id,
        clientCode: client.client_code || "-",
        purchaseDate:
          latestPurchase?.created_at || latestPackage?.created_at || null,
        expireDate: latestPackage?.expires_at || null,
        noExpiry: Boolean(latestPackage?.no_expiry),
        name: client.full_name || "-",
        email: client.email || "",
        mode: client.session_mode,
        hasPt: Boolean(client.assigned_trainer_id),
        hasNc: Boolean(client.assigned_nutrition_coach_id),
        debtId: purchaseWithDebt?.id || "",
        assignedTrainer: client.assigned_trainer_id
          ? staffNameMap.get(client.assigned_trainer_id) || "Unknown PT"
          : "Not assigned",
        assignedNutritionCoach: client.assigned_nutrition_coach_id
          ? staffNameMap.get(client.assigned_nutrition_coach_id) || "Unknown NC"
          : "Not assigned",
        totalSessions,
        usedSessions,
        remainingSessions,
        status,
        packageType:
          latestPackage?.package_name || latestPurchase?.plan_name || "-",
        packageValue,
        amountPaid,
        balanceDue,
        purchaseType: getPurchaseTypeLabel(
          latestPurchase?.purchase_type || null
        ),
        source: getClientSourceLabel(
          client.client_source,
          client.client_source_other
        ),
        program: current
          ? `${current.status === "paused" ? `${t("prog.status.paused")} · ` : ""}${current.done}/${current.total} · ${t("prog.cycle", { count: current.cycle })} · ${inLanguage(lang, current.title, current.title_en)}`
          : training?.standalone
            ? t("prog.standaloneShort", { count: training.standalone })
            : "-",
        nextWorkout: upcoming ? inLanguage(lang, upcoming.title, upcoming.title_en) : "-",
        lastWorkout: training?.last_at || null,
      };
    });
  }, [clients, packages, purchases, staffNameMap, overview, t, lang]);

  const filteredAndSortedRows = useMemo(() => {
    const searchText = plainText(search.trim());

    const filteredRows = tableRows.filter((row) => {
      if (!matchesOverview(overview?.get(row.id), overviewFilter)) return false;
      if (!matchesQuick(row, quick)) return false;
      if (!searchText) return true;

      const text = [
        row.clientCode,
        formatDate(row.purchaseDate),
        formatDate(row.expireDate),
        row.name,
        row.email,
        row.assignedTrainer,
        row.assignedNutritionCoach,
        String(row.totalSessions),
        String(row.usedSessions),
        String(row.remainingSessions),
        row.status,
        row.packageType,
        formatMoney(row.packageValue),
        formatMoney(row.amountPaid),
        formatMoney(row.balanceDue),
        row.purchaseType,
        row.source,
        row.program,
        row.nextWorkout,
      ].join(" ");
      return plainText(text).includes(searchText);
    });

    return [...filteredRows].sort((a, b) => {
      const aValue = getSortValue(a, sortKey);
      const bValue = getSortValue(b, sortKey);

      let result = 0;

      if (sortKey === "purchaseDate" || sortKey === "expireDate" || sortKey === "lastWorkout") {
        result =
          getTime(aValue as string | null) - getTime(bValue as string | null);
      } else if (
        sortKey === "totalSessions" ||
        sortKey === "usedSessions" ||
        sortKey === "remainingSessions" ||
        sortKey === "packageValue" ||
        sortKey === "amountPaid" ||
        sortKey === "balanceDue"
      ) {
        result = compareNumbers(
          aValue as number | null,
          bValue as number | null
        );
      } else {
        result = compareString(String(aValue || ""), String(bValue || ""));
      }

      return sortDirection === "asc" ? result : -result;
    });
  }, [tableRows, search, sortKey, sortDirection, overview, overviewFilter, quick]);

  const totalRemainingSessions = tableRows.reduce(
    (sum, row) => sum + row.remainingSessions,
    0
  );

  const totalBalanceDue = tableRows.reduce(
    (sum, row) => sum + (row.balanceDue || 0),
    0
  );

  useEffect(() => {
    async function protectClientsPage() {
      const { user, role } = await getCurrentUserRole();

      if (!user) {
        setCheckingMessage("Redirecting to login...");
        router.push("/login");
        return;
      }

      if (!isAdminOrManager(role)) {
        if (role === "trainer" || role === "nutrition_coach") {
          router.push("/trainer/clients");
          return;
        }

        if (role === "client") {
          router.push("/client");
          return;
        }

        await supabase.auth.signOut();
        router.push("/login");
        return;
      }

      setUserRole(normalizeRole(role));
      setCheckingRole(false);
      await fetchClientsPageData();
    }

    protectClientsPage();
  }, [router]);

  if (checkingRole) {
    return (
      <main className="min-h-screen bg-black p-6 text-white">
        <div className="min-h-screen rounded-3xl bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
          <p className="text-sm font-semibold text-yellow-400">
            {checkingMessage}
          </p>
        </div>
      </main>
    );
  }

  const field = "min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
  const topLink = "flex min-h-11 items-center justify-center rounded-xl border border-white/20 px-4 text-sm font-semibold text-zinc-100 hover:border-yellow-400";
  const grid = "lg:grid-cols-[minmax(0,2.2fr)_minmax(0,1.3fr)_minmax(0,1.9fr)_minmax(0,1.6fr)_minmax(0,1fr)_5.5rem]";

  return (
    <main className="min-h-screen bg-[#0a0a0a] px-4 pb-28 pt-5 text-white md:px-8">
      <div className="mx-auto max-w-[96rem]">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <FXABrandLogo className="mb-3 h-6" />
            <h1 className="text-2xl font-bold md:text-3xl">{t("dir.title")}</h1>
            <p className="mt-1 text-base text-zinc-300">{t("dir.summary", { sessions: totalRemainingSessions, debt: formatMoney(totalBalanceDue) })}</p>
          </div>
          <nav className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            {showAddClientButton ? <Link href="/admin/clients/new" className="flex min-h-11 items-center justify-center rounded-xl bg-yellow-400 px-5 text-sm font-bold text-black hover:bg-yellow-300">{t("dir.add")}</Link> : null}
            <Link href="/admin/clients/inactive" className={topLink}>{t("dir.inactive")}</Link>
            <Link href="/trainer/clients" className={topLink}>{t("dir.staffView")}</Link>
            <Link href="/admin" className={topLink}>{t("dir.back")}</Link>
          </nav>
        </header>

        <section className="mt-5 space-y-3">
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} aria-label={t("dir.search")} placeholder={t("dir.search")} className={`${field} placeholder:text-zinc-400`} />
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
            {QUICK.map((key) => (
              <button key={key} type="button" aria-pressed={quick === key} onClick={() => setQuick(key)} className={`flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-4 text-sm font-semibold ${quick === key ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20 text-zinc-100"}`}>
                {t(`dir.${key}` as MessageKey)}<span className="tabular-nums opacity-80">{tableRows.filter((row) => matchesQuick(row, key)).length}</span>
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-3 lg:max-w-3xl">
            <label className="text-sm text-zinc-300">{t("dir.sort")}
              <span className="mt-1 flex gap-2">
                <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)} className={field}>
                  {SORTS.filter(([key]) => overview || key !== "lastWorkout").map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}
                </select>
                <button type="button" onClick={() => setSortDirection((current) => (current === "asc" ? "desc" : "asc"))} aria-label={t(sortDirection === "asc" ? "dir.asc" : "dir.desc")} title={t(sortDirection === "asc" ? "dir.asc" : "dir.desc")} className="min-h-12 w-12 shrink-0 rounded-xl border border-white/20 text-lg font-bold">{sortDirection === "asc" ? "↑" : "↓"}</button>
              </span>
            </label>
            {overview ? (
              <label className="text-sm text-zinc-300">{t("prog.filter")}
                <select value={overviewFilter} onChange={(event) => setOverviewFilter(event.target.value as OverviewFilter)} className={`${field} mt-1`}>
                  {OVERVIEW_FILTERS.map((filter) => <option key={filter} value={filter}>{t(`prog.filter.${filter}` as MessageKey)}</option>)}
                </select>
              </label>
            ) : null}
          </div>
        </section>

        {loading ? (
          <p className="mt-8 text-base text-zinc-300">{t("common.loading")}</p>
        ) : (
          <section aria-label={t("dir.title")} className="mt-6">
            <p role="status" className="mb-2 text-sm text-zinc-300">{t("dir.showing", { shown: filteredAndSortedRows.length, total: tableRows.length })}</p>
            {filteredAndSortedRows.length === 0 ? <p className="rounded-2xl border border-white/15 p-8 text-center text-base text-zinc-300">{t("dir.none")}</p> : (
              <div className="lg:overflow-hidden lg:rounded-2xl lg:border lg:border-white/15 lg:bg-[#121212]">
                <div aria-hidden="true" className={`hidden gap-5 border-b border-white/15 bg-[#1b1b1b] px-5 py-3 text-sm font-semibold text-zinc-300 lg:grid ${grid}`}>
                  <span>{t("dir.client")}</span><span>{t("dir.team")}</span><span>{t("dir.package")}</span><span>{t("dir.training")}</span><span>{t("dir.debtCol")}</span><span />
                </div>
                <ul className="space-y-3 lg:space-y-0 lg:divide-y lg:divide-white/10">
                  {filteredAndSortedRows.map((row) => {
                    const more = openRow === row.id;
                    const left = row.totalSessions > 0 ? Math.min(100, Math.max(0, (row.remainingSessions / row.totalSessions) * 100)) : 0;
                    const low = row.remainingSessions <= LOW;
                    const late = isExpired(row);
                    const owes = (row.balanceDue || 0) > 0;
                    return (
                      <li key={row.id} className="rounded-2xl border border-white/15 bg-[#121212] p-4 lg:rounded-none lg:border-0 lg:bg-transparent lg:px-5 lg:py-3 lg:hover:bg-white/[0.04]">
                        <div className={`grid gap-x-5 gap-y-3 lg:items-center ${grid}`}>
                          <Link href={`/admin/clients/${row.id}`} className="flex min-w-0 items-center gap-3 hover:text-yellow-300">
                            <ClientAvatar id={row.id} name={row.name} className="h-11 w-11 text-sm" />
                            <span className="min-w-0">
                              <span className="block truncate text-base font-bold">{row.name}</span>
                              {row.email ? <span className="block truncate text-sm text-zinc-300">{row.email}</span> : null}
                              <span className="block text-sm text-zinc-400">{row.clientCode}</span>
                            </span>
                          </Link>
                          <div className="flex flex-wrap gap-x-4 text-sm lg:block">
                            <p className={`truncate ${row.hasPt ? "text-zinc-100" : "text-amber-300"}`}>{row.hasPt ? `PT ${row.assignedTrainer}` : t("dir.none.pt")}</p>
                            <p className={`truncate ${row.hasNc ? "text-zinc-100" : "text-zinc-400"}`}>{row.hasNc ? `NC ${row.assignedNutritionCoach}` : t("dir.none.nc")}</p>
                          </div>
                          <div className="min-w-0 text-sm">
                            <p className={`text-base font-semibold tabular-nums ${row.remainingSessions <= 0 ? "text-rose-300" : low ? "text-amber-300" : "text-white"}`}>{t("dir.left", { left: row.remainingSessions, total: row.totalSessions })}</p>
                            <div className="my-1.5 h-1.5 max-w-56 overflow-hidden rounded-full bg-white/15"><div className={`h-full ${low ? "bg-amber-400" : "bg-emerald-400"}`} style={{ width: `${left}%` }} /></div>
                            {holds.has(row.id) ? <p className="font-semibold text-sky-200">{t("hold.badge", { date: showDate(holds.get(row.id)!.starts_on) })}</p> : row.expireDate ? <p className={late ? "font-semibold text-rose-300" : "text-zinc-300"}>{t(late ? "dir.expiredOn" : "dir.until", { date: showDate(row.expireDate) })}</p> : row.noExpiry ? <p className="text-zinc-300">{t("term.none")}</p> : null}
                          </div>
                          {overview ? (
                            <div className="min-w-0 text-sm">
                              <p className={`truncate ${row.program === "-" ? "text-zinc-400" : "text-zinc-100"}`} title={row.program === "-" ? undefined : row.program}>{row.program === "-" ? t("dir.noProgram") : row.program}</p>
                              {row.nextWorkout !== "-" ? <p className="truncate text-zinc-300" title={row.nextWorkout}>{t("dir.next", { name: row.nextWorkout })}</p> : null}
                              {row.lastWorkout ? <p className="truncate text-zinc-400">{t("dir.last", { date: showDate(row.lastWorkout) })}</p> : null}
                            </div>
                          ) : <span className="hidden lg:block" />}
                          <p className={owes ? "text-base font-bold tabular-nums text-rose-300" : "text-sm text-zinc-400"}>{owes ? <>{formatMoney(row.balanceDue)}<span className="ml-2 text-sm font-normal lg:hidden">{t("dir.debtCol")}</span></> : t("dir.noDebt")}</p>
                          <button type="button" aria-expanded={more} onClick={() => setOpenRow(more ? "" : row.id)} className="min-h-11 text-left text-sm font-semibold text-yellow-300 lg:text-right">{t(more ? "dir.less" : "dir.more")}</button>
                        </div>
                        {more ? (
                          <div className="mt-3 border-t border-white/10 pt-3">
                            <dl className="grid grid-cols-2 gap-x-5 gap-y-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
                              {([
                                ["dir.package", row.packageType],
                                ["dir.kind", row.purchaseType],
                                ["dir.bought", showDate(row.purchaseDate)],
                                ["dir.value", formatMoney(row.packageValue)],
                                ["dir.paid", formatMoney(row.amountPaid)],
                                ["dir.source", row.source],
                                ["dir.mode", row.mode ? t(`mode.${row.mode}`) : "-"],
                                ["dir.status", row.status],
                              ] as [MessageKey, string][]).map(([label, value]) => <div key={label} className="min-w-0"><dt className="text-zinc-400">{t(label)}</dt><dd className="mt-0.5 break-words text-zinc-100">{value}</dd></div>)}
                            </dl>
                            <div className="mt-3 flex flex-wrap gap-x-6">
                              {owes ? <Link href={`/admin/revenue?tab=payables&debt=${row.debtId}`} className="flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("dir.collect")}</Link> : null}
                              {showDeleteButton ? <button type="button" onClick={() => deleteClient(row.id, row.name)} disabled={deletingClientId === row.id} className="min-h-11 text-sm font-semibold text-rose-300 disabled:opacity-60">{deletingClientId === row.id ? "…" : t("dir.delete")}</button> : null}
                            </div>
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
