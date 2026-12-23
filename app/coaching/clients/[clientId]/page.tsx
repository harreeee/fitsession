"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import WorkoutLogger from "@/components/workouts/WorkoutLogger";
import WorkoutHistory from "@/components/workouts/WorkoutHistory";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import {
  isMissingWorkoutSchema,
  lastSetsByItem,
  loadClientWorkouts,
  loadWorkoutSessions,
  sortItems,
  type ClientWorkout,
  type ClientWorkoutItem,
  type Exercise,
  type WorkoutMode,
  type WorkoutSession,
} from "@/lib/workouts";

type EditItem = Omit<ClientWorkoutItem, "id" | "position"> & { id?: string };
const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

// Staff view of one client's workouts: assign from the library, tailor the copy,
// record a session with weights, and see what was lifted before.
export default function ClientWorkoutsPage() {
  const access = useCoachingAccess();
  const { t } = useI18n();
  const params = useParams<{ clientId: string }>();
  const clientId = params.clientId;
  const [clientName, setClientName] = useState("");
  const [workouts, setWorkouts] = useState<ClientWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [templates, setTemplates] = useState<{ id: string; title: string }[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [staffNames, setStaffNames] = useState<Map<string, string>>(new Map());
  const [assign, setAssign] = useState<{ templateId: string; mode: WorkoutMode; title: string }>({ templateId: "", mode: "pt", title: "" });
  const [logging, setLogging] = useState<ClientWorkout | null>(null);
  const [editing, setEditing] = useState<{ workoutId: string; items: EditItem[] } | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [clientRes, workoutRes, sessionRes, templateRes, exerciseRes] = await Promise.all([
      supabase.from("clients").select("full_name").eq("id", clientId).maybeSingle(),
      loadClientWorkouts(clientId),
      loadWorkoutSessions(clientId, 30),
      supabase.from("workout_templates").select("id, title").eq("is_active", true).order("title"),
      supabase.from("workout_exercises").select("id, name, name_en, category, equipment, video_url, is_active").eq("is_active", true).order("name"),
    ]);
    const failure = workoutRes.error || sessionRes.error || templateRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      return;
    }
    setClientName((clientRes.data as { full_name: string } | null)?.full_name || "");
    const loaded = (workoutRes.data || []) as ClientWorkout[];
    setWorkouts(loaded);
    // Opened from the scanner with ?log=1: go straight to recording when there is one PT workout.
    if (new URLSearchParams(window.location.search).get("log") === "1") {
      window.history.replaceState(null, "", window.location.pathname);
      const ptWorkouts = loaded.filter((w) => w.status === "active" && w.mode === "pt");
      if (ptWorkouts.length === 1) setLogging(ptWorkouts[0]);
      else if (ptWorkouts.length > 1) setMessage(t("workout.chooseToStart"));
    }
    const sessionRows = (sessionRes.data || []) as WorkoutSession[];
    setSessions(sessionRows);
    setTemplates((templateRes.data || []) as { id: string; title: string }[]);
    setExercises((exerciseRes.data || []) as Exercise[]);
    const staffIds = [...new Set(sessionRows.map((s) => s.logged_by).filter((id): id is string => Boolean(id)))];
    if (staffIds.length) {
      const { data } = await supabase.from("profiles").select("id, full_name").in("id", staffIds);
      setStaffNames(new Map(((data || []) as { id: string; full_name: string | null }[]).map((p) => [p.id, p.full_name || ""])));
    }
  }, [clientId, t]);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
  }, [access.ready, load]);

  const lastSets = useMemo(() => lastSetsByItem(sessions), [sessions]);
  const titles = useMemo(() => new Map(workouts.map((w) => [w.id, w.title])), [workouts]);
  const active = workouts.filter((w) => w.status === "active");
  const archived = workouts.filter((w) => w.status === "archived");

  async function assignWorkout() {
    if (!assign.templateId) return;
    setBusy(true);
    const { error: rpcError } = await supabase.rpc("assign_workout_template", {
      p_client_id: clientId,
      p_template_id: assign.templateId,
      p_mode: assign.mode,
      p_title: assign.title.trim() || null,
    });
    setBusy(false);
    if (rpcError) return setMessage(rpcError.message);
    setAssign({ templateId: "", mode: "pt", title: "" });
    setMessage(t("workout.saved"));
    void load();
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
      items: sortItems(workout.client_workout_items).map((item) => ({
        id: item.id,
        exercise_id: item.exercise_id,
        exercise_name: item.exercise_name,
        video_url: item.video_url,
        sets: item.sets,
        reps: item.reps,
        rest_seconds: item.rest_seconds,
        target_kg: item.target_kg,
        notes: item.notes,
      })),
    });
  }

  function patchItem(index: number, patch: Partial<EditItem>) {
    setEditing((current) => current && { ...current, items: current.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  }

  // Saves the client's copy: existing rows are updated (keeps weight history linked),
  // removed rows are deleted, new rows are inserted.
  async function saveEdit() {
    if (!editing) return;
    if (editing.items.length === 0 || editing.items.some((item) => !item.exercise_name.trim())) return setMessage(t("workout.needItems"));
    setBusy(true);
    const original = workouts.find((w) => w.id === editing.workoutId)?.client_workout_items || [];
    const keptIds = new Set(editing.items.map((item) => item.id).filter(Boolean));
    const removed = original.filter((item) => !keptIds.has(item.id)).map((item) => item.id);
    if (removed.length) {
      const { error: deleteError } = await supabase.from("client_workout_items").delete().in("id", removed);
      if (deleteError) return done(deleteError.message);
    }
    for (const [position, item] of editing.items.entries()) {
      const row = {
        position,
        exercise_id: item.exercise_id,
        exercise_name: item.exercise_name.trim(),
        video_url: item.video_url,
        sets: Math.min(20, Math.max(1, Number(item.sets) || 1)),
        reps: String(item.reps || "10").slice(0, 20),
        rest_seconds: item.rest_seconds,
        target_kg: item.target_kg,
        notes: item.notes?.trim() || null,
      };
      const result = item.id
        ? await supabase.from("client_workout_items").update(row).eq("id", item.id)
        : await supabase.from("client_workout_items").insert({ ...row, client_workout_id: editing.workoutId });
      if (result.error) return done(result.error.message);
    }
    await supabase.from("client_workouts").update({ updated_at: new Date().toISOString() }).eq("id", editing.workoutId);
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

  if (!access.ready) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-sm text-zinc-400">{t("common.checkingAccess")}</main>;
  }

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl rounded-3xl bg-[linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4 md:p-6">
        {access.role === "admin" || access.role === "manager" ? (
          <Link href={`/admin/clients/${clientId}`} className="mb-4 inline-block text-sm font-semibold text-yellow-300">← {t("workout.back")}</Link>
        ) : (
          <TrainerNav active="Library" />
        )}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h1 className="text-2xl font-semibold">{t("workout.clientWorkouts", { name: clientName || t("common.client") })}</h1>
          <Link href={`/coaching/clients/${clientId}/progress`} className="text-sm font-semibold text-yellow-300">{t("progress.openProgress")} →</Link>
          <Link href={`/coaching/meals?client=${clientId}`} className="text-sm font-semibold text-yellow-300">{t("meal.openMeals")} →</Link>
        </div>

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}

        {logging ? (
          <div className="mt-4">
            <WorkoutLogger
              workout={logging}
              lastSets={lastSets}
              onCancel={() => setLogging(null)}
              onSaved={() => {
                setLogging(null);
                setMessage(t("workout.finished"));
                void load();
              }}
            />
          </div>
        ) : editing ? (
          <section className="mt-4 rounded-3xl border border-yellow-400/30 bg-[#111] p-4">
            <ol className="space-y-3">
              {editing.items.map((item, index) => (
                <li key={item.id || `new-${index}`} className="rounded-2xl border border-white/[0.08] bg-black/40 p-3">
                  <select
                    aria-label={t("workout.exercise")}
                    value={item.exercise_id || ""}
                    onChange={(e) => {
                      const exercise = exercises.find((x) => x.id === e.target.value);
                      patchItem(index, { exercise_id: exercise?.id || null, exercise_name: exercise?.name || item.exercise_name, video_url: exercise?.video_url ?? item.video_url });
                    }}
                    className={input}
                  >
                    {!item.exercise_id ? <option value="">{item.exercise_name || `${t("workout.exercise")}…`}</option> : null}
                    {exercises.map((exercise) => (
                      <option key={exercise.id} value={exercise.id}>{exercise.name}</option>
                    ))}
                  </select>
                  <div className="mt-2 grid grid-cols-4 gap-2">
                    <label className="text-xs text-zinc-400">{t("workout.sets")}<input inputMode="numeric" value={item.sets} onChange={(e) => patchItem(index, { sets: Number(e.target.value.replace(/\D/g, "")) || 0 })} className={input} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.reps")}<input value={item.reps} onChange={(e) => patchItem(index, { reps: e.target.value.slice(0, 20) })} className={input} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.targetKg")}<input inputMode="decimal" value={item.target_kg ?? ""} onChange={(e) => { const v = e.target.value.replace(",", "."); patchItem(index, { target_kg: v === "" || Number.isNaN(Number(v)) ? null : Number(v) }); }} className={input} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.rest")}<input inputMode="numeric" value={item.rest_seconds ?? ""} onChange={(e) => patchItem(index, { rest_seconds: e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")) })} className={input} /></label>
                  </div>
                  <input aria-label={t("workout.notes")} placeholder={t("workout.notes")} value={item.notes || ""} onChange={(e) => patchItem(index, { notes: e.target.value.slice(0, 500) })} className={`${input} mt-2`} />
                  <button type="button" onClick={() => setEditing({ ...editing, items: editing.items.filter((_, i) => i !== index) })} className="mt-2 text-xs font-semibold text-rose-300">{t("workout.remove")}</button>
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => setEditing({ ...editing, items: [...editing.items, { exercise_id: null, exercise_name: "", video_url: null, sets: 3, reps: "10", rest_seconds: 60, target_kg: null, notes: null }] })} className="mt-3 min-h-11 rounded-xl border border-dashed border-yellow-400/40 px-4 text-sm font-semibold text-yellow-300">
              {t("workout.addExercise")}
            </button>
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={saveEdit} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{busy ? t("workout.saving") : t("workout.save")}</button>
              <button type="button" onClick={() => setEditing(null)} className="min-h-12 rounded-2xl border border-white/10 px-5 text-sm text-zinc-300">{t("workout.cancel")}</button>
            </div>
          </section>
        ) : (
          <>
            <section className="mt-4 rounded-3xl border border-white/10 bg-[#111] p-4">
              <h2 className="font-semibold">{t("workout.assign")}</h2>
              <div className="mt-3 grid gap-2">
                <select aria-label={t("workout.assignFrom")} value={assign.templateId} onChange={(e) => setAssign({ ...assign, templateId: e.target.value })} className={input}>
                  <option value="">{t("workout.assignFrom")}…</option>
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>{template.title}</option>
                  ))}
                </select>
                <input aria-label={t("workout.assignTitle")} placeholder={t("workout.assignTitle")} value={assign.title} onChange={(e) => setAssign({ ...assign, title: e.target.value.slice(0, 120) })} className={input} />
                <div role="radiogroup" aria-label={t("workout.mode")} className="grid grid-cols-2 gap-2">
                  {(["pt", "self"] as const).map((mode) => (
                    <button key={mode} type="button" role="radio" aria-checked={assign.mode === mode} onClick={() => setAssign({ ...assign, mode })} className={`min-h-14 rounded-xl border px-3 text-left text-sm ${assign.mode === mode ? "border-yellow-400 bg-yellow-400/10 text-yellow-200" : "border-white/10 text-zinc-300"}`}>
                      <span className="block font-semibold">{mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}</span>
                      <span className="block text-[11px] text-zinc-400">{mode === "pt" ? t("workout.modePtHint") : t("workout.modeSelfHint")}</span>
                    </button>
                  ))}
                </div>
                <button type="button" onClick={assignWorkout} disabled={!assign.templateId || busy} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-40">{t("workout.assignButton")}</button>
                {templates.length === 0 ? (
                  <Link href="/coaching/library" className="text-sm text-yellow-300 underline">{t("workout.newTemplate")}</Link>
                ) : null}
              </div>
            </section>

            <section className="mt-4">
              <h2 className="mb-2 font-semibold">{t("workout.active")}</h2>
              {active.length === 0 ? <p className="rounded-2xl border border-white/10 bg-black/30 p-4 text-sm text-zinc-400">{t("workout.noWorkouts")}</p> : null}
              <ul className="space-y-3">
                {active.map((workout) => (
                  <li key={workout.id} className="rounded-2xl border border-white/[0.08] bg-[#111] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{workout.title}</p>
                        <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${workout.mode === "pt" ? "bg-yellow-400/10 text-yellow-300" : "bg-emerald-400/10 text-emerald-300"}`}>
                          {workout.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
                        </span>
                      </div>
                      <button type="button" onClick={() => setMode(workout, workout.mode === "pt" ? "self" : "pt")} className="text-xs text-zinc-400 underline">
                        {workout.mode === "pt" ? t("workout.modeSelf") : t("workout.modePt")}
                      </button>
                    </div>
                    <ol className="mt-3 space-y-1 text-sm text-zinc-300">
                      {sortItems(workout.client_workout_items).map((item) => (
                        <li key={item.id}>
                          {item.exercise_name} · {item.sets}×{item.reps}
                          {item.target_kg !== null ? ` · ${item.target_kg} ${t("workout.kg")}` : ""}
                        </li>
                      ))}
                    </ol>
                    <div className="mt-3 grid grid-cols-3 gap-2">
                      <button type="button" onClick={() => { setMessage(""); setLogging(workout); }} className="min-h-11 rounded-xl bg-yellow-400 text-sm font-bold text-black">{t("workout.start")}</button>
                      <button type="button" onClick={() => startEdit(workout)} className="min-h-11 rounded-xl border border-white/15 text-sm text-white">{t("workout.edit")}</button>
                      <button type="button" onClick={() => setStatus(workout, "archived")} className="min-h-11 rounded-xl border border-white/10 text-sm text-zinc-400">{t("workout.archive")}</button>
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
                        <span>{workout.title}</span>
                        <button type="button" onClick={() => setStatus(workout, "active")} className="text-yellow-300">{t("workout.restore")}</button>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </section>

            <section className="mt-6">
              <h2 className="mb-2 font-semibold">{t("workout.history")}</h2>
              <WorkoutHistory sessions={sessions} titles={titles} names={staffNames} />
            </section>
          </>
        )}
      </div>
    </main>
  );
}
