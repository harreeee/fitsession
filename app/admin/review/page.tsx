"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { businessDate } from "@/lib/businessTime";
import { fetchStaffDirectory, type StaffEntry } from "@/lib/staffNames";
import { useI18n, type MessageKey } from "@/lib/i18n";

type ClientRow = { id: string; full_name: string; profile_id: string | null; assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null };
type BookingRow = { id: string; client_id: string | null; client_name: string; trainer_id: string | null; starts_at: string };
type PackageRow = { id: string; client_id: string; package_name: string | null; remaining_sessions: number | null; expires_at: string; clients: { full_name: string } | null };
type Tab = "unassigned" | "bookings" | "packages";

const TABS: Tab[] = ["unassigned", "bookings", "packages"];
const select = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/**
 * Records that need a person to decide. Assigning a coach saves right away; past bookings
 * and expired packages are only listed, nothing here marks attendance or changes a balance.
 */
export default function OperationsReviewPage() {
  const router = useRouter();
  const { t, date, time } = useI18n();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("unassigned");
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [packages, setPackages] = useState<PackageRow[]>([]);
  const [staff, setStaff] = useState<StaffEntry[]>([]);
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const [clientRes, bookingRes, packageRes, staffRes] = await Promise.all([
      supabase
        .from("clients")
        .select("id, full_name, profile_id, assigned_trainer_id, assigned_nutrition_coach_id")
        .eq("status", "active")
        .or("assigned_trainer_id.is.null,assigned_nutrition_coach_id.is.null")
        .order("full_name"),
      supabase.from("bookings").select("id, client_id, client_name, trainer_id, starts_at").eq("status", "booked").lt("ends_at", new Date().toISOString()).order("starts_at", { ascending: false }).limit(500),
      supabase
        .from("session_packages")
        .select("id, client_id, package_name, remaining_sessions, expires_at, clients(full_name)")
        .eq("status", "active")
        .lt("expires_at", businessDate())
        .order("expires_at"),
      fetchStaffDirectory(["trainer", "nutrition_coach"]),
    ]);
    const failure = clientRes.error || bookingRes.error || packageRes.error || staffRes.error;
    if (failure) setMessage(failure.message);
    setClients((clientRes.data || []) as ClientRow[]);
    setBookings((bookingRes.data || []) as BookingRow[]);
    setPackages((packageRes.data || []) as unknown as PackageRow[]);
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

  const nameOf = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "—";
  // No coach at all first: nobody but management sees their meals or workouts.
  const sorted = [...clients].sort((a, b) => Number(Boolean(a.assigned_trainer_id || a.assigned_nutrition_coach_id)) - Number(Boolean(b.assigned_trainer_id || b.assigned_nutrition_coach_id)));
  const counts: Record<Tab, number> = { unassigned: clients.length, bookings: bookings.length, packages: packages.length };

  if (!ready) return <main className="min-h-screen bg-black px-3 pt-5"><div className="mx-auto max-w-3xl"><PageSkeleton /></div></main>;

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        <Link href="/admin" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link>
        <PageTitle eyebrow="Admin" title={t("review.title")} subtitle={t("review.subtitle")} />

        <div role="tablist" className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.05] p-1">
          {TABS.map((key) => (
            <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)} className={`min-h-12 rounded-xl px-1 text-sm font-bold ${tab === key ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
              {t(`review.tab.${key}` as MessageKey)} ({counts[key]})
            </button>
          ))}
        </div>
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
        <p className="mt-4 text-sm text-zinc-400">{t(`review.hint.${tab}` as MessageKey)}</p>
        {counts[tab] === 0 ? <p className="mt-6 text-sm text-zinc-400">{t("review.empty")}</p> : null}

        <ul className="mt-3 space-y-3">
          {tab === "unassigned"
            ? sorted.map((client) => (
                <li key={client.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  <Link href={`/admin/clients/${client.id}`} className="text-base font-bold hover:text-yellow-300">{client.full_name}</Link>
                  {!client.assigned_trainer_id && !client.assigned_nutrition_coach_id ? <p className="text-xs font-semibold text-amber-200">{t("review.noCoach")}{client.profile_id ? ` · ${t("review.usesApp")}` : ""}</p> : null}
                  <div className="mt-3 grid gap-2 sm:grid-cols-2">
                    {([["assigned_trainer_id", "trainer", "PT"], ["assigned_nutrition_coach_id", "nutrition_coach", "Nutrition Coach"]] as const).map(([field, role, label]) => (
                      <label key={field} className="text-xs text-zinc-400">
                        {label}
                        {client[field] ? (
                          <span className="flex min-h-11 items-center text-base text-white">{nameOf(client[field])}</span>
                        ) : (
                          <select disabled={busy === client.id} value="" onChange={(e) => void assign(client, field, e.target.value)} className={select}>
                            <option value="">{t("review.choose")}</option>
                            {staff.filter((s) => s.role === role).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                          </select>
                        )}
                      </label>
                    ))}
                  </div>
                </li>
              ))
            : null}
          {tab === "bookings"
            ? bookings.map((booking) => (
                <li key={booking.id} className="rounded-2xl border border-white/10 bg-[#111] p-4">
                  <Link href={booking.client_id ? `/admin/clients/${booking.client_id}` : "/admin/clients"} className="font-bold hover:text-yellow-300">{booking.client_name}</Link>
                  <p className="text-sm text-zinc-400">{date(booking.starts_at, { day: "numeric", month: "short", year: "numeric" })} · {time(booking.starts_at)} · {nameOf(booking.trainer_id)}</p>
                </li>
              ))
            : null}
          {tab === "packages"
            ? packages.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111] p-4">
                  <div>
                    <Link href={`/admin/clients/${row.client_id}`} className="font-bold hover:text-yellow-300">{row.clients?.full_name || "—"}</Link>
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
