import type { BlockEntry } from "@/lib/blockResults";
import type { SetFacts, SetRow } from "@/lib/setRows";
import type { Clock } from "@/lib/workoutClock";
import type { PlanBlock } from "@/lib/workoutPlan";
import { supabase } from "@/lib/supabaseClient";

export type DraftRow = SetRow;
/** An exercise of this session only: under a workout row's id it replaces that row, under a new key it is added. Null: left out. */
export type SessionExercise = { exercise_id: string; exercise_name: string; exercise_name_en: string | null };
export type DraftPayload = { rows: Record<string, DraftRow[]>; notes: string; changes?: Record<string, SessionExercise | null>; order?: string[]; /** Rows of extra work the person ticked. */ picks?: string[]; /** Supersets made or undone in this session, by row. */ blocks?: Record<string, PlanBlock>; clock?: Clock; /** Results of timed blocks by block. */ results?: Record<string, BlockEntry>; /** What was changed about how an exercise is counted. */ facts?: Record<string, Partial<SetFacts>> };
type LocalCopy = { requestId: string; version: number; payload: DraftPayload };

const key = (workoutId: string, userId: string) => `fxa-workout-draft:${workoutId}:${userId}`;

export async function currentUserId() {
  const { data } = await supabase.auth.getSession();
  return data.session?.user.id ?? null;
}

/** Copy on this device, kept only until the server has the same numbers. */
export function readLocal(workoutId: string, userId: string): LocalCopy | null {
  try {
    const raw = window.localStorage.getItem(key(workoutId, userId));
    return raw ? (JSON.parse(raw) as LocalCopy) : null;
  } catch {
    return null;
  }
}
export function writeLocal(workoutId: string, userId: string, copy: LocalCopy) {
  try {
    window.localStorage.setItem(key(workoutId, userId), JSON.stringify(copy));
    return true;
  } catch {
    return false;
  }
}
export function clearLocal(workoutId: string, userId: string) {
  try {
    window.localStorage.removeItem(key(workoutId, userId));
  } catch {
    /* Nothing stored. */
  }
}

export async function loadServerDraft(workoutId: string, userId: string) {
  const { data, error } = await supabase
    .from("workout_drafts")
    .select("request_id, payload, version, updated_at")
    .eq("client_workout_id", workoutId)
    .eq("user_id", userId)
    .maybeSingle();
  return { draft: data as { request_id: string; payload: DraftPayload; version: number; updated_at: string } | null, error };
}

export async function deleteServerDraft(workoutId: string, userId: string) {
  return supabase.from("workout_drafts").delete().eq("client_workout_id", workoutId).eq("user_id", userId);
}

export async function saveServerDraft(workoutId: string, requestId: string, version: number, payload: DraftPayload) {
  return supabase.rpc("save_workout_draft", { p_client_workout_id: workoutId, p_request_id: requestId, p_expected_version: version, p_payload: payload });
}

/** Workouts this user started and has not finished, by client workout id. */
export async function loadOpenDraftIds() {
  const { data } = await supabase.from("workout_drafts").select("client_workout_id");
  return new Set(((data || []) as { client_workout_id: string }[]).map((row) => row.client_workout_id));
}
