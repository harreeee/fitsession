"use client";
import { useClientEmails } from "@/lib/clientCards";
import { SessionTypeBadge } from "@/components/checkin/SessionMode";
import FXABrandLogo from "@/components/FXABrandLogo";
import { sessionText } from "@/lib/dataIntegrity";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "../../lib/supabaseClient";
import { fetchClientNames, fetchStaffDirectory } from "@/lib/staffNames";
import { getCurrentUserRole } from "../../lib/checkUserRole";
import { addDays, businessDate, businessRangeIso, formatBusinessDateTime } from "../../lib/businessTime";
import { fetchAllPages } from "../../lib/paginate";

type HistoryLog = {
  id: string;
  client_id: string | null;
  trainer_id: string | null;
  package_id: string | null;
  session_type?: string | null;
  session_mode?: string | null;
  status: string | null;
  message: string | null;
  trainer_note: string | null;
  session_topic?: string | null;
  session_content?: string | null;
  photo_path: string | null;
  remaining_after: number | null;
  created_at: string;
};

type ClientRow = {
  id: string;
  profile_id: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
};

type TrainerRow = {
  id: string;
  full_name: string | null;
  role: string | null;
};

type DateFilter = {
  startDate: string;
  endDate: string;
};

function formatDateTime(value: string | null) {
  return formatBusinessDateTime(value);
}

// All "today / week / month" boundaries are Toronto calendar days, independent of the device timezone.
function getStartOfToday() {
  return businessDate();
}

function getStartOfWeek() {
  const today = businessDate();
  const weekday = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, -(weekday === 0 ? 6 : weekday - 1));
}

function getStartOfMonth() {
  return `${businessDate().slice(0, 8)}01`;
}

function getStatusClass(status: string | null) {
  const cleanStatus = (status || "").toLowerCase();

  if (cleanStatus === "success" || cleanStatus === "completed") {
    return "border-green-400/40 bg-green-400/10 text-green-300";
  }

  if (cleanStatus === "no_show" || cleanStatus === "no-show") {
    return "border-orange-400/40 bg-orange-400/10 text-orange-300";
  }

  if (cleanStatus === "cancelled" || cleanStatus === "canceled") {
    return "border-red-400/40 bg-red-400/10 text-red-300";
  }

  return "border-yellow-400/40 bg-yellow-400/10 text-yellow-300";
}

function getRoleLabel(role: string | null) {
  if (role === "admin") return "Admin";
  if (role === "manager") return "Manager";
  if (role === "trainer") return "Trainer";
  if (role === "nutrition_coach") return "Nutrition Coach";
  if (role === "marketing_manager") return "Marketing";
  if (role === "client") return "Client";

  return "Staff";
}

