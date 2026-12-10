"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { addDays, businessDate, businessMonthRange, currentPackage, torontoInstant } from "@/lib/businessTime";
import { NEEDS_ATTENTION, PACKAGE_STATE_LABEL, packageState, type PackageState } from "@/lib/packageStatus";

type TodayBooking = { id: string; client_id: string; client_name: string | null; starts_at: string; status: string };
type Pkg = { id: string; client_id: string; remaining_sessions: number | null; expires_at: string | null; status: string | null; created_at: string | null };
type AttentionRow = { clientId: string; name: string; state: PackageState; unreserved: number; expiresAt: string | null };

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-CA", { timeZone: "America/Toronto", hour: "numeric", minute: "2-digit" });

export default function TrainerTodayPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [bookings, setBookings] = useState<TodayBooking[]>([]);
  const [monthDone, setMonthDone] = useState(0);
  const [attendance, setAttendance] = useState<{ attended: number; missed: number }>({ attended: 0, missed: 0 });
  const [attention, setAttention] = useState<AttentionRow[]>([]);
  const [syncProblems, setSyncProblems] = useState(0);

  useEffect(() => {
    async function load() {
      const { user, role } = await getCurrentUserRole();
      if (!user) return void router.push("/login");
      if (role === "client") return void router.push("/client");
      if (role !== "trainer" && role !== "admin" && role !== "manager") return void router.push("/login");

      const today = businessDate();
      const dayStart = torontoInstant(today)!;
      const dayEnd = torontoInstant(addDays(today, 1))!;
      const month = businessMonthRange(today.slice(0, 7));
      const since = new Date(Date.now() - 30 * 86400000).toISOString();

      const [todayRes, monthRes, recentRes, clientsRes, syncRes] = await Promise.all([
        supabase.from("bookings").select("id, client_id, client_name, starts_at, status").eq("trainer_id", user.id).gte("starts_at", dayStart).lt("starts_at", dayEnd).neq("status", "cancelled").order("starts_at"),
        supabase.from("session_history").select("id", { count: "exact", head: true }).eq("trainer_id", user.id).eq("status", "success").gte("created_at", month.startIso).lt("created_at", month.endIso),
        supabase.from("session_history").select("status").eq("trainer_id", user.id).gte("created_at", since).in("status", ["success", "no_show", "late_cancel"]),
        supabase.from("clients").select("id, full_name, status").eq("assigned_trainer_id", user.id).eq("status", "active"),
        supabase.from("bookings").select("id", { count: "exact", head: true }).eq("trainer_id", user.id).eq("google_sync_status", "error").eq("status", "booked").gt("starts_at", new Date().toISOString()),
      ]);

      if (todayRes.error) { setError(todayRes.error.message); setLoading(false); return; }
      setBookings((todayRes.data || []) as TodayBooking[]);
      setMonthDone(monthRes.count || 0);
      const recent = (recentRes.data || []) as { status: string }[];
      setAttendance({ attended: recent.filter((r) => r.status === "success").length, missed: recent.filter((r) => r.status !== "success").length });
      setSyncProblems(syncRes.count || 0);

      const clients = (clientsRes.data || []) as { id: string; full_name: string; status: string | null }[];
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
        for (const c of clients) {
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

  const done = useMemo(() => bookings.filter((b) => b.status === "completed").length, [bookings]);
  const rate = attendance.attended + attendance.missed > 0 ? Math.round((attendance.attended / (attendance.attended + attendance.missed)) * 100) : null;

  return (
    <main className="min-h-screen bg-black p-3 text-white md:p-5">
      <div className="mx-auto max-w-6xl rounded-3xl bg-[radial-gradient(circle_at_top_left,_rgba(250,180,20,0.16),_transparent_30%),linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4 md:p-6">
        <TrainerNav active="Today" />
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-yellow-400">
          {new Date().toLocaleDateString("en-CA", { timeZone: "America/Toronto", weekday: "long", month: "short", day: "numeric" })}
        </p>
        <h1 className="mb-4 text-3xl font-semibold">Today</h1>

        {error ? <p className="mb-4 rounded-2xl border border-red-400/30 bg-red-400/10 p-4 text-sm text-red-200">{error}</p> : null}
        {syncProblems > 0 ? (
          <p className="mb-4 rounded-2xl border border-red-400/35 bg-red-400/10 px-4 py-3 text-sm text-red-200">
            {syncProblems} upcoming booking(s) are not in your Google Calendar. Reconnect Google Calendar on the Calendar page.
          </p>
        ) : null}

        <section className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-4">
          <Kpi label="Done today" value={`${done} / ${bookings.length}`} sub={`${Math.max(bookings.length - done, 0)} still to come`} tone="text-cyan-300" />
          <Kpi label="This month" value={String(monthDone)} sub="sessions completed" tone="text-white" />
          <Kpi label="Attendance" value={rate === null ? "-" : `${rate}%`} sub={`${attendance.missed} missed in 30 days`} tone="text-green-300" />
          <Kpi label="Needs attention" value={String(attention.length)} sub="clients to follow up" tone="text-orange-300" />
        </section>

        <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
          <section className="rounded-3xl border border-white/10 bg-[#141414] p-5">
            <h2 className="mb-3 text-xl font-semibold">Schedule</h2>
            {loading ? <p className="text-sm text-gray-400">Loading...</p> : bookings.length === 0 ? <p className="rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-300">No bookings today.</p> : (
              <div className="flex flex-col gap-2">
                {bookings.map((b) => (
                  <div key={b.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0b0b0b] p-4">
                    <div className="flex items-center gap-3">
                      <span className="w-20 text-sm text-gray-300">{time(b.starts_at)}</span>
                      <Link href={`/trainer/clients/${b.client_id}`} className="text-sm font-semibold hover:text-yellow-300">{b.client_name || "Client"}</Link>
                    </div>
                    {b.status === "completed" ? (
                      <span className="rounded-full border border-green-400/40 bg-green-400/10 px-3 py-1 text-[11px] font-semibold uppercase text-green-300">Done</span>
                    ) : (
                      <Link href="/trainer/scan" className="min-h-[44px] rounded-xl bg-yellow-400 px-4 py-3 text-xs font-semibold uppercase text-black hover:bg-yellow-300">Check in</Link>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="rounded-3xl border border-white/10 bg-[#141414] p-5">
            <h2 className="mb-3 text-xl font-semibold">Needs attention</h2>
            {loading ? <p className="text-sm text-gray-400">Loading...</p> : attention.length === 0 ? <p className="rounded-2xl border border-white/10 bg-black/40 p-4 text-sm text-gray-300">Nothing to follow up.</p> : (
              <div className="flex flex-col gap-2">
                {attention.slice(0, 8).map((r) => (
                  <Link key={r.clientId} href={`/trainer/clients/${r.clientId}`} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0b0b0b] p-4 hover:border-yellow-400/40">
                    <div>
                      <p className="text-sm font-semibold">{r.name}</p>
                      <p className="text-xs text-gray-400">{r.unreserved} unreserved{r.expiresAt ? ` · expires ${r.expiresAt.slice(0, 10)}` : ""}</p>
                    </div>
                    <span className={`rounded-full border px-3 py-1 text-[11px] font-semibold uppercase ${r.state === "expired" || r.state === "empty" ? "border-red-400/40 bg-red-400/10 text-red-300" : "border-orange-400/40 bg-orange-400/10 text-orange-300"}`}>{PACKAGE_STATE_LABEL[r.state]}</span>
                  </Link>
                ))}
                {attention.length > 8 ? <Link href="/trainer/clients" className="mt-1 text-center text-sm font-semibold text-yellow-300">See all {attention.length} clients</Link> : null}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub: string; tone: string }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-[#141414] p-4">
      <p className="text-[11px] font-semibold uppercase tracking-widest text-gray-400">{label}</p>
      <p className={`mt-1 text-3xl font-semibold ${tone}`}>{value}</p>
      <p className="text-xs text-gray-400">{sub}</p>
    </div>
  );
}
