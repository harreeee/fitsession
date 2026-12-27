import type { Language, MessageKey, useI18n } from "@/lib/i18n";
import { nextDay, type TrainingOverview } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { inLanguage, type ClientWorkout, type WorkoutMode } from "@/lib/workouts";

export const isMissingPrograms = (error: { code?: string; message?: string } | null | undefined) => Boolean(error && (error.code === "PGRST202" || error.code === "42883"));

/** Where these clients are now, 200 at a time. Empty before migration 20261230100000. */
export async function loadTrainingOverview(clientIds: string[]) {
  const parts: string[][] = [];
  for (let i = 0; i < clientIds.length; i += 200) parts.push(clientIds.slice(i, i + 200));
  const results = await Promise.all(parts.map((ids) => supabase.rpc("training_overview", { p_client_ids: ids })));
  return { data: results.flatMap((r) => (r.data || []) as TrainingOverview[]), error: results.find((r) => r.error)?.error || null };
}

/** Text for an error from the program functions. */
export function programError(error: { message: string; code?: string }): { key: MessageKey } | { text: string } {
  if (isMissingPrograms(error)) return { key: "prog.missing" };
  if (/PROGRAM_CHANGED/.test(error.message)) return { key: "prog.changed" };
  if (/PROGRAM_EXISTS/.test(error.message)) return { key: "prog.exists" };
  if (/TRACK_CONFLICT/.test(error.message)) return { key: "plan.trackConflict" };
  if (/TEMPLATE_DRAFT/.test(error.message)) return { key: "plan.draftHint" };
  if (/not assigned/.test(error.message)) return { key: "session.notAssigned" };
  return { text: error.message };
}

export const newRequestId = () => crypto.randomUUID();

/**
 * Gives library workouts to a client. The same `requestId` never makes a second copy; when the
 * client already has one of them, `confirmDuplicate` decides.
 */
export async function assignWorkouts(o: { requestId: string; clientId: string; items: { template_id: string; mode: WorkoutMode; title?: string | null; optional_blocks?: number[] }[]; confirmDuplicate: (titles: string) => boolean }) {
  const send = (allow: boolean) => supabase.rpc("assign_workouts", { p_request_id: o.requestId, p_client_id: o.clientId, p_items: o.items, p_allow_duplicate: allow });
  let result = await send(false);
  if (result.error && /WORKOUT_DUPLICATE/.test(result.error.message)) {
    if (!o.confirmDuplicate(result.error.message.replace(/^.*WORKOUT_DUPLICATE:\s*/, ""))) return { ids: null, error: null };
    result = await send(true);
  }
  // Before migration 20261230100000: one at a time, as before.
  if (isMissingPrograms(result.error)) {
    const ids: string[] = [];
    for (const item of o.items) {
      const one = await supabase.rpc("assign_workout_template", { p_client_id: o.clientId, p_template_id: item.template_id, p_mode: item.mode, p_title: item.title || null });
      if (one.error) return { ids: null, error: one.error };
      ids.push(one.data as string);
    }
    return { ids, error: null };
  }
  return { ids: (result.data as string[] | null) || null, error: result.error };
}

/** What saving this workout did to the client's program; empty for a workout outside it. */
export async function programResult(o: { clientId: string; workout: Pick<ClientWorkout, "client_program_id" | "program_position">; t: ReturnType<typeof useI18n>["t"]; lang: Language }) {
  if (!o.workout.client_program_id || o.workout.program_position == null) return "";
  const { data, error } = await loadTrainingOverview([o.clientId]);
  if (error) return "";
  const p = data[0]?.program;
  if (!p || p.id !== o.workout.client_program_id) return o.t("prog.finishedAll");
  const next = nextDay(p);
  return `${o.t("prog.finished", { done: p.done, total: p.total, cycle: p.cycle })}${next ? ` ${o.t("prog.finishedNext", { title: inLanguage(o.lang, next.title, next.title_en) })}` : ""}`;
}
