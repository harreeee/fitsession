import type { MessageKey } from "@/lib/i18n";

/** How a training session is held. Nutrition follow-ups and older records have no mode. */
export type SessionMode = "offline" | "online";
/** What management sets for a client. `mix` trains both ways, so staff choose at every session. */
export const CLIENT_MODES = ["offline", "online", "mix"] as const;
export type ClientMode = (typeof CLIENT_MODES)[number];
export type FollowType = SessionMode | "nutrition";

/** Nutrition coaches train clients online; PTs and admins in the studio. */
export const defaultMode = (role: string | null | undefined): SessionMode => (role === "nutrition_coach" ? "online" : "offline");

/** The mode a session starts with: the staff choice, then the client's fixed mode, then the role. */
export const startMode = (picked: SessionMode | null | undefined, client: ClientMode | null | undefined, role: string | null | undefined): SessionMode =>
  picked ?? (client === "mix" ? null : client) ?? defaultMode(role);

export function sessionTypeKey(type: string | null | undefined, mode?: string | null): MessageKey {
  if (type === "nutrition_follow_up") return "mode.nutrition";
  if (mode === "online") return "mode.online";
  return mode === "offline" ? "mode.offline" : "client.sessionTraining";
}
