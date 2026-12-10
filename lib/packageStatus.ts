import { addDays, businessDate } from "./businessTime";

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

export function daysUntil(date: string | null | undefined, now = new Date()) {
  if (!date) return null;
  const a = Date.parse(date.slice(0, 10) + "T12:00:00Z");
  const b = Date.parse(businessDate(now) + "T12:00:00Z");
  return Math.round((a - b) / 86400000);
}
