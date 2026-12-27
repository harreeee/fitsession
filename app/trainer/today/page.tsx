"use client";

import { loadOpenHolds } from "@/lib/clientStatus";
import ChatLink from "@/components/chat/ChatLink";
import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import { sessionTypeKey } from "@/lib/sessionMode";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import OpenCheckins from "@/components/checkin/OpenCheckins";
import NutritionAlerts from "@/components/goals/NutritionAlerts";
import MyFeedbackCard from "@/components/MyFeedbackCard";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { addDays, businessDate, businessMonthRange, currentPackage, torontoInstant } from "@/lib/businessTime";
import { NEEDS_ATTENTION, packageState, type PackageState } from "@/lib/packageStatus";
import { useI18n, type MessageKey } from "@/lib/i18n";

type TodayBooking = { id: string; client_id: string; client_name: string | null; starts_at: string; status: string };
type Pkg = { id: string; client_id: string; remaining_sessions: number | null; total_sessions?: number | null; expires_at: string | null; status: string | null; created_at: string | null };
type AttentionRow = { clientId: string; name: string; state: PackageState; unreserved: number; expiresAt: string | null };
type PickerClient = { id: string; name: string; bookingId: string | null; startsAt: string | null; done: boolean };
type LastSession = {
  session_type: string | null;
  session_mode: string | null;
  status: string;
  session_topic: string | null;
  session_content: string | null;
  trainer_note: string | null;
  created_at: string;
};
type ClientDetail = { clientId: string; last: LastSession | null; pkg: Pkg | null };

const PKG_KEYS: Record<PackageState, MessageKey> = {
  expired: "pkg.expired",
  empty: "pkg.empty",
  low: "pkg.low",
  expiring: "pkg.expiring",
  quiet: "pkg.quiet",
  inactive: "pkg.inactive",
  active: "pkg.active",
};

const STAFF_ROLES = ["trainer", "nutrition_coach", "admin", "manager"];

