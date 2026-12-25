import { supabase } from "@/lib/supabaseClient";

export const TOPICS = ["nutrition", "meal_prep", "training", "recovery", "mindset", "other"] as const;
export type Topic = (typeof TOPICS)[number];
export type Audience = "library" | "shared";

export type LibraryDocument = {
  id: string;
  title: string;
  topic: Topic;
  language: "vi" | "en";
  summary: string | null;
  body: string | null;
  experience: string | null;
  source: string | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  audience: Audience;
  status: "active" | "archived";
  created_by: string | null;
  updated_at: string;
};

export type DocumentShare = {
  id: string;
  document_id: string;
  client_id: string;
  message: string | null;
  sent_by: string | null;
  sent_at: string;
  opened_at: string | null;
};

const BUCKET = "documents";
export const MAX_PDF_BYTES = 20 * 1024 * 1024;
const SELECT = "id, title, topic, language, summary, body, experience, source, file_path, file_name, file_size, audience, status, created_by, updated_at";

/** Every document this person may read; the database decides which. */
export async function loadDocuments() {
  const { data, error } = await supabase.from("documents").select(SELECT).order("updated_at", { ascending: false }).limit(1000);
  return { data: (data || []) as unknown as LibraryDocument[], error };
}

/** Sent documents, newest first: a client's own, or everyone's for staff. */
export async function loadShares(filter: { clientId?: string; documentId?: string; unopened?: boolean } = {}) {
  let query = supabase.from("document_shares").select("id, document_id, client_id, message, sent_by, sent_at, opened_at").order("sent_at", { ascending: false }).limit(1000);
  if (filter.clientId) query = query.eq("client_id", filter.clientId);
  if (filter.documentId) query = query.eq("document_id", filter.documentId);
  if (filter.unopened) query = query.is("opened_at", null);
  const { data, error } = await query;
  return { data: (data || []) as DocumentShare[], error };
}

export type PdfProblem = "notPdf" | "tooLarge";

/** The name can say .pdf while the content is something else, so the content is checked. */
export async function checkPdf(file: File): Promise<PdfProblem | null> {
  if (file.size > MAX_PDF_BYTES) return "tooLarge";
  const head = new TextDecoder("latin1").decode(await file.slice(0, 1024).arrayBuffer());
  return head.includes("%PDF-") ? null : "notPdf";
}

export async function uploadPdf(userId: string, file: File) {
  const path = `${userId}/${crypto.randomUUID()}.pdf`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, new Blob([file], { type: "application/pdf" }), { contentType: "application/pdf", upsert: false });
  return { path, error };
}

/** Best effort: an unused file stays private when this fails. */
export async function removePdf(path: string) {
  await supabase.storage.from(BUCKET).remove([path]);
}

/** Link to a private PDF, valid for one hour. */
export async function pdfUrl(path: string) {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}

export const fileSize = (bytes: number | null) => (!bytes ? "" : bytes < 1048576 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1048576).toFixed(1)} MB`);
