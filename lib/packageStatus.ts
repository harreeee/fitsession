import { addDays, businessDate } from "./businessTime";
import type { useI18n } from "./i18n";

/** Single place for the thresholds used by PT and admin screens. */
export const LOW_SESSIONS = 3;
export const EXPIRING_DAYS = 14;
export const QUIET_DAYS = 14;

export type PackageState =
  | "expired"
  | "empty"
  | "low"
  | "expiring"
  | "quiet"
  | "inactive"
  | "active";

export const PACKAGE_STATE_LABEL: Record<PackageState, string> = {
  expired: "Expired",
  empty: "No sessions",
  low: "Low",
  expiring: "Expiring",
  quiet: "No recent session",
  inactive: "Inactive",
  active: "Active",
};

export const NEEDS_ATTENTION: PackageState[] = ["expired", "empty", "low", "expiring", "quiet"];

type Input = {
  clientStatus?: string | null;
  remaining: number;
  /** remaining minus sessions already reserved by future bookings */
  unreserved: number;
  expiresAt?: string | null;
  lastSessionAt?: string | null;
  now?: Date;
};

/** One status per client, most urgent first, so a row never shows conflicting badges. */
export function packageState(input: Input): PackageState {
  const now = input.now ?? new Date();
  const today = businessDate(now);
  if ((input.clientStatus || "").toLowerCase() === "inactive") return "inactive";

  const expires = input.expiresAt ? input.expiresAt.slice(0, 10) : null;
  if (expires && expires < today && input.remaining > 0) return "expired";
  if (input.unreserved <= 0) return "empty";
  if (input.unreserved <= LOW_SESSIONS) return "low";
  if (expires && expires <= addDays(today, EXPIRING_DAYS)) return "expiring";

  if (input.lastSessionAt) {
    const last = businessDate(input.lastSessionAt);
    if (last < addDays(today, -QUIET_DAYS)) return "quiet";
  }
  return "active";
}

/**
 * The state of a package today, whatever the stored status is. "expired" refuses new bookings
 * only: sessions can still be recorded until an admin decides on the lock request.
 */
export function effectivePackageStatus(pkg: { status?: string | null; remaining_sessions?: number | null; starts_at?: string | null; expires_at?: string | null }, now = new Date()): "active" | "expired" | "used_up" | "not_started" | "closed" {
  if (Number(pkg.remaining_sessions ?? 0) <= 0) return "used_up";
  if (pkg.status !== "active") return pkg.status === "expired" ? "expired" : "closed";
  if (pkg.starts_at && Date.parse(pkg.starts_at) > now.getTime()) return "not_started";
  if (pkg.expires_at && pkg.expires_at.slice(0, 10) < businessDate(now)) return "expired";
  return "active";
}

export function daysUntil(date: string | null | undefined, now = new Date()) {
  if (!date) return null;
  const a = Date.parse(date.slice(0, 10) + "T12:00:00Z");
  const b = Date.parse(businessDate(now) + "T12:00:00Z");
  return Math.round((a - b) / 86400000);
}

/** "Until 15 Jan 2027 (18 days left)", "No time limit" or "Not set yet", with a text color. */
export function termText(pkg: { expires_at?: string | null; no_expiry?: boolean | null }, { t, date }: Pick<ReturnType<typeof useI18n>, "t" | "date">) {
  const left = daysUntil(pkg.expires_at);
  if (left === null) return pkg.no_expiry ? { text: t("term.none"), tone: "text-emerald-200" } : { text: t("term.unset"), tone: "text-amber-200" };
  const day = date(`${pkg.expires_at!.slice(0, 10)}T12:00:00`, { day: "numeric", month: "short", year: "numeric" });
  if (left < 0) return { text: t("term.expired", { date: day, count: -left }), tone: "text-rose-200" };
  return { text: left === 0 ? t("term.lastDay", { date: day }) : t("term.until", { date: day, count: left }), tone: left <= EXPIRING_DAYS ? "text-amber-200" : "text-white" };
}