export default function HistoryPage() {
  const router = useRouter();

  const [logs, setLogs] = useState<HistoryLog[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [trainers, setTrainers] = useState<TrainerRow[]>([]);
  const [photoUrls, setPhotoUrls] = useState<Map<string, string>>(new Map());

  const [search, setSearch] = useState("");
  const [startDate, setStartDate] = useState(getStartOfMonth());
  const [endDate, setEndDate] = useState(getStartOfToday());

  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [activeFilterLabel, setActiveFilterLabel] = useState("This Month");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const clientMap = useMemo(() => {
    const map = new Map<string, ClientRow>();

    clients.forEach((client) => {
      map.set(client.id, client);

      if (client.profile_id) {
        map.set(client.profile_id, client);
      }
    });

    return map;
  }, [clients]);

  const trainerMap = useMemo(() => {
    const map = new Map<string, TrainerRow>();

    trainers.forEach((trainer) => {
      map.set(trainer.id, trainer);
    });

    return map;
  }, [trainers]);

  const emailOf = useClientEmails(logs.map((log) => log.client_id));
  const filteredLogs = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();

    if (!cleanSearch) return logs;

    return logs.filter((log) => {
      const client = log.client_id ? clientMap.get(log.client_id) : null;
      const trainer = log.trainer_id ? trainerMap.get(log.trainer_id) : null;

      return [
        client?.full_name,
        client?.email || emailOf(log.client_id),
        client?.phone,
        trainer?.full_name,
        log.status,
        log.message,
        log.trainer_note,
        log.remaining_after,
        formatDateTime(log.created_at),
      ]
        .join(" ")
        .toLowerCase()
        .includes(cleanSearch);
    });
  }, [logs, search, clientMap, trainerMap, emailOf]);

  const totalPages = Math.max(1, Math.ceil(filteredLogs.length / pageSize));

  const paginatedLogs = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredLogs.slice(startIndex, startIndex + pageSize);
  }, [filteredLogs, currentPage, pageSize]);

  const pageStart = filteredLogs.length === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const pageEnd = Math.min(currentPage * pageSize, filteredLogs.length);

  const completedCount = logs.filter(
    (log) => log.status === "success" || log.status === "completed"
  ).length;

  const uniqueClientCount = new Set(
    logs.map((log) => log.client_id).filter(Boolean)
  ).size;

  async function loadPhotoUrls(historyLogs: HistoryLog[]) {
    const rowsWithPhotos = historyLogs.filter((log) => Boolean(log.photo_path));

    if (rowsWithPhotos.length === 0) {
      setPhotoUrls(new Map());
      return;
    }

    const nextMap = new Map<string, string>();

    await Promise.all(
      rowsWithPhotos.map(async (log) => {
        if (!log.photo_path) return;

        const { data, error } = await supabase.storage
          .from("session-photos")
          .createSignedUrl(log.photo_path, 60 * 60);

        if (error) {
          console.error(
            `Could not create signed photo URL for history ${log.id}:`,
            error.message,
          );
          return;
        }

        if (data?.signedUrl) {
          nextMap.set(log.id, data.signedUrl);
        }
      }),
    );

    setPhotoUrls(nextMap);
  }

  async function fetchHistory(filter?: DateFilter) {
    setLoading(true);

    const cleanStartDate = filter?.startDate ?? startDate;
    const cleanEndDate = filter?.endDate ?? endDate;

    const { startIso, endIso } = businessRangeIso(cleanStartDate || null, cleanEndDate || null);
    const staffScope = currentUserId && role !== "admin" && role !== "manager" ? currentUserId : null;

    // Page through the whole result (PostgREST caps a single request at 1000 rows).
    const historyResult = await fetchAllPages<HistoryLog>((from, to) => {
      let historyQuery = supabase
        .from("session_history")
        .select(
          "id, client_id, trainer_id, package_id, session_type, session_mode, status, message, session_topic, session_content, trainer_note, photo_path, remaining_after, created_at"
        );
      if (startIso) historyQuery = historyQuery.gte("created_at", startIso);
      if (endIso) historyQuery = historyQuery.lt("created_at", endIso);
      if (staffScope) historyQuery = historyQuery.eq("trainer_id", staffScope);
      return historyQuery
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);
    })
      .then((data) => ({ data, error: null as { message: string } | null }))
      .catch((e: unknown) => ({
        data: null as HistoryLog[] | null,
        error: { message: e instanceof Error ? e.message : "Session history failed to load." },
      }));

    const [clientsResult, trainersResult] = await Promise.all([
      supabase
        .from("clients")
        .select("id, profile_id, full_name, email, phone"),

      fetchStaffDirectory(),
    ]);

    if (historyResult.error) {
      alert(historyResult.error.message);
      setLoading(false);
      return;
    }

    if (clientsResult.error) {
      alert(clientsResult.error.message);
      setLoading(false);
      return;
    }

    if (trainersResult.error) {
      alert(trainersResult.error.message);
      setLoading(false);
      return;
    }

    const historyRows = (historyResult.data || []) as HistoryLog[];
    // Client records this person may not open still appear by name in their own past sessions.
    const clientRows = (clientsResult.data || []) as ClientRow[];
    const known = new Set(clientRows.flatMap((client) => [client.id, client.profile_id]));
    const extraNames = await fetchClientNames(historyRows.map((row) => row.client_id).filter((id) => id && !known.has(id)));
    extraNames.forEach((full_name, id) => clientRows.push({ id, profile_id: null, full_name, email: null, phone: null } as ClientRow));
    setLogs(historyRows);
    await loadPhotoUrls(historyRows);
    setCurrentPage(1);
    setClients(clientRows);
    setTrainers((trainersResult.data || []) as TrainerRow[]);
    setLoading(false);
  }

  async function applyCustomFilter() {
    if (startDate && endDate && startDate > endDate) {
      alert("Start date cannot be after end date.");
      return;
    }

    setActiveFilterLabel("Custom Range");
    await fetchHistory({
      startDate,
      endDate,
    });
  }

  async function applyTodayFilter() {
    const today = getStartOfToday();

    setStartDate(today);
    setEndDate(today);
    setActiveFilterLabel("Today");

    await fetchHistory({
      startDate: today,
      endDate: today,
    });
  }

  async function applyThisWeekFilter() {
    const weekStart = getStartOfWeek();
    const today = getStartOfToday();

    setStartDate(weekStart);
    setEndDate(today);
    setActiveFilterLabel("This Week");

    await fetchHistory({
      startDate: weekStart,
      endDate: today,
    });
  }

  async function applyThisMonthFilter() {
    const monthStart = getStartOfMonth();
    const today = getStartOfToday();

    setStartDate(monthStart);
    setEndDate(today);
    setActiveFilterLabel("This Month");

    await fetchHistory({
      startDate: monthStart,
      endDate: today,
    });
  }

  async function applyAllTimeFilter() {
    setStartDate("");
    setEndDate("");
    setActiveFilterLabel("All Time");

    await fetchHistory({
      startDate: "",
      endDate: "",
    });
  }

  useEffect(() => {
    async function protectHistoryPage() {
      const { user, role: userRole } = await getCurrentUserRole();

      if (!user) {
        router.push("/login");
        return;
      }

      if (userRole === "client") {
        router.push("/client");
        return;
      }

      if (userRole === "marketing_manager") {
        router.push("/history/work");
        return;
      }

      if (
        userRole !== "admin" &&
        userRole !== "manager" &&
        userRole !== "trainer" &&
        userRole !== "nutrition_coach"
      ) {
        await supabase.auth.signOut();
        router.push("/login");
        return;
      }

      setRole(userRole || null);
      setCurrentUserId(user.id);
      setCheckingRole(false);
    }

    protectHistoryPage();
  }, [router]);

  useEffect(() => {
    if (checkingRole) return;

    fetchHistory({
      startDate,
      endDate,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkingRole, currentUserId, role]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, pageSize]);

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  if (checkingRole) {
    return (
      <main className="min-h-screen bg-black p-5 text-white">
        <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-6">
          <p className="text-base font-semibold text-yellow-400">
            Checking history access...
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-black p-4 text-white md:p-6">
      <div className="min-h-screen rounded-[2rem] bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.18),_transparent_35%),linear-gradient(135deg,_#050505,_#111111_45%,_#050505)] p-4 md:p-8">
        <div className="mx-auto max-w-7xl">
          <header className="mb-6 flex flex-col gap-4 rounded-3xl border border-yellow-500/25 bg-black/50 p-5 shadow-2xl md:flex-row md:items-end md:justify-between">
            <div>
              <FXABrandLogo className="mb-4 h-7" />

              <h1 className="text-4xl font-semibold tracking-tight md:text-6xl">
                Session History
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-6 text-gray-400">
                Filter completed sessions by date range. This page reads only
                from{" "}
                <span className="font-semibold text-yellow-400">
                  session_history
                </span>
                .
              </p>

              <div className="mt-3 flex flex-wrap gap-2">
                <p className="inline-flex rounded-full border border-yellow-400/25 bg-yellow-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-yellow-300">
                  Signed in as {getRoleLabel(role)}
                </p>

                <p className="inline-flex rounded-full border border-cyan-400/25 bg-cyan-400/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-cyan-300">
                  Filter: {activeFilterLabel}
                </p>
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row">
              <Link
                href="/history/work"
                className="rounded-2xl border border-cyan-400/40 bg-cyan-400/10 px-5 py-3 text-center text-sm font-semibold uppercase tracking-wide text-cyan-300 transition hover:bg-cyan-400 hover:text-black"
              >
                Daily Work
              </Link>

              <button
                type="button"
                onClick={() => fetchHistory()}
                className="rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-black transition hover:bg-yellow-300"
              >
                Refresh
              </button>

              {role === "admin" || role === "manager" ? (
                <Link
                  href="/admin"
                  className="rounded-2xl border border-yellow-400 px-5 py-3 text-center text-sm font-semibold uppercase tracking-wide text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
                >
                  Back to Admin
                </Link>
              ) : (
                <Link
                  href="/trainer/scan"
                  className="rounded-2xl border border-yellow-400 px-5 py-3 text-center text-sm font-semibold uppercase tracking-wide text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
                >
                  Back to Scanner
                </Link>
              )}
            </div>
          </header>

          <section className="mb-5 grid gap-4 md:grid-cols-4">
            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Total Records
              </p>
              <p className="mt-2 text-4xl font-semibold text-yellow-400">
                {logs.length}
              </p>
            </div>

            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Completed
              </p>
              <p className="mt-2 text-4xl font-semibold text-green-300">
                {completedCount}
              </p>
            </div>

            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Unique Clients
              </p>
              <p className="mt-2 text-4xl font-semibold text-cyan-300">
                {uniqueClientCount}
              </p>
            </div>

            <div className="rounded-3xl border border-white/10 bg-white/[0.06] p-5">
              <p className="text-xs font-semibold uppercase tracking-widest text-gray-400">
                Data Source
              </p>
              <p className="mt-3 text-lg font-semibold text-yellow-300">
                session_history
              </p>
            </div>
          </section>

          <section className="mb-5 rounded-3xl border border-yellow-500/25 bg-black/50 p-5 shadow-2xl">
            <div className="mb-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={applyTodayFilter}
                className="rounded-xl bg-yellow-400 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-black transition hover:bg-yellow-300"
              >
                Today
              </button>

              <button
                type="button"
                onClick={applyThisWeekFilter}
                className="rounded-xl border border-yellow-400 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
              >
                This Week
              </button>

              <button
                type="button"
                onClick={applyThisMonthFilter}
                className="rounded-xl border border-yellow-400 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-yellow-400 transition hover:bg-yellow-400 hover:text-black"
              >
                This Month
              </button>

              <button
                type="button"
                onClick={applyAllTimeFilter}
                className="rounded-xl border border-white/20 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-gray-300 transition hover:border-yellow-400 hover:text-yellow-400"
              >
                All Time
              </button>
            </div>

            <div className="grid gap-4 lg:grid-cols-[1fr_1fr_1.3fr_auto]">
              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                  From
                </label>

                <input
                  type="date"
                  value={startDate}
                  onChange={(event) => setStartDate(event.target.value)}
                  className="w-full rounded-2xl border border-yellow-500/25 bg-black/70 px-4 py-3 text-sm text-white outline-none focus:border-yellow-400"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                  To
                </label>

                <input
                  type="date"
                  value={endDate}
                  onChange={(event) => setEndDate(event.target.value)}
                  className="w-full rounded-2xl border border-yellow-500/25 bg-black/70 px-4 py-3 text-sm text-white outline-none focus:border-yellow-400"
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-semibold uppercase tracking-widest text-gray-400">
                  Search
                </label>

                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search client, trainer, note, status..."
                  className="w-full rounded-2xl border border-yellow-500/25 bg-black/70 px-4 py-3 text-sm text-white outline-none placeholder:text-gray-500 focus:border-yellow-400"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={applyCustomFilter}
                  className="w-full rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold uppercase tracking-wide text-black transition hover:bg-yellow-300 lg:w-auto"
                >
                  Apply
                </button>
              </div>
            </div>
          </section>

          {loading ? (
            <section className="rounded-3xl border border-white/10 bg-white/[0.06] p-10 text-center">
              <p className="text-sm font-semibold text-yellow-400">
                Loading history...
              </p>
            </section>
          ) : filteredLogs.length === 0 ? (
            <section className="rounded-3xl border border-white/10 bg-white/[0.06] p-10 text-center">
              <p className="text-sm font-semibold text-yellow-400">
                No history found for this filter.
              </p>
            </section>
          ) : (
            <section className="overflow-hidden rounded-3xl border border-yellow-500/30 bg-black/60 shadow-2xl">
              <div className="border-b border-yellow-500/25 bg-black px-5 py-4">
                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                  Showing {pageStart}-{pageEnd} of {filteredLogs.length} filtered records
                  {filteredLogs.length !== logs.length ? ` (${logs.length} total)` : ""}
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[1300px] border-collapse text-left text-sm">
                  <thead>
                    <tr className="bg-yellow-400 text-black">
                      <th className="w-[185px] px-4 py-3 text-xs font-bold uppercase">
                        Date
                      </th>
                      <th className="w-[220px] px-4 py-3 text-xs font-bold uppercase">
                        Client
                      </th>
                      <th className="w-[220px] px-4 py-3 text-xs font-bold uppercase">
                        Trainer
                      </th>
                      <th className="w-[120px] px-4 py-3 text-xs font-bold uppercase">
                        Status
                      </th>
                      <th className="w-[120px] px-4 py-3 text-xs font-bold uppercase">
                        Remaining
                      </th>
                      <th className="w-[150px] px-4 py-3 text-xs font-bold uppercase">
                        Photo
                      </th>
                      <th className="px-4 py-3 text-xs font-bold uppercase">
                        Message / Note
                      </th>
                    </tr>
                  </thead>

                  <tbody>
                    {paginatedLogs.map((log, index) => {
                      const client = log.client_id
                        ? clientMap.get(log.client_id)
                        : null;

                      const trainer = log.trainer_id
                        ? trainerMap.get(log.trainer_id)
                        : null;

                      return (
                        <tr
                          key={log.id}
                          className={`border-b border-white/10 ${
                            index % 2 === 0 ? "bg-[#101010]" : "bg-[#171717]"
                          } hover:bg-yellow-400/10`}
                        >
                          <td className="px-4 py-4 align-top text-xs text-gray-300">
                            {formatDateTime(log.created_at)}
                          </td>

                          <td className="px-4 py-4 align-top">
                            <p className="font-semibold text-white">
                              {client?.full_name || "Unknown Client"}
                            </p>
                            <p className="mt-1 text-xs text-gray-500">
                              {client?.email || emailOf(log.client_id)}
                            </p>
                          </td>

                          <td className="px-4 py-4 align-top">
                            <p className="font-semibold text-yellow-300">
                              {trainer?.full_name || "Unknown Staff"}
                            </p>
                            <p className="mt-1 text-xs text-gray-500">
                              {getRoleLabel(trainer?.role || null)}
                            </p>
                          </td>

                          <td className="px-4 py-4 align-top">
                            <span
                              className={`inline-flex rounded-full border px-3 py-1 text-xs font-semibold uppercase ${getStatusClass(
                                log.status
                              )}`}
                            >
                              {log.status || "-"}
                            </span>
                            <span className="ml-2"><SessionTypeBadge type={log.session_type} mode={log.session_mode} /></span>
                          </td>

                          <td className="px-4 py-4 align-top text-sm font-semibold text-cyan-300">
                            {log.remaining_after === null
                              ? "-"
                              : log.remaining_after}
                          </td>

                          <td className="px-4 py-4 align-top">
                            {log.photo_path ? (
                              photoUrls.get(log.id) ? (
                                <a
                                  href={photoUrls.get(log.id)}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="group block"
                                >
                                  <img
                                    src={photoUrls.get(log.id)}
                                    alt={`Session photo for ${
                                      client?.full_name || "client"
                                    }`}
                                    loading="lazy"
                                    className="h-20 w-24 rounded-xl border border-cyan-400/20 bg-black/40 object-cover transition group-hover:border-cyan-300"
                                  />
                                  <span className="mt-2 inline-block text-[11px] font-semibold text-cyan-300">
                                    Open full size →
                                  </span>
                                </a>
                              ) : (
                                <div className="rounded-xl border border-dashed border-cyan-400/25 bg-cyan-400/[0.05] p-3 text-xs text-zinc-500">
                                  Photo attached
                                  <br />
                                  Unable to load
                                </div>
                              )
                            ) : (
                              <span className="text-xs text-zinc-600">No photo</span>
                            )}
                          </td>

                          <td className="px-4 py-4 align-top">
                            <p className="text-sm leading-6 text-gray-300">
                              {log.message || "Session recorded."}
                            </p>

                            {sessionText(log) ? (
                              <div className="mt-3 rounded-2xl border border-yellow-400/20 bg-yellow-400/10 p-3">
                                <p className="text-xs font-semibold uppercase tracking-widest text-yellow-400">
                                  Trainer Note
                                </p>
                                <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-yellow-100">
                                  {sessionText(log)}
                                </p>
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-col gap-3 border-t border-yellow-500/25 bg-black px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-center gap-3">
                  <span className="text-xs font-semibold uppercase tracking-widest text-gray-500">
                    Rows per page
                  </span>
                  <select
                    value={pageSize}
                    onChange={(event) => setPageSize(Number(event.target.value))}
                    className="rounded-xl border border-yellow-500/30 bg-white px-3 py-2 text-sm font-semibold text-black outline-none"
                  >
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                  </select>
                </div>

                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCurrentPage(1)}
                    disabled={currentPage === 1}
                    className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-gray-300 transition hover:border-yellow-400 hover:text-yellow-300 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    First
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
                    disabled={currentPage === 1}
                    className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-gray-300 transition hover:border-yellow-400 hover:text-yellow-300 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    Previous
                  </button>

                  <span className="min-w-28 rounded-xl bg-yellow-400 px-4 py-2 text-center text-xs font-black text-black">
                    Page {currentPage} / {totalPages}
                  </span>

                  <button
                    type="button"
                    onClick={() =>
                      setCurrentPage((page) => Math.min(totalPages, page + 1))
                    }
                    disabled={currentPage === totalPages}
                    className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-gray-300 transition hover:border-yellow-400 hover:text-yellow-300 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    Next
                  </button>
                  <button
                    type="button"
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={currentPage === totalPages}
                    className="rounded-xl border border-white/15 px-3 py-2 text-xs font-semibold text-gray-300 transition hover:border-yellow-400 hover:text-yellow-300 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    Last
                  </button>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
}