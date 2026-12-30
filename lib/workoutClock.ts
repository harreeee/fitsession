// The time trained: from opening a workout to finishing it, without the pauses. Kept with the draft.
export type Clock = { start: number; paused: number; /** Set while it stands still. */ since?: number; /** Last sign of use. */ seen: number };

/** A page that was gone longer than this was not a rest between sets. */
const GONE = 20 * 60000;
export const LONGEST = 6 * 3600;
export const clockNow = () => Date.now();
export const newClock = (now: number): Clock => ({ start: now, paused: 0, seen: now });
export const pauseClock = (c: Clock, now: number): Clock => (c.since ? c : { ...c, since: now, seen: now });
export const resumeClock = (c: Clock, now: number): Clock => (c.since ? { start: c.start, paused: c.paused + now - c.since, seen: now } : { ...c, seen: now });
/** Opened again: the time away does not count if it was closed, or left for long. */
export const reopenClock = (c: Clock, now: number) => resumeClock(c.since || now - c.seen <= GONE ? c : { ...c, since: c.seen }, now);
export const clockSeconds = (c: Clock, now: number) => Math.max(0, Math.round(((c.since || now) - c.start - c.paused) / 1000));
/** What is recorded: nothing when it cannot be true. */
export function clockResult(c: Clock | null | undefined, now: number) {
  const seconds = c ? clockSeconds(c, now) : 0;
  return seconds >= 60 && seconds <= LONGEST ? seconds : null;
}
export const clockText = (seconds: number) => {
  const h = Math.floor(seconds / 3600), m = Math.floor((seconds % 3600) / 60), s = String(seconds % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
};
/** "4:30" or "270" as seconds. */
export function readTime(text: string) {
  const parts = text.trim().split(":").map(Number);
  if (!text.trim() || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((sum, n) => sum * 60 + n, 0);
}
