import QRCode from "qrcode";
import { supabase } from "@/lib/supabaseClient";
import type { SessionMode } from "@/lib/sessionMode";
import type { MessageKey, useI18n } from "@/lib/i18n";

type T = ReturnType<typeof useI18n>["t"];

/** Codes on the client's phone and on the coach's. The prefix tells the scanners apart. */
export const CLIENT_CODE = "FXAC1.";
export const STAFF_CODE = "FXAS1.";

export type Checkin = {
  id: string;
  client_id: string;
  client_name: string;
  status: "pending" | "verified" | "recorded" | "cancelled";
  code_expires_at: string;
  verified_at: string | null;
  record_due_at: string | null;
  staff_assigned: boolean;
  /** What staff chose for this visit, and what management set for the client. */
  session_mode: SessionMode | null;
  client_mode: SessionMode | null;
  draft: { topic: string; content: string; note: string } | null;
  remaining: number | null;
  /** The code to show the client; only while waiting for their scan. */
  token: string | null;
};
export type CheckinRow = Omit<Checkin, "client_name" | "client_mode" | "session_mode" | "remaining" | "token"> & {
  staff_id: string | null;
  created_at: string;
  recorded_at: string | null;
  session_history_id: string | null;
  exception_by: string | null;
  exception_reason: string | null;
};
/** `expired` was never scanned back; `lapsed` was, but nobody wrote the record in time. */
export type CheckinState = "pending" | "expired" | "verified" | "lapsed" | "recorded" | "cancelled";
export const CHECKIN_COLUMNS =
  "id, client_id, staff_id, status, staff_assigned, created_at, code_expires_at, verified_at, record_due_at, recorded_at, session_history_id, draft, exception_by, exception_reason";

export function checkinState(row: Pick<CheckinRow, "status" | "code_expires_at" | "record_due_at">, now = Date.now()): CheckinState {
  if (row.status === "pending") return Date.parse(row.code_expires_at) > now ? "pending" : "expired";
  if (row.status === "verified") return Date.parse(row.record_due_at || "") > now ? "verified" : "lapsed";
  return row.status;
}

/** "2 h 05 min", "12 min"; never below one minute while there is time left. */
export function timeLeft(until: string | null, t: T, now = Date.now()) {
  const minutes = Math.max(1, Math.ceil((Date.parse(until || "") - now) / 60000));
  const hours = Math.floor(minutes / 60);
  return hours ? t("checkin.hoursMinutes", { hours, minutes: String(minutes % 60).padStart(2, "0") }) : t("checkin.minutes", { minutes });
}

const ERRORS: Record<string, MessageKey> = {
  code_expired: "checkin.err.code_expired",
  code_old: "checkin.err.code_old",
  code_needed: "nocode.needCode",
  content_needed: "nocode.needContent",
  code_used: "checkin.err.code_used",
  wrong_code: "checkin.err.wrong_code",
  record_late: "checkin.err.record_late",
  needs_checkin: "checkin.err.needs_checkin",
  not_assigned: "checkin.err.not_assigned",
  client_limited: "checkin.err.client_limited",
  not_verified: "checkin.err.not_verified",
  dual_off: "checkin.err.dual_off",
  closed: "checkin.err.closed",
  split_online: "checkin.err.split_online",
  split_offline: "checkin.err.split_offline",
  on_hold: "checkin.err.on_hold",
  not_online: "online.notOnline",
  note_required: "workout.needNote",
  already_open: "checkin.err.already_open",
};
export type DbError = { message: string; hint?: string | null; code?: string };
/** The database names the known problems; everything else keeps its own message. */
export function checkinError(error: DbError, t: T) {
  const key = error.hint ? ERRORS[error.hint] : undefined;
  if (/Duplicate scan/.test(error.message)) return t("online.duplicate");
  return key ? t(key) : error.message;
}
/** The database does not have this feature yet: keep the old way. */
export const isMissingCheckin = (error: DbError | null) => Boolean(error && (error.code === "PGRST202" || error.code === "PGRST205" || error.code === "42P01" || error.code === "42883"));

export const codeImage = (code: string) => QRCode.toDataURL(code, { errorCorrectionLevel: "M", margin: 2, width: 700 });

export const startCheckin = (code: string, bookingId: string | null) => supabase.rpc("start_checkin", { p_token: code, p_booking_id: bookingId });
/** Opens an own check-in again: a new code while waiting, the draft once verified. */
export const reopenCheckin = (id: string) => supabase.rpc("show_checkin_code", { p_id: id });

export const REASONS = ["fatigue", "recovery", "technique", "motivation", "pain", "incomplete", "program", "time", "coach", "other"] as const;
export type Reason = (typeof REASONS)[number];
export type MissingEvaluation = { id: string; client_id: string; client_name: string; staff_id: string | null; session_topic: string | null; recorded_at: string };
