"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { businessDate, businessDayStartIso, currentPackage } from "@/lib/businessTime";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { isCadTransaction } from "@/lib/money";
import { fetchAllPages } from "@/lib/paginate";
import {
  addDays, buildBusinessReportHtml, buildClientExportRows, buildSessionReportHtml, downloadCsv, downloadFile, formatDateTime, getClientSourceLabel, getDateKey, getDaysUntil, getPackageNumbers,
  getPeriodRange, getSourceLabel, getStaffName, getTransactionTypeLabel, isDateInRange, isHeld, isMissed, isNutrition, sessionTypeLabel, toNumber,
  type BusinessTransaction, type ClientPurchaseRow, type ClientRow, type PeriodMode, type PeriodRange, type ProfileRow, type ReportData, type SessionHistoryRow, type SessionPackageRow,
} from "@/lib/reportExports";
import { sessionPlainText } from "@/lib/sessionRecord";
import { supabase } from "@/lib/supabaseClient";

type Money = BusinessTransaction & { accounting_month: string | null; report_group: string | null; finance_accounts?: { currency?: string | null } | null };
type Rating = { staff_id: string | null; rating: number };
type Loaded = ReportData & { sales: number; previousSales: number; feedback: Rating[]; selfRatings: Rating[] };
type Tab = "business" | "sessions" | "clients";

