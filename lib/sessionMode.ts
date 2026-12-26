import type { MessageKey } from "@/lib/i18n";

/** How a training session is held. Nutrition follow-ups and older records have no mode. */
export type SessionMode = "offline" | "online";
export type FollowType = SessionMode | "nutrition";

/** Nutrition coaches train clients online; PTs and admins in the studio. */
export const defaultMode = (role: string | null | undefined): SessionMode => (role === "nutrition_coach" ? "online" : "offline");

export function sessionTypeKey(type: string | null | undefined, mode?: string | null): MessageKey {
  if (type === "nutrition_follow_up") return "mode.nutrition";
  if (mode === "online") return "mode.online";
  return mode === "offline" ? "mode.offline" : "client.sessionTraining";
}
