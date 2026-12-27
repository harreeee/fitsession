// Period rules, labels, CSV and print-ready HTML of the admin reports.
import { businessDate, businessDayStartIso, formatBusinessDate, formatBusinessDateTime } from "@/lib/businessTime";
import { sessionPlainText } from "@/lib/sessionRecord";

export type PeriodMode = "month" | "year" | "custom";

export type BusinessTransaction = {
  id: string;
  transaction_type: "income" | "expense" | "cash_adjustment";
  source: string | null;
  title: string | null;
  amount: number | string | null;
  notes: string | null;
  transaction_date: string;
  created_at: string | null;
};

export type SessionHistoryRow = {
  id: string;
  client_id: string | null;
  trainer_id: string | null;
  status: string;
  message: string | null;
  trainer_note: string | null;
  session_topic?: string | null;
  session_content?: string | null;
  session_type?: string | null;
  session_mode?: string | null;
  remaining_after: number | null;
  created_at: string | null;
};

export type ClientRow = {
  id: string;
  client_code: string | null;
  full_name: string;
  email: string | null;
  phone: string | null;
  gender: string | null;
  status: string | null;
  client_source: string | null;
  client_source_other: string | null;
  assigned_trainer_id: string | null;
  assigned_nutrition_coach_id: string | null;
  created_at: string | null;
};

export type SessionPackageRow = {
  id: string;
  client_id: string;
  package_name: string | null;
  total_sessions: number | null;
  used_sessions: number | null;
  remaining_sessions: number | null;
  package_value: number | null;
  status: string | null;
  starts_at: string | null;
  expires_at: string | null;
  created_at: string | null;
};

export type ClientPurchaseRow = {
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

export type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
};

export type ReportData = {
  transactions: BusinessTransaction[];
  sessions: SessionHistoryRow[];
  clients: ClientRow[];
  packages: SessionPackageRow[];
  purchases: ClientPurchaseRow[];
  profiles: ProfileRow[];
};

type ClientExportRow = {
  clientCode: string;
  fullName: string;
  email: string;
  phone: string;
  status: string;
  source: string;
  personalTrainer: string;
  nutritionCoach: string;
  packageName: string;
  startDate: string;
  expireDate: string;
  totalSessions: number;
  usedSessions: number;
  remainingSessions: number;
  packageValue: number | null;
  latestPurchaseType: string;
  amountPaid: number | null;
  balanceDue: number | null;
  debtDeadline: string;
  createdAt: string;
};

export type PeriodRange = {
  startDate: string;
  endDateExclusive: string;
  startIso: string;
  endIso: string;
  label: string;
  fileLabel: string;
};

type PeriodRangeState = {
  range: PeriodRange | null;
  error: string;
};

export const MONTH_OPTIONS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** A session that took place. */
export const isHeld = (row: { status: string | null }) => row.status === "success" || row.status === "completed";
/** Booked and used, but the client was not there. */
export const isMissed = (row: { status: string | null }) => row.status === "no_show" || row.status === "late_cancel";
export const isNutrition = (row: { session_type?: string | null }) => row.session_type === "nutrition_follow_up";
export const sessionTypeLabel = (row: { session_type?: string | null; session_mode?: string | null }) =>
  isNutrition(row) ? "Nutrition follow-up" : row.session_mode === "online" ? "Training, online" : row.session_mode === "offline" ? "Training, in studio" : "Training";

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function dateString(year: number, month: number, day: number) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

export function addDays(value: string, days: number) {
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));

  return date.toISOString().slice(0, 10);
}

/** UTC instant of Toronto midnight for the given business day. */
function localDateStartIso(value: string) {
  return businessDayStartIso(value);
}

export function getPeriodRange(
  mode: PeriodMode,
  year: number,
  month: number,
  customStart: string,
  customEnd: string
): PeriodRangeState {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    return { range: null, error: "Enter a valid year between 2000 and 2100." };
  }

  let startDate = "";
  let endDateExclusive = "";
  let label = "";
  let fileLabel = "";

  if (mode === "month") {
    if (!Number.isInteger(month) || month < 1 || month > 12) {
      return { range: null, error: "Select a valid month." };
    }

    startDate = dateString(year, month, 1);
    endDateExclusive = month === 12 ? dateString(year + 1, 1, 1) : dateString(year, month + 1, 1);
    label = `${MONTH_OPTIONS[month - 1]} ${year}`;
    fileLabel = `${year}-${pad(month)}`;
  }

  if (mode === "year") {
    startDate = dateString(year, 1, 1);
    endDateExclusive = dateString(year + 1, 1, 1);
    label = String(year);
    fileLabel = String(year);
  }

  if (mode === "custom") {
    if (!customStart || !customEnd) {
      return { range: null, error: "Choose both a start date and an end date." };
    }

    if (customStart > customEnd) {
      return { range: null, error: "The start date cannot be later than the end date." };
    }

    startDate = customStart;
    endDateExclusive = addDays(customEnd, 1);
    label = `${formatDate(customStart)} to ${formatDate(customEnd)}`;
    fileLabel = `${customStart}_to_${customEnd}`;
  }

  return {
    range: {
      startDate,
      endDateExclusive,
      startIso: localDateStartIso(startDate),
      endIso: localDateStartIso(endDateExclusive),
      label,
      fileLabel,
    },
    error: "",
  };
}

