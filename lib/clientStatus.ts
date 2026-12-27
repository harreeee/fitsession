import type { MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

export type StatusLog = { id: string; old_status: string | null; new_status: string | null; reason: string | null; changed_by: string | null; changed_at: string };
export type PackageHold = {
  id: string; client_id: string; starts_on: string; planned_until: string | null; ended_on: string | null;
  old_expires_at: string | null; new_expires_at: string | null; reason: string | null; created_by: string | null; created_at: string; ended_by: string | null; ended_at: string | null;
};
export const HOLD_COLUMNS = "id, client_id, starts_on, planned_until, ended_on, old_expires_at, new_expires_at, reason, created_by, created_at, ended_by, ended_at";

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86400000);

/** Open holds by client, as far as this person may see them. Empty when the table is not there yet. */
export async function loadOpenHolds() {
  const { data } = await supabase.from("package_holds").select(HOLD_COLUMNS).is("ended_on", null).limit(1000);
  return new Map(((data || []) as PackageHold[]).map((hold) => [hold.client_id, hold]));
}

const HOLD_ERRORS: Record<string, MessageKey> = {
  HOLD_NO_PACKAGE: "hold.errNoPackage",
  HOLD_ALREADY: "hold.errAlready",
  HOLD_DATES: "hold.errDates",
  HOLD_EXPIRED: "hold.errExpired",
  HOLD_USED: "hold.errUsed",
  HOLD_BOOKED: "hold.errBooked",
  HOLD_NONE: "hold.errNone",
};
export const holdErrorKey = (message: string) => HOLD_ERRORS[message.match(/HOLD_[A-Z_]+/)?.[0] || ""];

/** Paused sign-in: since when, or null when the account may be used. */
export async function pausedAccount() {
  const { data, error } = await supabase.rpc("my_account_status");
  const row = (data as { paused: boolean; since: string | null }[] | null)?.[0];
  return !error && row?.paused ? { since: row.since } : null;
}
