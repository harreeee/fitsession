"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import StaffLibraryTabs from "@/components/library/StaffLibraryTabs";
import { BlockHeader, PlanRows, ProgramInfo, SessionNotes } from "@/components/workouts/WorkoutPlan";
import { forOtherExercise, inLanguage } from "@/lib/workoutPlan";
import TrainerNav from "@/components/TrainerNav";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { fetchMyClients } from "@/lib/staffNames";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import { byProgram, isMissingWorkoutSchema, isWorkoutChanged, libraryName, sortItems, type Exercise, type Template, type TemplateItem, type WorkoutLevel } from "@/lib/workouts";

type Draft = { id: string | null; updatedAt: string | null; title: string; titleEn: string; description: string; descriptionEn: string; both: boolean; level: WorkoutLevel | ""; items: TemplateItem[] };

const LEVELS: WorkoutLevel[] = ["beginner", "intermediate", "advanced"];
const emptyDraft = (): Draft => ({ id: null, updatedAt: null, title: "", titleEn: "", description: "", descriptionEn: "", both: false, level: "", items: [] });
const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

export default function WorkoutLibraryPage() {
  const access = useCoachingAccess();
  const { t, lang } = useI18n();
  const router = useRouter();
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [view, setView] = useState<"templates" | "exercises">("templates");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [newExercise, setNewExercise] = useState({ id: null as string | null, name: "", name_en: "", category: "", equipment: "", video_url: "" });

  const load = useCallback(async () => {
    const [templateRes, exerciseRes, clientRes] = await Promise.all([
      supabase.from("workout_templates").select("id, title, title_en, program, description, description_en, status, plan, level, is_active, updated_at, workout_programs(*), workout_template_items(id, position, exercise_id, sets, reps, rest_seconds, notes, plan)").eq("is_active", true).order("title"),
      supabase.from("workout_exercises").select("id, name, name_en, category, equipment, video_url, is_active").order("name"),
      fetchMyClients(),
    ]);
    setClients(clientRes.data.filter((client) => client.relation === "assigned"));
    const failure = templateRes.error || exerciseRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      return;
    }
    setTemplates((templateRes.data || []) as unknown as Template[]);
    setExercises((exerciseRes.data || []) as Exercise[]);
  }, [t]);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
  }, [access.ready, load]);

  const exerciseName = useMemo(() => new Map(exercises.map((e) => [e.id, libraryName(e, lang)])), [exercises, lang]);
  const query = search.trim().toLowerCase();
  const shownTemplates = templates.filter((tpl) => !query || `${tpl.program || ""} ${tpl.workout_programs?.name_en || ""} ${tpl.title} ${tpl.title_en || ""}`.toLowerCase().includes(query));
  const shownExercises = exercises.filter((e) => !query || `${e.name} ${e.name_en || ""} ${e.category || ""}`.toLowerCase().includes(query));

  function editTemplate(template: Template) {
    setMessage("");
    setDraft({
      id: template.id,
      updatedAt: template.updated_at,
      title: template.title,
      titleEn: template.title_en || "",
      description: template.description || "",
      descriptionEn: template.description_en || "",
      both: Boolean(template.title_en || template.description_en),
      level: template.level || "",
      items: sortItems(template.workout_template_items).map(({ exercise_id, sets, reps, rest_seconds, notes, plan }) => ({ exercise_id, sets, reps, rest_seconds, notes, plan })),
    });
  }

  function updateItem(index: number, patch: Partial<TemplateItem>) {
    setDraft((current) => current && { ...current, items: current.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  }

  function moveItem(index: number, direction: -1 | 1) {
    setDraft((current) => {
      if (!current) return current;
      const target = index + direction;
      if (target < 0 || target >= current.items.length) return current;
      const items = [...current.items];
      [items[index], items[target]] = [items[target], items[index]];
      return { ...current, items };
    });
  }

  async function saveTemplate() {
    if (!draft) return;
    if (!draft.title.trim()) return setMessage(t("workout.needTitle"));
    if (draft.items.length === 0 || draft.items.some((item) => !item.exercise_id)) return setMessage(t("workout.needItems"));
    if (draft.items.some((item) => (item.rest_seconds ?? 0) > 900)) return setMessage(t("workout.restMax"));
    setSaving(true);
    setMessage("");
    // One transaction: the earlier exercises stay if anything in the new version is refused.
    const { error: saveError } = await supabase.rpc("save_workout_template", {
      p_template_id: draft.id,
      p_expected_updated_at: draft.updatedAt,
      p_template: { title: draft.title.trim(), title_en: draft.titleEn.trim() || null, description: draft.description.trim() || null, description_en: draft.descriptionEn.trim() || null, level: draft.level || null },
      p_items: draft.items.map((item) => ({
        exercise_id: item.exercise_id,
        sets: Math.min(20, Math.max(1, Number(item.sets) || 1)),
        reps: String(item.reps || "10").trim().slice(0, 20) || "10",
        rest_seconds: item.rest_seconds,
        notes: item.notes?.trim() || null,
        plan: item.plan || null,
      })),
    });
    if (saveError) return finish(isWorkoutChanged(saveError) ? t("workout.changedElsewhere") : saveError.message);
    finish(t("workout.saved"), true);
  }

  function finish(text: string, done = false) {
    setSaving(false);
    setMessage(text);
    if (done) {
      setDraft(null);
      void load();
    }
  }

  // The workouts of a program are approved together, so its tracks and schedule stay whole.
  async function setProgramStatus(group: Template[], status: "draft" | "ready") {
    if (status === "ready" && !window.confirm(t("plan.approveConfirm"))) return;
    const { error: statusError } = await supabase.from("workout_templates").update({ status }).in("id", group.map((template) => template.id));
    setMessage(statusError ? statusError.message : t("workout.saved"));
    if (!statusError) void load();
  }

  async function hideTemplate(id: string) {
    const { error: hideError } = await supabase.from("workout_templates").update({ is_active: false }).eq("id", id);
    if (hideError) return setMessage(hideError.message);
    setDraft(null);
    void load();
  }

  // Adds a new exercise or saves changes to the one being edited.
  async function addExercise() {
    if (!newExercise.name.trim()) return;
    const fields = {
      name: newExercise.name.trim(),
      name_en: newExercise.name_en.trim() || null,
      category: newExercise.category.trim() || null,
      equipment: newExercise.equipment.trim() || null,
      video_url: newExercise.video_url.trim() || null,
    };
    if (fields.video_url && !/^https:\/\//i.test(fields.video_url)) return setMessage(t("workout.videoHttps"));
    const { error: saveError } = newExercise.id
      ? await supabase.from("workout_exercises").update(fields).eq("id", newExercise.id)
      : await supabase.from("workout_exercises").insert({ ...fields, created_by: access.userId });
    if (saveError) return setMessage(saveError.message);
    setNewExercise({ id: null, name: "", name_en: "", category: "", equipment: "", video_url: "" });
    setMessage(t("workout.saved"));
    void load();
  }

  function editExercise(exercise: Exercise) {
    setMessage("");
    setNewExercise({ id: exercise.id, name: exercise.name, name_en: exercise.name_en || "", category: exercise.category || "", equipment: exercise.equipment || "", video_url: exercise.video_url || "" });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Starts a new template from an existing one; the original stays unchanged.
  function duplicateTemplate(template: Template) {
    editTemplate(template);
    setDraft((current) => current && { ...current, id: null, updatedAt: null, title: `${template.title} (${t("workout.copySuffix")})`.slice(0, 120), titleEn: template.title_en ? `${template.title_en} (${t("workout.copySuffix")})`.slice(0, 120) : "" });
  }

  async function toggleExercise(exercise: Exercise) {
    const { error: toggleError } = await supabase.from("workout_exercises").update({ is_active: !exercise.is_active }).eq("id", exercise.id);
    if (toggleError) return setMessage(toggleError.message);
    void load();
  }

  if (!access.ready) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-sm text-zinc-400">{t("common.checkingAccess")}</main>;
  }

  const isAdminSide = access.role === "admin" || access.role === "manager";

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-4xl rounded-3xl bg-[linear-gradient(135deg,_#050505,_#101010_45%,_#050505)] p-4 md:p-6">
        {isAdminSide ? (
          <Link href="/admin" className="mb-4 inline-block text-sm font-semibold text-yellow-300">← Admin</Link>
        ) : (
          <TrainerNav active="Library" />
        )}
        <StaffLibraryTabs active="workouts" />
        <h1 className="text-3xl font-semibold">{t("workout.library")}</h1>
        <p className="mt-1 text-sm text-zinc-400">{t("workout.libraryHint")}</p>

        <label className="mt-4 block rounded-2xl border border-yellow-400/30 bg-yellow-400/[0.06] p-3 text-sm font-semibold text-yellow-200">
          {t("workout.pickClient")}
          <select
            value=""
            onChange={(e) => e.target.value && router.push(`/coaching/clients/${e.target.value}`)}
            className={`${input} mt-2`}
          >
            <option value="">{t("workout.openClient")}…</option>
            {clients.map((client) => (
              <option key={client.id} value={client.id}>{client.full_name}</option>
            ))}
          </select>
        </label>

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}

        {draft ? (
          <section className="mt-5 rounded-3xl border border-yellow-400/30 bg-[#111] p-4">
            <div className="grid gap-3 md:grid-cols-[2fr_1fr]">
              <label className="text-sm text-zinc-300">
                {t("workout.title")}
                <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value.slice(0, 120) })} className={`${input} mt-1`} />
              </label>
              <label className="text-sm text-zinc-300">
                {t("workout.level")}
                <select value={draft.level} onChange={(e) => setDraft({ ...draft, level: e.target.value as WorkoutLevel | "" })} className={`${input} mt-1`}>
                  <option value="">—</option>
                  {LEVELS.map((level) => (
                    <option key={level} value={level}>{t(`workout.level.${level}` as MessageKey)}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="mt-3 block text-sm text-zinc-300">
              {t("workout.description")}
              <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value.slice(0, 2000) })} rows={2} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" />
            </label>
            {draft.both ? (
              <div className="mt-3 grid gap-3">
                <label className="text-sm text-zinc-300">{t("plan.titleEn")}<input value={draft.titleEn} onChange={(e) => setDraft({ ...draft, titleEn: e.target.value.slice(0, 120) })} className={`${input} mt-1`} /></label>
                <label className="text-sm text-zinc-300">{t("plan.descriptionEn")}<textarea value={draft.descriptionEn} onChange={(e) => setDraft({ ...draft, descriptionEn: e.target.value.slice(0, 2000) })} rows={2} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" /></label>
              </div>
            ) : null}

            <ol className="mt-4 space-y-3">
              {draft.items.map((item, index) => (
                <li key={index} className="rounded-2xl border border-white/[0.08] bg-black/40 p-3">
                  {item.plan && item.plan.block.order !== draft.items[index - 1]?.plan?.block.order ? <div className="mb-2"><BlockHeader block={item.plan.block} coach /></div> : null}
                  <div className="flex items-center gap-2">
                    <span className="w-6 text-sm text-zinc-500">{index + 1}</span>
                    <select aria-label={t("workout.exercise")} value={item.exercise_id} onChange={(e) => updateItem(index, { exercise_id: e.target.value, plan: forOtherExercise(item.plan) })} className={input}>
                      <option value="">{t("workout.exercise")}…</option>
                      {exercises.filter((exercise) => exercise.is_active || exercise.id === item.exercise_id).map((exercise) => (
                        <option key={exercise.id} value={exercise.id}>{libraryName(exercise, lang)}{exercise.is_active ? "" : ` (${t("workout.hiddenExercise")})`}</option>
                      ))}
                    </select>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2">
                    <label className="text-xs text-zinc-400">{t("workout.sets")}<input inputMode="numeric" value={item.sets} onChange={(e) => updateItem(index, { sets: Number(e.target.value.replace(/\D/g, "")) || 0 })} className={input} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.reps")}<input value={item.reps} onChange={(e) => updateItem(index, { reps: e.target.value.slice(0, 20) })} className={input} /></label>
                    <label className="text-xs text-zinc-400">{t("workout.rest")}<input inputMode="numeric" value={item.rest_seconds ?? ""} onChange={(e) => updateItem(index, { rest_seconds: e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")) })} className={input} /></label>
                  </div>
                  <input aria-label={t("workout.notes")} placeholder={t("workout.notes")} value={item.notes || ""} onChange={(e) => updateItem(index, { notes: e.target.value.slice(0, 500) })} className={`${input} mt-2`} />
                  <div className="mt-2 flex gap-3 text-xs font-semibold">
                    <button type="button" onClick={() => moveItem(index, -1)} className="text-zinc-300">↑ {t("workout.moveUp")}</button>
                    <button type="button" onClick={() => moveItem(index, 1)} className="text-zinc-300">↓ {t("workout.moveDown")}</button>
                    <button type="button" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, i) => i !== index) })} className="ml-auto text-rose-300">{t("workout.remove")}</button>
                  </div>
                </li>
              ))}
            </ol>
            <button type="button" onClick={() => setDraft({ ...draft, items: [...draft.items, { exercise_id: "", sets: 3, reps: "10", rest_seconds: 60, notes: null }] })} className="mt-3 min-h-11 rounded-xl border border-dashed border-yellow-400/40 px-4 text-sm font-semibold text-yellow-300">
              {t("workout.addExercise")}
            </button>
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="button" onClick={saveTemplate} disabled={saving} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 px-5 text-sm font-bold text-black disabled:opacity-50">{saving ? t("workout.saving") : t("workout.save")}</button>
              <button type="button" onClick={() => setDraft(null)} className="min-h-12 rounded-2xl border border-white/10 px-5 text-sm text-zinc-300">{t("workout.cancel")}</button>
              {draft.id ? <button type="button" onClick={() => hideTemplate(draft.id!)} className="min-h-12 rounded-2xl border border-rose-400/30 px-5 text-sm text-rose-300">{t("workout.hide")}</button> : null}
            </div>
          </section>
        ) : (
          <>
            <div className="mt-5 flex flex-wrap items-center gap-2">
              <div role="tablist" className="grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.05] p-1">
                {(["templates", "exercises"] as const).map((tab) => (
                  <button key={tab} type="button" role="tab" aria-selected={view === tab} onClick={() => setView(tab)} className={`min-h-10 rounded-xl px-4 text-sm font-semibold ${view === tab ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
                    {tab === "templates" ? t("workout.templates") : t("workout.exercises")}
                  </button>
                ))}
              </div>
              <input aria-label={t("workout.search")} placeholder={t("workout.search")} value={search} onChange={(e) => setSearch(e.target.value)} className={`${input} min-w-[200px] flex-1`} />
            </div>

            {view === "templates" ? (
              <section className="mt-4">
                <button type="button" onClick={() => { setMessage(""); setDraft(emptyDraft()); }} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("workout.newTemplate")}</button>
                {shownTemplates.length === 0 ? (
                  <p className="mt-4 text-sm text-zinc-400">{t("workout.noTemplates")}</p>
                ) : (
                  byProgram(shownTemplates).map(([program, group]) => (
                  <div key={program || "other"}>
                  {templates.some((tpl) => tpl.program) ? (
                    <h2 className="mt-5 text-lg font-semibold">
                      {group[0].workout_programs ? inLanguage(lang, group[0].workout_programs.name_vi, group[0].workout_programs.name_en) : program || t("workout.otherTemplates")} <span className="text-sm font-normal text-zinc-400">({group.length})</span>
                      {group.some((tpl) => tpl.status === "draft") ? <span className="ml-2 rounded-full bg-amber-400/15 px-2 py-0.5 text-xs font-semibold text-amber-200">{t("plan.draft")}</span> : null}
                    </h2>
                  ) : null}
                  {group[0].workout_programs ? <ProgramInfo program={group[0].workout_programs} sessionName={(key) => { const found = templates.find((tpl) => tpl.plan?.session_key === key); return found ? inLanguage(lang, found.title, found.title_en) : key; }} /> : null}
                  {group.some((tpl) => tpl.status === "draft") ? (
                    isAdminSide && !query ? <button type="button" onClick={() => setProgramStatus(group, "ready")} className="mt-1 min-h-11 rounded-xl border border-amber-300/40 px-4 text-sm font-semibold text-amber-200">{t("plan.approve")}</button>
                    : <p className="mt-1 text-xs text-amber-200">{t("plan.draftHint")}</p>
                  ) : null}
                  <ul className="mt-3 grid gap-2 md:grid-cols-2">
                    {group.map((template) => (
                      <li key={template.id} className="rounded-2xl border border-white/[0.08] bg-[#111] p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold">{inLanguage(lang, template.title, template.title_en)}</p>
                            <p className="text-xs text-zinc-400">
                              {t("workout.itemsCount", { count: template.workout_template_items.length })}
                              {template.level ? ` · ${t(`workout.level.${template.level}` as MessageKey)}` : ""}
                            </p>
                          </div>
                          <div className="flex shrink-0 gap-3 text-sm font-semibold">
                            {template.status === "draft" ? null : <button type="button" onClick={() => duplicateTemplate(template)} className="min-h-11 text-zinc-300">{t("workout.duplicate")}</button>}
                            <button type="button" onClick={() => editTemplate(template)} className="min-h-11 text-yellow-300">{t("workout.edit")}</button>
                          </div>
                        </div>
                        {template.plan ? (
                          <>
                            <p className="mt-1 text-sm text-zinc-400">{inLanguage(lang, template.description, template.description_en)}</p>
                            <details>
                              <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold text-yellow-300">{t("plan.viewWorkout")}</summary>
                              <PlanRows rows={sortItems(template.workout_template_items).map((item) => ({ ...item, name: exerciseName.get(item.exercise_id) || "?" }))} />
                              <SessionNotes plan={template.plan} />
                            </details>
                          </>
                        ) : (
                          <p className="mt-2 line-clamp-2 text-xs text-zinc-400">
                            {sortItems(template.workout_template_items).map((item) => exerciseName.get(item.exercise_id) || "?").join(" · ")}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                  </div>
                  ))
                )}
              </section>
            ) : (
              <section className="mt-4">
                <div className="rounded-2xl border border-white/[0.08] bg-[#111] p-4">
                  <p className="text-sm font-semibold">{newExercise.id ? t("workout.editExercise") : t("workout.newExercise")}</p>
                  <div className="mt-2 grid gap-2 md:grid-cols-2">
                    <input placeholder={t("workout.exerciseName")} aria-label={t("workout.exerciseName")} value={newExercise.name} onChange={(e) => setNewExercise({ ...newExercise, name: e.target.value.slice(0, 120) })} className={input} />
                    <input placeholder={t("workout.exerciseNameEn")} aria-label={t("workout.exerciseNameEn")} value={newExercise.name_en} onChange={(e) => setNewExercise({ ...newExercise, name_en: e.target.value.slice(0, 120) })} className={input} />
                    <input placeholder={t("workout.category")} aria-label={t("workout.category")} value={newExercise.category} onChange={(e) => setNewExercise({ ...newExercise, category: e.target.value.slice(0, 60) })} className={input} />
                    <input placeholder={t("workout.equipment")} aria-label={t("workout.equipment")} value={newExercise.equipment} onChange={(e) => setNewExercise({ ...newExercise, equipment: e.target.value.slice(0, 60) })} className={input} />
                    <input placeholder={t("workout.video")} aria-label={t("workout.video")} value={newExercise.video_url} onChange={(e) => setNewExercise({ ...newExercise, video_url: e.target.value.slice(0, 500) })} className={`${input} md:col-span-2`} />
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button type="button" onClick={addExercise} disabled={!newExercise.name.trim()} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black disabled:opacity-40">{t("workout.save")}</button>
                    {newExercise.id ? (
                      <button type="button" onClick={() => setNewExercise({ id: null, name: "", name_en: "", category: "", equipment: "", video_url: "" })} className="min-h-11 rounded-xl border border-white/10 px-4 text-sm text-zinc-300">{t("workout.cancel")}</button>
                    ) : null}
                  </div>
                </div>
                <ul className="mt-4 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-[#111]">
                  {shownExercises.map((exercise) => (
                    <li key={exercise.id} className={`flex items-center justify-between gap-3 p-3 ${exercise.is_active ? "" : "opacity-50"}`}>
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{libraryName(exercise, lang)}</p>
                        <p className="truncate text-xs text-zinc-400">{[exercise.name_en, exercise.category, exercise.equipment].filter(Boolean).join(" · ")}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs font-semibold">
                        {exercise.video_url ? <a href={exercise.video_url} target="_blank" rel="noreferrer" className="text-yellow-300 underline">{t("workout.watch")}</a> : null}
                        <button type="button" onClick={() => editExercise(exercise)} className="min-h-11 text-yellow-300">{t("workout.edit")}</button>
                        <button type="button" onClick={() => toggleExercise(exercise)} className="min-h-11 text-zinc-300">{exercise.is_active ? t("workout.hide") : t("workout.restore")}</button>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