export function toNumber(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === "") return null;

  const cleanValue = Number(value);
  return Number.isNaN(cleanValue) ? null : cleanValue;
}

function money(value: number | string | null | undefined) {
  const cleanValue = toNumber(value) ?? 0;

  return `$${cleanValue.toLocaleString("en-CA", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

function percent(value: number | null | undefined) {
  const cleanValue = Number(value || 0);

  return `${cleanValue.toLocaleString("en-CA", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  })}%`;
}

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  return formatBusinessDate(value.length <= 10 ? value.slice(0, 10) : value);
}

export function formatDateTime(value: string | null | undefined) {
  return formatBusinessDateTime(value);
}

function getTime(value: string | null | undefined) {
  if (!value) return 0;

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

export function getLatestByDate<T extends { created_at: string | null }>(rows: T[]) {
  if (rows.length === 0) return null;

  return [...rows].sort((a, b) => getTime(b.created_at) - getTime(a.created_at))[0];
}

export function isDateInRange(value: string | null | undefined, range: PeriodRange) {
  const time = getTime(value);
  return time >= getTime(range.startIso) && time < getTime(range.endIso);
}

export function getDateKey(value: string | null | undefined) {
  if (!value) return "";
  if (value.length <= 10) return value.slice(0, 10);

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return businessDate(date);
}

function cleanText(value: unknown) {
  return String(value ?? "").normalize("NFC");
}

function cleanCsvCell(value: unknown) {
  const text = cleanText(value);
  // A typed text must not run as a formula in Excel or Sheets; phone numbers and amounts stay as they are.
  const safe = typeof value === "string" && /^[=@\t\r]|^[+-](?![\d\s().-]*$)/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

export function downloadFile(filename: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");

  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

export function downloadCsv(filename: string, headers: string[], rows: unknown[][]) {
  const csv =
    "\uFEFF" +
    [headers, ...rows]
      .map((row) => row.map((cell) => cleanCsvCell(cell)).join(","))
      .join("\n");

  downloadFile(filename, csv, "text/csv;charset=utf-8;");
}

function escapeHtml(value: unknown) {
  return cleanText(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export function getTransactionTypeLabel(type: string | null | undefined) {
  if (type === "income") return "Income";
  if (type === "expense") return "Expense";
  if (type === "cash_adjustment") return "Cash Adjustment";
  return type || "-";
}

export function getSourceLabel(source: string | null | undefined) {
  if (!source) return "Manual";

  const labels: Record<string, string> = {
    package_sale: "Package Sale",
    membership: "Membership",
    personal_training: "Personal Training",
    debt_payment: "Debt Payment",
    merchandise: "Merchandise",
    rent: "Rent",
    payroll: "Payroll",
    utilities: "Utilities",
    marketing: "Marketing",
    equipment: "Equipment",
    manual: "Manual",
    other: "Other",
  };

  return (
    labels[source] ||
    source
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ")
  );
}

export function getClientSourceLabel(source: string | null, sourceOther: string | null) {
  if (!source) return "-";

  const labels: Record<string, string> = {
    coach: "Coach",
    google: "Google",
    facebook: "Facebook",
    instagram: "Instagram",
    direct_lead_walk_in: "Walk In",
    referral_lead: "Referral",
    other: "Other",
  };

  if (source === "other") return sourceOther ? `Other: ${sourceOther}` : "Other";
  return labels[source] || source;
}

function getPurchaseTypeLabel(value: string | null | undefined) {
  const cleanValue = String(value || "").toLowerCase();

  if (cleanValue === "new") return "New";
  if (cleanValue === "renew" || cleanValue === "renewal") return "Renew";
  if (cleanValue === "debt") return "Debt";

  return value || "-";
}

export function getPackageNumbers(packageRow: SessionPackageRow | null) {
  const totalSessions = toNumber(packageRow?.total_sessions) ?? 0;
  const usedSessions = toNumber(packageRow?.used_sessions) ?? 0;
  const savedRemaining = toNumber(packageRow?.remaining_sessions);
  const remainingSessions =
    savedRemaining !== null ? savedRemaining : Math.max(totalSessions - usedSessions, 0);

  return { totalSessions, usedSessions, remainingSessions };
}

export function getStaffName(profile: ProfileRow | null | undefined) {
  return profile?.full_name || profile?.email || "-";
}

function getStatusLabel(value: string | null | undefined) {
  return value || "-";
}

export function getDaysUntil(value: string | null | undefined) {
  if (!value || Number.isNaN(Date.parse(value.slice(0, 10)))) return null;
  return Math.round((Date.parse(value.slice(0, 10)) - Date.parse(businessDate())) / 86400000);
}

function makeProfileMap(profiles: ProfileRow[]) {
  return new Map(profiles.map((profile) => [profile.id, profile]));
}

function makeClientMap(clients: ClientRow[]) {
  return new Map(clients.map((client) => [client.id, client]));
}

export function buildClientExportRows(data: ReportData): ClientExportRow[] {
  const profileMap = makeProfileMap(data.profiles);

  return data.clients.map((client) => {
    const clientPackages = data.packages.filter((packageRow) => packageRow.client_id === client.id);
    const clientPurchases = data.purchases.filter((purchase) => purchase.client_id === client.id);
    const latestPackage = getLatestByDate(clientPackages);
    const latestPurchase = getLatestByDate(clientPurchases);
    const numbers = getPackageNumbers(latestPackage);
    const packageValue = toNumber(latestPackage?.package_value) ?? toNumber(latestPurchase?.price);
    const amountPaid = toNumber(latestPurchase?.amount_paid);
    const balanceDue = toNumber(latestPurchase?.balance_due);
    const pt = client.assigned_trainer_id ? profileMap.get(client.assigned_trainer_id) : null;
    const nc = client.assigned_nutrition_coach_id
      ? profileMap.get(client.assigned_nutrition_coach_id)
      : null;

    return {
      clientCode: client.client_code || "-",
      fullName: client.full_name || "-",
      email: client.email || "",
      phone: client.phone || "",
      status: getStatusLabel(client.status),
      source: getClientSourceLabel(client.client_source, client.client_source_other),
      personalTrainer: getStaffName(pt),
      nutritionCoach: getStaffName(nc),
      packageName: latestPackage?.package_name || latestPurchase?.plan_name || "-",
      startDate: formatDate(latestPackage?.starts_at),
      expireDate: formatDate(latestPackage?.expires_at),
      totalSessions: numbers.totalSessions,
      usedSessions: numbers.usedSessions,
      remainingSessions: numbers.remainingSessions,
      packageValue,
      latestPurchaseType: getPurchaseTypeLabel(latestPurchase?.purchase_type),
      amountPaid,
      balanceDue,
      debtDeadline: formatDate(latestPurchase?.debt_deadline),
      createdAt: formatDate(client.created_at),
    };
  });
}

function buildHtmlTable(headers: string[], rows: unknown[][], emptyText: string) {
  if (rows.length === 0) {
    return `<div class="empty">${escapeHtml(emptyText)}</div>`;
  }

  return `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (row) => `
                <tr>
                  ${row
                    .map((cell, index) => {
                      const isNumber =
                        typeof cell === "number" ||
                        String(cell).startsWith("$") ||
                        String(cell).startsWith("-$");

                      return `<td class="${isNumber && index > 0 ? "right" : ""}">${escapeHtml(cell)}</td>`;
                    })
                    .join("")}
                </tr>
              `
            )
            .join("")}
        </tbody>
      </table>
    </div>
  `;
}

function buildMoneyBarChart(
  rows: { label: string; value: number; tone?: "good" | "bad" | "warn" | "blue" }[],
  emptyText: string
) {
  if (rows.length === 0) return `<div class="empty">${escapeHtml(emptyText)}</div>`;

  const max = Math.max(...rows.map((row) => Math.abs(row.value)), 1);

  return `
    <div class="bar-chart">
      ${rows
        .map((row) => {
          const width = Math.max((Math.abs(row.value) / max) * 100, 3);
          const tone = row.tone || (row.value >= 0 ? "good" : "bad");

          return `
            <div class="bar-row">
              <div class="bar-label">${escapeHtml(row.label)}</div>
              <div class="bar-track"><div class="bar-fill ${tone}" style="width:${width}%"></div></div>
              <div class="bar-value ${tone}">${escapeHtml(money(row.value))}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function buildCountBarChart(
  rows: { label: string; value: number; tone?: "good" | "bad" | "warn" | "blue" }[],
  emptyText: string
) {
  if (rows.length === 0) return `<div class="empty">${escapeHtml(emptyText)}</div>`;

  const max = Math.max(...rows.map((row) => Math.abs(row.value)), 1);

  return `
    <div class="bar-chart">
      ${rows
        .map((row) => {
          const width = Math.max((Math.abs(row.value) / max) * 100, 3);
          const tone = row.tone || "blue";

          return `
            <div class="bar-row">
              <div class="bar-label">${escapeHtml(row.label)}</div>
              <div class="bar-track"><div class="bar-fill ${tone}" style="width:${width}%"></div></div>
              <div class="bar-value ${tone}">${escapeHtml(row.value)}</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}

function buildTrendRows(
  range: PeriodRange,
  transactions: BusinessTransaction[],
  sessions: SessionHistoryRow[]
) {
  const start = new Date(`${range.startDate}T12:00:00`);
  const end = new Date(`${range.endDateExclusive}T12:00:00`);
  const dayCount = Math.max(Math.round((end.getTime() - start.getTime()) / 86400000), 1);
  const useMonths = dayCount > 62;
  const bucketMap = new Map<string, { label: string; income: number; expenses: number; sessions: number }>();

  const ensureBucket = (dateKey: string) => {
    const key = useMonths ? dateKey.slice(0, 7) : dateKey;
    const label = useMonths
      ? new Date(`${key}-01T00:00:00`).toLocaleDateString("en-CA", {
          year: "numeric",
          month: "short",
        })
      : new Date(`${key}T00:00:00`).toLocaleDateString("en-CA", {
          month: "short",
          day: "numeric",
        });

    if (!bucketMap.has(key)) {
      bucketMap.set(key, { label, income: 0, expenses: 0, sessions: 0 });
    }

    return bucketMap.get(key)!;
  };

  if (useMonths) {
    let cursor = new Date(start.getFullYear(), start.getMonth(), 1);
    const finish = new Date(end.getFullYear(), end.getMonth(), 1);

    while (cursor < finish) {
      ensureBucket(`${cursor.getFullYear()}-${pad(cursor.getMonth() + 1)}-01`);
      cursor = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
    }
  } else {
    let cursor = range.startDate;
    while (cursor < range.endDateExclusive) {
      ensureBucket(cursor);
      cursor = addDays(cursor, 1);
    }
  }

  transactions.forEach((transaction) => {
    const dateKey = getDateKey(transaction.transaction_date);
    if (!dateKey) return;

    const bucket = ensureBucket(dateKey);
    const amount = toNumber(transaction.amount) ?? 0;

    if (transaction.transaction_type === "income") bucket.income += amount;
    if (transaction.transaction_type === "expense") bucket.expenses += amount;
  });

  sessions.forEach((session) => {
    if (!isHeld(session)) return;

    const dateKey = getDateKey(session.created_at);
    if (!dateKey) return;

    ensureBucket(dateKey).sessions += 1;
  });

  return Array.from(bucketMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, value]) => value);
}

function buildActivityChart(
  rows: { label: string; income: number; expenses: number; sessions: number }[]
) {
  if (rows.length === 0) return `<div class="empty">No activity in this period.</div>`;

  const maxMoney = Math.max(...rows.flatMap((row) => [row.income, row.expenses]), 1);
  const maxSessions = Math.max(...rows.map((row) => row.sessions), 1);

  return `
    <div class="activity-chart">
      ${rows
        .map((row) => {
          const incomeHeight = Math.max((row.income / maxMoney) * 100, row.income > 0 ? 5 : 0);
          const expenseHeight = Math.max((row.expenses / maxMoney) * 100, row.expenses > 0 ? 5 : 0);
          const sessionHeight = Math.max((row.sessions / maxSessions) * 100, row.sessions > 0 ? 5 : 0);

          return `
            <div class="activity-item" title="${escapeHtml(row.label)} | Income ${escapeHtml(
              money(row.income)
            )} | Expenses ${escapeHtml(money(row.expenses))} | Sessions ${escapeHtml(row.sessions)}">
              <div class="activity-bars">
                <div class="activity-bar income" style="height:${incomeHeight}%"></div>
                <div class="activity-bar expense" style="height:${expenseHeight}%"></div>
                <div class="activity-bar session" style="height:${sessionHeight}%"></div>
              </div>
              <div class="activity-label">${escapeHtml(row.label)}</div>
            </div>
          `;
        })
        .join("")}
    </div>
    <div class="legend">
      <span><b class="legend-income"></b> Income</span>
      <span><b class="legend-expense"></b> Expenses</span>
      <span><b class="legend-session"></b> Completed sessions</span>
    </div>
  `;
}

function buildReportStyles() {
  return `
    * { box-sizing: border-box; }
    html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    body {
      margin: 0;
      background: #eef1f5;
      color: #172033;
      font-family: Arial, "Segoe UI", Helvetica, sans-serif;
      line-height: 1.45;
    }
    .page { max-width: 1240px; margin: 0 auto; padding: 28px; }
    .report { overflow: hidden; border: 1px solid #dce1e8; border-radius: 22px; background: white; box-shadow: 0 22px 70px rgba(15, 23, 42, .11); }
    .hero { padding: 32px 36px; border-bottom: 6px solid #f3c71b; background: #111827; color: white; }
    .brand { color: #fcb426; font-size: 12px; font-weight: 800; letter-spacing: .28em; text-transform: uppercase; }
    h1 { margin: 10px 0 0; font-size: 40px; line-height: 1.08; letter-spacing: -.035em; }
    .hero p { margin: 10px 0 0; color: #cbd5e1; }
    .section { padding: 27px 34px; border-bottom: 1px solid #e5e7eb; }
    .section-title { margin: 0 0 15px; font-size: 21px; font-weight: 800; letter-spacing: -.02em; }
    .section-subtitle { margin: -7px 0 17px; color: #667085; font-size: 13px; }
    .grid-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 13px; }
    .grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 13px; }
    .card { border: 1px solid #e2e8f0; border-radius: 16px; padding: 16px; background: #f8fafc; }
    .label { font-size: 10px; font-weight: 800; letter-spacing: .09em; color: #667085; text-transform: uppercase; }
    .value { margin-top: 8px; font-size: 27px; line-height: 1.05; font-weight: 850; letter-spacing: -.03em; }
    .sub { margin-top: 6px; color: #667085; font-size: 12px; }
    .good { color: #047857; }
    .bad { color: #c2413b; }
    .warn { color: #b45309; }
    .blue { color: #1d4ed8; }
    .neutral { color: #172033; }
    .bar-chart { display: grid; gap: 10px; }
    .bar-row { display: grid; grid-template-columns: 190px 1fr 115px; gap: 12px; align-items: center; }
    .bar-label { font-size: 13px; font-weight: 700; color: #344054; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .bar-track { height: 16px; border: 1px solid #e2e8f0; border-radius: 999px; background: #f1f5f9; overflow: hidden; }
    .bar-fill { height: 100%; border-radius: 999px; }
    .bar-fill.good { background: #16a34a; }
    .bar-fill.bad { background: #dc2626; }
    .bar-fill.warn { background: #d97706; }
    .bar-fill.blue { background: #2563eb; }
    .bar-value { text-align: right; font-size: 13px; font-weight: 800; white-space: nowrap; }
    .activity-chart { display: flex; gap: 7px; align-items: end; min-height: 220px; padding: 18px 12px 8px; border: 1px solid #e2e8f0; border-radius: 17px; background: #f8fafc; overflow-x: auto; }
    .activity-item { display: flex; min-width: 38px; height: 190px; flex: 1 0 38px; flex-direction: column; justify-content: end; align-items: center; gap: 7px; }
    .activity-bars { display: flex; align-items: end; justify-content: center; gap: 3px; width: 100%; height: 156px; }
    .activity-bar { width: 8px; border-radius: 4px 4px 0 0; }
    .activity-bar.income { background: #16a34a; }
    .activity-bar.expense { background: #dc2626; }
    .activity-bar.session { background: #e59a05; }
    .activity-label { max-width: 62px; color: #667085; font-size: 9px; text-align: center; white-space: nowrap; }
    .legend { display: flex; flex-wrap: wrap; gap: 15px; margin-top: 11px; color: #667085; font-size: 12px; }
    .legend span { display: inline-flex; align-items: center; gap: 6px; }
    .legend b { display: inline-block; width: 10px; height: 10px; border-radius: 999px; }
    .legend-income { background: #16a34a; }
    .legend-expense { background: #dc2626; }
    .legend-session { background: #e59a05; }
    .table-wrap { width: 100%; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
    th { padding: 10px; background: #172033; color: white; text-align: left; font-size: 10px; letter-spacing: .065em; text-transform: uppercase; white-space: nowrap; }
    td { padding: 10px; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
    tr:nth-child(even) td { background: #f8fafc; }
    .right { text-align: right; white-space: nowrap; }
    .empty { padding: 20px; border: 1px dashed #cbd5e1; border-radius: 16px; color: #667085; background: #f8fafc; text-align: center; }
    .footer { padding: 17px 34px; background: #f8fafc; color: #667085; font-size: 12px; }
    .page-break { page-break-before: always; }
    @media (max-width: 900px) {
      .grid-4, .grid-3 { grid-template-columns: 1fr 1fr; }
      .bar-row { grid-template-columns: 125px 1fr 85px; }
      .page { padding: 12px; }
    }
    @media print {
      body { background: white; }
      .page { max-width: none; padding: 0; }
      .report { border: none; border-radius: 0; box-shadow: none; }
      .section { break-inside: avoid; }
    }
  `;
}

export function buildBusinessReportHtml(args: {
  range: PeriodRange;
  generatedAt: string;
  data: ReportData;
}) {
  const { data, range } = args;
  const clientMap = makeClientMap(data.clients);
  const clientExportRows = buildClientExportRows(data);

  const incomeTransactions = data.transactions.filter((row) => row.transaction_type === "income");
  const expenseTransactions = data.transactions.filter((row) => row.transaction_type === "expense");
  const adjustmentTransactions = data.transactions.filter(
    (row) => row.transaction_type === "cash_adjustment"
  );

  const income = incomeTransactions.reduce((sum, row) => sum + (toNumber(row.amount) ?? 0), 0);
  const expenses = expenseTransactions.reduce(
    (sum, row) => sum + (toNumber(row.amount) ?? 0),
    0
  );
  const adjustments = adjustmentTransactions.reduce(
    (sum, row) => sum + (toNumber(row.amount) ?? 0),
    0
  );
  const netCash = income + adjustments - expenses;
  const completedSessions = data.sessions.filter(isHeld);
  const newClients = data.clients.filter((client) => isDateInRange(client.created_at, range)).length;
  const activeClients = data.clients.filter(
    (client) => String(client.status || "").toLowerCase() === "active"
  ).length;
  const allRemainingSessions = clientExportRows.reduce(
    (sum, row) => sum + row.remainingSessions,
    0
  );

  const debtRows = data.purchases
    .map((purchase) => {
      const balanceDue = toNumber(purchase.balance_due) ?? 0;
      if (balanceDue <= 0) return null;

      const client = clientMap.get(purchase.client_id);
      const daysLeft = getDaysUntil(purchase.debt_deadline);

      return {
        clientCode: client?.client_code || "-",
        clientName: client?.full_name || "Unknown Client",
        planName: purchase.plan_name || "Unpaid Balance",
        balanceDue,
        deadline: purchase.debt_deadline,
        daysLeft,
      };
    })
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .sort((a, b) => (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999));

  const totalOutstandingDebt = debtRows.reduce((sum, row) => sum + row.balanceDue, 0);
  const overdueDebt = debtRows.filter((row) => row.daysLeft !== null && row.daysLeft < 0);
  const dueSoonDebt = debtRows.filter(
    (row) => row.daysLeft !== null && row.daysLeft >= 0 && row.daysLeft <= 7
  );

  const lowSessionRows = clientExportRows
    .filter((row) => row.remainingSessions > 0 && row.remainingSessions <= 10)
    .sort((a, b) => a.remainingSessions - b.remainingSessions)
    .slice(0, 30);

  const sourceMap = new Map<
    string,
    { income: number; expenses: number; adjustments: number; net: number }
  >();

  data.transactions.forEach((transaction) => {
    const source = transaction.source || "manual";
    const current = sourceMap.get(source) || {
      income: 0,
      expenses: 0,
      adjustments: 0,
      net: 0,
    };
    const amount = toNumber(transaction.amount) ?? 0;

    if (transaction.transaction_type === "income") {
      current.income += amount;
      current.net += amount;
    }

    if (transaction.transaction_type === "expense") {
      current.expenses += amount;
      current.net -= amount;
    }

    if (transaction.transaction_type === "cash_adjustment") {
      current.adjustments += amount;
      current.net += amount;
    }

    sourceMap.set(source, current);
  });

  const sourceRows = Array.from(sourceMap.entries())
    .map(([source, totals]) => ({ source, label: getSourceLabel(source), ...totals }))
    .sort((a, b) => Math.abs(b.net) - Math.abs(a.net));

  const trendRows = buildTrendRows(range, data.transactions, data.sessions);

  const sourceTableRows = sourceRows.map((row) => [
    row.label,
    money(row.income),
    money(row.expenses),
    money(row.adjustments),
    money(row.net),
  ]);

  const debtTableRows = debtRows.slice(0, 60).map((row) => [
    row.clientCode,
    row.clientName,
    row.planName,
    money(row.balanceDue),
    formatDate(row.deadline),
    row.daysLeft === null
      ? "No deadline"
      : row.daysLeft < 0
        ? `Overdue by ${Math.abs(row.daysLeft)} days`
        : `Due in ${row.daysLeft} days`,
  ]);

  const renewalRows = lowSessionRows.map((row) => [
    row.clientCode,
    row.fullName,
    row.packageName,
    row.remainingSessions,
    row.personalTrainer,
    row.nutritionCoach,
  ]);

  const transactionRows = data.transactions.map((transaction) => [
    formatDate(transaction.transaction_date),
    getTransactionTypeLabel(transaction.transaction_type),
    getSourceLabel(transaction.source),
    transaction.title || "-",
    transaction.transaction_type === "expense"
      ? `-${money(transaction.amount)}`
      : money(transaction.amount),
    transaction.notes || "",
  ]);

  return `
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>FXA FITNESS Business Report - ${escapeHtml(range.label)}</title>
  <style>${buildReportStyles()}</style>
</head>
<body>
  <main class="page">
    <article class="report">
      <header class="hero">
        <div class="brand">FXA FITNESS</div>
        <h1>Business Report</h1>
        <p>${escapeHtml(range.label)} · Generated ${escapeHtml(args.generatedAt)}</p>
      </header>

      <section class="section">
        <h2 class="section-title">Business Summary</h2>
        <div class="grid-4">
          <div class="card"><div class="label">Income Collected</div><div class="value good">${escapeHtml(money(income))}</div><div class="sub">Income recorded during this period</div></div>
          <div class="card"><div class="label">Expenses Paid</div><div class="value bad">${escapeHtml(money(expenses))}</div><div class="sub">Expenses recorded during this period</div></div>
          <div class="card"><div class="label">Net Cash</div><div class="value ${netCash >= 0 ? "good" : "bad"}">${escapeHtml(money(netCash))}</div><div class="sub">Income + adjustments - expenses</div></div>
          <div class="card"><div class="label">Outstanding Client Debt</div><div class="value warn">${escapeHtml(money(totalOutstandingDebt))}</div><div class="sub">Current unpaid client balances</div></div>
        </div>
        <div style="height:13px"></div>
        <div class="grid-4">
          <div class="card"><div class="label">New Clients</div><div class="value blue">${escapeHtml(newClients)}</div><div class="sub">Clients created during this period</div></div>
          <div class="card"><div class="label">Active Clients</div><div class="value neutral">${escapeHtml(activeClients)}</div><div class="sub">Current active client records</div></div>
          <div class="card"><div class="label">Completed Sessions</div><div class="value blue">${escapeHtml(completedSessions.length)}</div><div class="sub">Successful session history records</div></div>
          <div class="card"><div class="label">Sessions Remaining</div><div class="value warn">${escapeHtml(allRemainingSessions)}</div><div class="sub">Current total across client packages</div></div>
        </div>
      </section>

      <section class="section">
        <h2 class="section-title">Income, Expenses and Sessions</h2>
        <p class="section-subtitle">The chart uses daily buckets for shorter periods and monthly buckets for longer periods.</p>
        ${buildActivityChart(trendRows)}
      </section>

      <section class="section">
        <h2 class="section-title">Financial Activity by Source</h2>
        ${buildMoneyBarChart(
          sourceRows.slice(0, 12).map((row) => ({
            label: row.label,
            value: row.net,
            tone: row.net >= 0 ? "good" : "bad",
          })),
          "No financial activity was found for this period."
        )}
        <div style="height:18px"></div>
        ${buildHtmlTable(
          ["Source", "Income", "Expenses", "Adjustments", "Net"],
          sourceTableRows,
          "No source breakdown is available."
        )}
      </section>

      <section class="section page-break">
        <h2 class="section-title">Debt Follow-Up</h2>
        <div class="grid-3">
          <div class="card"><div class="label">Outstanding Balance</div><div class="value warn">${escapeHtml(money(totalOutstandingDebt))}</div><div class="sub">All current unpaid balances</div></div>
          <div class="card"><div class="label">Overdue Records</div><div class="value bad">${escapeHtml(overdueDebt.length)}</div><div class="sub">Payment deadline has passed</div></div>
          <div class="card"><div class="label">Due Within 7 Days</div><div class="value warn">${escapeHtml(dueSoonDebt.length)}</div><div class="sub">Requires near-term follow-up</div></div>
        </div>
        <div style="height:18px"></div>
        ${buildHtmlTable(
          ["Client Code", "Client", "Record", "Balance", "Deadline", "Status"],
          debtTableRows,
          "No outstanding client debt was found."
        )}
      </section>

      <section class="section">
        <h2 class="section-title">Renewal Follow-Up</h2>
        ${buildHtmlTable(
          ["Client Code", "Client", "Package", "Remaining", "PT", "Nutrition Coach"],
          renewalRows,
          "No clients currently have 1 to 10 sessions remaining."
        )}
      </section>

      <section class="section page-break">
        <h2 class="section-title">Transaction Detail</h2>
        ${buildHtmlTable(
          ["Date", "Type", "Source", "Description", "Amount", "Notes"],
          transactionRows,
          "No transactions were found for this period."
        )}
      </section>

      <footer class="footer">FXA FITNESS · Business Report · ${escapeHtml(range.label)}</footer>
    </article>
  </main>
</body>
</html>
  `.trim();
}

export function buildSessionReportHtml(args: {
  range: PeriodRange;
  generatedAt: string;
  sessions: SessionHistoryRow[];
  clients: ClientRow[];
  profiles: ProfileRow[];
  selectedStaffName: string;
}) {
  const clientMap = makeClientMap(args.clients);
  const profileMap = makeProfileMap(args.profiles);
  const successful = args.sessions.filter(isHeld);
  const missed = args.sessions.filter(isMissed);
  const nutrition = successful.filter(isNutrition);
  const uniqueClients = new Set(args.sessions.map((row) => row.client_id).filter(Boolean)).size;
  const showRate = successful.length + missed.length > 0 ? (successful.length / (successful.length + missed.length)) * 100 : 0;

  const staffMap = new Map<
    string,
    { name: string; total: number; training: number; nutrition: number; missed: number; success: number; clients: Set<string> }
  >();

  args.sessions.forEach((session) => {
    const staffId = session.trainer_id || "manual";
    const staff = session.trainer_id ? profileMap.get(session.trainer_id) : null;
    const current = staffMap.get(staffId) || {
      name: staff ? getStaffName(staff) : "Admin / Manual",
      total: 0,
      training: 0,
      nutrition: 0,
      missed: 0,
      success: 0,
      clients: new Set<string>(),
    };

    current.total += 1;
    if (isHeld(session)) {
      current.success += 1;
      if (isNutrition(session)) current.nutrition += 1;
      else current.training += 1;
    }
    if (isMissed(session)) current.missed += 1;
    if (session.client_id) current.clients.add(session.client_id);

    staffMap.set(staffId, current);
  });

  const staffRows = Array.from(staffMap.values()).sort((a, b) => b.success - a.success);
  const trendRows = buildTrendRows(args.range, [], args.sessions);

  const staffTableRows = staffRows.map((row) => [
    row.name,
    row.success,
    row.training,
    row.nutrition,
    row.missed,
    row.clients.size,
  ]);

  const detailRows = args.sessions.map((session) => {
    const client = session.client_id ? clientMap.get(session.client_id) : null;
    const staff = session.trainer_id ? profileMap.get(session.trainer_id) : null;

    return [
      formatDateTime(session.created_at),
      client?.client_code || "-",
      client?.full_name || "Unknown Client",
      staff ? getStaffName(staff) : "Admin / Manual",
      sessionTypeLabel(session),
      getStatusLabel(session.status),
      session.remaining_after ?? "",
      sessionPlainText(session) || session.message || "",
    ];
  });

  return `
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>FXA FITNESS Session Report - ${escapeHtml(args.range.label)}</title>
  <style>${buildReportStyles()}</style>
</head>
<body>
  <main class="page">
    <article class="report">
      <header class="hero">
        <div class="brand">FXA FITNESS</div>
        <h1>Session Report</h1>
        <p>${escapeHtml(args.range.label)} · PT / Coach: ${escapeHtml(args.selectedStaffName)} · Generated ${escapeHtml(args.generatedAt)}</p>
      </header>

      <section class="section">
        <h2 class="section-title">Session Summary</h2>
        <div class="grid-4">
          <div class="card"><div class="label">Total Session Records</div><div class="value neutral">${escapeHtml(args.sessions.length)}</div><div class="sub">All records matching the selected filters</div></div>
          <div class="card"><div class="label">Sessions Held</div><div class="value good">${escapeHtml(successful.length)}</div><div class="sub">${escapeHtml(successful.length - nutrition.length)} training, ${escapeHtml(nutrition.length)} nutrition</div></div>
          <div class="card"><div class="label">No-show / Late Cancel</div><div class="value bad">${escapeHtml(missed.length)}</div><div class="sub">Used, but the client was absent</div></div>
          <div class="card"><div class="label">Show Rate</div><div class="value blue">${escapeHtml(percent(showRate))}</div><div class="sub">Held divided by held plus missed</div></div>
        </div>
        <div style="height:13px"></div>
        <div class="grid-3">
          <div class="card"><div class="label">Unique Clients</div><div class="value neutral">${escapeHtml(uniqueClients)}</div><div class="sub">Clients appearing in this report</div></div>
          <div class="card"><div class="label">Selected PT / Coach</div><div class="value blue" style="font-size:20px">${escapeHtml(args.selectedStaffName)}</div><div class="sub">Use the filter on the report page to isolate one staff member</div></div>
        </div>
      </section>

      <section class="section">
        <h2 class="section-title">Session Activity</h2>
        <p class="section-subtitle">Yellow bars show completed sessions. Longer periods are grouped by month.</p>
        ${buildActivityChart(trendRows)}
      </section>

      <section class="section">
        <h2 class="section-title">PT / Coach Performance</h2>
        ${buildCountBarChart(
          staffRows.slice(0, 20).map((row) => ({
            label: row.name,
            value: row.success,
            tone: "blue",
          })),
          "No PT or coach session records were found."
        )}
        <div style="height:18px"></div>
        ${buildHtmlTable(
          ["PT / Coach", "Held", "Training", "Nutrition", "No-show / Late cancel", "Unique Clients"],
          staffTableRows,
          "No PT or coach performance data was found."
        )}
      </section>

      <section class="section page-break">
        <h2 class="section-title">Session Detail</h2>
        ${buildHtmlTable(
          ["Date / Time", "Client Code", "Client", "PT / Coach", "Type", "Status", "Remaining After", "Note"],
          detailRows,
          "No sessions match the selected filters."
        )}
      </section>

      <footer class="footer">FXA FITNESS · Session Report · ${escapeHtml(args.range.label)}</footer>
    </article>
  </main>
</body>
</html>
  `.trim();
}
