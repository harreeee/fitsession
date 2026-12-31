"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { PLAN_INPUT } from "@/components/workouts/setInputs";
import TrainerNav from "@/components/TrainerNav";
import ClientTabs from "@/components/goals/ClientTabs";
import AssignTraining from "@/components/programs/AssignTraining";
import ManageProgram from "@/components/programs/ManageProgram";
import ProgramDayList from "@/components/programs/ProgramDayList";
import ProgramHistory from "@/components/programs/ProgramHistory";
import ProgramSummary from "@/components/programs/ProgramSummary";
import { PlanRows, SessionNotes } from "@/components/workouts/WorkoutPlan";
import { ExerciseField } from "@/components/workouts/ExercisePicker";
import WorkoutLogger from "@/components/workouts/WorkoutLogger";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import { GroupButton } from "@/components/workouts/SupersetAdder";
import { GroupLine } from "@/components/workouts/WorkoutPlan";
import { addGroup, joinAbove, resized, splitOut, synced } from "@/lib/planEdit";
import { forOtherExercise, groupOf, isTimedBlock, places } from "@/lib/workoutPlan";
import { supabase } from "@/lib/supabaseClient";
import { fetchClientNames, fetchMyClients, fetchStaffNames } from "@/lib/staffNames";
import { useI18n } from "@/lib/i18n";
import { isMissingPrograms, loadTrainingOverview, programError, programResult } from "@/lib/programApi";
import { nextDay, openCycle, type ClientProgram, type PastProgram, type Program, type ProgramDay } from "@/lib/programs";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import {
  inLanguage,
  isMissingWorkoutSchema,
  isWorkoutChanged,
  allLastSets,
  loadClientWorkouts,
  loadWorkoutSessions,
  recordedName,
  sortItems,
  type ClientWorkout,
  type ClientWorkoutItem,
  type Exercise,
  type Template,
  type WorkoutMode,
  type WorkoutSession,
} from "@/lib/workouts";

type EditItem = Omit<ClientWorkoutItem, "id" | "position"> & { id?: string };
const blankItem = (): EditItem => ({ exercise_id: null, exercise_name: "", exercise_name_en: null, video_url: null, sets: 3, reps: "10", rest_seconds: 60, target_kg: null, notes: null });
const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

