/**
 * Single source of truth for how a session_history row is shown.
 *
 * Storage rule: session_content is the workout detail, trainer_note is an
 * OPTIONAL extra coach comment. When both hold the same text (legacy rows
 * created by the old compat trigger) the note is a duplicate and is hidden.
 */
export type SessionTextRow = {
  session_topic?: string | null;
  session_content?: string | null;
  trainer_note?: string | null;
};

const clean = (value?: string | null) => (value ?? "").trim();

export function splitSessionText(row: SessionTextRow) {
  const topic = clean(row.session_topic);
  const content = clean(row.session_content);
  const note = clean(row.trainer_note);
  // Legacy rows: only trainer_note exists -> treat it as the content.
  const body = content || note;
  const extraNote = note && note !== body ? note : "";
  return { topic, content: body, note: extraNote };
}

/** One searchable/exportable string with no repeated text. */
export function sessionPlainText(row: SessionTextRow) {
  const { topic, content, note } = splitSessionText(row);
  return [topic, content, note].filter(Boolean).join("\n\n");
}

export type SessionStatusKind = "completed" | "deducted" | "adjustment" | "failed" | "other";

const STATUS: Record<string, { label: string; kind: SessionStatusKind }> = {
  success: { label: "Completed", kind: "completed" },
  no_show: { label: "No-show", kind: "deducted" },
  late_cancel: { label: "Late cancel", kind: "deducted" },
  manual_subtract: { label: "Manual deduction", kind: "adjustment" },
  manual_adjust: { label: "Manual adjustment", kind: "adjustment" },
  failed: { label: "Failed scan", kind: "failed" },
  cancelled: { label: "Cancelled", kind: "failed" },
};

export function sessionStatusInfo(status: string | null | undefined) {
  return STATUS[(status || "").toLowerCase()] ?? { label: status || "-", kind: "other" as const };
}
