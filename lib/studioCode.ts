import type { MessageKey } from "@/lib/i18n";

export const KINDS = ["review", "compliment", "complaint", "report"] as const;
export type FeedbackKind = (typeof KINDS)[number];

const PATH = "/client/feedback";
const TOKEN = /^[0-9a-f]{32}$/;
const RETURN = "fxa-return";

/** What the code on the wall opens. Always the public address, also when an admin prints it from a preview. */
export const studioLink = (token: string) => `https://www.fxafitness.app${PATH}?code=${token}`;

/** The token in a scanned text, or null when it is some other code. */
export function studioToken(text: string): string | null {
  try {
    const url = new URL(text.trim());
    const token = url.pathname === PATH && /^(www\.)?fxafitness\.app$/.test(url.hostname) ? url.searchParams.get("code") || "" : "";
    return TOKEN.test(token) ? token : null;
  } catch {
    return null;
  }
}

/** Scanned while signed out: the form opens after signing in. Only this page is ever returned to. */
export function returnToFeedback(token: string) {
  if (!TOKEN.test(token)) return;
  try { window.sessionStorage.setItem(RETURN, token); } catch { /* Then the client scans again. */ }
}
export function takeReturn(home: string): string {
  if (home !== "/client") return home;
  try {
    const token = window.sessionStorage.getItem(RETURN) || "";
    window.sessionStorage.removeItem(RETURN);
    return TOKEN.test(token) ? `${PATH}?code=${token}` : home;
  } catch {
    return home;
  }
}

export const sendError = (message: string): MessageKey =>
  /CODE_OLD/.test(message) ? "voice.codeOld" : /TOO_MANY/.test(message) ? "voice.tooMany" : /RATING_NEEDED/.test(message) ? "voice.needRating" : /MESSAGE_NEEDED/.test(message) ? "voice.needText" : "voice.failed";
