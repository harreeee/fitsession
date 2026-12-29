import { addDays, businessDate, businessDayStartIso, torontoInstant } from "@/lib/businessTime";
import { loadTrainingOverview } from "@/lib/programApi";
import { nextDay, type ClientProgram } from "@/lib/programs";
import { lastNDays, stepsByDay, type ActivityEntry, type WeightDirection } from "@/lib/progress";
import { supabase } from "@/lib/supabaseClient";

type Named = { id: string; title: string; title_en: string | null };
export type TodayBooking = { id: string; starts_at: string; ends_at: string; trainer_name: string };

/** What the client's day is made of, read once. `null` means it could not be read, never "zero". */
export type TodayData = {
  meals: number | null;
  activity: number | null;
  recovery: number | null;
  /** Workouts recorded today, and in the last 7 days. */
  workoutsToday: number | null;
  workoutsWeek: number | null;
  sessionsMonth: number | null;
  steps: { day: string; steps: number | null }[] | null;
  goalSteps: number | null;
  weights: { weight_kg: number; measured_at: string }[] | null;
  direction: WeightDirection | null;
  program: ClientProgram | null;
  /** Assigned workouts to do alone, outside a program. */
  selfWorkouts: Named[];
  /** An assigned workout this client started recording and has not saved. */
  openDraft: Named | null;
};

export async function loadToday(clientId: string, userId: string): Promise<TodayData> {
  const today = businessDate();
  const week = lastNDays(7, today);
  const start = businessDayStartIso(today);
  const monthStart = torontoInstant(`${today.slice(0, 7)}-01`) || `${today.slice(0, 7)}-01T00:00:00Z`;
  const [meals, activity, recovery, workouts, sessions, weights, goals, overview, assigned, drafts] = await Promise.all([
    supabase.from("meals").select("id", { count: "exact", head: true }).eq("client_id", clientId).gte("eaten_at", start).lt("eaten_at", businessDayStartIso(addDays(today, 1))),
    supabase.from("activity_entries").select("activity_date, kind, steps").eq("client_id", clientId).gte("activity_date", week[0]),
    supabase.from("recovery_logs").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("log_date", today),
    supabase.from("workout_sessions").select("id, performed_at").eq("client_id", clientId).gte("performed_at", businessDayStartIso(week[0])),
    supabase.from("session_history").select("id", { count: "exact", head: true }).eq("client_id", clientId).eq("status", "success").gte("created_at", monthStart),
    supabase.from("body_weight_entries").select("weight_kg, measured_at").eq("client_id", clientId).gte("measured_at", businessDayStartIso(addDays(today, -30))).order("measured_at"),
    supabase.from("client_goals").select("daily_steps, weight_direction").eq("client_id", clientId).maybeSingle(),
    loadTrainingOverview([clientId]),
    supabase.from("client_workouts").select("*").eq("client_id", clientId).eq("status", "active").eq("mode", "self"),
    supabase.from("workout_drafts").select("client_workout_id, payload").eq("user_id", userId).order("updated_at", { ascending: false }).limit(5),
  ]);
  const activityRows = activity.error ? null : ((activity.data || []) as ActivityEntry[]);
  const workoutRows = workouts.error ? null : ((workouts.data || []) as { id: string; performed_at: string }[]);
  const own = (assigned.error ? [] : assigned.data || []) as (Named & { program_position?: number | null })[];
  const goal = goals.error ? null : (goals.data as { daily_steps: number | null; weight_direction: WeightDirection | null } | null);
  const started = ((drafts.error ? [] : drafts.data || []) as { client_workout_id: string; payload: unknown }[]).find((d) => hasNumbers(d.payload) && own.some((w) => w.id === d.client_workout_id));
  return {
    meals: meals.error ? null : meals.count ?? 0,
    activity: activityRows ? activityRows.filter((row) => row.activity_date === today).length : null,
    recovery: recovery.error ? null : recovery.count ?? 0,
    workoutsToday: workoutRows ? workoutRows.filter((row) => businessDate(row.performed_at) === today).length : null,
    workoutsWeek: workoutRows ? workoutRows.length : null,
    sessionsMonth: sessions.error ? null : sessions.count ?? 0,
    steps: activityRows ? stepsByDay(activityRows, week) : null,
    goalSteps: goal?.daily_steps ?? null,
    weights: weights.error ? null : ((weights.data || []) as { weight_kg: number; measured_at: string }[]),
    direction: goal?.weight_direction ?? null,
    program: overview.data[0]?.program || null,
    selfWorkouts: own.filter((w) => w.program_position == null),
    openDraft: started ? own.find((w) => w.id === started.client_workout_id) || null : null,
  };
}

/** Opening a workout is not starting it: something must have been typed. */
export function hasNumbers(payload: unknown) {
  const p = payload as { rows?: Record<string, { kg?: string; reps?: string }[]>; notes?: string } | null;
  return Boolean(p?.notes?.trim() || Object.values(p?.rows || {}).some((rows) => Array.isArray(rows) && rows.some((r) => r?.kg?.trim() || r?.reps?.trim())));
}

export type PlanItem =
  | { kind: "draft"; workout: Named | null }
  | { kind: "booking"; booking: TodayBooking }
  | { kind: "workout"; workout: Named; program: boolean }
  | { kind: "withPt"; workout: Named };

/**
 * What is on for today, most relevant first. Only things that exist: an unfinished workout, today's
 * appointments, then the next workout to do alone. A day without any is not called a rest day.
 */
export function planToday(o: { ownDraft: boolean; openDraft: Named | null; bookings: TodayBooking[]; program: ClientProgram | null; selfWorkouts: Named[]; workoutsToday: number | null; now?: number }): PlanItem[] {
  const now = o.now ?? Date.now();
  const today = businessDate(new Date(now));
  const items: PlanItem[] = [];
  if (o.openDraft) items.push({ kind: "draft", workout: o.openDraft });
  if (o.ownDraft) items.push({ kind: "draft", workout: null });
  for (const booking of o.bookings) if (businessDate(booking.starts_at) === today && Date.parse(booking.ends_at) > now) items.push({ kind: "booking", booking });
  // Something recorded today: the next workout is no longer today's suggestion.
  if (o.workoutsToday) return items;
  const next = o.program?.status === "active" ? nextDay(o.program) : null;
  if (next?.mode === "self" && next.id !== o.openDraft?.id) items.push({ kind: "workout", workout: next, program: true });
  for (const workout of o.selfWorkouts) if (workout.id !== o.openDraft?.id) items.push({ kind: "workout", workout, program: false });
  if (next?.mode === "pt") items.push({ kind: "withPt", workout: next });
  return items;
}
