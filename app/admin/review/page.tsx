"use client";

import { loadOpenHolds } from "@/lib/clientStatus";
import ClientPicker from "@/components/ClientPicker";
import ClientEmail from "@/components/ClientEmail";
import { canBePt } from "@/lib/role";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { businessDate } from "@/lib/businessTime";
import { torontoLocalToIso } from "@/lib/progress";
import { fetchMyClients, fetchStaffDirectory, type MyClient, type StaffEntry } from "@/lib/staffNames";
import { useI18n, type MessageKey } from "@/lib/i18n";

type ClientRow = { id: string; full_name: string; profile_id: string | null; assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null };
type BookingRow = { id: string; client_id: string | null; client_name: string; trainer_id: string | null; starts_at: string };
type PackageRow = { id: string; client_id: string; package_name: string | null; remaining_sessions: number | null; expires_at: string; clients: { full_name: string; status: string | null } | null };
type Tab = "unassigned" | "covering" | "bookings" | "packages";
type Mismatch = { client_id: string; full_name: string; assigned_coach_id: string | null; follow_up_coach_id: string };
type Grant = { id: string; client_id: string; user_id: string; starts_at: string; ends_at: string; note: string | null; clients: { full_name: string } | null };
type SessionRow = { id: string; client_id: string; created_at: string; status: string; session_topic: string | null };

const TABS: Tab[] = ["unassigned", "covering", "bookings", "packages"];
const select = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/**
 * Records that need a person to decide. A past booking can be closed only with an existing
 * training record of that day or as not held; nothing here creates attendance or changes a
 * balance.
 */
