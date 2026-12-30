"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import LoadFailed from "@/components/ui/LoadFailed";
import LastAndNext from "@/components/workouts/LastAndNext";
import { itemGoal, lastFor, nextWeights } from "@/lib/nextWeight";
import OwnWorkoutForm, { fromSession, newOwnWorkout, readOwnDraft, type OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import ProgramDayList from "@/components/programs/ProgramDayList";
import ProgramHistory from "@/components/programs/ProgramHistory";
import ProgramSummary from "@/components/programs/ProgramSummary";
import { BlockHeader, RowGuide, GroupLine, Tag } from "@/components/workouts/WorkoutPlan";
import { groupOf, places, prescription, rowNames, setCount, toBlocks } from "@/lib/workoutPlan";
import WorkoutLogger from "@/components/workouts/WorkoutLogger";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { fetchStaffNames } from "@/lib/staffNames";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { showLift, useLiftUnit } from "@/lib/liftUnit";
import { loadTrainingOverview, programResult } from "@/lib/programApi";
import type { ClientProgram } from "@/lib/programs";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import {
  inLanguage,
  isMissingWorkoutSchema,
  allLastSets,
  lastSetsByName,
  loadClientWorkouts,
  loadWorkoutSessions,
  setsByExercise,
  sortItems,
  type ClientWorkout,
  type WorkoutSession,
} from "@/lib/workouts";

// Two things, one at a time: record a workout of the program the PT or coach chose, or look back at training and at how
// far the program is. The library of programs is for staff and is not shown here.
export default function ClientWorkoutsPage() {
  const router = useRouter();
  const { t, lang } = useI18n();
  const unit = useLiftUnit();
  const [view, setView] = useState<"record" | "past">("record");
  /** Null: with the PT when there is any, otherwise all. */
  const [who, setWho] = useState<"pt" | "self" | "all" | null>(null);
  const [clientId, setClientId] = useState<string | null>(null);
  const [workouts, setWorkouts] = useState<ClientWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [program, setProgram] = useState<ClientProgram | null>(null);
  const [version, setVersion] = useState(0);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [logging, setLogging] = useState<ClientWorkout | null>(null);
  const [userId, setUserId] = useState("");
  const [own, setOwn] = useState<OwnWorkout | null>(null);
  const [hasDraft, setHasDraft] = useState(false);

  const load = useCallback(async (id: string) => {
    const [workoutRes, sessionRes, overviewRes] = await Promise.all([
      loadClientWorkouts(id),
      loadWorkoutSessions(id, 40),
      loadTrainingOverview([id]),
    ]);
    const failure = workoutRes.error || sessionRes.error || overviewRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      setLoading(false);
      return;
    }
    setError("");
    const workoutRows = (workoutRes.data || []) as ClientWorkout[];
    setWorkouts(workoutRows);
    setProgram(overviewRes.data[0]?.program || null);
    setVersion((n) => n + 1);
    const sessionRows = (sessionRes.data || []) as WorkoutSession[];
    setSessions(sessionRows);
    const staffIds = [...new Set(sessionRows.map((s) => s.logged_by).filter((x): x is string => Boolean(x)))];
    if (staffIds.length) setNames(await fetchStaffNames(staffIds));
    setLoading(false);
    return workoutRows;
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
      setUserId(user.id);
      const draft = readOwnDraft(user.id);
      setHasDraft(Boolean(draft));
      const assigned = await load(id);
      if (!alive || !assigned) return;
      // "+ Workout" on the home page: straight to writing, unless there is an assigned workout to choose.
      const query = new URLSearchParams(window.location.search);
      const wanted = query.get("start") ? assigned.find((w) => w.id === query.get("start") && w.status === "active") : null;
      if (wanted || query.has("resume")) {
        window.history.replaceState(null, "", window.location.pathname);
        if (wanted) setLogging(wanted);
        else if (draft) setOwn(draft);
      } else if (query.has("past")) {
        window.history.replaceState(null, "", window.location.pathname);
        setView("past");
      } else if (query.has("new")) {
        window.history.replaceState(null, "", window.location.pathname);
        if (!assigned.some((w) => w.status === "active")) setOwn(draft || newOwnWorkout());
      }
    })();
    return () => {
      alive = false;
    };
  }, [router, load, t]);

  const lastSets = useMemo(() => allLastSets(sessions), [sessions]);
  const titles = useMemo(() => new Map(workouts.map((w) => [w.id, inLanguage(lang, w.title, w.title_en)])), [workouts, lang]);
  const lastByName = useMemo(() => lastSetsByName(sessions), [sessions]);
  const recent = useMemo(() => [...lastByName.values()].map(([log]) => ({ id: log.exercise_id, name: log.exercise_name, name_en: log.exercise_name_en })), [lastByName]);

  function openOwn(workout: OwnWorkout) {
    setMessage("");
    setOwn(workout);
    window.scrollTo({ top: 0 });
  }
  function closeOwn() {
    setOwn(null);
    setHasDraft(Boolean(readOwnDraft(userId)));
  }
  async function deleteOwn(session: WorkoutSession) {
    if (!clientId || !window.confirm(t("own.confirmDelete", { name: session.title || "" }))) return;
    const { error: deleteError } = await supabase.rpc("delete_own_workout", { p_session_id: session.id });
    setMessage(deleteError ? deleteError.message : t("own.deleted"));
    void load(clientId);
  }

  // Workouts with a place are shown in the program; the rest below it.
  const activeWorkouts = workouts.filter((w) => w.status === "active" && w.program_position == null);
  const nextWorkout = program?.status === "active" ? workouts.find((w) => w.id === program.next_id) : undefined;
  const start = (workout: ClientWorkout) => { setMessage(""); setLogging(workout); window.scrollTo({ top: 0 }); };
  const recordable = program?.status === "active" || activeWorkouts.length > 0;
  const withPt = sessions.filter((s) => s.mode === "pt"), alone = sessions.filter((s) => s.mode !== "pt");
  const shownWho = who ?? (withPt.length ? "pt" : "all");
  const shownSessions = shownWho === "pt" ? withPt : shownWho === "self" ? alone : sessions;
  const exerciseList = (workout: ClientWorkout) => {
    const sorted = sortItems(workout.client_workout_items);
    const spots = places(sorted.map(groupOf));
    const place = new Map(sorted.map((item, index) => [item.id, spots[index]]));
    return (
    <ol className="mt-3 space-y-2">
      {toBlocks(sortItems(workout.client_workout_items)).flatMap(({ block, rows }) => rows.map((item, index) => {
        const last = lastFor(lastSets, item);
        const spot = place.get(item.id);
        const body = (
          <>
            <div className="flex items-start justify-between gap-2">
              <p className="font-medium text-white"><Tag place={spot} />{rowNames(item, lang).title}{rowNames(item, lang).library ? <span className="block text-sm font-normal text-zinc-400">{rowNames(item, lang).library}</span> : null}</p>
              {item.video_url || item.plan?.source_video ? (
                <a href={item.video_url || item.plan?.source_video} target="_blank" rel="noreferrer" className="shrink-0 text-xs font-semibold text-yellow-300 underline">{t("workout.watch")}</a>
              ) : null}
            </div>
            <p className="text-xs text-zinc-400">
              {prescription(item, t)}
              {item.target_kg !== null ? ` · ${showLift(item.target_kg)}` : ""}
            </p>
            <RowGuide plan={item.plan} />
            {item.notes ? <p className="text-xs text-zinc-500">{item.notes}</p> : null}
            <LastAndNext last={last} next={nextWeights(item.target_kg === null ? last : undefined, setCount(item), itemGoal(item), unit)} />
          </>
        );
        return (
          <li key={item.id} className="rounded-2xl bg-black/40 p-3">
            {block && index === 0 ? <div className="mb-2"><BlockHeader block={block} /></div> : null}
            <GroupLine place={spot} />
            {body}
          </li>
        );
      }))}
    </ol>
    );
  };

  return (
    <div>
        <PageTitle eyebrow={t("nav.training")} title={t(own ? "own.title" : "workout.myWorkouts")} subtitle={undefined} />

        {error ? <div className="mt-4"><LoadFailed detail={error} onRetry={clientId ? () => load(clientId) : undefined} /></div> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-200">{message}</p> : null}

        {loading ? (
          <PageSkeleton />
        ) : own && clientId ? (
          <OwnWorkoutForm
            key={own.requestId}
            userId={userId}
            start={own}
            lastByName={lastByName}
            recent={recent}
            onClose={closeOwn}
            onSaved={(sets, sessionId, changed) => {
              closeOwn();
              setMessage(t(changed ? "workout.saved" : "workout.finished"));
              window.scrollTo({ top: 0 });
              void load(clientId);
              if (!changed) void celebrateWorkout({ clientId, sets, sessionId, t, lang });
            }}
          />
        ) : logging && clientId ? (
          <div className="mt-4">
            <WorkoutLogger
              workout={{ ...logging, mode: "self" }}
              lastSets={lastSets}
              onCancel={() => setLogging(null)}
              onSaved={(sets, sessionId) => {
                const saved = logging;
                setLogging(null);
                setMessage(t("workout.finished"));
                void load(clientId);
                void programResult({ clientId, workout: saved, t, lang }).then((text) => { if (text) setMessage(text); });
                void celebrateWorkout({ clientId, sets, sessionId, t, lang });
              }}
            />
          </div>
        ) : error ? null : (
          <>
            <div role="tablist" aria-label={t("workout.myWorkouts")} className="mt-4 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
              {(["record", "past"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} className={`min-h-14 rounded-xl px-2 text-base font-bold leading-tight ${view === v ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`train.${v}` as MessageKey)}</button>)}
            </div>

            {view === "record" ? (
              <>
                {program?.status === "active" ? (
                  <section aria-labelledby="coach-program" className="mt-5">
                    <p className="text-sm text-zinc-300">{t("train.chosenBy")}</p>
                    <h2 id="coach-program" className="text-xl font-semibold leading-7">{inLanguage(lang, program.title, program.title_en)}</h2>
                    {nextWorkout ? <button type="button" onClick={() => start(nextWorkout)} className="mt-3 flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl bg-yellow-400 px-4 py-3 text-left text-black"><span className="min-w-0"><span className="block text-sm">{t("train.next")}</span><span className="block text-lg font-bold leading-6">{inLanguage(lang, nextWorkout.title, nextWorkout.title_en)}</span></span><span className="shrink-0 text-base font-bold">{t("train.write")}</span></button> : null}
                    <ProgramDayList
                      program={program}
                      hideMode
                      details={(day) => {
                        const workout = workouts.find((w) => w.id === day.id);
                        return workout ? (
                          <details>
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: workout.client_workout_items.length })}</summary>
                            {workout.notes ? <p className="whitespace-pre-line text-sm leading-6 text-zinc-300">{inLanguage(lang, workout.notes, workout.notes_en)}</p> : null}
                            {exerciseList(workout)}
                          </details>
                        ) : null;
                      }}
                      actions={(day) => {
                        const workout = workouts.find((w) => w.id === day.id);
                        return workout && day.id !== nextWorkout?.id ? <button type="button" onClick={() => start(workout)} className="min-h-11 text-sm font-bold text-yellow-300">{t("train.write")}</button> : null;
                      }}
                    />
                  </section>
                ) : null}
                {activeWorkouts.length ? (
                  <section aria-labelledby="coach-workouts" className="mt-5">
                    <h2 id="coach-workouts" className="text-lg font-semibold">{t(program?.status === "active" ? "train.also" : "train.chosen")}</h2>
                    <ul className="mt-2 space-y-3">
                      {activeWorkouts.map((workout) => (
                        <li key={workout.id} className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
                          <h3 className="text-lg font-semibold leading-6">{inLanguage(lang, workout.title, workout.title_en)}</h3>
                          <button type="button" onClick={() => start(workout)} className="mt-3 min-h-14 w-full rounded-2xl bg-yellow-400 text-base font-bold text-black">{t("train.write")}</button>
                          <details>
                            <summary className="mt-1 flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: workout.client_workout_items.length })}</summary>
                            {workout.notes ? <p className="whitespace-pre-line text-sm leading-6 text-zinc-300">{inLanguage(lang, workout.notes, workout.notes_en)}</p> : null}
                            {exerciseList(workout)}
                          </details>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
                {recordable ? null : (
                  <section className="mt-5 rounded-3xl border border-white/10 bg-fxa-surface p-4">
                    <h2 className="text-lg font-semibold">{t(program?.status === "paused" ? "train.paused" : "train.none")}</h2>
                    <p className="mt-1 text-base leading-6 text-zinc-300">{t("train.noneHint")}</p>
                    <Link href="/client/chat" className="mt-3 flex min-h-14 items-center justify-center rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t("train.ask")}</Link>
                  </section>
                )}
                <button type="button" onClick={() => openOwn(readOwnDraft(userId) || newOwnWorkout())} className="mt-5 min-h-14 w-full rounded-2xl border border-white/25 px-4 text-base font-semibold text-white">{hasDraft ? t("own.continue") : t("train.other")}</button>
              </>
            ) : (
              <div className="mt-4 space-y-5">
                {program ? <ProgramSummary program={program} staff={false} /> : null}
                <section aria-labelledby="past-sessions">
                  <h2 id="past-sessions" className="text-lg font-semibold">{t("workout.history")}</h2>
                  <div role="group" aria-label={t("workout.history")} className="mb-3 mt-2 flex flex-wrap gap-2">
                    {(["pt", "self", "all"] as const).map((k) => <button key={k} type="button" aria-pressed={shownWho === k} onClick={() => setWho(k)} className={`min-h-11 rounded-full px-4 text-base font-semibold ${shownWho === k ? "bg-white text-black" : "border border-white/25 text-zinc-200"}`}>{t(`train.who.${k}` as MessageKey)} · {(k === "pt" ? withPt : k === "self" ? alone : sessions).length}</button>)}
                  </div>
                  <WorkoutHistory sessions={shownSessions} titles={titles} names={names} own={{
                    onEdit: (session) => openOwn(fromSession(session, setsByExercise(session), false)),
                    onRepeat: (session) => { if (!hasDraft || window.confirm(t("own.confirmReplace"))) openOwn(fromSession(session, setsByExercise(session), true)); },
                    onDelete: (session) => void deleteOwn(session),
                  }} />
                </section>
                {clientId ? <ProgramHistory clientId={clientId} version={version} /> : null}
                <Link href="/client/history" className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-white/15 px-4 text-base font-semibold text-yellow-200">{t("train.scanned")} <span aria-hidden="true">→</span></Link>
              </div>
            )}
          </>
        )}
    </div>
  );
}
