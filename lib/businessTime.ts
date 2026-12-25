/** All business dates are Toronto dates, independent of browser/server TZ. */
export const BUSINESS_TIME_ZONE = 'America/Toronto';
export function businessDate(value: Date | string = new Date()): string {
  const date = typeof value === 'string' ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) throw new Error('Invalid date.');
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
export function addDays(date: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Invalid calendar date.');
  const d = new Date(date + 'T12:00:00Z');
  if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== date) throw new Error('Invalid calendar date.');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
/** Adds calendar months to a YYYY-MM-DD day, clamping to the end of shorter months (Jan 31 + 1 = Feb 28/29). */
export function addMonths(date: string, months: number): string {
  addDays(date, 0); // validates the input
  const [year, month, day] = date.split('-').map(Number);
  const total = year * 12 + (month - 1) + months;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(Math.min(day, lastDay)).padStart(2, '0')}`;
}
function localParts(date: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date);
  return Object.fromEntries(parts.map(p => [p.type, p.value]));
}
/** Reject nonexistent AND ambiguous wall times instead of silently shifting DST. */
export function torontoInstant(day: string, minute = 0): string | null {
  addDays(day, 0);
  if (!Number.isInteger(minute) || minute < 0 || minute > 1440) return null;
  if (minute === 1440) return torontoInstant(addDays(day, 1), 0);
  const naive = new Date(`${day}T${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00Z`).getTime();
  const candidates = new Set<number>();
  for (const delta of [-86400000, 0, 86400000]) {
    const probe = new Date(naive + delta);
    const p = localParts(probe);
    const offset = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`) - probe.getTime();
    const candidate = naive - offset;
    const q = localParts(new Date(candidate));
    if (`${q.year}-${q.month}-${q.day}` === day && Number(q.hour) * 60 + Number(q.minute) === minute) candidates.add(candidate);
  }
  return candidates.size === 1 ? new Date([...candidates][0]).toISOString() : null;
}
export function businessMonthRange(month: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error('Invalid month.');
  const start = `${month}-01`;
  const next = new Date(start + 'T12:00:00Z'); next.setUTCMonth(next.getUTCMonth() + 1);
  return { reportDate: start, startIso: torontoInstant(start)!, endIso: torontoInstant(next.toISOString().slice(0, 10))! };
}
export function paymentStatus(price: number, paid: number): 'paid' | 'partial' | 'pending' {
  if (![price, paid].every(Number.isFinite) || price < 0 || paid < 0 || paid > price) throw new Error('Invalid payment amounts.');
  return paid === price ? 'paid' : paid > 0 ? 'partial' : 'pending';
}
export const isChargeableStatus = (status: string | null) => ['success', 'completed', 'no_show', 'late_cancel', 'manual_subtract'].includes(status || '');
export function currentPackage<T extends { status: string | null; created_at?: string | null }>(rows: T[]): T | null {
  return [...rows].sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active') || Date.parse(b.created_at || '1970-01-01') - Date.parse(a.created_at || '1970-01-01'))[0] || null;
}

/* ---------- Business-timezone (America/Toronto) display & filter helpers ---------- */

function toDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = typeof value === 'string' ? new Date(value) : value;
  return Number.isFinite(date.getTime()) ? date : null;
}

/** e.g. "Sep 14, 2026" in Toronto time, independent of the device timezone. */
export function formatBusinessDate(value: string | Date | null | undefined): string {
  // Calendar dates (YYYY-MM-DD, e.g. a Postgres date column) carry no instant: never shift them by timezone.
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(`${value}T12:00:00Z`));
  }
  const date = toDate(value);
  if (!date) return '-';
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric' }).format(date);
}

/**
 * Parses a value for display. A calendar date (YYYY-MM-DD, e.g. a package expiry) becomes
 * noon UTC, which is the same calendar day in Toronto all year; new Date() would read it as
 * midnight UTC and show the day before.
 */
export function toCalendarDate(value: string | Date | null | undefined): Date | null {
  if (!value) return null;
  const date = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** e.g. "Sep 14, 2026, 6:30 p.m." in Toronto time, independent of the device timezone. */
export function formatBusinessDateTime(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '-';
  return new Intl.DateTimeFormat('en-CA', { timeZone: BUSINESS_TIME_ZONE, year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

/** Value for <input type="datetime-local"> showing Toronto wall-clock time. */
export function toBusinessInputValue(value: string | Date | null | undefined): string {
  const date = toDate(value);
  if (!date) return '';
  const p = localParts(date);
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/**
 * Converts a datetime-local value entered as Toronto wall-clock time to a UTC ISO string.
 * Returns null for invalid input or for wall times that do not exist / are ambiguous (DST changes).
 */
export function businessInputToIso(value: string): string | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value || '');
  if (!match) return null;
  try {
    return torontoInstant(match[1], Number(match[2]) * 60 + Number(match[3]));
  } catch {
    return null;
  }
}

/** UTC instant of Toronto midnight at the start of `day` (YYYY-MM-DD). */
export function businessDayStartIso(day: string): string {
  const iso = torontoInstant(day, 0);
  if (!iso) throw new Error('Invalid business day.');
  return iso;
}

/** Half-open [startIso, endIso) UTC range for an optional Toronto start day and end day (inclusive). */
export function businessRangeIso(startDay?: string | null, endDay?: string | null): { startIso?: string; endIso?: string } {
  const range: { startIso?: string; endIso?: string } = {};
  if (startDay) range.startIso = businessDayStartIso(startDay);
  if (endDay) range.endIso = businessDayStartIso(addDays(endDay, 1));
  return range;
}

/** Half-open UTC range for a Toronto calendar year, or a single month of it when `month` (1-12) is given. */
export function businessYearMonthRange(year: number, month?: number | null): { startIso: string; endIso: string } {
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Invalid year.');
  if (month == null) {
    return { startIso: businessDayStartIso(`${year}-01-01`), endIso: businessDayStartIso(`${year + 1}-01-01`) };
  }
  const range = businessMonthRange(`${year}-${String(month).padStart(2, '0')}`);
  return { startIso: range.startIso, endIso: range.endIso };
}