export default function OperationsReviewPage() {
  const router = useRouter();
  const { t, date, time } = useI18n();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("unassigned");
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [mismatches, setMismatches] = useState<Mismatch[]>([]);
  const [grants, setGrants] = useState<Grant[]>([]);
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [allClients, setAllClients] = useState<MyClient[]>([]);
  const [cover, setCover] = useState({ clientId: "", userId: "", start: "", hours: "3", note: "" });
  const [staff, setStaff] = useState<StaffEntry[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [clientRes, bookingRes, packageRes, staffRes, mismatchRes, grantRes, everyoneRes] = await Promise.all([
      supabase
        .from("clients")
        .select("id, full_name, profile_id, assigned_trainer_id, assigned_nutrition_coach_id")
        .eq("status", "active")
        .order("full_name"),
      supabase.from("bookings").select("id, client_id, client_name, trainer_id, starts_at").eq("status", "booked").lt("ends_at", new Date().toISOString()).order("starts_at", { ascending: false }).limit(200),
      supabase
        .from("session_packages")
        .select("id, client_id, package_name, remaining_sessions, expires_at, clients(full_name, status)")
        .eq("status", "active")
        .lt("expires_at", businessDate())
        .order("expires_at"),
      fetchStaffDirectory(["trainer", "nutrition_coach", "deactivated"]),
      supabase.rpc("fxa_coach_mismatches"),
      supabase.from("session_access_grants").select("id, client_id, user_id, starts_at, ends_at, note, clients(full_name)").is("revoked_at", null).gt("ends_at", new Date().toISOString()).order("starts_at"),
      fetchMyClients(),
    ]);
    const failure = clientRes.error || bookingRes.error || packageRes.error || staffRes.error || mismatchRes.error || grantRes.error;
    if (failure) setMessage(failure.message);
    // Missing, or assigned to someone whose account is deactivated.
    const working = new Set((staffRes.data || []).filter((s) => s.role !== "deactivated").map((s) => s.id));
    const conflicts = (mismatchRes.data || []) as Mismatch[];
    const open = (id: string | null) => !id || !working.has(id);
    setClients(((clientRes.data || []) as ClientRow[]).filter((c) => open(c.assigned_trainer_id) || open(c.assigned_nutrition_coach_id) || conflicts.some((m) => m.client_id === c.id)));
    setMismatches(conflicts);
    setGrants((grantRes.data || []) as unknown as Grant[]);
    setAllClients(everyoneRes.data);
    const past = (bookingRes.data || []) as BookingRow[];
    const bookedClients = [...new Set(past.map((b) => b.client_id).filter((id): id is string => Boolean(id)))];
    if (bookedClients.length) {
      const { data: sessionRows } = await supabase
        .from("session_history")
        .select("id, client_id, created_at, status, session_topic")
        .in("client_id", bookedClients)
        .is("booking_id", null)
        .eq("session_type", "training")
        .gte("created_at", past[past.length - 1].starts_at)
        .limit(1000);
      setSessions((sessionRows || []) as SessionRow[]);
    }
    setBookings((bookingRes.data || []) as BookingRow[]);
    // Packages of deactivated clients need no follow-up.
    const holds = await loadOpenHolds();
    setPackages(((packageRes.data || []) as unknown as PackageRow[]).filter((row) => row.clients?.status !== "inactive" && !holds.has(row.client_id)));
    setStaff(staffRes.data || []);
    setReady(true);
  }, []);

  useEffect(() => {
    void getCurrentUserRole().then(({ role }) => {
      if (role !== "admin" && role !== "manager") return router.push("/login");
      return load();
    });
  }, [router, load]);

  async function assign(client: ClientRow, field: "assigned_trainer_id" | "assigned_nutrition_coach_id", staffId: string) {
    if (!staffId) return;
    setBusy(client.id);
    setMessage("");
    const { data } = await supabase.auth.getSession();
    const response = await fetch(`/api/admin/clients/${client.id}/basic-info`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token || ""}` },
      body: JSON.stringify({ [field]: staffId }),
    }).catch(() => null);
    const result = (await response?.json().catch(() => null)) as { error?: string } | null;
    setBusy("");
    if (!response?.ok) return setMessage(result?.error || t("review.notSaved"));
    setMessage(t("review.assigned", { name: client.full_name }));
    void load();
  }

  async function run(id: string, action: () => PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(id);
    setMessage("");
    const { error } = await action();
    setBusy("");
    if (error) return setMessage(error.message);
    setMessage(done);
    void load();
  }

  function grant() {
    const startsAt = torontoLocalToIso(cover.start);
    if (!cover.clientId || !cover.userId || !startsAt) return setMessage(t("review.coverMissing"));
    const endsAt = new Date(Date.parse(startsAt) + Number(cover.hours) * 3600000).toISOString();
    void run("grant", () => supabase.rpc("fxa_grant_session_access", { p_client_id: cover.clientId, p_user_id: cover.userId, p_starts_at: startsAt, p_ends_at: endsAt, p_note: cover.note.trim() || null }), t("review.coverSaved"));
  }

  const sameDay = (booking: BookingRow) => sessions.filter((s) => s.client_id === booking.client_id && businessDate(s.created_at) === businessDate(booking.starts_at));
  const isWorking = (id: string | null) => Boolean(id) && staff.some((s) => s.id === id && s.role !== "deactivated");
  const nameOf = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "—";
  // No coach at all first: nobody but management sees their meals or workouts.
  const sorted = [...clients].sort((a, b) => Number(Boolean(a.assigned_trainer_id || a.assigned_nutrition_coach_id)) - Number(Boolean(b.assigned_trainer_id || b.assigned_nutrition_coach_id)));
  const counts: Record<Tab, number> = { unassigned: clients.length, covering: grants.length, bookings: bookings.length, packages: packages.length };

  if (!ready) return <main className="min-h-screen bg-black px-3 pt-5"><div className="mx-auto max-w-3xl"><PageSkeleton /></div></main>;

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        <Link href="/admin" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link>
        <PageTitle eyebrow="Admin" title={t("review.title")} subtitle={t("review.subtitle")} />

        <div role="tablist" className="mt-4 grid grid-cols-2 gap-1 rounded-2xl sm:grid-cols-4 bg-white/[0.05] p-1">
          {TABS.map((key) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`min-h-12 rounded-xl px-1 text-sm font-bold ${tab === key ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
              {t(`review.tab.${key}` as MessageKey)} ({counts[key]})
            </button>
          ))}
        </div>
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
        <p className="mt-4 text-sm text-zinc-400">{t(`review.hint.${tab}` as MessageKey)}</p>
        {tab === "covering" ? (
          <section className="mt-3 grid gap-2 rounded-2xl border border-yellow-400/30 bg-[#111] p-4 sm:grid-cols-2">
            <ClientPicker label={t("common.client")} clients={allClients} value={cover.clientId} onChange={(id) => setCover((current) => ({ ...current, clientId: id }))} />
            <label className="text-xs text-zinc-400">{t("review.coverBy")}
              <select value={cover.userId} onChange={(e) => setCover({ ...cover, userId: e.target.value })} className={select}>
                <option value="">{t("review.choose")}</option>
                {staff.filter((s) => s.role !== "deactivated").map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
              </select>
            </label>
            <label className="text-xs text-zinc-400">{t("review.coverStart")}
              <input type="datetime-local" value={cover.start} onChange={(e) => setCover({ ...cover, start: e.target.value })} className={`${select} [color-scheme:dark]`} />
            </label>
            <label className="text-xs text-zinc-400">{t("review.coverHours")}
              <select value={cover.hours} onChange={(e) => setCover({ ...cover, hours: e.target.value })} className={select}>
                {["2", "3", "4", "8", "12", "24"].map((h) => <option key={h} value={h}>{h}</option>)}
              </select>
            </label>
            <label className="text-xs text-zinc-400 sm:col-span-2">{t("review.coverNote")}
              <input value={cover.note} maxLength={500} onChange={(e) => setCover({ ...cover, note: e.target.value })} className={select} />
            </label>
            <button type="button" disabled={busy === "grant"} onClick={grant} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50 sm:col-span-2">{t("review.coverSave")}</button>
          </section>
        ) : null}
        {counts[tab] === 0 ? <p className="mt-6 text-sm text-zinc-400">{t("review.empty")}</p> : null}

        <ul className="mt-3 space-y-3">
          {tab === "unassigned"
            ? sorted.map((client) => (
                <li key={client.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  <Link href={`/admin/clients/${client.id}`} className="text-base font-bold hover:text-yellow-300">{client.full_name}<ClientEmail id={client.id} /></Link>
                  {!client.assigned_trainer_id && !client.assigned_nutrition_coach_id ? <p className="text-xs font-semibold text-amber-200">{t("review.noCoach")}{client.profile_id ? ` · ${t("review.usesApp")}` : ""}</p> : null}
                  {mismatches.filter((m) => m.client_id === client.id).map((m) => (
                    <div key={m.client_id} className="mt-1">
                      <p className="text-xs text-sky-200">{t("review.followUpCoach", { name: nameOf(m.follow_up_coach_id) })}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {[m.assigned_coach_id, m.follow_up_coach_id].filter(isWorking).map((coachId) => (
                          <button key={coachId} type="button" disabled={busy === client.id} onClick={() => void run(client.id, () => supabase.rpc("fxa_set_nutrition_coach", { p_client_id: client.id, p_coach_id: coachId }), t("review.assigned", { name: client.full_name }))} className="min-h-11 rounded-xl border border-sky-300/40 px-4 text-sm font-bold text-sky-100 disabled:opacity-50">
                            {t("review.useCoach", { name: nameOf(coachId) })}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {([["assigned_trainer_id", "trainer", "PT"], ["assigned_nutrition_coach_id", "nutrition_coach", "Nutrition Coach"]] as const).map(([field, role, label]) => (
                      <label key={field} className="text-xs text-zinc-400">
                        {label}
                        {isWorking(client[field]) ? (
                          <span className="flex min-h-11 items-center text-base text-white">{nameOf(client[field])}</span>
                        ) : (
                          <>
                          {client[field] ? <span className="block text-amber-200">{t("review.inactiveCoach", { name: nameOf(client[field]) })}</span> : null}
                          <select disabled={busy === client.id} value="" onChange={(e) => void assign(client, field, e.target.value)} className={select}>
                            <option value="">{t("review.choose")}</option>
                            {staff.filter((s) => (role === "trainer" ? canBePt(s.role) : s.role === role)).map((s) => <option key={s.id} value={s.id}>{s.full_name}{role === "trainer" && s.role !== "trainer" ? " · Nutrition Coach" : ""}</option>)}
                          </select>
                          </>
                        )}
                      </label>
                    ))}
                  </div>
                </li>
              ))
            : null}
          {tab === "covering"
            ? grants.map((g) => (
                <li key={g.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <div>
                    <p className="font-bold">{g.clients?.full_name || "—"} · {nameOf(g.user_id)}<ClientEmail id={g.client_id} /></p>
                    <p className="text-sm text-zinc-400">{date(g.starts_at)} {time(g.starts_at)} – {date(g.ends_at)} {time(g.ends_at)}</p>
                    {g.note ? <p className="text-sm text-zinc-300">{g.note}</p> : null}
                  </div>
                  <button type="button" disabled={busy === g.id} onClick={() => void run(g.id, () => supabase.rpc("fxa_revoke_session_access", { p_grant_id: g.id }), t("review.coverRevoked"))} className="min-h-11 shrink-0 px-2 text-sm font-bold text-rose-300">{t("review.revoke")}</button>
                </li>
              ))
            : null}
          {tab === "bookings"
            ? bookings.map((booking) => (
                <li key={booking.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  <Link href={booking.client_id ? `/admin/clients/${booking.client_id}` : "/admin/clients"} className="font-bold hover:text-yellow-300">{booking.client_name}<ClientEmail id={booking.client_id} /></Link>
                  <p className="text-sm text-zinc-400">{date(booking.starts_at, { day: "numeric", month: "short", year: "numeric" })} · {time(booking.starts_at)} · {nameOf(booking.trainer_id)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {sameDay(booking).map((session) => (
                      <button key={session.id} type="button" disabled={busy === booking.id} onClick={() => void run(booking.id, () => supabase.rpc("fxa_resolve_past_booking", { p_booking_id: booking.id, p_outcome: "completed", p_session_id: session.id }), t("review.bookingClosed"))} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-50">
                        {t("review.linkSession", { time: time(session.created_at) })}
                      </button>
                    ))}
                    <button
                      type="button"
                      disabled={busy === booking.id}
                      onClick={() => {
                        const reason = window.prompt(t("review.askReason"));
                        if (reason?.trim()) void run(booking.id, () => supabase.rpc("fxa_resolve_past_booking", { p_booking_id: booking.id, p_outcome: "cancelled", p_reason: reason }), t("review.bookingClosed"));
                      }}
                      className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-white disabled:opacity-50"
                    >
                      {t("review.notHeld")}
                    </button>
                  </div>
                </li>
              ))
            : null}
          {tab === "packages"
            ? packages.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <div>
                    <Link href={`/admin/clients/${row.client_id}`} className="font-bold hover:text-yellow-300">{row.clients?.full_name || "—"}<ClientEmail id={row.client_id} /></Link>
                    <p className="text-sm text-zinc-400">{t("trainer.expiresOn", { date: date(row.expires_at, { day: "numeric", month: "short", year: "numeric" }) })} · {t("trainer.remaining", { count: row.remaining_sessions ?? 0 })}</p>
                  </div>
                  <Link href="/admin/package-expiry" className="shrink-0 text-sm font-semibold text-yellow-300">{t("review.editExpiry")}</Link>
                </li>
              ))
            : null}
        </ul>
      </div>
    </main>
  );
}
