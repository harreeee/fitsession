"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import EditExercise from "@/components/programs/EditExercise";
import LoadFailed from "@/components/ui/LoadFailed";
import LastAndNext from "@/components/workouts/LastAndNext";
import { itemGoal, lastFor, nextWeights } from "@/lib/nextWeight";
import OwnWorkoutForm, { CLIENT_STORE, fromSession, newOwnWorkout, readOwnDraft, type OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import LibraryStart, { type Mine } from "@/components/fitness/LibraryStart";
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
import { useI18n } from "@/lib/i18n";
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

// Workouts assigned by the PT or coach, and workouts the client does alone.
// PT workouts are read-only here (the PT records weights in the session);
// self-training workouts can be recorded by the client.
export default function ClientWorkoutsPage() {
  const router = useRouter();
  const { t, lang, date: formatDay, time: formatClock } = useI18n();
  const unit = useLiftUnit();
  const [bookings, setBookings] = useState<{ id: string; starts_at: string; ends_at: string; trainer_name: string }[]>([]);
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
  const [picking, setPicking] = useState(false);
  // Started by the client from the library, so theirs to stop.
  const [ownProgram, setOwnProgram] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);

  const load = useCallback(async (id: string) => {
    const [workoutRes, sessionRes, bookingRes, overviewRes] = await Promise.all([
      loadClientWorkouts(id),
      loadWorkoutSessions(id, 40),
      supabase
        .from("bookings")
        .select("id, trainer_id, starts_at, ends_at")
        .eq("client_id", id)
        .eq("status", "booked")
        .gte("starts_at", new Date().toISOString())
        .order("starts_at")
        .limit(5),
      loadTrainingOverview([id]),
    ]);
    const bookingRows = (bookingRes.data || []) as { id: string; trainer_id: string | null; starts_at: string; ends_at: string }[];
    const failure = workoutRes.error || sessionRes.error || bookingRes.error || overviewRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      setLoading(false);
      return;
    }
    setError("");
    const workoutRows = (workoutRes.data || []) as ClientWorkout[];
    setWorkouts(workoutRows);
    setProgram(overviewRes.data[0]?.program || null);
    if (overviewRes.data[0]?.program) void supabase.rpc("library_to_train").then(({ data }) => setOwnProgram(Boolean((data as { mine: Mine } | null)?.mine?.own)));
    setVersion((n) => n + 1);
    const sessionRows = (sessionRes.data || []) as WorkoutSession[];
    setSessions(sessionRows);
    const staffIds = [
      ...new Set([...sessionRows.map((s) => s.logged_by), ...bookingRows.map((b) => b.trainer_id)].filter((x): x is string => Boolean(x))),
    ];
    let nameMap = new Map<string, string>();
    if (staffIds.length) {
      nameMap = await fetchStaffNames(staffIds);
      setNames(nameMap);
    }
    setBookings(bookingRows.map((b) => ({ id: b.id, starts_at: b.starts_at, ends_at: b.ends_at, trainer_name: (b.trainer_id && nameMap.get(b.trainer_id)) || "" })));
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
      // "+ Workout" on the home page: straight to writing, unless there is a plan to choose.
      const query = new URLSearchParams(window.location.search);
      const wanted = query.get("start") ? assigned.find((w) => w.id === query.get("start") && w.status === "active" && w.mode === "self") : null;
      if (wanted || query.has("resume")) {
        window.history.replaceState(null, "", window.location.pathname);
        if (wanted) setLogging(wanted);
        else if (draft) setOwn(draft);
      } else if (query.has("library")) {
        window.history.replaceState(null, "", window.location.pathname);
        setPicking(true);
      } else if (query.has("new")) {
        window.history.replaceState(null, "", window.location.pathname);
        if (!assigned.some((w) => w.status === "active" && w.mode === "self")) setOwn(draft || newOwnWorkout());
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
  /** Chosen is started: the program is the client's and its first workout opens. */
  async function follow(name: string, track: string | null) {
    if (program && !window.confirm(t("my.confirmReplaceProgram", { name: inLanguage(lang, program.title, program.title_en) }))) return;
    const { error: failure } = await supabase.rpc("start_library_program", { p_request_id: crypto.randomUUID(), p_program: name, p_track: track });
    if (failure) return /COACH_PROGRAM/.test(failure.message) ? t("pick.coachShort") : failure.message;
    const [rows, overview] = await Promise.all([load(clientId!), loadTrainingOverview([clientId!])]);
    setPicking(false);
    const first = rows?.find((w) => w.id === overview.data[0]?.program?.next_id);
    if (first) start(first);
  }
  async function stop(id: string) {
    if (!window.confirm(t("my.confirmEnd"))) return;
    const { error: failure } = await supabase.rpc("stop_library_program", { p_program_id: id });
    setMessage(failure ? failure.message : t("my.ended"));
    void load(clientId!);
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
  const editable = (workout: ClientWorkout) => ownProgram && program?.status === "active" && program.days.some((d) => d.id === workout.id);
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
            {editable(workout) ? <EditExercise dayId={workout.id} item={item} library={CLIENT_STORE.library} onSaved={() => load(clientId!)}>{body}</EditExercise> : body}
          </li>
        );
      }))}
    </ol>
    );
  };

  return (
    <div>
        <PageTitle eyebrow={t("nav.training")} title={t(own ? "own.title" : "workout.myWorkouts")} subtitle={own ? undefined : t("own.pageHint")} />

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
              workout={logging}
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
            {program ? (
              <div className="mt-4">
                <ProgramSummary program={program} staff={false}>
                  {nextWorkout?.mode === "self" ? <button type="button" onClick={() => start(nextWorkout)} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t("prog.startNext")}</button>
                    : nextWorkout ? <p className="mt-3 text-sm text-zinc-300">{t("prog.waitForPt")}</p> : null}
                </ProgramSummary>
                <ProgramDayList
                  program={program}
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
                    return workout?.mode === "self" && day.id !== nextWorkout?.id ? <button type="button" onClick={() => start(workout)} className="min-h-11 text-sm font-bold text-yellow-300">{t("prog.start")}</button> : null;
                  }}
                />
              </div>
            ) : null}
            {clientId && !error ? (picking || (!program && !activeWorkouts.length) ? (
              <section className="mt-4 rounded-3xl border border-white/15 bg-[#0e0e0e] p-4" aria-labelledby="pick-program">
                <div className="flex items-center justify-between gap-3"><h2 id="pick-program" className="text-xl font-semibold">{t("pick.title")}</h2>{program || activeWorkouts.length ? <button type="button" onClick={() => setPicking(false)} className="min-h-11 px-2 text-sm text-zinc-300">{t("common.close")}</button> : null}</div>
                <LibraryStart current={program?.source || undefined} onContinue={nextWorkout?.mode === "self" ? { label: t("prog.startNext"), open: () => start(nextWorkout) } : undefined} onProgram={follow} onWorkout={(workout) => { if (!readOwnDraft(userId) || window.confirm(t("own.confirmReplace"))) openOwn(workout); }} />
              </section>
            ) : (
              <div className="mt-4 grid gap-1">
                <button type="button" onClick={() => setPicking(true)} className="min-h-14 w-full rounded-2xl border border-yellow-400/60 px-4 text-base font-bold text-yellow-200">{t(program ? "pick.other" : "pick.title")}</button>
                {ownProgram && program ? <button type="button" onClick={() => void stop(program.id)} className="min-h-11 text-sm font-semibold text-rose-200">{t("my.endProgram")}</button> : null}
              </div>
            )) : null}
            {clientId && !error ? (
              <button type="button" onClick={() => openOwn(readOwnDraft(userId) || newOwnWorkout())} className={`mb-4 mt-4 min-h-14 w-full rounded-2xl px-4 text-base font-black border border-white/20 text-white`}>
                {hasDraft ? t("own.continue") : `+ ${t("own.start")}`}
              </button>
            ) : null}
            <section className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-base font-semibold">{t("training.upcoming")}</h2>
                <Link href="/client/book" className="text-sm font-semibold text-yellow-300">{t("workout.bookPt")} →</Link>
              </div>
              {bookings.length === 0 ? (
                <p className="mt-2 text-sm text-zinc-500">{t("client.noUpcoming")}</p>
              ) : (
                <ul className="mt-3 space-y-2">
                  {bookings.map((booking) => (
                    <li key={booking.id} className="flex items-center gap-3 rounded-2xl bg-black/40 p-3">
                      <div className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-yellow-400 text-black">
                        <span className="text-[9px] font-bold uppercase">{formatDay(booking.starts_at, { month: "short" })}</span>
                        <span className="text-lg font-black leading-none">{formatDay(booking.starts_at, { day: "numeric" })}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{formatClock(booking.starts_at)} – {formatClock(booking.ends_at)}</p>
                        <p className="truncate text-xs text-zinc-400">
                          {formatDay(booking.starts_at, { weekday: "long" })}
                          {booking.trainer_name ? ` · ${t("client.with", { name: booking.trainer_name })}` : ""}
                        </p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            {activeWorkouts.length === 0 && !program && !error ? (
              <p className="mt-5 rounded-2xl border border-white/10 bg-white/[0.03] p-5 text-sm text-zinc-400">{t("own.noPlan")}</p>
            ) : null}
            <ul className="mt-5 space-y-3">
              {activeWorkouts.map((workout) => (
                <li key={workout.id} className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="text-lg font-semibold">{inLanguage(lang, workout.title, workout.title_en)}</h2>
                    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-semibold ${workout.mode === "pt" ? "bg-yellow-400/10 text-yellow-300" : "bg-emerald-400/10 text-emerald-300"}`}>
                      {workout.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
                    </span>
                  </div>
                  {workout.notes ? <p className="mt-1 text-sm text-zinc-400">{inLanguage(lang, workout.notes, workout.notes_en)}</p> : null}
                  {exerciseList(workout)}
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

            {clientId ? <ProgramHistory clientId={clientId} version={version} /> : null}

            <div className="mt-8 flex items-center justify-between gap-3">
              <h2 className="text-lg font-semibold">{t("workout.history")}</h2>
              <Link href="/client/history" className="text-sm font-semibold text-yellow-300">{t("workout.trainingHistory")} →</Link>
            </div>
            <div className="mt-3">
              <WorkoutHistory sessions={sessions} titles={titles} names={names} own={{
                onEdit: (session) => openOwn(fromSession(session, setsByExercise(session), false)),
                onRepeat: (session) => { if (!hasDraft || window.confirm(t("own.confirmReplace"))) openOwn(fromSession(session, setsByExercise(session), true)); },
                onDelete: (session) => void deleteOwn(session),
              }} />
            </div>
          </>
        )}
    </div>
  );
}
