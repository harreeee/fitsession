"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { CHECKIN_COLUMNS, checkinError, checkinState, type CheckinRow, type CheckinState, type MissingEvaluation } from "@/lib/checkin";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { fetchStaffDirectory, type StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Mode = "off" | "group" | "all";
type Policy = { feature: "dual_qr" | "session_notices" | "session_evaluations"; mode: Mode; code_minutes: number; record_minutes: number };
type ClientRow = { id: string; full_name: string; profile_id: string | null; status: string | null };
type Evaluation = { session_history_id: string; staff_id: string | null; rating: number; reasons: string[]; explanation: string | null; next_adjustment: string | null; created_at: string; session_history: { client_id: string } | null };
type Filter = "all" | "exceptions" | CheckinState;

const FEATURES = ["dual_qr", "session_notices", "session_evaluations"] as const;
const MODES: Mode[] = ["off", "group", "all"];
const STATES: CheckinState[] = ["recorded", "verified", "lapsed", "pending", "expired"];
const input = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const card = "mt-5 rounded-3xl border border-white/10 bg-[#121212] p-4";
const DAYS = 14;

/** Switches for the check-in rules, and what they show. Managers read; only an admin changes. */
export default function CheckinAdminPage() {
  const router = useRouter();
  const { t, date, time } = useI18n();
  const [role, setRole] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [group, setGroup] = useState<string[]>([]);
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [staff, setStaff] = useState<StaffEntry[]>([]);
  const [rows, setRows] = useState<CheckinRow[]>([]);
  const [evaluations, setEvaluations] = useState<Evaluation[]>([]);
  const [missing, setMissing] = useState<MissingEvaluation[]>([]);
  const [now, setNow] = useState(0);
  const [filter, setFilter] = useState<Filter>("all");
  const [adding, setAdding] = useState("");
  const [exception, setException] = useState({ clientId: "", staffId: "", reason: "" });
  const [times, setTimes] = useState({ code: "", record: "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const since = new Date(Date.now() - DAYS * 86400000).toISOString();
    const [policyRes, groupRes, clientRes, staffRes, checkinRes, evalRes, missingRes] = await Promise.all([
      supabase.from("app_policies").select("feature, mode, code_minutes, record_minutes"),
      supabase.from("app_policy_clients").select("client_id"),
      supabase.from("clients").select("id, full_name, profile_id, status").order("full_name").limit(2000),
      fetchStaffDirectory(),
      supabase.from("session_checkins").select(CHECKIN_COLUMNS).gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
      supabase.from("session_evaluations").select("session_history_id, staff_id, rating, reasons, explanation, next_adjustment, created_at, session_history(client_id)").gte("created_at", since).order("created_at", { ascending: false }).limit(1000),
      supabase.rpc("missing_evaluations"),
    ]);
    const failure = policyRes.error || groupRes.error || clientRes.error || staffRes.error || checkinRes.error || evalRes.error || missingRes.error;
    if (failure) setMessage(failure.message);
    const list = (policyRes.data || []) as Policy[];
    setPolicies(list);
    const dual = list.find((p) => p.feature === "dual_qr");
    if (dual) setTimes({ code: String(dual.code_minutes), record: String(dual.record_minutes) });
    setGroup(((groupRes.data || []) as { client_id: string }[]).map((g) => g.client_id));
    setClients((clientRes.data || []) as ClientRow[]);
    setStaff(staffRes.data || []);
    setRows((checkinRes.data || []) as unknown as CheckinRow[]);
    setEvaluations((evalRes.data || []) as unknown as Evaluation[]);
    setMissing((missingRes.data || []) as MissingEvaluation[]);
    setNow(Date.now());
    setReady(true);
  }, []);

  useEffect(() => {
    void getCurrentUserRole().then(({ role: current }) => {
      if (current !== "admin" && current !== "manager") return router.push("/login");
      setRole(current);
      return load();
    });
  }, [router, load]);

  async function run(action: () => PromiseLike<{ error: { message: string; hint?: string } | null }>, done = t("policy.saved")) {
    setBusy(true);
    setMessage("");
    const { error } = await action();
    setBusy(false);
    setMessage(error ? checkinError(error, t) : done);
    await load();
    return !error;
  }
  const change = (feature: Policy["feature"], mode: Mode) => {
    if (mode === "all" && !window.confirm(t("policy.confirmAll"))) return;
    void run(() => supabase.from("app_policies").update({ mode }).eq("feature", feature));
  };

  async function openException(even = false) {
    const { clientId, staffId, reason } = exception;
    if (!clientId || !staffId || reason.trim().length < 3) return setMessage(t("policy.exceptionMissing"));
    setBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("open_checkin_exception", { p_client_id: clientId, p_staff_id: staffId, p_reason: reason, p_even_if_recorded: even });
    setBusy(false);
    if (error?.hint === "already_recorded" && !even) {
      if (window.confirm(t("policy.alreadyRecorded", { message: error.message }))) await openException(true);
      return;
    }
    if (error) return setMessage(checkinError(error, t));
    setException({ clientId: "", staffId: "", reason: "" });
    setMessage(t("policy.exceptionDone"));
    void load();
  }

  if (!ready) return <main className="min-h-screen bg-black px-3 pt-5"><div className="mx-auto max-w-3xl"><PageSkeleton /></div></main>;

  const admin = role === "admin";
  const clientName = (id: string | null | undefined) => clients.find((c) => c.id === id)?.full_name || "—";
  const staffName = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "—";
  const withState = rows.map((r) => ({ ...r, state: checkinState(r, now) }));
  const count = (f: Filter) => withState.filter((r) => f === "all" || (f === "exceptions" ? r.exception_by : r.state === f)).length;
  const shown = withState.filter((r) => filter === "all" || (filter === "exceptions" ? r.exception_by : r.state === filter));
  const low = evaluations.filter((e) => e.rating < 4);
  const average = evaluations.length ? (evaluations.reduce((sum, e) => sum + e.rating, 0) / evaluations.length).toFixed(1) : "—";
  const activeClients = clients.filter((c) => c.status === "active");
  const coaches = staff.filter((s) => ["admin", "trainer", "nutrition_coach"].includes(s.role));

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        <Link href="/admin" className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link>
        <PageTitle eyebrow="Admin" title={t("policy.title")} subtitle={t("policy.subtitle")} />
        {message ? <p role="status" className="mb-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
        {!admin ? <p className="mb-4 text-sm text-zinc-300">{t("policy.readOnly")}</p> : null}

        <section className="rounded-3xl border border-white/10 bg-[#121212] px-4">
          <ul className="divide-y divide-white/10">
            {FEATURES.map((feature) => {
              const policy = policies.find((p) => p.feature === feature);
              return (
                <li key={feature} className="py-4">
                  <h2 className="text-lg font-semibold">{t(`policy.${feature}`)}</h2>
                  <p className="mt-0.5 text-sm leading-6 text-zinc-300">{t(`policy.${feature}Hint` as MessageKey)}</p>
                  <div role="radiogroup" aria-label={t(`policy.${feature}`)} className="mt-3 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.06] p-1">
                    {MODES.map((mode) => (
                      <button key={mode} type="button" role="radio" aria-checked={policy?.mode === mode} disabled={!admin || busy} onClick={() => policy?.mode !== mode && change(feature, mode)}
                        className={`min-h-12 rounded-xl text-sm font-bold ${policy?.mode === mode ? (mode === "off" ? "bg-white text-black" : "bg-yellow-400 text-black") : "text-zinc-300"}`}>{t(`policy.${mode}`)}</button>
                    ))}
                  </div>
                  {feature === "dual_qr" ? (
                    <form className="mt-3 grid grid-cols-2 gap-3" onSubmit={(e) => { e.preventDefault(); void run(() => supabase.from("app_policies").update({ code_minutes: Number(times.code), record_minutes: Number(times.record) }).eq("feature", "dual_qr")); }}>
                      <label className="flex flex-col justify-end text-sm text-zinc-300">{t("policy.codeMinutes")}<input inputMode="numeric" disabled={!admin} value={times.code} onChange={(e) => setTimes({ ...times, code: e.target.value.replace(/\D/g, "") })} className={input} /></label>
                      <label className="flex flex-col justify-end text-sm text-zinc-300">{t("policy.recordMinutes")}<input inputMode="numeric" disabled={!admin} value={times.record} onChange={(e) => setTimes({ ...times, record: e.target.value.replace(/\D/g, "") })} className={input} /></label>
                      {admin && policy && (times.code !== String(policy.code_minutes) || times.record !== String(policy.record_minutes)) ? <button type="submit" disabled={busy} className="col-span-2 min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black">{t("common.save")}</button> : null}
                    </form>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        <section className={card}>
          <h2 className="text-lg font-semibold">{t("policy.groupTitle")} · {group.length}</h2>
          {group.length ? (
            <ul className="mt-2 divide-y divide-white/10">
              {group.map((id) => (
                <li key={id} className="flex min-h-12 items-center justify-between gap-3">
                  <span className="min-w-0 truncate">{clientName(id)}{clients.find((c) => c.id === id)?.profile_id ? "" : <span className="text-sm text-amber-200"> · {t("policy.noLogin")}</span>}</span>
                  {admin ? <button type="button" disabled={busy} onClick={() => void run(() => supabase.from("app_policy_clients").delete().eq("client_id", id))} className="min-h-12 px-2 text-sm font-semibold text-rose-200">{t("policy.remove")}</button> : null}
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm text-zinc-300">{t("policy.groupEmpty")}</p>}
          {admin ? (
            <div className="mt-3 flex gap-2">
              <select aria-label={t("checkin.chooseClient")} value={adding} onChange={(e) => setAdding(e.target.value)} className={`${input} mt-0`}>
                <option value="">{t("checkin.chooseClient")}</option>
                {activeClients.filter((c) => c.profile_id && !group.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}
              </select>
              <button type="button" disabled={!adding || busy} onClick={() => void run(() => supabase.from("app_policy_clients").insert({ client_id: adding })).then(() => setAdding(""))} className="min-h-12 shrink-0 rounded-2xl bg-yellow-400 px-5 text-sm font-black text-black disabled:opacity-40">{t("policy.add")}</button>
            </div>
          ) : null}
        </section>

        {admin ? (
          <section className={card}>
            <h2 className="text-lg font-semibold">{t("policy.exceptionTitle")}</h2>
            <p className="mt-0.5 text-sm leading-6 text-zinc-300">{t("policy.exceptionHint")}</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm text-zinc-300">{t("common.client")}<select value={exception.clientId} onChange={(e) => setException({ ...exception, clientId: e.target.value })} className={input}><option value="">{t("checkin.chooseClient")}</option>{activeClients.filter((c) => c.profile_id).map((c) => <option key={c.id} value={c.id}>{c.full_name}</option>)}</select></label>
              <label className="text-sm text-zinc-300">{t("policy.coach")}<select value={exception.staffId} onChange={(e) => setException({ ...exception, staffId: e.target.value })} className={input}><option value="">—</option>{coaches.map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}</select></label>
              <label className="text-sm text-zinc-300 sm:col-span-2">{t("policy.reason")}<input maxLength={500} value={exception.reason} onChange={(e) => setException({ ...exception, reason: e.target.value })} className={input} /></label>
            </div>
            <button type="button" disabled={busy} onClick={() => void openException()} className="mt-3 min-h-12 w-full rounded-2xl border border-yellow-400 text-sm font-black text-yellow-300 disabled:opacity-40">{t("policy.exceptionOpen")}</button>
          </section>
        ) : null}

        <section className={card}>
          <h2 className="text-lg font-semibold">{t("policy.recent")}</h2>
          <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-1">
            {(["all", ...STATES, "exceptions"] as Filter[]).map((f) => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${filter === f ? "bg-white text-black" : "border border-white/20 text-zinc-200"}`}>
                {t(f === "all" ? "policy.filterAll" : f === "exceptions" ? "policy.exceptions" : (`policy.state.${f}` as MessageKey))} {count(f)}
              </button>
            ))}
          </div>
          {shown.length ? (
            <ul className="mt-2 divide-y divide-white/10">
              {shown.slice(0, 100).map((r) => (
                <li key={r.id} className="py-3 text-sm">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-base font-semibold">{clientName(r.client_id)}</span>
                    <span className={`shrink-0 font-semibold ${r.state === "recorded" ? "text-emerald-300" : r.state === "lapsed" ? "text-rose-200" : "text-zinc-300"}`}>{t(`policy.state.${r.state}` as MessageKey)}</span>
                  </div>
                  <p className="mt-0.5 text-zinc-300">{staffName(r.staff_id)}{r.staff_assigned ? "" : ` (${t("policy.notAssigned")})`} · {date(r.created_at, { weekday: "short", day: "numeric", month: "short" })} {time(r.verified_at || r.created_at)}</p>
                  {r.exception_by ? <p className="mt-0.5 text-amber-200">{t("policy.exceptions")}: {r.exception_reason} · {staffName(r.exception_by)}</p> : null}
                </li>
              ))}
            </ul>
          ) : <p className="mt-3 text-sm text-zinc-300">{t("policy.none")}</p>}
        </section>

        <section className={card}>
          <h2 className="text-lg font-semibold">{t("policy.ratings")}</h2>
          <dl className="mt-3 grid grid-cols-4 gap-2 text-center">
            {([["policy.average", average], ["policy.rated", evaluations.length], ["policy.missing", missing.length], ["policy.low", low.length]] as [MessageKey, string | number][]).map(([label, value]) => (
              <div key={label} className="flex flex-col-reverse"><dt className="text-xs text-zinc-300">{t(label)}</dt><dd className="text-2xl font-semibold tabular-nums">{value}</dd></div>
            ))}
          </dl>
          <ul className="mt-3 divide-y divide-white/10">
            {low.slice(0, 50).map((e) => (
              <li key={e.session_history_id} className="py-3 text-sm leading-6">
                <p className="text-base font-semibold">{e.rating}/5 · {clientName(e.session_history?.client_id)}</p>
                <p className="text-zinc-300">{staffName(e.staff_id)} · {date(e.created_at, { day: "numeric", month: "short" })} · {e.reasons.map((r) => t(`eval.reason.${r}` as MessageKey)).join(", ")}</p>
                <p className="mt-1">{e.explanation}</p>
                {e.next_adjustment ? <p className="mt-1 text-yellow-200">{t("policy.next")}: {e.next_adjustment}</p> : null}
              </li>
            ))}
            {missing.slice(0, 50).map((m) => (
              <li key={m.id} className="flex justify-between gap-3 py-3 text-sm"><span className="min-w-0 truncate">{m.client_name} · {staffName(m.staff_id)}</span><span className="shrink-0 text-amber-200">{t("policy.missing")} · {date(m.recorded_at, { day: "numeric", month: "short" })}</span></li>
            ))}
          </ul>
        </section>
      </div>
    </main>
  );
}
