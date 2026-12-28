/** A client set to online or mix, as `online_session_clients` returns them. */
export type OnlineClient = { id: string; full_name: string; mode: "online" | "mix"; remaining: number; online_left: number | null; offline_left: number | null; pt: string | null; nc: string | null; last_at: string | null };
/** What finishing an online workout left in the package; nulls when unknown or not split. */
export type OnlineResult = { workout_session_id: string; remaining: number | null; online_left: number | null; offline_left: number | null };

export const onlineLeft = (row: Pick<OnlineClient, "remaining" | "online_left">) => row.online_left ?? row.remaining;

/**
 * The number to record for one set when the workout went as planned: "10", "8 reps per side",
 * the lower end of "8–12", or the set's own number in "12-10-8". Empty when there is no such number.
 */
export function plannedReps(reps: string, index: number, timed: boolean) {
  const text = reps.trim();
  const steps = /^\d+(\s*[-–]\s*\d+){2,}$/.test(text) ? text.split(/\s*[-–]\s*/) : null;
  if (steps) return steps[Math.min(index, steps.length - 1)];
  const match = (timed ? /^(\d+)(?:\s*[-–]\s*(\d+))?(?:\s*(?:s|sec|seconds|giây)\b.*)?$/i : /^(\d+)(?:\s*[-–]\s*(\d+))?(?:\s*reps?\b.*)?$/i).exec(text);
  return match ? String(match[2] ? Math.min(Number(match[1]), Number(match[2])) : Number(match[1])) : "";
}
