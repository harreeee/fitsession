"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import MyMeasures from "@/components/fitness/MyMeasures";
import ProgramPicker from "@/components/fitness/ProgramPicker";
import ProgramDayList from "@/components/programs/ProgramDayList";
import ProgramSummary from "@/components/programs/ProgramSummary";
import StrengthPanel from "@/components/progress/StrengthPanel";
import TrainerNav from "@/components/TrainerNav";
import { PageSkeleton } from "@/components/ui/PageTitle";
import OwnWorkoutForm, { fromSession, newOwnWorkout, readOwnDraft, type OwnWorkout } from "@/components/workouts/OwnWorkoutForm";
import TemplatePicker from "@/components/workouts/TemplatePicker";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { useI18n } from "@/lib/i18n";
import { fromRoutine, isMissingMyFitness, loadMyFitness, MY_STORE, routineItems, type MyProgram, type PastProgram, type Routine } from "@/lib/myFitness";
import type { Program } from "@/lib/programs";
import { getHomePathForRole } from "@/lib/roleHomePath";
import { supabase } from "@/lib/supabaseClient";
import { prescription, rowNames } from "@/lib/workoutPlan";
import { inLanguage, lastSetsByName, setsByExercise, type Template, type WorkoutSession } from "@/lib/workouts";

type Tab = "training" | "progress";
const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";
const DAY = 86400000;

