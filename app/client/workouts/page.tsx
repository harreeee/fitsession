"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import WorkoutLogger from "@/components/workouts/WorkoutLogger";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import { supabase } from "@/lib/supabaseClient";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import {
  describeSets,
  isMissingWorkoutSchema,
  lastSetsByItem,
  loadClientWorkouts,
  loadWorkoutSessions,
  sortItems,
  type ClientWorkout,
  type WorkoutSession,
} from "@/lib/workouts";

// The client's own workouts: only what their PT or coach assigned to them.
// PT workouts are read-only here (the PT records weights in the session);
// self-training workouts can be recorded by the client.
export default function ClientWorkoutsPage() {
  const router = useRouter();
  const { t } = useI18n();
  const [clientId, setClientId] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<ClientWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [logging, setLogging] = useState<ClientWorkout | null>(null);

  const load = useCallback(async (id: string) => {
    const [workoutRes, sessionRes] = await Promise.all([loadClientWorkouts(id), loadWorkoutSessions(id, 20)]);
    const failure = workoutRes.error || sessionRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      setLoading(false);
      return;
    }
    setWorkouts((workoutRes.data || []) as ClientWorkout[]);
    const sessionRows = (sessionRes.data || []) as WorkoutSession[];
    setSessions(sessionRows);
    const staffIds = [...new Set(sessionRows.map((s) => s.logged_by).filter((x): x is string => Boolean(x)))];
    if (staffIds.length) {
      const { data } = await supabase.from("profiles").select("id, full_name").in("id", staffIds);
      setNames(new Map(((data || []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name || ""])));
    }
    setLoading(false);
  }, [t]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      const { user, role } = await getCurrentUserRole();
      if (!alive) return;
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/client");
      const { data } = await supabase.from("clients").select("id").eq("profile_id", user.id).maybeSingle();
      if (!alive) return;
      const id = (data as { id: string } | null)?.id || null;
      if (!id) {
        setError(t("client.noAccount"));
        setLoading(false);
        return;
      }
      setClientId(id);
      await load(id);
    })();
    return () => {
      alive = false;
    };
  }, [router, load, t]);

  const lastSets = useMemo(() => lastSetsByItem(sessions), [sessions]);
  const titles = useMemo(() => new Map(workouts.map((w) => [w.id, w.title])), [workouts]);
  const activeWorkouts = workouts.filter((w) => w.status === "active");

  return (
    <main className="min-h-screen bg-[#050505] px-4 pb-28 pt-6 text-white">
      <div className="mx-auto max-w-xl">
        <Link href="/client" className="text-sm font-semibold text-yellow-300">← {t("workout.back")}</Link>
        <h1 className="mt-3 text-3xl font-semibold">{t("workout.myWorkouts")}</h1>
        <p className="mt-1 text-sm text-zinc-400">{t("workout.myWorkoutsHint")}</p>

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">{message}</p> : null}

        {loading ? (
          <p className="mt-6 text-sm text-zinc-500">{t("common.loading")}</p>
        ) : logging && clientId ? (
          <div className="mt-4">
            <WorkoutLogger
              workout={logging}
              lastSets={lastSets}
              onCancel={() => setLogging(null)}
              onSaved={() => {
                setLogging(null);
                setMessage(t("workout.finished"));
                void load(clientId);
              }}
            />
          </div>
        ) : (
          <>
            {activeWorkouts.length === 0 && !error ? (
              <p className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-zinc-400">{t("workout.noWorkouts")}</p>
            ) : null}
            <ul className="mt-5 space-y-3">
              {activeWorkouts.map((workout) => (
                <li key={workout.id} className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-lg font-semibold">{workout.title}</h2>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${workout.mode === "pt" ? "bg-yellow-400/10 text-yellow-300" : "bg-emerald-400/10 text-emerald-300"}`}>
                      {workout.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
                    </span>
                  </div>
                  {workout.notes ? <p className="mt-1 text-sm text-zinc-400">{workout.notes}</p> : null}
                  <ol className="mt-3 space-y-2">
                    {sortItems(workout.client_workout_items).map((item) => {
                      const last = lastSets.get(item.id);
                      return (
                        <li key={item.id} className="rounded-2xl bg-black/40 p-3">
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-medium text-white">{item.exercise_name}</p>
                            {item.video_url ? (
                              <a href={item.video_url} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-semibold text-yellow-300 underline">{t("workout.watch")}</a>
                            ) : null}
                          </div>
                          <p className="text-xs text-zinc-400">
                            {item.sets} × {item.reps}
                            {item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}
                            {item.rest_seconds ? ` · ${item.rest_seconds}s` : ""}
                          </p>
                          {item.notes ? <p className="text-xs text-zinc-500">{item.notes}</p> : null}
                          {last?.length ? <p className="mt-0.5 text-xs text-sky-300">{t("workout.last", { value: describeSets(last, t("workout.kg")) })}</p> : null}
                        </li>
                      );
                    })}
                  </ol>
                  {workout.mode === "self" ? (
                    <button type="button" onClick={() => { setMessage(""); setLogging(workout); }} className="mt-3 min-h-12 w-full rounded-2xl bg-emerald-400 text-sm font-bold text-black">
                      {t("workout.startSelf")}
                    </button>
                  ) : (
                    <p className="mt-3 text-xs text-zinc-500">{t("workout.ptRecords")}</p>
                  )}
                </li>
              ))}
            </ul>

            <h2 className="mt-8 text-lg font-semibold">{t("workout.history")}</h2>
            <div className="mt-3">
              <WorkoutHistory sessions={sessions} titles={titles} names={names} />
            </div>
          </>
        )}
      </div>
    </main>
  );
}