// Staff view of one client's workouts: assign from the library, tailor the copy,
// record a session with weights, and see what was lifted before.
export default function ClientWorkoutsPage() {
  const access = useCoachingAccess();
  const { t, lang } = useI18n();
  const params = useParams<{ clientId: string }>();
  const clientId = params.clientId;
  const [clientName, setClientName] = useState("");
  const [relation, setRelation] = useState<"assigned" | "substitute" | "other" | "none">("none");
  const [workouts, setWorkouts] = useState<ClientWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  const [program, setProgram] = useState<ClientProgram | null>(null);
  const [panel, setPanel] = useState<"none" | "assign" | "manage">("none");
  const [preset, setPreset] = useState<string>();
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [logging, setLogging] = useState<ClientWorkout | null>(null);
  const [editing, setEditing] = useState<{ workoutId: string; updatedAt: string; items: EditItem[] } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [clientRes, workoutRes, sessionRes, templateRes, exerciseRes, programRes, overviewRes] = await Promise.all([
      Promise.all([fetchMyClients(), fetchClientNames([clientId])]),
      loadClientWorkouts(clientId),
      loadWorkoutSessions(clientId, 40),
      supabase.from("workout_templates").select("*, workout_template_items(id, position, exercise_id, sets, reps, rest_seconds, notes, plan)").eq("is_active", true).eq("status", "ready").order("title"),
      supabase.from("workout_exercises").select("id, name, name_en, category, equipment, video_url, is_active").order("name"),
      supabase.from("workout_programs").select("*").order("position"),
      loadTrainingOverview([clientId]),
    ]);
    const failure = workoutRes.error || sessionRes.error || templateRes.error || (isMissingPrograms(overviewRes.error) ? null : overviewRes.error);
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      return;
    }
    const [mine, names] = clientRes;
    setClientName(names.get(clientId) || "");
    setRelation(mine.data.find((c) => c.id === clientId)?.relation || (access.role === "admin" || access.role === "manager" ? "assigned" : "none"));
    const rows = (workoutRes.data || []) as ClientWorkout[];
    const now = overviewRes.data[0]?.program || null;
    setWorkouts(rows);
    setProgram(now);
    // How this page was opened: from the overview, the library or the scanner.
    const query = new URLSearchParams(window.location.search);
    if (["log", "start", "manage", "assign"].some((key) => query.has(key))) {
      window.history.replaceState(null, "", window.location.pathname);
      const upcoming = now?.status === "active" ? rows.find((w) => w.id === now.next_id) : undefined;
      const ptWorkouts = rows.filter((w) => w.status === "active" && w.mode === "pt");
      if (query.has("start") && upcoming) setLogging(upcoming);
      else if (query.get("log") === "1") {
        if (upcoming) setLogging(upcoming);
        else if (ptWorkouts.length === 1) setLogging(ptWorkouts[0]);
        else if (ptWorkouts.length > 1) setMessage(t("workout.chooseToStart"));
      }
      if (query.has("manage") && now) setPanel("manage");
      if (query.has("assign")) {
        setPreset(query.get("assign") || undefined);
        setPanel("assign");
      }
    }
    const sessionRows = (sessionRes.data || []) as WorkoutSession[];
    setSessions(sessionRows);
    setPrograms((programRes.data || []) as Program[]);
    setTemplates((templateRes.data || []) as Template[]);
    setExercises((exerciseRes.data || []) as Exercise[]);
    const staffIds = [...new Set(sessionRows.map((s) => s.logged_by).filter((id): id is string => Boolean(id)))];
    if (staffIds.length) {
      setStaffNames(await fetchStaffNames(staffIds));
    }
    setVersion((n) => n + 1);
    setLoaded(true);
  }, [clientId, t, access.role]);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
  }, [access.ready, load]);

  const lastSets = useMemo(() => allLastSets(sessions), [sessions]);
  const titles = useMemo(() => new Map(workouts.map((w) => [w.id, inLanguage(lang, w.title, w.title_en)])), [workouts, lang]);
  const mainWorkouts = useMemo(() => new Set(workouts.filter((w) => w.program_counts !== false).map((w) => w.id)), [workouts]);
  const exerciseById = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const canEdit = relation !== "none" && access.role !== "manager";
  const canRecord = access.role !== "manager" && relation !== "none";
  // A workout with a place belongs to a program and is shown there; the rest are single workouts.
  const single = workouts.filter((w) => w.program_position == null);
  const active = single.filter((w) => w.status === "active");
  const archived = single.filter((w) => w.status === "archived");
  const assigning = canEdit && loaded && (panel === "assign" || (!program && !active.length));

  async function assigned(start?: string) {
    setPanel("none");
    setPreset(undefined);
    setMessage(t("prog.assigned"));
    if (!start) return void load();
    const { data } = await loadClientWorkouts(clientId);
    const created = ((data || []) as ClientWorkout[]).find((w) => w.id === start);
    if (created) setLogging(created);
    void load();
  }

  /** A change to the program from this page; reloads so the next step is right. */
  async function changeProgram(name: string, args: Record<string, unknown>) {
    const { error: problem } = await supabase.rpc(name, args);
    const said = problem ? programError(problem) : null;
    setMessage(said ? ("key" in said ? t(said.key) : said.text) : t("prog.saved"));
    void load();
  }
  const skipDay = (day: ProgramDay, skip: boolean) => {
    if (!program || (skip && !window.confirm(t("prog.confirmSkip", { title: inLanguage(lang, day.title, day.title_en) })))) return;
    void changeProgram("skip_program_workout", { p_id: program.id, p_workout_id: day.id, p_cycle: skip ? openCycle(program) : program.cycle, p_skip: skip });
  };
  const reopen = (past: PastProgram) => void changeProgram("set_client_program_status", { p_id: past.id, p_expected_updated_at: past.updated_at, p_status: "active" });

  function startLogging(id: string | null) {
    const workout = workouts.find((w) => w.id === id);
    if (!workout) return;
    setMessage("");
    setLogging(workout);
    window.scrollTo({ top: 0 });
  }

  async function setStatus(workout: ClientWorkout, status: "active" | "archived") {
    const { error: updateError } = await supabase.from("client_workouts").update({ status, updated_at: new Date().toISOString() }).eq("id", workout.id);
    if (updateError) return setMessage(updateError.message);
    void load();
  }

  async function setMode(workout: ClientWorkout, mode: WorkoutMode) {
    const { error: updateError } = await supabase.from("client_workouts").update({ mode, updated_at: new Date().toISOString() }).eq("id", workout.id);
    if (updateError) return setMessage(updateError.message);
    void load();
  }

  function startEdit(workout: ClientWorkout) {
    setMessage("");
    setEditing({
      workoutId: workout.id,
      updatedAt: workout.updated_at,
      items: sortItems(workout.client_workout_items).map((item) => ({
        id: item.id,
        exercise_id: item.exercise_id,
        exercise_name: item.exercise_name,
        exercise_name_en: item.exercise_name_en,
        video_url: item.video_url,
        sets: item.sets,
        reps: item.reps,
        rest_seconds: item.rest_seconds,
        target_kg: item.target_kg,
        notes: item.notes,
        plan: item.plan,
      })),
    });
  }

  const editPlaces = places((editing?.items || []).map(groupOf));
  function patchItem(index: number, patch: Partial<EditItem>) {
    setEditing((current) => current && { ...current, items: current.items.map((item, i) => (i === index ? synced({ ...item, ...patch }) : item)) });
  }

  // Saves the client's copy in one transaction. Existing rows keep their id, so the
  // weight history stays linked.
  async function saveEdit() {
    if (!editing) return;
    if (editing.items.length === 0 || editing.items.some((item) => !item.exercise_name.trim())) return setMessage(t("workout.needItems"));
    if (editing.items.some((item) => (item.rest_seconds ?? 0) > 900)) return setMessage(t("workout.restMax"));
    setBusy(true);
    const { error: saveError } = await supabase.rpc("save_client_workout_items", {
      p_workout_id: editing.workoutId,
      p_expected_updated_at: editing.updatedAt,
      p_items: editing.items.map((item) => ({
        structured: true,
        plan: item.plan || null,
        id: item.id ?? null,
        exercise_id: item.exercise_id,
        exercise_name: item.exercise_name.trim(),
        exercise_name_en: item.exercise_name_en,
        video_url: item.video_url,
        sets: Math.min(20, Math.max(1, Number(item.sets) || 1)),
        reps: String(item.reps || "10").trim().slice(0, 20) || "10",
        rest_seconds: item.rest_seconds,
        target_kg: item.target_kg,
        notes: item.notes?.trim() || null,
      })),
    });
    if (saveError) return done(isWorkoutChanged(saveError) ? t("workout.changedElsewhere") : saveError.message);
    done(t("workout.saved"), true);
  }

  function done(text: string, ok = false) {
    setBusy(false);
    setMessage(text);
    if (ok) {
      setEditing(null);
      void load();
    }
  }

  const planOf = (workout: ClientWorkout) => (
    <div className="mt-2">
      {workout.notes ? <p className="mb-2 text-sm leading-6 text-zinc-300">{inLanguage(lang, workout.notes, workout.notes_en)}</p> : null}
      <PlanRows rows={sortItems(workout.client_workout_items).map((item) => ({ ...item, name: `${recordedName(item, lang)}${item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}` }))} />
      <SessionNotes plan={workout.plan} />
    </div>
  );

  if (!access.ready) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-sm text-zinc-400">{t("common.checkingAccess")}</main>;
  }

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl rounded-3xl bg-[linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4 md:p-6">
        {access.role === "admin" || access.role === "manager" ? null : <TrainerNav active="Library" />}
        <ClientTabs clientId={clientId} active="workouts" adminSide={access.role === "admin" || access.role === "manager"} />
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold">{t("workout.clientWorkouts", { name: clientName || t("common.client") })}</h1>
          <ClientEmail id={clientId} />
          {canEdit ? <Link href={`/coaching/documents?client=${clientId}`} className="text-sm font-semibold text-yellow-300">{t("library.sendDocument")} →</Link> : null}
        </div>

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}

        {relation === "none" && !error ? <p className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4 text-sm text-zinc-300">{t("session.notAssigned")}</p> : null}

        {logging ? (
          <div className="mt-4">
            <WorkoutLogger
              noteRequired
              workout={logging}
              lastSets={lastSets}
              onCancel={() => setLogging(null)}
              onSaved={(sets, sessionId) => {
                const saved = logging;
                setLogging(null);
                setMessage(t("workout.finished"));
                void load();
                void programResult({ clientId, workout: saved, t, lang }).then((text) => { if (text) setMessage(text); });
                void celebrateWorkout({ clientId, clientName, sets, sessionId, staff: true, t, lang });
              }}
            />
          </div>
        ) : editing ? (
          <section className="mt-4 rounded-3xl border border-yellow-400/30 bg-[#111] p-4">
            <ol className="space-y-3">
              {editing.items.map((item, index) => (
                <li key={item.id || `new-${index}`} className={`rounded-2xl border bg-black/40 p-3 ${editPlaces[index] ? "border-yellow-400/60" : "border-white/[0.08]"}`}>
                  <GroupLine place={editPlaces[index]} />
                  <ExerciseField name={recordedName(item, lang)} onPick={(exercise) => patchItem(index, { exercise_id: exercise.id, exercise_name: exercise.name, exercise_name_en: exercise.name_en, video_url: exercise.video_url, ...(exercise.id === item.exercise_id ? {} : { plan: forOtherExercise(item.plan) }) })} />
                  <div className="mt-2 grid grid-cols-2 items-end gap-2 sm:grid-cols-4">
                    <label className="text-xs font-semibold text-yellow-300">{t("workout.sets")}<input inputMode="numeric" value={item.sets} onChange={(e) => patchItem(index, { sets: Number(e.target.value.replace(/\D/g, "")) || 0 })} className={PLAN_INPUT} /></label>
                    <label className="text-xs font-semibold text-yellow-300">{t("workout.reps")}<input value={item.reps} onChange={(e) => patchItem(index, { reps: e.target.value.slice(0, 20) })} className={PLAN_INPUT} /></label>
                    <label className="text-xs font-semibold text-yellow-300">{t("workout.targetKg")}<input inputMode="decimal" value={item.target_kg ?? ""} onChange={(e) => { const v = e.target.value.replace(",", "."); patchItem(index, { target_kg: v === "" || Number.isNaN(Number(v)) ? null : Number(v) }); }} className={PLAN_INPUT} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.rest")}<input inputMode="numeric" value={item.rest_seconds ?? ""} onChange={(e) => patchItem(index, { rest_seconds: e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")) })} className={input} /></label>
                  </div>
                  <input aria-label={t("workout.notes")} placeholder={t("workout.notes")} value={item.notes || ""} onChange={(e) => patchItem(index, { notes: e.target.value.slice(0, 500) })} className={`${input} mt-2`} />
                  <GroupButton grouped={Boolean(editPlaces[index])} first={index === 0 || isTimedBlock(item.plan?.block) || isTimedBlock(editing.items[index - 1].plan?.block)} name={recordedName(item, lang)} onJoin={() => setEditing({ ...editing, items: joinAbove(editing.items, index) })} onSplit={() => setEditing({ ...editing, items: splitOut(editing.items, index) })} />
                  <button type="button" onClick={() => setEditing({ ...editing, items: resized(editing.items.filter((_, i) => i !== index)) })} className="ml-auto mt-1 block min-h-11 text-sm font-semibold text-rose-300">{t("workout.remove")}</button>
                </li>
              ))}
            </ol>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setEditing({ ...editing, items: [...editing.items, blankItem()] })} className="min-h-12 rounded-xl border border-dashed border-yellow-400/60 px-2 text-sm font-semibold text-yellow-200">+ {t("live.addExercise")}</button>
              <button type="button" onClick={() => setEditing({ ...editing, items: addGroup(editing.items, blankItem(), blankItem()) })} className="min-h-12 rounded-xl border border-dashed border-yellow-400/60 px-2 text-sm font-semibold text-yellow-200">+ {t("superset.add")}</button>
            </div>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={saveEdit} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{busy ? t("workout.saving") : t("workout.save")}</button>
              <button type="button" onClick={() => setEditing(null)} className="min-h-12 rounded-2xl border border-white/10 px-5 text-sm text-zinc-300">{t("workout.cancel")}</button>
            </div>
          </section>
        ) : (
          <>
            {program ? (
              <div className="mt-4">
                <ProgramSummary program={program} staff>
                  <div className="mt-4 flex flex-wrap gap-2">
                    {canRecord && program.status === "active" && nextDay(program) ? <button type="button" onClick={() => startLogging(program.next_id)} className="min-h-14 flex-1 basis-full rounded-2xl bg-yellow-400 px-5 text-base font-bold text-black sm:basis-auto">{t("prog.startNext")}</button> : null}
                    {canEdit ? (
                      <>
                        {program.status === "paused" ? <button type="button" onClick={() => void changeProgram("set_client_program_status", { p_id: program.id, p_expected_updated_at: program.updated_at, p_status: "active" })} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("prog.resume")}</button> : null}
                        <button type="button" aria-expanded={panel === "manage"} onClick={() => setPanel(panel === "manage" ? "none" : "manage")} className="min-h-12 flex-1 rounded-2xl border border-white/20 px-4 text-sm font-semibold">{t("prog.manage")}</button>
                        <button type="button" onClick={() => setPanel("assign")} className="min-h-12 flex-1 rounded-2xl border border-white/20 px-4 text-sm font-semibold">{t("prog.assignTitle")}</button>
                      </>
                    ) : null}
                  </div>
                </ProgramSummary>
              </div>
            ) : null}
            {!program && canEdit && loaded && !assigning ? <button type="button" onClick={() => setPanel("assign")} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-5 text-base font-bold text-black">{t("prog.assignCta")}</button> : null}
            {!program && loaded && !canEdit ? <p className="mt-4 text-sm text-zinc-300">{t("prog.noneReader")}</p> : null}
            {assigning ? <AssignTraining key={preset || "assign"} clientId={clientId} current={program} templates={templates} programs={programs} exercises={exerciseById} preset={preset} onDone={(start) => void assigned(start)} onClose={panel === "assign" ? () => setPanel("none") : undefined} /> : null}
            {program && canEdit && panel === "manage" ? <ManageProgram key={`${program.id}-${program.updated_at}`} program={program} singles={active} templates={templates} programs={programs} exercises={exerciseById} onSaved={(text) => { setPanel("none"); setMessage(text); window.scrollTo({ top: 0 }); void load(); }} onSwitch={() => setPanel("assign")} onClose={() => setPanel("none")} /> : null}
            {program && panel !== "manage" ? (
              <ProgramDayList
                program={program}
                details={(day) => {
                  const workout = workouts.find((w) => w.id === day.id);
                  return workout ? (
                    <details>
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm text-zinc-300 underline">{t("prog.exercises", { count: workout.client_workout_items.length })}</summary>
                      {workout.plan ? planOf(workout) : <ol className="space-y-1 pb-2 text-sm text-zinc-300">{sortItems(workout.client_workout_items).map((item) => <li key={item.id}>{recordedName(item, lang)} · {item.sets}×{item.reps}{item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}</li>)}</ol>}
                    </details>
                  ) : null;
                }}
                actions={(day, state) => (
                  <div className="flex flex-wrap gap-x-5">
                    {canRecord ? <button type="button" onClick={() => startLogging(day.id)} className="min-h-11 text-sm font-bold text-yellow-300">{t("prog.start")}</button> : null}
                    {canEdit ? <button type="button" onClick={() => { const workout = workouts.find((w) => w.id === day.id); if (workout) startEdit(workout); }} className="min-h-11 text-sm font-semibold">{t("workout.edit")}</button> : null}
                    {canEdit && day.counts && day.skipped ? <button type="button" onClick={() => skipDay(day, false)} className="min-h-11 text-sm text-zinc-300">{t("prog.unskip")}</button> : null}
                    {canEdit && day.counts && (state === "next" || state === "open") ? <button type="button" onClick={() => skipDay(day, true)} className="min-h-11 text-sm text-zinc-300">{t("prog.skip")}</button> : null}
                  </div>
                )}
              />
            ) : null}

            <section className="mt-6">
              <h2 className="mb-2 text-lg font-semibold">{t("prog.additional")}</h2>
              {active.length === 0 ? <p className="text-sm text-zinc-400">{t("prog.noAdditional")}</p> : null}
              <ul className="space-y-3">
                {active.map((workout) => (
                  <li key={workout.id} className="rounded-2xl border border-white/[0.08] bg-[#111] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{inLanguage(lang, workout.title, workout.title_en)}</p>
                        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${workout.mode === "pt" ? "bg-yellow-400/10 text-yellow-300" : "bg-emerald-400/10 text-emerald-300"}`}>
                          {workout.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
                        </span>
                      </div>
                      {canEdit ? <button type="button" onClick={() => setMode(workout, workout.mode === "pt" ? "self" : "pt")} className="text-xs text-zinc-400 underline">
                        {workout.mode === "pt" ? t("workout.modeSelf") : t("workout.modePt")}
                      </button> : null}
                    </div>
                    {workout.plan ? planOf(workout) : <ol className="mt-3 space-y-1 text-sm text-zinc-300">
                      {sortItems(workout.client_workout_items).map((item) => (
                        <li key={item.id}>
                          {recordedName(item, lang)} · {item.sets}×{item.reps}
                          {item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}
                        </li>
                      ))}
                    </ol>}
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      {!canRecord ? null : <button type="button" onClick={() => { setMessage(""); setLogging(workout); }} className="min-h-11 rounded-xl bg-yellow-400 text-sm font-bold text-black">{t("workout.start")}</button>}
                      {canEdit ? <>
                      <button type="button" onClick={() => startEdit(workout)} className="min-h-11 rounded-xl border border-white/15 text-sm text-white">{t("workout.edit")}</button>
                      <button type="button" onClick={() => setStatus(workout, "archived")} className="min-h-11 rounded-xl border border-white/10 text-sm text-zinc-400">{t("workout.archive")}</button>
                      </> : null}
                    </div>
                  </li>
                ))}
              </ul>
              {archived.length ? (
                <details className="mt-3 rounded-2xl border border-white/[0.06] p-3 text-sm text-zinc-400">
                  <summary className="cursor-pointer">{t("workout.archived")} ({archived.length})</summary>
                  <ul className="mt-2 space-y-2">
                    {archived.map((workout) => (
                      <li key={workout.id} className="flex items-center justify-between gap-2">
                        <span>{inLanguage(lang, workout.title, workout.title_en)}</span>
                        {canEdit ? <button type="button" onClick={() => setStatus(workout, "active")} className="text-yellow-300">{t("workout.restore")}</button> : null}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>

            <ProgramHistory clientId={clientId} version={version} onReopen={canEdit && !program ? reopen : undefined} />

            <section className="mt-6">
              <h2 className="mb-2 text-lg font-semibold">{t("workout.history")}</h2>
              <WorkoutHistory sessions={sessions} titles={titles} names={staffNames} program={{ main: mainWorkouts, onCount: canEdit ? (session, counted) => void changeProgram("set_program_session_counted", { p_session_id: session.id, p_counted: counted }) : undefined }} />
            </section>
          </>
        )}
      </div>
    </main>
  );
}
