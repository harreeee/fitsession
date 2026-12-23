"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import TrainerNav from "../../../components/TrainerNav";
import { currentPackage } from "../../../lib/businessTime";
import {
  NEEDS_ATTENTION,
  PACKAGE_STATE_LABEL,
  packageState,
  type PackageState,
} from "../../../lib/packageStatus";

type ClientRow = {
  id: string;
  client_code: string | null;
  full_name: string;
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
  package_name: string | null;
  created_at: string | null;
};

type PurchaseRow = {
  id: string;
  client_id: string;
  plan_name: string | null;
  session_count: number | null;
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
  clientId: string;
  clientCode: string;
  name: string;
  assignedTrainer: string;
  assignedNutritionCoach: string;
  purchaseDate: string | null;
  startDate: string | null;
  expireDate: string | null;
  totalSessions: number;
  usedSessions: number;
  remainingSessions: number;
  packageName: string;
  purchaseType: string;
  status: string;
  source: string;
  reserved: number;
  unreserved: number;
  lastSession: string | null;
  nextBooking: string | null;
  state: PackageState;
};

type SortKey =
  | "clientCode"
  | "name"
  | "assignedTrainer"
  | "assignedNutritionCoach"
  | "purchaseDate"
  | "startDate"
  | "expireDate"
  | "totalSessions"
  | "usedSessions"
  | "remainingSessions"
  | "packageName"
  | "purchaseType"
  | "status"
  | "source";

type SortDirection = "asc" | "desc";

type Column = {
  key: SortKey;
  label: string;
  width: string;
  align?: "left" | "right" | "center";
};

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

const columns: Column[] = [
  { key: "clientCode", label: "Code", width: "w-[90px]" },
  { key: "name", label: "Client", width: "w-[230px]" },
  { key: "assignedTrainer", label: "PT", width: "w-[170px]" },
  { key: "assignedNutritionCoach", label: "NC", width: "w-[170px]" },
  { key: "purchaseDate", label: "Purchase", width: "w-[115px]" },
  { key: "startDate", label: "Start", width: "w-[115px]" },
  { key: "expireDate", label: "Expire", width: "w-[115px]" },
  { key: "totalSessions", label: "Total", width: "w-[85px]", align: "right" },
  { key: "usedSessions", label: "Used", width: "w-[85px]", align: "right" },
  { key: "remainingSessions", label: "Left", width: "w-[85px]", align: "right" },
  { key: "packageName", label: "Package", width: "w-[240px]" },
  { key: "purchaseType", label: "Type", width: "w-[100px]" },
  { key: "status", label: "Status", width: "w-[120px]" },
  { key: "source", label: "Source", width: "w-[150px]" },
];

function toNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;

  const numericValue = Number(value);

  if (Number.isNaN(numericValue)) return null;

  return numericValue;
}