// Daily screen for PTs and for nutrition coaches who also train clients online.
// Phone first: pick a client, see their last session and sessions left, then scan.
export default function TrainerTodayPage() {
  const router = useRouter();
  const { t, date: formatDay, time: formatClock } = useI18n();
  const [userId, setUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bookings, setBookings] = useState<TodayBooking[]>([]);
  const [myClients, setMyClients] = useState<{ id: string; full_name: string }[]>([]);
  const [monthDone, setMonthDone] = useState(0);
  const [attendance, setAttendance] = useState<{ attended: number; missed: number }>({ attended: 0, missed: 0 });
  const [attention, setAttention] = useState<AttentionRow[]>([]);
  const [syncProblems, setSyncProblems] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ClientDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    async function load() {
      const { user, role } = await getCurrentUserRole();
      if (!user) return void router.push("/login");
      if (role === "client") return void router.push("/client");
      if (!STAFF_ROLES.includes(String(role))) return void router.push("/login");

      setUserId(user.id);
      const today = businessDate();
      const dayStart = torontoInstant(today)!;
      const dayEnd = torontoInstant(addDays(today, 1))!;
      const month = businessMonthRange(today.slice(0, 7));
      const since = new Date(Date.now() - 30 * 86400000).toISOString();

      const [todayRes, monthRes, recentRes, clientsRes, syncRes] = await Promise.all([
        supabase.from("bookings").select("id, client_id, client_name, starts_at, status").eq("trainer_id", user.id).gte("starts_at", dayStart).lt("starts_at", dayEnd).neq("status", "cancelled").order("starts_at"),
        supabase.from("session_history").select("id", { count: "exact", head: true }).eq("trainer_id", user.id).eq("status", "success").gte("created_at", month.startIso).lt("created_at", month.endIso),
        supabase.from("session_history").select("status").eq("trainer_id", user.id).gte("created_at", since).in("status", ["success", "no_show", "late_cancel"]),
        // Clients this staff member trains or coaches.
        supabase.from("clients").select("id, full_name, status").or(`assigned_trainer_id.eq.${user.id},assigned_nutrition_coach_id.eq.${user.id}`).eq("status", "active").order("full_name"),
        supabase.from("bookings").select("id", { count: "exact", head: true }).eq("trainer_id", user.id).eq("google_sync_status", "error").eq("status", "booked").gt("starts_at", new Date().toISOString()),
      ]);

      if (todayRes.error) setError(todayRes.error.message);
      const todayBookings = (todayRes.data || []) as TodayBooking[];
      setBookings(todayBookings);
      setMonthDone(monthRes.count || 0);
      const recent = (recentRes.data || []) as { status: string }[];
      setAttendance({ attended: recent.filter((r) => r.status === "success").length, missed: recent.filter((r) => r.status !== "success").length });
      setSyncProblems(syncRes.count || 0);

      const clients = (clientsRes.data || []) as { id: string; full_name: string; status: string | null }[];
      setMyClients(clients);
      const firstPick = todayBookings.find((b) => b.status !== "completed")?.client_id || todayBookings[0]?.client_id || clients[0]?.id || null;
      setSelectedId(firstPick);

      const ids = clients.map((c) => c.id);
      if (ids.length) {
        const [pkgRes, futureRes, lastRes] = await Promise.all([
          supabase.from("session_packages").select("id, client_id, remaining_sessions, expires_at, status, created_at").in("client_id", ids),
          supabase.from("bookings").select("client_id, package_id").eq("status", "booked").gt("starts_at", new Date().toISOString()).in("client_id", ids),
          supabase.from("session_history").select("client_id, created_at").eq("status", "success").in("client_id", ids).order("created_at", { ascending: false }).limit(3000),
        ]);
        const pkgs = (pkgRes.data || []) as Pkg[];
        const future = (futureRes.data || []) as { client_id: string; package_id: string | null }[];
        const last = new Map<string, string>();
        for (const r of (lastRes.data || []) as { client_id: string; created_at: string }[]) if (!last.has(r.client_id)) last.set(r.client_id, r.created_at);
        const rows: AttentionRow[] = [];
        const holds = await loadOpenHolds();
        for (const c of clients) {
          if (holds.has(c.id)) continue;
          const pkg = currentPackage(pkgs.filter((p) => p.client_id === c.id));
          if (!pkg) continue;
          const remaining = Number(pkg.remaining_sessions ?? 0);
          const unreserved = Math.max(remaining - future.filter((f) => f.package_id === pkg.id).length, 0);
          const state = packageState({ clientStatus: c.status, remaining, unreserved, expiresAt: pkg.expires_at, lastSessionAt: last.get(c.id) });
          if (NEEDS_ATTENTION.includes(state)) rows.push({ clientId: c.id, name: c.full_name, state, unreserved, expiresAt: pkg.expires_at });
        }
        const rank = (s: PackageState) => NEEDS_ATTENTION.indexOf(s);
        rows.sort((a, b) => rank(a.state) - rank(b.state) || a.unreserved - b.unreserved);
        setAttention(rows);
      }
      setLoading(false);
    }
    load();
  }, [router]);

  // Details of the picked client: last recorded session and current package.
  useEffect(() => {
    if (!selectedId) return;
    let alive = true;
    void Promise.all([
      supabase
        .from("session_history")
        .select("session_type, session_mode, status, session_topic, session_content, trainer_note, created_at")
        .eq("client_id", selectedId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase.from("session_packages").select("id, client_id, remaining_sessions, total_sessions, expires_at, status, created_at").eq("client_id", selectedId),
    ]).then(([lastRes, pkgRes]) => {
      if (!alive) return;
      setDetail({
        clientId: selectedId,
        last: (lastRes.data as LastSession | null) || null,
        pkg: currentPackage((pkgRes.data || []) as Pkg[]),
      });
      setDetailLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [selectedId]);

  function pick(clientId: string) {
    if (clientId === selectedId) return;
    setDetailLoading(true);
    setSelectedId(clientId);
  }

  const picker = useMemo<PickerClient[]>(() => {
    const fromBookings = bookings.map((b) => ({
      id: b.client_id,
      name: b.client_name || myClients.find((c) => c.id === b.client_id)?.full_name || t("common.client"),
      bookingId: b.id,
      startsAt: b.starts_at,
      done: b.status === "completed",
    }));
    const booked = new Set(fromBookings.map((b) => b.id));
    const others = myClients.filter((c) => !booked.has(c.id)).map((c) => ({ id: c.id, name: c.full_name, bookingId: null, startsAt: null, done: false }));
    return [...fromBookings, ...others];
  }, [bookings, myClients, t]);

  const done = bookings.filter((b) => b.status === "completed").length;
  const rate = attendance.attended + attendance.missed > 0 ? Math.round((attendance.attended / (attendance.attended + attendance.missed)) * 100) : null;
  const selected = picker.find((p) => p.id === selectedId) || null;
  const shownDetail = detail && detail.clientId === selectedId && !detailLoading ? detail : null;

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl rounded-3xl bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.16),_transparent_30%),linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4 md:p-6">
        <TrainerNav active="Today" />
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-yellow-400">
          {formatDay(new Date(), { weekday: "long", day: "numeric", month: "short" })} · {t("common.torontoTime")}
        </p>
        <h1 className="mb-4 text-3xl font-semibold">{t("trainer.today")}</h1>

        {error ? <p className="mb-4 rounded-2xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-200">{error}</p> : null}
        {syncProblems > 0 ? (
          <p className="mb-4 rounded-2xl border border-red-400/35 bg-red-400/10 px-4 py-3 text-sm text-red-200">{t("trainer.syncProblems", { count: syncProblems })}</p>
        ) : null}

        <ChatLink href="/coaching/chat" look="row" />
        <NutritionAlerts compact />
        {userId ? <OpenCheckins userId={userId} /> : null}
        <section className="mb-4 rounded-3xl border border-white/10 bg-[#141414] p-4">
          <h2 className="text-lg font-semibold">{bookings.length ? t("trainer.pickClient") : t("trainer.myClients")}</h2>
          <p className="mt-1 text-xs text-gray-400">{t("trainer.pickHint")}</p>
          {loading ? (
            <p className="mt-3 text-sm text-gray-400">{t("common.loading")}</p>
          ) : picker.length === 0 ? (
            <p className="mt-3 rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-300">{t("trainer.noClients")}</p>
          ) : (
            <div className="-mx-1 mt-3 flex snap-x gap-2 overflow-x-auto px-1 pb-1" role="listbox" aria-label={t("trainer.pickClient")}>
              {picker.map((p) => (
                <button
                  key={`${p.id}-${p.bookingId || "client"}`}
                  type="button"
                  role="option"
                  aria-selected={p.id === selectedId}
                  onClick={() => pick(p.id)}
                  className={`min-h-[56px] shrink-0 snap-start rounded-2xl border px-4 py-2 text-left transition ${
                    p.id === selectedId ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/10 bg-black/40 text-white"
                  }`}
                >
                  <span className="flex items-center gap-3"><ClientAvatar id={p.id} name={p.name} /><span className="min-w-0">
                  <span className="block text-sm font-semibold">{p.name}</span>
                  <ClientEmail id={p.id} className={p.id === selectedId ? "max-w-56 text-black/70" : "max-w-56 text-gray-400"} />
                  <span className={`block text-[11px] ${p.id === selectedId ? "text-black/70" : "text-gray-400"}`}>
                    {p.startsAt ? formatClock(p.startsAt) : t("trainer.myClients")}
                    {p.done ? ` · ${t("trainer.done")}` : ""}
                  </span>
                  </span></span>
                </button>
              ))}
            </div>
          )}

          {selected ? (
            <div className="mt-4 rounded-2xl border border-white/10 bg-black/40 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-lg font-semibold">{selected.name}</p>
                  <ClientEmail id={selected.id} />
                  {shownDetail?.pkg ? (
                    <p className="text-sm text-yellow-300">{t("trainer.remaining", { count: Number(shownDetail.pkg.remaining_sessions ?? 0) })}</p>
                  ) : null}
                </div>
                {selected.done ? (
                  <span className="rounded-full border border-green-400/40 bg-green-400/10 px-3 py-1 text-[11px] font-semibold uppercase text-green-300">{t("trainer.done")}</span>
                ) : null}
              </div>

              <p className="mt-4 text-[11px] font-semibold uppercase tracking-widest text-gray-400">{t("trainer.lastSession")}</p>
              {!shownDetail ? (
                <p className="mt-1 text-sm text-gray-400">{t("common.loading")}</p>
              ) : !shownDetail.last ? (
                <p className="mt-1 text-sm text-gray-400">{t("trainer.noLastSession")}</p>
              ) : (
                <div className="mt-1 space-y-1 text-sm">
                  <p className="text-gray-300">
                    {formatDay(shownDetail.last.created_at, { weekday: "short", day: "numeric", month: "short" })} ·{" "}
                    {t(sessionTypeKey(shownDetail.last.session_type, shownDetail.last.session_mode))}
                  </p>
                  {shownDetail.last.session_topic ? <p className="font-semibold text-white">{shownDetail.last.session_topic}</p> : null}
                  {shownDetail.last.session_content ? <p className="whitespace-pre-line text-gray-300">{shownDetail.last.session_content}</p> : null}
                  {shownDetail.last.trainer_note ? (
                    <p className="text-gray-400">
                      {t("trainer.note")}: {shownDetail.last.trainer_note}
                    </p>
                  ) : null}
                </div>
              )}

              <div className="mt-4 grid grid-cols-3 gap-2">
                <Link href={`/coaching/session?client=${selected.id}`} className="flex min-h-12 items-center justify-center rounded-xl border border-yellow-400/50 px-2 text-center text-sm font-bold text-yellow-300">
                  {t("session.start")}
                </Link>
                <Link href="/trainer/scan" className="flex min-h-12 items-center justify-center rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black hover:bg-yellow-300">
                  {t("trainer.checkIn")}
                </Link>
                <Link href={`/trainer/clients/${selected.id}`} className="flex min-h-12 items-center justify-center rounded-xl border border-white/15 px-4 text-sm font-semibold text-white">
                  {t("trainer.openClient")}
                </Link>
              </div>
            </div>
          ) : null}
        </section>

        <section className="mb-4 grid grid-cols-2 gap-3">
          <Kpi label={t("trainer.kpiDone")} value={`${done} / ${bookings.length}`} sub={t("trainer.kpiDoneSub", { count: Math.max(bookings.length - done, 0) })} tone="text-cyan-300" />
          <Kpi label={t("trainer.kpiMonth")} value={String(monthDone)} sub={t("trainer.kpiMonthSub")} tone="text-white" />
          <Kpi label={t("trainer.kpiAttendance")} value={rate === null ? "-" : `${rate}%`} sub={t("trainer.kpiAttendanceSub", { count: attendance.missed })} tone="text-green-300" />
          <Kpi label={t("trainer.kpiAttention")} value={String(attention.length)} sub={t("trainer.kpiAttentionSub")} tone="text-orange-300" />
        </section>

        <section className="mb-4 rounded-3xl border border-white/10 bg-[#141414] p-4">
          <h2 className="mb-3 text-lg font-semibold">{t("trainer.needsAttention")}</h2>
          {loading ? (
            <p className="text-sm text-gray-400">{t("common.loading")}</p>
          ) : attention.length === 0 ? (
            <p className="rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-300">{t("trainer.nothingToFollow")}</p>
          ) : (
            <div className="flex flex-col gap-2">
              {attention.slice(0, 8).map((r) => (
                <Link key={r.clientId} href={`/trainer/clients/${r.clientId}`} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0b0b0b] p-4 hover:border-yellow-400/40">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{r.name}</p>
                    <ClientEmail id={r.clientId} />
                    <p className="text-xs text-gray-400">
                      {t("trainer.unreserved", { count: r.unreserved })}
                      {r.expiresAt ? ` · ${t("trainer.expiresOn", { date: formatDay(r.expiresAt, { day: "numeric", month: "short" }) })}` : ""}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full border px-3 py-1 text-[11px] font-semibold uppercase ${r.state === "expired" || r.state === "empty" ? "border-red-400/40 bg-red-400/10 text-red-300" : "border-orange-400/40 bg-orange-400/10 text-orange-300"}`}>
                    {t(PKG_KEYS[r.state])}
                  </span>
                </Link>
              ))}
              {attention.length > 8 ? (
                <Link href="/trainer/clients" className="mt-1 text-center text-sm font-semibold text-yellow-300">
                  {t("trainer.seeAllClients", { count: attention.length })}
                </Link>
              ) : null}
            </div>
          )}
        </section>

        <MyFeedbackCard className="rounded-3xl border border-white/10 bg-[#141414] p-4" />
      </div>
    </main>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#141414] p-4">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{label}</p>
      <p className={`mt-1 text-2xl font-semibold ${tone}`}>{value}</p>
      <p className="text-xs text-gray-400">{sub}</p>
    </div>
  );
}
