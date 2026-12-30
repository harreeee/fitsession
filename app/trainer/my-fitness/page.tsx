"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import EditExercise from "@/components/programs/EditExercise";
import LastAndNext from "@/components/workouts/LastAndNext";
import { useLiftUnit } from "@/lib/liftUnit";
import { itemGoal, lastOfExercise, nextWeights } from "@/lib/nextWeight";
import LoadFailed from "@/components/ui/LoadFailed";
import { useReturn } from "@/lib/useReturn";
import MyNutrition from "@/components/fitness/MyNutrition";
import NutritionSummary from "@/components/progress/NutritionSummary";
import { myMeals } from "@/lib/mealStore";
import { loadMyFood, type MyFood } from "@/lib/myNutrition";
import { myTargetOn } from "@/lib/nutritionStats";
import MyMeasures from "@/components/fitness/MyMeasures";
import LibraryStart from "@/components/fitness/LibraryStart";
import ProgramDayList from "@/components/programs/ProgramDayList";
import ProgramSummary from "@/components/programs/ProgramSummary";
import TrainingOverview, { blockText } from "@/components/progress/TrainingOverview";
import { businessDate } from "@/lib/businessTime";
import { blockProgress, monthOf, reviewMonth } from "@/lib/analytics";
import StrengthPanel from "@/components/progress/StrengthPanel";
import TrainerNav from "@/components/TrainerNav";
import { PageSkeleton } from "@/components/ui/PageTitle";
import OwnWorkoutForm, { fromSession, newOwnWorkout, readOwnDraft, type OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { fromRoutine, isMissingMyFitness, loadMyFitness, MY_STORE, planOf, routineItems, withPlan, type Measure, type MyProgram, type PastProgram, type Routine } from "@/lib/myFitness";
import { getHomePathForRole } from "@/lib/roleHomePath";
import { supabase } from "@/lib/supabaseClient";
import { GroupLine, Tag } from "@/components/workouts/WorkoutPlan";
import { groupOf, places, prescription, rowNames, setCount } from "@/lib/workoutPlan";
import { inLanguage, lastSetsByName, setsByExercise, type WorkoutSession } from "@/lib/workouts";

const TABS = ["training", "nutrition", "progress"] as const;
type Tab = (typeof TABS)[number];
const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";

// A trainer's own training. Private to them: no client is chosen, and nothing here reaches packages, sessions or reports.
export default function MyFitnessPage() {
  const router = useRouter();
  const { t, lang, date } = useI18n();
  const unit = useLiftUnit();
  const [userId, setUserId] = useState("");
  const [tab, setTab] = useState<Tab>("training");
  const [program, setProgram] = useState<MyProgram | null>(null);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [past, setPast] = useState<PastProgram[]>([]);
  const [picking, setPicking] = useState(false);
  const [wanted, setWanted] = useState<string | null>(null);
  const [own, setOwn] = useState<OwnWorkout | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [measures, setMeasures] = useState<Measure[] | null>([]);
  const [food, setFood] = useState<MyFood | null>(null);
  const [foodFailed, setFoodFailed] = useState("");
  const [looking] = useState(() => reviewMonth(businessDate()));

  const load = useCallback(async (id: string) => {
    const data = await loadMyFitness();
    // Signed out or changed account while this was on its way: not this person's screen any more.
    const { data: auth } = await supabase.auth.getSession();
    if (auth.session?.user.id !== id) return;
    if (data.error) setError(isMissingMyFitness(data.error) ? t("my.notReady") : data.error.message);
    else {
      setError("");
      setProgram(data.program);
      setRoutines(data.routines);
      setSessions(data.sessions);
      setPast(data.past);
      setMeasures(data.measures);
    }
    setLoading(false);
    return data.program;
  }, [t]);

  const loadFood = useCallback(async (id: string) => {
    const { data, error: failure } = await loadMyFood();
    const { data: auth } = await supabase.auth.getSession();
    if (auth.session?.user.id !== id) return;
    setFoodFailed(failure ? (isMissingMyFitness(failure) ? t("my.notReady") : failure.message) : "");
    if (data) setFood(data);
  }, [t]);

  useEffect(() => {
    let alive = true;
    void getCurrentUserRole().then(({ user, role }) => {
      if (!alive) return;
      if (!user) return router.replace("/login");
      if (role !== "trainer") return router.replace(getHomePathForRole(role));
      setUserId(user.id);
      setHasDraft(Boolean(readOwnDraft(user.id)));
      if (new URLSearchParams(window.location.search).get("tab") === "progress") setTab("progress");
      if (new URLSearchParams(window.location.search).get("tab") === "nutrition") setTab("nutrition");
      void loadFood(user.id);
      // From the library: that program is ready to start.
      const chosen = new URLSearchParams(window.location.search).get("program");
      if (chosen) { setWanted(chosen); setPicking(true); }
      const go = new URLSearchParams(window.location.search).has("go");
      if (window.location.search) window.history.replaceState(null, "", window.location.pathname);
      void load(user.id).then((mine) => {
        const first = go && mine ? mine.days.find((d) => d.id === mine.next_id) : null;
        if (alive && first && !readOwnDraft(user.id)) setOwn(fromRoutine(first, t, lang));
      });
    });
    const { data: watch } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      setOwn(null); setProgram(null); setRoutines([]); setSessions([]); setPast([]); setMeasures([]); setFood(null); setUserId("");
      router.replace("/login");
    });
    return () => { alive = false; watch.subscription.unsubscribe(); };
  }, [router, load, loadFood, t, lang]);

  const weights = useMemo(() => measures && measures.filter((m) => m.metric === "weight").map((m) => ({ day: m.day, kg: m.value })), [measures]);
  const measured = useMemo(() => measures && measures.filter((m) => m.metric !== "weight"), [measures]);
  const lastByName = useMemo(() => lastSetsByName(sessions), [sessions]);
  const blockBest = (protocol: string) => { const best = blockProgress(sessions, "0000-01-01", "9999-12-31").find((b) => b.protocol === protocol); return best ? blockText(best.now) : undefined; };
  const recent = useMemo(() => [...lastByName.values()].map(([log]) => ({ id: log.exercise_id, name: log.exercise_name, name_en: log.exercise_name_en })), [lastByName]);
  const next = program?.days.find((d) => d.id === program.next_id) || null;

  function open(workout: OwnWorkout) {
    setMessage("");
    setOwn(workout);
    window.scrollTo({ top: 0 });
  }
  // While a workout is being typed nothing under it changes.
  useReturn(() => { void load(userId); void loadFood(userId); }, Boolean(userId) && !own);
  const meals = useMemo(() => (userId ? myMeals(userId) : null), [userId]);
  const targetOn = useCallback((day: string) => (food ? myTargetOn(food.goals, food.days, day).target : null), [food]);
  /** One unfinished workout at a time: starting another asks first. */
  function begin(workout: OwnWorkout) {
    if (readOwnDraft(userId) && !window.confirm(t("own.confirmReplace"))) return;
    open(workout);
  }
  function close() {
    setOwn(null);
    setHasDraft(Boolean(readOwnDraft(userId)));
  }
  async function run(call: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error: failure } = await call;
    setBusy(false);
    setMessage(failure ? failure.message : done);
    await load(userId);
  }
  /** Chosen is started: the program is theirs and its first workout opens. */
  async function follow(name: string, track: string | null) {
    if (program && !window.confirm(t("my.confirmReplaceProgram", { name: inLanguage(lang, program.title, program.title_en) }))) return;
    const { error: failure } = await supabase.rpc("start_my_program", { p_request_id: crypto.randomUUID(), p_program: name, p_track: track });
    if (failure) return failure.message;
    setPicking(false);
    const { data } = await supabase.rpc("my_program");
    const started = data as MyProgram | null;
    setProgram(started);
    const first = started?.days.find((d) => d.id === started.next_id);
    if (first && !readOwnDraft(userId)) open(fromRoutine(first, t, lang));
    else { setMessage(t("my.programStarted")); window.scrollTo({ top: 0 }); }
    void load(userId);
  }
  function keep(session: WorkoutSession) {
    const title = window.prompt(t("my.keepName"), session.title || "")?.trim();
    if (title) void run(supabase.rpc("save_my_routine", { p_request_id: crypto.randomUUID(), p_template_id: null, p_title: title.slice(0, 120), p_items: routineItems(session) }), t("my.kept"));
  }

  const itemList = (dayId: string, items: Routine["items"]) => { const place = places(items.map(groupOf)); return (
    <ul className="mt-1 divide-y divide-white/[0.07] text-sm text-zinc-200">
      {items.map((item, index) => { const last = lastOfExercise(lastByName, item); return <li key={item.id} className="py-2"><GroupLine place={place[index]} /><EditExercise dayId={dayId} item={item} library={MY_STORE.library} onSaved={() => load(userId)}><p className="text-base"><Tag place={place[index]} /><span className="font-semibold text-white">{rowNames(item, lang).title}</span>{item.plan?.block.choose ? <span className="text-zinc-400"> · {item.plan.block.block_name}</span> : null}{item.reps ? ` · ${prescription(item, t)}` : ""}{item.video_url || item.plan?.source_video ? <> · <a href={item.video_url || item.plan?.source_video} target="_blank" rel="noreferrer" className="text-yellow-300 underline">{t("workout.watch")}</a></> : null}</p><LastAndNext last={last} next={nextWeights(last, setCount(item), itemGoal(item), unit)} /></EditExercise></li>; })}
    </ul>
  ); };
  // The one next step: the unfinished workout, or the program's next one.
  const goOn = hasDraft ? { label: t("own.continue"), open: () => { const draft = readOwnDraft(userId); if (draft) open(draft); } }
    : next ? { label: t("my.startNext", { name: inLanguage(lang, next.title, next.title_en) }), open: () => begin(fromRoutine(next, t, lang)) } : undefined;
  const primary = "min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black";
  const second = "min-h-12 w-full rounded-2xl border border-white/20 px-4 text-base font-semibold text-white";

  return (
    <main className="min-h-screen bg-black px-4 pb-32 pt-[max(20px,env(safe-area-inset-top))] text-white md:pt-6">
      <div className="mx-auto max-w-2xl">
        <TrainerNav active="MyFitness" />
        <h1 className="text-[28px] font-semibold leading-tight">{t(own ? "own.title" : "nav.myFitness")}</h1>
        {own ? null : <p className="mt-1 text-sm text-zinc-300">{t("my.private")}</p>}

        {error ? <div className="mt-4"><LoadFailed detail={error} onRetry={userId ? () => load(userId) : undefined} /></div> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-3 text-base text-yellow-50">{message}</p> : null}

        {loading ? <div className="mt-6"><PageSkeleton /></div> : own && userId ? (
          <div className="mt-4">
            <OwnWorkoutForm
              key={own.requestId}
              userId={userId}
              start={own}
              store={MY_STORE}
              blockBest={blockBest}
              lastByName={lastByName}
              recent={recent}
              onClose={close}
              onSaved={(sets, id, changed) => {
                const earlier = sessions.filter((s) => s.id !== id).flatMap((s) => s.workout_set_logs);
                close();
                setMessage(t(changed ? "workout.saved" : "workout.finished"));
                window.scrollTo({ top: 0 });
                void load(userId);
                if (!changed) void celebrateWorkout({ sets, sessionId: id, earlier, t, lang });
              }}
            />
          </div>
        ) : error ? null : (
          <>
            <div role="tablist" className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.08] p-1">
              {TABS.map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => { setTab(key); setMessage(""); }} className={`min-h-12 min-w-0 rounded-xl px-1 text-[15px] font-bold ${tab === key ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`my.${key}`)}</button>)}
            </div>

            {tab === "training" ? (
              <div className="mt-4 space-y-4">
                {looking && sessions.some((s) => monthOf(businessDate(s.performed_at)) === looking) ? <button type="button" onClick={() => { setTab("progress"); window.setTimeout(() => document.getElementById("month-review")?.scrollIntoView(), 50); }} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-yellow-400/50 px-4 text-left text-base font-semibold text-yellow-200">{t("review.open", { month: date(`${looking}-15T12:00:00Z`, { month: "long" }) })}<span aria-hidden="true">→</span></button> : null}
                {goOn && !program ? <button type="button" onClick={goOn.open} className={primary}>{goOn.label}</button> : null}
                {program ? (
                  <div>
                    <ProgramSummary program={program} staff={false}>
                      {goOn ? <button type="button" onClick={goOn.open} className={`mt-4 ${primary}`}>{goOn.label}</button> : null}
                    </ProgramSummary>
                    <details className="mt-2">
                      <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold text-yellow-300">{t("my.allDays")}</summary>
                      <ProgramDayList
                        program={program}
                        details={(day) => { const items = program.days.find((d) => d.id === day.id)?.items || []; return <details><summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: items.length })}</summary>{itemList(day.id, items)}</details>; }}
                        actions={(day) => { const full = program.days.find((d) => d.id === day.id); return full ? <button type="button" onClick={() => begin(fromRoutine(full, t, lang))} className="min-h-11 text-sm font-bold text-yellow-300">{t("prog.start")}</button> : null; }}
                      />
                      <div className="mt-2 flex flex-wrap gap-x-6">
                        <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("my.confirmEnd"))) void run(supabase.rpc("end_my_program", { p_program_id: program.id }), t("my.ended")); }} className="min-h-12 text-sm font-semibold text-rose-200">{t("my.endProgram")}</button>
                      </div>
                    </details>
                  </div>
                ) : null}
                {!program || picking ? (
                  <section className={card} aria-labelledby="pick-program">
                    <div className="flex items-center justify-between gap-3"><h2 id="pick-program" className="text-xl font-semibold">{t("pick.title")}</h2>{program ? <button type="button" onClick={() => setPicking(false)} className="min-h-11 px-2 text-sm text-zinc-300">{t("common.close")}</button> : null}</div>
                    <LibraryStart key={wanted || "all"} wanted={wanted} current={program?.source || undefined} onContinue={goOn} onProgram={follow} onWorkout={begin} />
                  </section>
                ) : null}
                {program && !picking ? <button type="button" onClick={() => setPicking(true)} className={second}>{t("pick.other")}</button> : null}
                <button type="button" onClick={() => begin(newOwnWorkout())} className={second}>{t("my.startEmpty")}</button>

                {routines.length ? <section className={card}>
                  <h2 className="text-lg font-semibold">{t("my.routines")}</h2>
                    <ul className="mt-1 divide-y divide-white/[0.07]">
                      {routines.map((routine) => (
                        <li key={routine.id} className="py-2">
                          <div className="flex items-center justify-between gap-3">
                            <p className="min-w-0 font-semibold text-white">{inLanguage(lang, routine.title, routine.title_en)}</p>
                            <button type="button" onClick={() => begin(fromRoutine(routine, t, lang))} className="min-h-12 shrink-0 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("prog.start")}</button>
                          </div>
                          <details>
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: routine.items.length })}</summary>
                            {itemList(routine.id, routine.items)}
                            <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("own.confirmDelete", { name: inLanguage(lang, routine.title, routine.title_en) }))) void run(supabase.rpc("delete_my_routine", { p_routine_id: routine.id }), t("my.removed")); }} className="min-h-12 text-sm font-semibold text-rose-200">{t("workout.remove")}</button>
                          </details>
                        </li>
                      ))}
                    </ul>
                </section> : null}

                <section>
                  <h2 className="mb-2 text-lg font-semibold">{t("workout.history")}</h2>
                  <WorkoutHistory personal sessions={sessions.slice(0, 30)} titles={new Map()} own={{
                    onEdit: (session) => open(withPlan(fromSession(session, setsByExercise(session), false), planOf(session, program, routines), t, lang)),
                    onRepeat: (session) => { const plan = planOf(session, program, routines); begin(plan ? fromRoutine(plan, t, lang) : fromSession(session, setsByExercise(session), true)); },
                    onKeep: keep,
                    onDelete: (session) => { if (window.confirm(t("own.confirmDelete", { name: session.title || "" }))) void run(supabase.rpc("delete_my_workout", { p_workout_id: session.id }), t("own.deleted")); },
                  }} />
                </section>
              </div>
            ) : tab === "nutrition" ? (
              <div className="mt-4 space-y-4">
                {foodFailed ? <LoadFailed detail={foodFailed} onRetry={() => loadFood(userId)} /> : null}
                {food && meals ? <MyNutrition store={meals} food={food} onChanged={() => loadFood(userId)} /> : foodFailed ? null : <PageSkeleton />}
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                {foodFailed ? <LoadFailed detail={foodFailed} onRetry={() => loadFood(userId)} /> : null}
                <TrainingOverview sessions={sessions} weights={weights} measured={measured} program={program ? { title: inLanguage(lang, program.title, program.title_en), done: program.done, total: program.total } : null} nutrition={food && meals ? (span) => <NutritionSummary store={meals} targetOn={targetOn} span={span} /> : undefined}><StrengthPanel sessions={sessions} /></TrainingOverview>
                {measures ? <MyMeasures userId={userId} rows={measures} onChanged={() => load(userId)} /> : null}
                {past.length ? (
                  <section className={card}>
                    <h2 className="text-lg font-semibold">{t("my.pastPrograms")}</h2>
                    <ul className="mt-1 divide-y divide-white/[0.07]">{past.map((p) => <li key={p.id} className="flex justify-between gap-3 py-2 text-sm"><span className="font-semibold">{inLanguage(lang, p.title, p.title_en)}</span><span className="shrink-0 text-zinc-300">{date(p.started_at, { day: "numeric", month: "short" })} – {p.ended_at ? date(p.ended_at, { day: "numeric", month: "short" }) : ""}</span></li>)}</ul>
                  </section>
                ) : null}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