const TABS: { id: Tab; label: MessageKey }[] = [
  { id: "business", label: "report.tabBusiness" },
  { id: "sessions", label: "report.tabSessions" },
  { id: "clients", label: "report.tabClients" },
];
const field = "min-h-11 rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const card = "rounded-3xl border border-white/10 bg-[#121212] p-4";
const total = (rows: { amount: number | string | null }[]) => rows.reduce((sum, row) => sum + (toNumber(row.amount) ?? 0), 0);
const mean = (rows: Rating[]) => (rows.length ? (rows.reduce((sum, row) => sum + row.rating, 0) / rows.length).toFixed(1) : "–");

/** The same number of days (or the same calendar unit) just before. */
function previousRange(mode: PeriodMode, range: PeriodRange) {
  const [year, month] = range.startDate.split("-").map(Number);
  if (mode === "month") return getPeriodRange("month", month === 1 ? year - 1 : year, month === 1 ? 12 : month - 1, "", "").range!;
  if (mode === "year") return getPeriodRange("year", year - 1, 1, "", "").range!;
  const days = Math.round((Date.parse(range.endDateExclusive) - Date.parse(range.startDate)) / 86400000);
  return getPeriodRange("custom", 2020, 1, addDays(range.startDate, -days), addDays(range.startDate, -1)).range!;
}

const MONEY = "id, transaction_type, source, title, amount, notes, transaction_date, accounting_month, report_group, created_at, finance_accounts(currency)";
/** Rows in CAD only: amounts of other currencies are never added together. */
async function moneyRows(column: "transaction_date" | "accounting_month", range: PeriodRange, salesOnly: boolean) {
  const rows = await fetchAllPages<Money>((from, to) => {
    let query = supabase.from("business_transactions").select(MONEY).gte(column, range.startDate).lt(column, range.endDateExclusive);
    if (salesOnly) query = query.eq("transaction_type", "income").eq("report_group", "sales_revenue");
    return query.order("transaction_date").order("created_at").order("id").range(from, to) as unknown as PromiseLike<{ data: Money[] | null; error: { message: string } | null }>;
  });
  return rows.filter(isCadTransaction);
}
const everything = <T extends { id: string }>(table: string, columns: string) =>
  fetchAllPages<T>((from, to) => supabase.from(table).select(columns).order("created_at", { ascending: false }).order("id").range(from, to) as unknown as PromiseLike<{ data: T[] | null; error: { message: string } | null }>);

async function loadReport(mode: PeriodMode, range: PeriodRange): Promise<Loaded> {
  // Sales follow the accounting month, like the Revenue page; a free date range has no month.
  const column = mode === "custom" ? "transaction_date" : "accounting_month";
  const [transactions, sales, previous, sessions, clients, packages, purchases, profiles, feedback, selfRatings] = await Promise.all([
    moneyRows("transaction_date", range, false),
    moneyRows(column, range, true),
    moneyRows(column, previousRange(mode, range), true),
    fetchAllPages<SessionHistoryRow>((from, to) =>
      supabase.from("session_history").select("id, client_id, trainer_id, status, message, trainer_note, session_topic, session_content, session_type, session_mode, remaining_after, created_at")
        .gte("created_at", range.startIso).lt("created_at", range.endIso).order("created_at").order("id").range(from, to)),
    everything<ClientRow>("clients", "id, client_code, full_name, email, phone, gender, status, client_source, client_source_other, assigned_trainer_id, assigned_nutrition_coach_id, created_at"),
    everything<SessionPackageRow>("session_packages", "id, client_id, package_name, total_sessions, used_sessions, remaining_sessions, package_value, status, starts_at, expires_at, created_at"),
    everything<ClientPurchaseRow>("client_purchases", "id, client_id, plan_name, session_count, price, amount_paid, balance_due, debt_deadline, purchase_type, status, created_at"),
    supabase.from("profiles").select("id, full_name, email, role").in("role", ["trainer", "nutrition_coach", "admin", "manager", "deactivated"]).order("full_name"),
    // Missing until the feedback migration has run: the column then shows a dash.
    supabase.from("session_feedback").select("staff_id, rating").gte("created_at", range.startIso).lt("created_at", range.endIso).limit(1000),
    supabase.from("session_evaluations").select("staff_id, rating").gte("created_at", range.startIso).lt("created_at", range.endIso).limit(1000),
  ]);
  if (profiles.error) throw new Error(profiles.error.message);
  return {
    transactions, sessions, clients, packages, purchases, profiles: (profiles.data || []) as ProfileRow[], sales: total(sales), previousSales: total(previous),
    feedback: (feedback.data || []) as Rating[], selfRatings: (selfRatings.data || []) as Rating[],
  };
}

export default function ReportsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const today = businessDate();
  const [ready, setReady] = useState(false);
  const [tab, setTab] = useState<Tab>("business");
  const [mode, setMode] = useState<PeriodMode>("month");
  const [year, setYear] = useState(Number(today.slice(0, 4)));
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [start, setStart] = useState(`${today.slice(0, 8)}01`);
  const [end, setEnd] = useState(today);
  const [result, setResult] = useState<{ key: string; data: Loaded | null; error: string }>({ key: "", data: null, error: "" });

  const { range } = useMemo(() => getPeriodRange(mode, year, month, start, end), [mode, year, month, start, end]);
  const key = range ? `${mode} ${range.startDate} ${range.endDateExclusive}` : "";

  useEffect(() => {
    void getCurrentUserRole().then(({ user, role }) => {
      if (!user) return router.push("/login");
      if (role !== "admin" && role !== "manager") return router.push("/");
      setReady(true);
    });
  }, [router]);

  useEffect(() => {
    if (!ready || !range) return;
    let live = true;
    // A short wait, so holding an arrow or typing a date does not load every step.
    const timer = window.setTimeout(() => {
      loadReport(mode, range)
        .then((data) => live && setResult({ key, data, error: "" }))
        .catch((error) => live && setResult({ key, data: null, error: error instanceof Error ? error.message : String(error) }));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [ready, mode, range, key]);

  function step(by: 1 | -1) {
    if (mode === "year") return setYear(year + by);
    const next = new Date(Date.UTC(year, month - 1 + by, 15));
    setYear(next.getUTCFullYear());
    setMonth(next.getUTCMonth() + 1);
  }

  const { lang, date } = useI18n();
  const label = !range ? t("report.badRange")
    : mode === "month" ? new Date(`${range.startDate}T12:00:00Z`).toLocaleDateString(lang === "vi" ? "vi-VN" : "en-CA", { month: "long", year: "numeric", timeZone: "UTC" })
    : mode === "year" ? String(year)
    : `${date(start, { day: "numeric", month: "short", year: "numeric" })} – ${date(end, { day: "numeric", month: "short", year: "numeric" })}`;
  const data = result.key === key ? result.data : null;

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-6">
      <div className="mx-auto max-w-5xl">
        <Link href="/admin" className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← Admin</Link>
        <PageTitle title={t("report.title")} subtitle={t("report.subtitle")} />

        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div role="radiogroup" aria-label={t("report.title")} className="grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.06] p-1">
            {(["month", "year", "custom"] as const).map((m) => <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={`min-h-11 rounded-xl px-4 text-sm font-bold ${mode === m ? "bg-white text-black" : "text-zinc-300"}`}>{t(`report.${m}`)}</button>)}
          </div>
          {mode === "custom" ? (
            <div className="flex flex-wrap gap-2">
              <label className="flex items-center gap-2 text-sm text-zinc-300">{t("report.from")}<input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} className={field} /></label>
              <label className="flex items-center gap-2 text-sm text-zinc-300">{t("report.to")}<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className={field} /></label>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <button type="button" aria-label={t("report.prev")} onClick={() => step(-1)} className="h-11 w-11 rounded-xl border border-white/20 text-lg">‹</button>
              <p aria-live="polite" className="min-w-44 text-center text-base font-semibold first-letter:uppercase">{label}</p>
              <button type="button" aria-label={t("report.next")} onClick={() => step(1)} className="h-11 w-11 rounded-xl border border-white/20 text-lg">›</button>
            </div>
          )}
        </div>
        {!range ? <p role="alert" className="mb-4 text-sm text-rose-200">{t("report.badRange")}</p> : null}

        <nav aria-label={t("report.title")} className="mb-5 flex gap-1 border-b border-white/10">
          {TABS.map((item) => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)} className={`min-h-12 border-b-[3px] px-3 text-sm font-bold ${tab === item.id ? "border-yellow-400 text-yellow-300" : "border-transparent text-zinc-300"}`}>{t(item.label)}</button>)}
        </nav>

        {result.key === key && result.error ? <p role="alert" className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{t("report.failed", { message: result.error })}</p>
          : !range ? null
          : !data ? <PageSkeleton />
          : tab === "business" ? <Business data={data} range={range} mode={mode} />
          : tab === "sessions" ? <Sessions data={data} range={range} />
          : <Clients data={data} range={range} />}
      </div>
    </main>
  );
}

