import type { MessageKey } from "@/lib/i18n";

export const KINDS = ["review", "compliment", "complaint", "report"] as const;
export type FeedbackKind = (typeof KINDS)[number];

export const isStudioToken = (token: string) => /^[0-9a-f]{32}$/.test(token);

/** What the code on the wall opens. Always the public address, also when an admin prints it from a preview. */
export const studioLink = (token: string) => `https://www.fxafitness.app/feedback?code=${token}`;

export type Feedback = { id: string; code: string; kind: FeedbackKind; rating: number | null; message: string | null; contact: string | null };

/**
 * Sends without the app's own connection on purpose: that one adds the login of whoever is signed in
 * on this phone, and the page promises that nobody is recognised. Returns what went wrong, if anything.
 */
export async function sendFeedback(f: Feedback): Promise<MessageKey | null> {
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
  try {
    const answer = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/send_studio_feedback`, {
      method: "POST",
      credentials: "omit",
      headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ p_id: f.id, p_code: f.code, p_kind: f.kind, p_rating: f.rating, p_message: f.message, p_contact: f.contact }),
    });
    return answer.ok ? null : sendError(await answer.text());
  } catch {
    return "voice.failed";
  }
}

export const sendError = (message: string): MessageKey =>
  /CODE_OLD/.test(message) ? "voice.codeOld" : /TOO_MANY/.test(message) ? "voice.tooMany" : /RATING_NEEDED/.test(message) ? "voice.needRating" : /MESSAGE_NEEDED/.test(message) ? "voice.needText" : "voice.failed";