// A trainer's own training. Private to them: no client is chosen, and nothing here reaches packages, sessions or reports.
export default function MyFitnessPage() {
  const router = useRouter();
  const { t, lang, date } = useI18n();
  const [userId, setUserId] = useState("");
  const [tab, setTab] = useState<Tab>("training");
  const [program, setProgram] = useState<MyProgram | null>(null);
  const [routines, setRoutines] = useState<Routine[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [past, setPast] = useState<PastProgram[]>([]);
  const [library, setLibrary] = useState<{ programs: Program[]; templates: Template[] } | null>(null);
  const [choosing, setChoosing] = useState<"" | "program" | "workout">("");
  const [own, setOwn] = useState<OwnWorkout | null>(null);
  const [hasDraft, setHasDraft] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(0);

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
    }
    setNow(Date.now());
    setLoading(false);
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
      void load(user.id);
    });
    const { data: watch } = supabase.auth.onAuthStateChange((event) => {
      if (event !== "SIGNED_OUT") return;
      setOwn(null); setProgram(null); setRoutines([]); setSessions([]); setPast([]); setUserId("");
      router.replace("/login");
    });
    return () => { alive = false; watch.subscription.unsubscribe(); };
  }, [router, load]);

  const lastByName = useMemo(() => lastSetsByName(sessions), [sessions]);
  const recent = useMemo(() => [...lastByName.values()].map(([log]) => ({ name: log.exercise_name, name_en: log.exercise_name_en })), [lastByName]);
  const next = program?.days.find((d) => d.id === program.next_id) || null;
  const inDays = (days: number) => sessions.filter((s) => now - Date.parse(s.performed_at) < days * DAY).length;

  function open(workout: OwnWorkout) {
    setMessage("");
    setOwn(workout);
    window.scrollTo({ top: 0 });
  }
  /** One unfinished workout at a time: starting another asks first. */
  function begin(workout: OwnWorkout) {
    if (readOwnDraft(userId) && !window.confirm(t("own.confirmReplace"))) return;
    open(workout);
  }
  function close() {
    setOwn(null);
    setHasDraft(Boolean(readOwnDraft(userId)));
  }
  async function choose(kind: "program" | "workout") {
    setMessage("");
    setChoosing(choosing === kind ? "" : kind);
    if (library) return;
    const [programs, templates] = await Promise.all([
      supabase.from("workout_programs").select("*").order("position").order("name"),
      supabase.from("workout_templates").select("id, title, title_en, program, program_day, program_extra, track_key").eq("is_active", true).eq("status", "ready").order("title"),
    ]);
    setLibrary({ programs: (programs.data || []) as Program[], templates: (templates.data || []) as unknown as Template[] });
  }
  async function run(call: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error: failure } = await call;
    setBusy(false);
    setMessage(failure ? failure.message : done);
    if (!failure) setChoosing("");
    await load(userId);
  }
  function follow(picked: Program, track: string | null) {
    if (program && !window.confirm(t("my.confirmReplaceProgram", { name: inLanguage(lang, program.title, program.title_en) }))) return;
    void run(supabase.rpc("start_my_program", { p_request_id: crypto.randomUUID(), p_program: picked.name, p_track: track }), t("my.programStarted"));
  }
  function keep(session: WorkoutSession) {
    const title = window.prompt(t("my.keepName"), session.title || "")?.trim();
    if (title) void run(supabase.rpc("save_my_routine", { p_request_id: crypto.randomUUID(), p_template_id: null, p_title: title.slice(0, 120), p_items: routineItems(session) }), t("my.kept"));
  }

  const itemList = (items: Routine["items"]) => (
    <ul className="mt-1 space-y-1.5 text-sm text-zinc-200">
      {items.map((item) => <li key={item.id}><span className="font-semibold text-white">{rowNames(item, lang).title}</span>{item.plan?.block.choose ? <span className="text-zinc-400"> · {item.plan.block.block_name}</span> : null}{item.reps ? ` · ${prescription(item, t)}` : ""}{item.video_url || item.plan?.source_video ? <> · <a href={item.video_url || item.plan?.source_video} target="_blank" rel="noreferrer" className="text-yellow-300 underline">{t("workout.watch")}</a></> : null}</li>)}
    </ul>
  );
  const primary = "min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black";
  const second = "min-h-12 w-full rounded-2xl border border-white/20 px-4 text-base font-semibold text-white";

  return (
    <main className="min-h-screen bg-black px-4 pb-32 pt-[max(20px,env(safe-area-inset-top))] text-white md:pt-6">
      <div className="mx-auto max-w-2xl">
        <TrainerNav active="MyFitness" />
        <h1 className="text-[28px] font-semibold leading-tight">{t(own ? "own.title" : "nav.myFitness")}</h1>
        {own ? null : <p className="mt-1 text-sm text-zinc-300">{t("my.private")}</p>}

        {error ? <p role="alert" className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-base text-rose-100">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-3 text-base text-yellow-50">{message}</p> : null}

        {loading ? <div className="mt-6"><PageSkeleton /></div> : own && userId ? (
          <div className="mt-4">
            <OwnWorkoutForm
              key={own.requestId}
              userId={userId}
              start={own}
              store={MY_STORE}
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
            <div role="tablist" className="mt-4 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
              {(["training", "progress"] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => { setTab(key); setMessage(""); }} className={`min-h-12 rounded-xl text-base font-bold ${tab === key ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`my.${key}`)}</button>)}
            </div>

            {tab === "training" ? (
              <div className="mt-4 space-y-4">
                {hasDraft ? <button type="button" onClick={() => { const draft = readOwnDraft(userId); if (draft) open(draft); }} className={primary}>{t("own.continue")}</button>
                  : next ? <button type="button" onClick={() => begin(fromRoutine(next, t, lang))} className={primary}>{t("my.startNext", { name: inLanguage(lang, next.title, next.title_en) })}</button>
                    : null}
                <button type="button" onClick={() => begin(newOwnWorkout())} className={hasDraft || next ? second : primary}>{t("my.startEmpty")}</button>

                {program ? (
                  <div>
                    <ProgramSummary program={program} staff={false} />
                    <details className="mt-2">
                      <summary className="flex min-h-12 cursor-pointer items-center text-base font-semibold text-yellow-300">{t("my.allDays")}</summary>
                      <ProgramDayList
                        program={program}
                        details={(day) => { const items = program.days.find((d) => d.id === day.id)?.items || []; return <details><summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: items.length })}</summary>{itemList(items)}</details>; }}
                        actions={(day) => { const full = program.days.find((d) => d.id === day.id); return full ? <button type="button" onClick={() => begin(fromRoutine(full, t, lang))} className="min-h-11 text-sm font-bold text-yellow-300">{t("prog.start")}</button> : null; }}
                      />
                      <div className="mt-2 flex flex-wrap gap-x-6">
                        <button type="button" onClick={() => void choose("program")} className="min-h-12 text-sm font-semibold text-yellow-300">{t("my.changeProgram")}</button>
                        <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("my.confirmEnd"))) void run(supabase.rpc("end_my_program", { p_program_id: program.id }), t("my.ended")); }} className="min-h-12 text-sm font-semibold text-rose-200">{t("my.endProgram")}</button>
                      </div>
                    </details>
                  </div>
                ) : (
                  <section className={card}>
                    <h2 className="text-lg font-semibold">{t("my.noProgram")}</h2>
                    <button type="button" aria-expanded={choosing === "program"} onClick={() => void choose("program")} className={`${second} mt-3`}>{t("my.chooseProgram")}</button>
                  </section>
                )}
                {choosing === "program" ? <section className={card}><h2 className="text-lg font-semibold">{t("my.chooseProgram")}</h2>{library ? <ProgramPicker programs={library.programs} templates={library.templates} busy={busy} onPick={follow} /> : <p className="mt-2 text-sm text-zinc-300">{t("common.loading")}</p>}</section> : null}

                <section className={card}>
                  <h2 className="text-lg font-semibold">{t("my.routines")}</h2>
                  {!routines.length ? <p className="mt-1 text-sm leading-6 text-zinc-300">{t("my.noRoutines")}</p> : (
                    <ul className="mt-1 divide-y divide-white/[0.07]">
                      {routines.map((routine) => (
                        <li key={routine.id} className="py-2">
                          <div className="flex items-center justify-between gap-3">
                            <p className="min-w-0 font-semibold text-white">{inLanguage(lang, routine.title, routine.title_en)}</p>
                            <button type="button" onClick={() => begin(fromRoutine(routine, t, lang))} className="min-h-12 shrink-0 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("prog.start")}</button>
                          </div>
                          <details>
                            <summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: routine.items.length })}</summary>
                            {itemList(routine.items)}
                            <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("own.confirmDelete", { name: inLanguage(lang, routine.title, routine.title_en) }))) void run(supabase.rpc("delete_my_routine", { p_routine_id: routine.id }), t("my.removed")); }} className="min-h-12 text-sm font-semibold text-rose-200">{t("workout.remove")}</button>
                          </details>
                        </li>
                      ))}
                    </ul>
                  )}
                  <button type="button" aria-expanded={choosing === "workout"} onClick={() => void choose("workout")} className={`${second} mt-3`}>{t("my.fromLibrary")}</button>
                  {choosing === "workout" ? <div className="mt-3">{library ? <TemplatePicker templates={library.templates} programs={library.programs} disabled={busy} onPick={(id) => void run(supabase.rpc("save_my_routine", { p_request_id: crypto.randomUUID(), p_template_id: id, p_title: null, p_items: null }), t("my.added"))} /> : <p className="text-sm text-zinc-300">{t("common.loading")}</p>}</div> : null}
                  <Link href="/coaching/library" prefetch className="mt-1 flex min-h-12 items-center text-sm font-semibold text-yellow-300">{t("my.openLibrary")} →</Link>
                </section>

                <section>
                  <h2 className="mb-2 text-lg font-semibold">{t("workout.history")}</h2>
                  <WorkoutHistory personal sessions={sessions.slice(0, 30)} titles={new Map()} own={{
                    onEdit: (session) => open(fromSession(session, setsByExercise(session), false)),
                    onRepeat: (session) => begin(fromSession(session, setsByExercise(session), true)),
                    onKeep: keep,
                    onDelete: (session) => { if (window.confirm(t("own.confirmDelete", { name: session.title || "" }))) void run(supabase.rpc("delete_my_workout", { p_workout_id: session.id }), t("own.deleted")); },
                  }} />
                </section>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <section aria-label={t("my.frequency")} className={`${card} grid grid-cols-3 gap-3`}>
                  {([["my.week", inDays(7)], ["my.month", inDays(28)], ["my.programDone", program ? `${program.done}/${program.total}` : "–"]] as const).map(([label, value]) => <div key={label}><p className="text-2xl font-semibold tabular-nums">{value}</p><p className="text-sm leading-5 text-zinc-300">{t(label)}</p></div>)}
                </section>
                <StrengthPanel sessions={sessions} />
                <MyMeasures userId={userId} />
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