function formatDate(value: string | null) {
  if (!value) return "-";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "-";

  return date.toLocaleDateString("en-CA", {
    timeZone: "America/Toronto",
    year: "2-digit",
    month: "2-digit",
    day: "2-digit",
  });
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

function getStatusClass(status: string) {
  const cleanStatus = status.toLowerCase();

  if (
    cleanStatus === "active" ||
    cleanStatus === "dang tap" ||
    cleanStatus === "đang tập"
  ) {
    return "border-green-400/40 bg-green-400/10 text-green-300";
  }

  if (
    cleanStatus === "inactive" ||
    cleanStatus === "expired" ||
    cleanStatus === "het han" ||
    cleanStatus === "hết hạn"
  ) {
    return "border-red-400/40 bg-red-400/10 text-red-300";
  }

  return "border-gray-400/40 bg-gray-400/10 text-gray-300";
}

function getRemainingTextClass(value: number) {
  if (value <= 0) return "text-red-300";
  if (value <= 10) return "text-orange-300";
  return "text-yellow-300";
}

function getSortValue(row: ClientTableRow, key: SortKey) {
  return row[key];
}

function renderCell(row: ClientTableRow, key: SortKey) {
  if (key === "purchaseDate") return formatDate(row.purchaseDate);
  if (key === "startDate") return formatDate(row.startDate);
  if (key === "expireDate") return formatDate(row.expireDate);

  return String(row[key] ?? "-");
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

  if (savedRemaining !== null) return savedRemaining;

  const usedSessions = toNumber(latestPackage?.used_sessions) ?? 0;

  return Math.max(totalSessions - usedSessions, 0);
}

function calculateUsedSessions(
  latestPackage: SessionPackageRow | null,
  totalSessions: number,
  remainingSessions: number
) {
  const savedUsed = toNumber(latestPackage?.used_sessions);

  if (savedUsed !== null) return savedUsed;

  return Math.max(totalSessions - remainingSessions, 0);
}

function TrainerClientsPageContent() {
  const router = useRouter();

  const [clients, setClients] = useState<ClientRow[]>([]);
  const [packages, setPackages] = useState<SessionPackageRow[]>([]);
  const [purchases, setPurchases] = useState<PurchaseRow[]>([]);
  const [staffProfiles, setStaffProfiles] = useState<StaffProfileRow[]>([]);
  const [lastSessions, setLastSessions] = useState<Map<string, string>>(new Map());
  const [bookings, setBookings] = useState<
    { client_id: string; package_id: string | null; starts_at: string }[]
  >([]);
  const [filter, setFilter] = useState<
    "attention" | "all" | "expiring" | "low" | "quiet"
  >("attention");

  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("remainingSessions");
  const [sortDirection, setSortDirection] = useState<SortDirection>("asc");

  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [checkingMessage, setCheckingMessage] = useState("Checking access...");
  const [userRole, setUserRole] = useState("");

  async function fetchClientsPageData() {
    setLoading(true);

    const [clientsResult, packagesResult, purchasesResult, staffResult, historyResult, bookingResult] =
      await Promise.all([
        supabase
          .from("clients")
          .select(
            "id, client_code, full_name, status, client_source, client_source_other, assigned_trainer_id, assigned_nutrition_coach_id, created_at"
          )
          .order("created_at", { ascending: false }),

        supabase
          .from("session_packages")
          .select(
            "id, client_id, total_sessions, used_sessions, remaining_sessions, status, starts_at, expires_at, package_name, created_at"
          )
          .order("created_at", { ascending: false }),

        supabase
          .from("client_purchases")
          .select(
            "id, client_id, plan_name, session_count, purchase_type, status, created_at"
          )
          .order("created_at", { ascending: false }),

        supabase
          .from("profiles")
          .select("id, full_name, email, role")
          .in("role", ["trainer", "nutrition_coach"])
          .order("full_name", { ascending: true }),

        supabase
          .from("session_history")
          .select("client_id, created_at")
          .eq("status", "success")
          .order("created_at", { ascending: false })
          .limit(5000),

        supabase
          .from("bookings")
          .select("client_id, package_id, starts_at")
          .eq("status", "booked")
          .gt("starts_at", new Date().toISOString()),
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

    const lastMap = new Map<string, string>();
    for (const row of (historyResult.data || []) as { client_id: string | null; created_at: string | null }[]) {
      if (row.client_id && row.created_at && !lastMap.has(row.client_id)) {
        lastMap.set(row.client_id, row.created_at);
      }
    }
    setLastSessions(lastMap);
    setBookings(
      (bookingResult.error ? [] : bookingResult.data || []) as {
        client_id: string;
        package_id: string | null;
        starts_at: string;
      }[],
    );

    setClients((clientsResult.data || []) as ClientRow[]);
    setPackages((packagesResult.data || []) as SessionPackageRow[]);
    setPurchases((purchasesResult.data || []) as PurchaseRow[]);
    setStaffProfiles((staffResult.data || []) as StaffProfileRow[]);
    setLoading(false);
  }

  function handleSort(nextKey: SortKey) {
    if (sortKey === nextKey) {
      setSortDirection((current) => (current === "asc" ? "desc" : "asc"));
      return;
    }

    setSortKey(nextKey);
    setSortDirection("asc");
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
      .filter((client) => Boolean(client.id))
      .map((client) => {
        const clientPackages = packages.filter(
          (packageRow) => packageRow.client_id === client.id
        );

        const clientPurchases = purchases.filter(
          (purchase) => purchase.client_id === client.id
        );

        const latestPackage = currentPackage(clientPackages);

        const paidPurchases = clientPurchases.filter(
          (purchase) =>
            purchase.status === "paid" || purchase.status === "confirmed"
        );

        const latestPurchase =
          getLatestByDate(paidPurchases) || getLatestByDate(clientPurchases);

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

        const clientBookings = bookings
          .filter((b) => b.client_id === client.id)
          .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
        const reserved = latestPackage
          ? clientBookings.filter((b) => b.package_id === latestPackage.id).length
          : 0;
        const unreserved = Math.max(remainingSessions - reserved, 0);
        const lastSession = lastSessions.get(client.id) || null;

        return {
          clientId: client.id,
          clientCode: client.client_code || "-",
          name: client.full_name || "-",
          assignedTrainer: client.assigned_trainer_id
            ? staffNameMap.get(client.assigned_trainer_id) || "Unknown PT"
            : "Not assigned",
          assignedNutritionCoach: client.assigned_nutrition_coach_id
            ? staffNameMap.get(client.assigned_nutrition_coach_id) ||
              "Unknown NC"
            : "Not assigned",
          purchaseDate:
            latestPurchase?.created_at || latestPackage?.created_at || null,
          startDate: latestPackage?.starts_at || latestPackage?.created_at || null,
          expireDate: latestPackage?.expires_at || null,
          totalSessions,
          usedSessions,
          remainingSessions,
          packageName:
            latestPackage?.package_name || latestPurchase?.plan_name || "-",
          purchaseType: getPurchaseTypeLabel(
            latestPurchase?.purchase_type || null
          ),
          status: getStatusLabel(client.status, remainingSessions),
          source: getClientSourceLabel(
            client.client_source,
            client.client_source_other
          ),
          reserved,
          unreserved,
          lastSession,
          nextBooking: clientBookings[0]?.starts_at ?? null,
          state: packageState({
            clientStatus: client.status,
            remaining: remainingSessions,
            unreserved,
            expiresAt: latestPackage?.expires_at,
            lastSessionAt: lastSession,
          }),
        };
      });
  }, [clients, packages, purchases, staffNameMap, bookings, lastSessions]);

  const filteredAndSortedRows = useMemo(() => {
    const searchText = search.trim().toLowerCase();

    const filteredRows = tableRows.filter((row) => {
      if (filter === "attention" && !NEEDS_ATTENTION.includes(row.state)) return false;
      if (filter === "expiring" && row.state !== "expiring" && row.state !== "expired") return false;
      if (filter === "low" && row.state !== "low" && row.state !== "empty") return false;
      if (filter === "quiet" && row.state !== "quiet") return false;
      if (!searchText) return true;

      return [
        row.clientCode,
        row.name,
        row.assignedTrainer,
        row.assignedNutritionCoach,
        row.status,
        row.packageName,
        row.purchaseType,
        row.source,
        formatDate(row.purchaseDate),
        formatDate(row.startDate),
        formatDate(row.expireDate),
        String(row.totalSessions),
        String(row.usedSessions),
        String(row.remainingSessions),
      ]
        .join(" ")
        .toLowerCase()
        .includes(searchText);
    });

    return [...filteredRows].sort((a, b) => {
      const aValue = getSortValue(a, sortKey);
      const bValue = getSortValue(b, sortKey);

      let result = 0;

      if (
        sortKey === "purchaseDate" ||
        sortKey === "startDate" ||
        sortKey === "expireDate"
      ) {
        result =
          getTime(aValue as string | null) - getTime(bValue as string | null);
      } else if (
        sortKey === "totalSessions" ||
        sortKey === "usedSessions" ||
        sortKey === "remainingSessions"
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
  }, [tableRows, search, sortKey, sortDirection, filter]);

  const counts = {
    attention: tableRows.filter((r) => NEEDS_ATTENTION.includes(r.state)).length,
    all: tableRows.length,
    expiring: tableRows.filter((r) => r.state === "expiring" || r.state === "expired").length,
    low: tableRows.filter((r) => r.state === "low" || r.state === "empty").length,
    quiet: tableRows.filter((r) => r.state === "quiet").length,
  };

  const activeClients = tableRows.filter(
    (row) => row.status.toLowerCase() === "active"
  ).length;

  const totalRemainingSessions = tableRows.reduce(
    (sum, row) => sum + row.remainingSessions,
    0
  );

  const lowSessionClients = tableRows.filter(
    (row) => row.remainingSessions > 0 && row.remainingSessions <= 10
  ).length;

  useEffect(() => {
    async function protectClientsPage() {
      const { user, role } = await getCurrentUserRole();

      if (!user) {
        setCheckingMessage("Redirecting to login...");
        router.push("/login");
        return;
      }

      if (role === "client") {
        setCheckingMessage("Redirecting to client portal...");
        router.push("/client");
        return;
      }

      if (
        role !== "trainer" &&
        role !== "nutrition_coach" &&
        role !== "admin" &&
        role !== "manager"
      ) {
        router.push("/login");
        return;
      }

      setUserRole(role || "");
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

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="min-h-screen rounded-3xl bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.16),_transparent_30%),linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4">
        <div className="mx-auto max-w-[108rem]">
          {userRole === "trainer" || userRole === "nutrition_coach" ? <TrainerNav active="Clients" /> : null}
          <header className="mb-4 rounded-3xl border border-yellow-500/25 bg-black/50 p-5 shadow-2xl">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
              <div>
                <p className="mb-1 text-xs font-semibold uppercase tracking-[0.28em] text-yellow-400">
                  FXA FITNESS
                </p>

                <h1 className="text-3xl font-semibold md:text-5xl">
                  My Clients
                </h1>

                <p className="mt-2 text-sm font-normal text-gray-400">
                  Staff view only. Package value, payment, paid amount, and debt
                  are hidden.
                </p>
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <Link
                  href={
                    userRole === "admin" || userRole === "manager"
                      ? "/admin"
                      : "/trainer/scan"
                  }
                  className="rounded-xl border border-yellow-400 px-4 py-2 text-center text-xs font-semibold uppercase text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
                >
                  {userRole === "admin" || userRole === "manager"
                    ? "Back to Admin"
                    : "Back to Scanner"}
                </Link>

                {userRole === "admin" || userRole === "manager" ? (
                  <Link
                    href="/admin/clients"
                    className="rounded-xl bg-yellow-400 px-4 py-2 text-center text-xs font-semibold uppercase text-black transition hover:bg-yellow-300"
                  >
                    Admin Client Tools
                  </Link>
                ) : null}
              </div>
            </div>
          </header>

          <section className="mb-4 flex flex-col gap-3 rounded-2xl border border-white/10 bg-white/[0.06] p-4">
            <div className="flex flex-wrap gap-2">
              {(
                [
                  ["attention", "Needs attention"],
                  ["all", "All"],
                  ["expiring", "Expiring"],
                  ["low", "Low sessions"],
                  ["quiet", "No recent session"],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilter(key)}
                  className={`rounded-full border px-3 py-2 text-xs font-semibold ${
                    filter === key
                      ? "border-yellow-400 bg-yellow-400/20 text-yellow-200"
                      : "border-white/10 text-gray-400 hover:border-yellow-400/40"
                  }`}
                >
                  {label} ({counts[key]})
                </button>
              ))}
            </div>
            <div className="grid gap-3 md:grid-cols-[1fr_220px]">
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                aria-label="Search clients"
                placeholder="Search name or code..."
                className="w-full rounded-xl border border-white/15 bg-black/70 px-4 py-3 text-sm text-white outline-none placeholder:text-gray-400 focus:border-yellow-400"
              />
              <select
                value={sortKey}
                aria-label="Sort clients"
                onChange={(event) => {
                  setSortKey(event.target.value as SortKey);
                  setSortDirection("asc");
                }}
                className="w-full rounded-xl border border-white/15 bg-white px-3 py-3 text-sm text-black outline-none focus:border-yellow-400"
              >
                <option value="remainingSessions">Fewest sessions first</option>
                <option value="expireDate">Expiring soonest</option>
                <option value="name">Name</option>
              </select>
            </div>
          </section>

          {loading ? (
            <section className="rounded-2xl border border-white/10 bg-white/[0.06] p-8 text-center">
              <p className="text-sm text-yellow-400">Loading clients...</p>
            </section>
          ) : filteredAndSortedRows.length === 0 ? (
            <section className="rounded-2xl border border-white/10 bg-white/[0.06] p-8 text-center">
              <p className="text-sm text-yellow-400">No clients in this view.</p>
            </section>
          ) : (
            <section className="rounded-2xl border border-yellow-500/30 bg-black/65 p-3 md:p-4">
              <div className="hidden grid-cols-[2.2fr_1.4fr_.8fr_1fr_1fr_1fr_1fr] gap-3 px-4 pb-2 text-[11px] font-semibold uppercase tracking-widest text-gray-400 md:grid">
                <span>Client</span>
                <span>Package</span>
                <span>Unreserved</span>
                <span>Expires</span>
                <span>Last session</span>
                <span>Next booking</span>
                <span>Status</span>
              </div>
              <div className="flex flex-col gap-2">
                {filteredAndSortedRows.map((row) => {
                  const pct =
                    row.totalSessions > 0
                      ? Math.min(100, Math.round((row.usedSessions / row.totalSessions) * 100))
                      : 0;
                  const urgent = row.state === "expired" || row.state === "empty";
                  return (
                    <Link
                      key={row.clientId}
                      href={`/trainer/clients/${row.clientId}`}
                      className="grid items-center gap-3 rounded-2xl border border-white/10 bg-[#0b0b0b] p-4 transition hover:border-yellow-400/40 md:grid-cols-[2.2fr_1.4fr_.8fr_1fr_1fr_1fr_1fr]"
                    >
                      <div>
                        <p className="text-sm font-semibold text-white">{row.name}</p>
                        <p className="text-xs text-gray-400">{row.clientCode}</p>
                      </div>
                      <div>
                        <div className="h-2 w-full max-w-[140px] overflow-hidden rounded-full bg-white/10">
                          <div className="h-full bg-yellow-400" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="mt-1 text-xs text-gray-400">
                          {row.usedSessions}/{row.totalSessions} used
                          {row.reserved > 0 ? ` · ${row.reserved} booked` : ""}
                        </p>
                      </div>
                      <p
                        className={`text-2xl font-semibold ${
                          urgent ? "text-red-300" : row.unreserved <= 3 ? "text-orange-300" : "text-yellow-300"
                        }`}
                      >
                        {row.unreserved}
                      </p>
                      <p className="text-sm text-gray-200">
                        <span className="text-xs text-gray-400 md:hidden">Expires </span>
                        {formatDate(row.expireDate)}
                      </p>
                      <p className="text-sm text-gray-200">
                        <span className="text-xs text-gray-400 md:hidden">Last </span>
                        {formatDate(row.lastSession)}
                      </p>
                      <p className="text-sm text-gray-200">
                        <span className="text-xs text-gray-400 md:hidden">Next </span>
                        {row.nextBooking ? formatDate(row.nextBooking) : "None"}
                      </p>
                      <div>
                        <span
                          className={`inline-block rounded-full border px-3 py-1 text-[11px] font-semibold uppercase ${
                            row.state === "expired" || row.state === "empty"
                              ? "border-red-400/40 bg-red-400/10 text-red-300"
                              : row.state === "low" || row.state === "expiring" || row.state === "quiet"
                                ? "border-orange-400/40 bg-orange-400/10 text-orange-300"
                                : row.state === "inactive"
                                  ? "border-gray-400/40 bg-gray-400/10 text-gray-300"
                                  : "border-green-400/40 bg-green-400/10 text-green-300"
                          }`}
                        >
                          {PACKAGE_STATE_LABEL[row.state]}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}

export default function TrainerClientsPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-black p-6 text-white">
          <div className="min-h-screen rounded-3xl bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
            <p className="text-sm font-semibold text-yellow-400">
              Loading client directory...
            </p>
          </div>
        </main>
      }
    >
      <TrainerClientsPageContent />
    </Suspense>
  );
}