function Stats({ items }: { items: [string, string | number, string?][] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-4">
      {items.map(([label, value, note]) => (
        <div key={label}>
          <dt className="text-sm text-zinc-300">{label}</dt>
          <dd className="mt-0.5 text-2xl font-semibold tabular-nums">{value}</dd>
          {note ? <dd className="text-sm text-zinc-400">{note}</dd> : null}
        </div>
      ))}
    </dl>
  );
}

function Bars({ title, rows, format = String }: { title: string; rows: [string, number][]; format?: (value: number) => string }) {
  const { t } = useI18n();
  const max = Math.max(1, ...rows.map(([, value]) => value));
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {rows.length ? (
        <ul className="mt-3 space-y-3">
          {rows.map(([label, value]) => (
            <li key={label} className="text-sm">
              <div className="flex justify-between gap-3"><span className="min-w-0 truncate">{label}</span><span className="shrink-0 font-semibold tabular-nums">{format(value)}</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-yellow-400" style={{ width: `${(Math.max(0, value) / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      ) : <p className="mt-2 text-sm text-zinc-300">{t("report.none")}</p>}
    </section>
  );
}

function Downloads({ files }: { files: [MessageKey, () => void][] }) {
  const { t } = useI18n();
  return (
    <section aria-label={t("report.download")} className="flex flex-wrap gap-2">
      {files.map(([label, run]) => <button key={label} type="button" onClick={run} className="min-h-11 rounded-xl border border-white/20 px-4 text-sm font-semibold hover:border-yellow-400 hover:text-yellow-300">↓ {t(label)}</button>)}
    </section>
  );
}

const grouped = <T,>(rows: T[], key: (row: T) => string, value: (row: T) => number) => {
  const sums = new Map<string, number>();
  for (const row of rows) sums.set(key(row), (sums.get(key(row)) || 0) + value(row));
  return [...sums.entries()].sort((a, b) => b[1] - a[1]);
};

const SOURCE_VI: Record<string, string> = {
  package_payment: "Tiền gói tập", package_sale: "Bán gói tập", sales_service_revenue: "Bán hàng, dịch vụ", debt_payment: "Khách trả nợ", membership: "Membership", personal_training: "Tập với PT",
  merchandise: "Bán hàng hoá", rent: "Thuê mặt bằng", payroll: "Lương", utilities: "Điện nước", marketing: "Marketing", equipment: "Thiết bị", management_expense: "Chi phí quản lý",
  other_operating_expense: "Chi phí hoạt động khác", selling_expense: "Chi phí bán hàng", manual: "Nhập tay", other: "Khác",
};

function Business({ data, range, mode }: { data: Loaded; range: PeriodRange; mode: PeriodMode }) {
  const { t, lang, money } = useI18n();
  const sourceName = (row: BusinessTransaction) => (lang === "vi" && SOURCE_VI[row.source || "manual"]) || getSourceLabel(row.source);
  const income = data.transactions.filter((row) => row.transaction_type === "income");
  const expense = data.transactions.filter((row) => row.transaction_type === "expense");
  // Deactivated clients are left out, as on the dashboard and the revenue page.
  const closed = new Set(data.clients.filter((c) => c.status === "inactive").map((c) => c.id));
  const debts = data.purchases.filter((p) => (toNumber(p.balance_due) ?? 0) > 0 && !closed.has(p.client_id));
  const overdue = debts.filter((p) => (getDaysUntil(p.debt_deadline) ?? 0) < 0).length;
  const amount = (row: BusinessTransaction) => toNumber(row.amount) ?? 0;
  return (
    <div className="space-y-4">
      <section className={card}>
        <Stats items={[
          [t("report.sales"), money(data.sales), t("report.previous", { amount: money(data.previousSales) })],
          [t("report.cashIn"), money(total(income))],
          [t("report.cashOut"), money(total(expense))],
          [t("report.net"), money(total(income) - total(expense))],
          [t("report.debt"), money(debts.reduce((sum, p) => sum + (toNumber(p.balance_due) ?? 0), 0)), t("report.debtNote", { count: overdue })],
        ]} />
        <p className="mt-4 text-sm leading-6 text-zinc-400">{t("report.sales")}: {t(mode === "custom" ? "report.salesNoteDays" : "report.salesNote")} {t("report.cashNote")}</p>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <Bars title={t("report.bySource")} rows={grouped(income, sourceName, amount)} format={money} />
        <Bars title={t("report.byExpense")} rows={grouped(expense, sourceName, amount)} format={money} />
      </div>
      <Downloads files={[
        ["report.dlBusiness", () => downloadFile(`FXA-Business-Report-${range.fileLabel}.html`, buildBusinessReportHtml({ range, generatedAt: formatDateTime(new Date().toISOString()), data }), "text/html;charset=utf-8;")],
        ["report.dlTransactions", () => downloadCsv(`FXA-Transactions-${range.fileLabel}.csv`, ["Date", "Type", "Source", "Description", "Amount (CAD)", "Notes", "Created At"],
          data.transactions.map((row) => [row.transaction_date, getTransactionTypeLabel(row.transaction_type), getSourceLabel(row.source), row.title || "", toNumber(row.amount) ?? 0, row.notes || "", formatDateTime(row.created_at)]))],
      ]} />
    </div>
  );
}

function Sessions({ data, range }: { data: Loaded; range: PeriodRange }) {
  const { t, date } = useI18n();
  const [coach, setCoach] = useState("all");
  const people = new Map(data.profiles.map((p) => [p.id, p]));
  const coachName = (id: string | null) => (id ? getStaffName(people.get(id)) : t("report.manual"));
  const mine = (id: string | null) => coach === "all" || id === coach;
  const sessions = data.sessions.filter((s) => mine(s.trainer_id));
  const held = sessions.filter(isHeld);
  const training = held.filter((s) => !isNutrition(s));
  const coaches = [...new Set(data.sessions.map((s) => s.trainer_id))].map((id) => {
    const rows = data.sessions.filter((s) => s.trainer_id === id);
    const done = rows.filter(isHeld);
    return {
      id, name: coachName(id), held: done.length, nutrition: done.filter(isNutrition).length, online: done.filter((s) => s.session_mode === "online").length, missed: rows.filter(isMissed).length,
      clients: new Set(done.map((s) => s.client_id).filter(Boolean)).size, feedback: data.feedback.filter((f) => f.staff_id === id), self: data.selfRatings.filter((f) => f.staff_id === id),
    };
  }).sort((a, b) => b.held - a.held);

  // One bar a day, or a month for longer periods.
  const byMonth = Date.parse(range.endDateExclusive) - Date.parse(range.startDate) > 62 * 86400000;
  const buckets = new Map<string, number>();
  for (let day = range.startDate; day < range.endDateExclusive; day = addDays(day, 1)) buckets.set(byMonth ? day.slice(0, 7) : day, 0);
  for (const s of held) {
    const day = getDateKey(s.created_at);
    const bucket = byMonth ? day.slice(0, 7) : day;
    if (buckets.has(bucket)) buckets.set(bucket, buckets.get(bucket)! + 1);
  }
  const bars = [...buckets.entries()];
  const max = Math.max(1, ...bars.map(([, n]) => n));
  const bucketName = (bucket: string) => date(byMonth ? `${bucket}-15` : bucket, byMonth ? { month: "short", year: "numeric" } : { weekday: "short", day: "numeric", month: "short" });
  const clientOf = new Map(data.clients.map((c) => [c.id, c]));
  const file = coach === "all" ? "all-staff" : coachName(coach).toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-");

  return (
    <div className="space-y-4">
      <select aria-label={t("report.coach")} value={coach} onChange={(e) => setCoach(e.target.value)} className={field}>
        <option value="all">{t("report.allCoaches")}</option>
        {coaches.filter((c) => c.id).map((c) => <option key={c.id} value={c.id!}>{c.name}</option>)}
      </select>
      <section className={card}>
        <Stats items={[
          [t("report.held"), held.length],
          [t("report.training"), training.length, `${t("report.offline")} ${training.filter((s) => s.session_mode === "offline").length} · ${t("report.online")} ${training.filter((s) => s.session_mode === "online").length} · ${t("report.unset")} ${training.filter((s) => !s.session_mode).length}`],
          [t("report.nutrition"), held.length - training.length],
          [t("report.clientsTrained"), new Set(held.map((s) => s.client_id).filter(Boolean)).size],
          [t("report.missed"), sessions.filter(isMissed).length],
          [t("report.adjusted"), sessions.filter((s) => s.status === "manual_subtract").length],
        ]} />
      </section>
      <section className={card}>
        <h2 className="text-lg font-semibold">{t("report.perDay")}</h2>
        <div role="img" aria-label={bars.map(([bucket, n]) => `${bucketName(bucket)}: ${n}`).join("; ")} className="mt-4 flex h-36 items-end gap-0.5 sm:gap-1">
          {bars.map(([bucket, n]) => (
            <div key={bucket} title={`${bucketName(bucket)}: ${n}`} className="flex h-full min-w-0 flex-1 flex-col justify-end">
              {n && bars.length <= 31 ? <span className="text-center text-[10px] tabular-nums text-zinc-300">{n}</span> : null}
              <div className="rounded-t bg-yellow-400" style={{ height: `${(n / max) * 85}%`, minHeight: n ? 2 : 0 }} />
            </div>
          ))}
        </div>
        <div className="mt-1 flex justify-between border-t border-white/20 pt-1 text-xs text-zinc-400"><span>{bucketName(bars[0][0])}</span><span>{bucketName(bars[bars.length - 1][0])}</span></div>
      </section>
      {coach === "all" ? (
        <section className={`${card} overflow-x-auto`}>
          <h2 className="text-lg font-semibold">{t("report.byCoach")}</h2>
          {coaches.length ? (
            <table className="mt-3 w-full min-w-[640px] text-left text-sm">
              <thead className="text-zinc-400"><tr>{(["report.coach", "report.held", "report.nutrition", "report.online", "report.missed", "report.clients", "report.feedback", "report.selfRating"] as const).map((h, i) => <th key={h} scope="col" className={`py-2 pr-3 font-medium ${i ? "text-right" : ""}`}>{t(h)}</th>)}</tr></thead>
              <tbody className="divide-y divide-white/10">
                {coaches.map((c) => (
                  <tr key={c.id || "manual"}>
                    <th scope="row" className="py-3 pr-3 font-semibold">{c.name}</th>
                    {[c.held, c.nutrition, c.online, c.missed, c.clients, c.feedback.length ? `${mean(c.feedback)} (${c.feedback.length})` : "–", c.self.length ? `${mean(c.self)} (${c.self.length})` : "–"].map((value, i) => <td key={i} className="py-3 pr-3 text-right tabular-nums">{value}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="mt-2 text-sm text-zinc-300">{t("report.none")}</p>}
        </section>
      ) : null}
      <Downloads files={[
        ["report.dlSession", () => downloadFile(`FXA-Session-Report-${range.fileLabel}-${file}.html`, buildSessionReportHtml({ range, generatedAt: formatDateTime(new Date().toISOString()), sessions, clients: data.clients, profiles: data.profiles, selectedStaffName: coach === "all" ? "All PTs and coaches" : coachName(coach) }), "text/html;charset=utf-8;")],
        ["report.dlSessions", () => downloadCsv(`FXA-Sessions-${range.fileLabel}-${file}.csv`, ["Date / Time", "Client Code", "Client Name", "PT / Coach", "Type", "Status", "Remaining After", "Message", "Record"],
          sessions.map((s) => [formatDateTime(s.created_at), clientOf.get(s.client_id || "")?.client_code || "-", clientOf.get(s.client_id || "")?.full_name || "Unknown Client", coachName(s.trainer_id), sessionTypeLabel(s), s.status, s.remaining_after ?? "", s.message || "", sessionPlainText(s)]))],
      ]} />
    </div>
  );
}

function Clients({ data, range }: { data: Loaded; range: PeriodRange }) {
  const { t } = useI18n();
  const active = data.clients.filter((c) => c.status === "active");
  const fresh = data.clients.filter((c) => isDateInRange(c.created_at, range));
  const trained = new Set(data.sessions.filter(isHeld).map((s) => s.client_id));
  const packages = new Map<string, SessionPackageRow[]>();
  for (const p of data.packages) packages.set(p.client_id, [...(packages.get(p.client_id) || []), p]);
  const left = (c: ClientRow) => getPackageNumbers(currentPackage(packages.get(c.id) || [])).remainingSessions;
  // Someone who joined after the period could not have trained in it.
  const idle = active.filter((c) => !trained.has(c.id) && (!c.created_at || Date.parse(c.created_at) < Date.parse(businessDayStartIso(range.endDateExclusive))));
  const people = new Map(data.profiles.map((p) => [p.id, p]));
  return (
    <div className="space-y-4">
      <section className={card}>
        <Stats items={[
          [t("report.active"), active.length],
          [t("report.newClients"), fresh.length],
          [t("report.clientsTrained"), trained.size],
          [t("report.renewSoon"), active.filter((c) => left(c) > 0 && left(c) <= 10).length],
          [t("report.outOfSessions"), active.filter((c) => left(c) <= 0).length],
          [t("report.inactive"), data.clients.filter((c) => c.status === "inactive").length],
        ]} />
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <Bars title={t("report.sources")} rows={grouped(fresh, (c) => getClientSourceLabel(c.client_source, c.client_source_other), () => 1)} />
        <section className={card}>
          <h2 className="text-lg font-semibold">{t("report.idle")} <span className="font-normal text-zinc-400">({idle.length})</span></h2>
          {idle.length ? (
            <ul className="mt-2 max-h-96 divide-y divide-white/10 overflow-y-auto">
              {idle.map((c) => <li key={c.id}><Link href={`/admin/clients/${c.id}`} className="flex min-h-12 items-center justify-between gap-3 text-sm hover:text-yellow-300"><span className="min-w-0 truncate font-semibold">{c.full_name}{c.email ? <span className="block truncate font-normal text-zinc-400">{c.email}</span> : null}</span><span className="shrink-0 text-zinc-400">{getStaffName(people.get(c.assigned_trainer_id || ""))}</span></Link></li>)}
            </ul>
          ) : <p className="mt-2 text-sm text-zinc-300">{t("report.idleNone")}</p>}
        </section>
      </div>
      <Downloads files={[["report.dlClients", () => downloadCsv(`FXA-Clients-${businessDate()}.csv`,
        ["Client Code", "Full Name", "Email", "Phone", "Status", "Source", "Personal Trainer", "Nutrition Coach", "Package", "Start Date", "Expire Date", "Total Sessions", "Used Sessions", "Remaining Sessions", "Package Value", "Latest Purchase Type", "Amount Paid", "Balance Due", "Debt Deadline", "Created At"],
        buildClientExportRows(data).map((r) => [r.clientCode, r.fullName, r.email, r.phone, r.status, r.source, r.personalTrainer, r.nutritionCoach, r.packageName, r.startDate, r.expireDate, r.totalSessions, r.usedSessions, r.remainingSessions, r.packageValue ?? "", r.latestPurchaseType, r.amountPaid ?? "", r.balanceDue ?? "", r.debtDeadline, r.createdAt]))]]} />
    </div>
  );
}
