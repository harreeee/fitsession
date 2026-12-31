import type { MessageKey } from "@/lib/i18n";

export type AbsenceKind = "no_show" | "late_cancel";
export type AbsenceStatus = "pending" | "approved" | "declined";
export const KIND_LABEL: Record<AbsenceKind, MessageKey> = { no_show: "scan.noShow", late_cancel: "scan.lateCancel" };

const HINTS: Record<string, MessageKey> = { absence_exists: "absence.errExists", absence_time: "absence.errTime", absence_reason: "absence.errReason", absence_decided: "absence.errDecided", on_hold: "absence.errHold", client_limited: "absence.errLimited" };
/** What the database refused, in the reader's language where we know it. */
export function absenceError(error: { message: string; hint?: string | null }, t: (key: MessageKey) => string): string {
  if (error.hint && HINTS[error.hint]) return t(HINTS[error.hint]);
  if (/Duplicate scan/.test(error.message)) return t("absence.errRecent");
  if (/No training sessions remaining|no training sessions|No training package|not active/i.test(error.message)) return t("absence.errNoSessions");
  if (/are reserved/.test(error.message)) return t("absence.errReserved");
  return error.message;
}
