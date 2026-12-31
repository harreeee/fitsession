"use client";

import ClientPicker from "@/components/ClientPicker";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import StaffLibraryTabs from "@/components/library/StaffLibraryTabs";
import TrainerNav from "@/components/TrainerNav";
import { ProgramDetails } from "@/components/workouts/WorkoutPlan";
import { supabase } from "@/lib/supabaseClient";
import { trackName } from "@/lib/workoutPlan";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { fetchMyClients } from "@/lib/staffNames";
import { inTrainingOrder, NO_FILTER, type Program, type ProgramFilter } from "@/lib/programs";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import ProgramFinder, { useProgramFacts } from "@/components/library/ProgramFinder";
import ItemEditor from "@/components/library/ItemEditor";
import ProgramBuilder, { NewProgram } from "@/components/library/ProgramBuilder";
import { addGroup, dayName } from "@/lib/planEdit";
import ProgramForm from "@/components/library/ProgramForm";
import TemplateCard from "@/components/library/TemplateCard";
import { byProgram, inLanguage, isMissingWorkoutSchema, isWorkoutChanged, libraryName, sortItems, type Exercise, type Template, type TemplateItem, type WorkoutLevel } from "@/lib/workouts";

type Draft = { id: string | null; updatedAt: string | null; title: string; titleEn: string; program: string; goal: string; goalEn: string; minutes: string; description: string; descriptionEn: string | null; level: WorkoutLevel | ""; items: TemplateItem[]; /** The place of a new workout in its program. */ day?: number; asDraft?: boolean };

const LEVELS: WorkoutLevel[] = ["beginner", "intermediate", "advanced"];
const emptyDraft = (): Draft => ({ id: null, updatedAt: null, title: "", titleEn: "", program: "", goal: "", goalEn: "", minutes: "", description: "", descriptionEn: null, level: "", items: [] });
const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

const blankItem = (): TemplateItem => ({ exercise_id: "", sets: 3, reps: "10", rest_seconds: 60, notes: null });

export default function WorkoutLibraryPage() {
  const access = useCoachingAccess();
  const router = useRouter();
  const { t, lang } = useI18n();
  const [clients, setClients] = useState<{ id: string; full_name: string }[]>([]);
  const [view, setView] = useState<"templates" | "exercises">("templates");
  const [templates, setTemplates] = useState<Template[]>([]);
  const [programs, setPrograms] = useState<Program[]>([]);
  // null = the list of programs; "" = workouts without one.
  const [openProgram, setOpenProgram] = useState<string | null>(null);
  const [filter, setFilter] = useState<ProgramFilter>(NO_FILTER);
  const programFacts = useProgramFacts();
  const [editingProgram, setEditingProgram] = useState(false);
  const [building, setBuilding] = useState(false);
  const [making, setMaking] = useState(false);
  const [assignedTo, setAssignedTo] = useState<{ id: string; name: string; title: string } | null>(null);
  const [exercises, setExercises] = useState<Exercise[]>([]);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [newExercise, setNewExercise] = useState({ id: null as string | null, name: "", name_en: "", category: "", equipment: "", video_url: "" });

  const load = useCallback(async () => {
    const [templateRes, exerciseRes, clientRes, programRes] = await Promise.all([
      supabase.from("workout_templates").select("*, workout_template_items(id, position, exercise_id, sets, reps, rest_seconds, notes, plan)").eq("is_active", true).order("title"),
      supabase.from("workout_exercises").select("id, name, name_en, category, equipment, video_url, is_active").order("name"),
      fetchMyClients(),
      supabase.from("workout_programs").select("*").order("position").order("name"),
    ]);
    setClients(clientRes.data);
    // Missing before migration 20261228110000: programs then show only their code.
    setPrograms((programRes.data || []) as Program[]);
    const failure = templateRes.error || exerciseRes.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      return;
    }
    setTemplates((templateRes.data || []) as Template[]);
    setExercises((exerciseRes.data || []) as Exercise[]);
  }, [t]);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
  }, [access.ready, load]);

  const exerciseById = useMemo(() => new Map(exercises.map((e) => [e.id, e])), [exercises]);
  const query = search.trim().toLowerCase();
  const shownTemplates = templates.filter((tpl) => !query || `${tpl.program || ""} ${tpl.title} ${tpl.title_en || ""} ${tpl.goal || ""} ${tpl.goal_en || ""} ${tpl.workout_template_items.map((i) => { const e = exerciseById.get(i.exercise_id); return e ? `${e.name} ${e.name_en || ""}` : ""; }).join(" ")}`.toLowerCase().includes(query));
  const order = (name: string | null) => (name === null ? 1e6 : programs.find((p) => p.name === name)?.position ?? 1e5);
  const groups = byProgram(shownTemplates).sort((a, b) => order(a[0]) - order(b[0]));
  const program = programs.find((p) => p.name === openProgram);
  const inProgram = groups.find(([name]) => (name || "") === openProgram)?.[1] || [];
  const drafts = inProgram.filter((tpl) => tpl.status === "draft");
  const tracks = [...new Set(inProgram.map((tpl) => tpl.track_key || ""))].sort();
  const shownExercises = exercises.filter((e) => !query || `${e.name} ${e.name_en || ""} ${e.category || ""}`.toLowerCase().includes(query));

  function editTemplate(template: Template) {
    setMessage("");
    setDraft({
      id: template.id,
      updatedAt: template.updated_at,
      title: template.title,
      titleEn: template.title_en || "",
      program: template.program || "",
      goal: template.goal || "",
      goalEn: template.goal_en || "",
      minutes: template.minutes ? String(template.minutes) : "",
      description: template.description || "",
      descriptionEn: template.description_en ?? null,
      level: template.level || "",
      items: sortItems(template.workout_template_items).map(({ exercise_id, sets, reps, rest_seconds, notes, plan }) => ({ exercise_id, sets, reps, rest_seconds, notes, plan })),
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
      p_template: { title: draft.title.trim(), description: draft.description.trim() || null, ...(draft.descriptionEn === null ? {} : { description_en: draft.descriptionEn.trim() || null }), level: draft.level || null, title_en: draft.titleEn.trim() || null, program: draft.program || null, goal: draft.goal.trim() || null, goal_en: draft.goalEn.trim() || null, minutes: draft.minutes ? Math.min(300, Math.max(1, Number(draft.minutes))) : null, ...(draft.id ? {} : { program_day: draft.day ?? null, ...(draft.asDraft ? { status: "draft" } : {}) }) },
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
  async function approve(drafts: Template[]) {
    if (!window.confirm(t("plan.approveConfirm"))) return;
    const { error: statusError } = await supabase.from("workout_templates").update({ status: "ready" }).in("id", drafts.map((template) => template.id));
    setMessage(statusError ? statusError.message : t("workout.saved"));
    if (!statusError) void load();
  }

  /** Finished: clients and coaches can use it. Imported drafts still wait for an admin. */
  async function publish(name: string) {
    if (!window.confirm(t("build.publishAsk"))) return;
    const { error: failure } = await supabase.rpc("publish_library_program", { p_program: name });
    setMessage(failure ? failure.message : t("build.published"));
    if (!failure) void load();
  }

  /** The trainer takes this program for their own training and goes straight to its first workout. */
  async function trainMyself(name: string) {
    if (tracks.filter(Boolean).length) return router.push(`/trainer/my-fitness?program=${encodeURIComponent(name)}`);
    const { data: current } = await supabase.rpc("my_program");
    const mine = current as { title: string; title_en: string | null; source: string | null } | null;
    if (mine?.source !== name) {
      if (mine && !window.confirm(t("my.confirmReplaceProgram", { name: inLanguage(lang, mine.title, mine.title_en) }))) return;
      const { error: failure } = await supabase.rpc("start_my_program", { p_request_id: crypto.randomUUID(), p_program: name, p_track: null });
      if (failure) return setMessage(failure.message);
    }
    router.push("/trainer/my-fitness?go=1");
  }

  function made(name: string) {
    setMaking(false);
    setBuilding(true);
    setEditingProgram(false);
    setFilter(NO_FILTER);
    setOpenProgram(name);
    window.scrollTo({ top: 0 });
    void load();
  }
  /** The next workout of a program, already named and placed. */
  function newDay(into: Program, day: number, asDraft: boolean) {
    const name = dayName(day, into.days_per_week || 7);
    setMessage("");
    setDraft({ ...emptyDraft(), program: into.name, title: name.title, titleEn: name.title_en, day, asDraft });
    window.scrollTo({ top: 0 });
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
    setDraft((current) => current && { ...current, id: null, updatedAt: null, title: `${template.title} (${t("workout.copySuffix")})`.slice(0, 120), titleEn: "" });
  }

  async function toggleExercise(exercise: Exercise) {
    const { error: toggleError } = await supabase.from("workout_exercises").update({ is_active: !exercise.is_active }).eq("id", exercise.id);
    if (toggleError) return setMessage(toggleError.message);
    void load();
  }

  if (!access.ready) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-sm text-zinc-400">{t("common.checkingAccess")}</main>;
  }

  // Managers read the library; coaches and admins change it. The database refuses it too.
  const canWrite = access.role !== "manager";
  const isAdminSide = access.role === "admin" || access.role === "manager";
  const programTitle = (name: string | null) => { const info = programs.find((p) => p.name === name); return inLanguage(lang, info?.title, info?.title_en) || name || ""; };
  const card = (template: Template) => (
    <TemplateCard
      program={openProgram === null || query ? programTitle(template.program) : ""}
      key={template.id}
      template={template}
      exercises={exerciseById}
      // Managers read the library; assigning is for coaches and admins.
      clients={access.role === "manager" ? null : clients}
      onEdit={canWrite ? () => editTemplate(template) : undefined}
      onDuplicate={canWrite && template.status !== "draft" ? () => duplicateTemplate(template) : undefined}
      onAssigned={(client) => { setMessage(""); setAssignedTo({ id: client.id, name: client.full_name, title: inLanguage(lang, template.title, template.title_en) }); window.scrollTo({ top: 0, behavior: "smooth" }); }}
    />
  );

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

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}

        {assignedTo ? (
          <p role="status" className="mt-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-3 text-sm text-emerald-100">
            {t("lib.assigned", { title: assignedTo.title, name: assignedTo.name })}{" "}
            <Link href={`/coaching/clients/${assignedTo.id}`} className="font-semibold underline">{t("lib.openClient", { name: assignedTo.name })}</Link>
          </p>
        ) : null}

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
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className="text-sm text-zinc-300">{t("lib.titleEn")}<input value={draft.titleEn} maxLength={120} onChange={(e) => setDraft({ ...draft, titleEn: e.target.value })} className={`${input} mt-1`} /></label>
              <label className="text-sm text-zinc-300">{t("lib.program")}
                <select value={draft.program} onChange={(e) => setDraft({ ...draft, program: e.target.value })} className={`${input} mt-1`}>
                  <option value="">{t("lib.noProgram")}</option>
                  {[...new Set([...programs.map((p) => p.name), ...templates.map((tpl) => tpl.program).filter((name): name is string => Boolean(name))])].map((name) => <option key={name} value={name}>{programTitle(name)}</option>)}
                </select>
              </label>
              <label className="text-sm text-zinc-300">{t("lib.goal")}<input value={draft.goal} maxLength={60} onChange={(e) => setDraft({ ...draft, goal: e.target.value })} className={`${input} mt-1`} /></label>
              <label className="text-sm text-zinc-300">{t("lib.goalEn")}<input value={draft.goalEn} maxLength={60} onChange={(e) => setDraft({ ...draft, goalEn: e.target.value })} className={`${input} mt-1`} /></label>
              <label className="text-sm text-zinc-300">{t("lib.minutes")}<input inputMode="numeric" value={draft.minutes} onChange={(e) => setDraft({ ...draft, minutes: e.target.value.replace(/\D/g, "").slice(0, 3) })} className={`${input} mt-1`} /></label>
            </div>
            <label className="mt-3 block text-sm text-zinc-300">
              {t("workout.description")}
              <textarea value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value.slice(0, 2000) })} rows={2} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" />
            </label>
            {draft.descriptionEn === null ? null : <label className="mt-3 block text-sm text-zinc-300">{t("plan.descriptionEn")}<textarea value={draft.descriptionEn} maxLength={2000} onChange={(e) => setDraft({ ...draft, descriptionEn: e.target.value })} rows={2} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" /></label>}

            <ol className="mt-4 space-y-3">
              {draft.items.map((_, index) => (
                <ItemEditor key={index} items={draft.items} index={index} exercises={exerciseById} onItems={(items) => setDraft((current) => current && { ...current, items })} onExercise={(exercise) => setExercises((list) => (list.some((x) => x.id === exercise.id) ? list : [...list, exercise].sort((a, b) => a.name.localeCompare(b.name))))} />
              ))}
            </ol>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setDraft({ ...draft, items: [...draft.items, blankItem()] })} className="min-h-12 rounded-xl border border-dashed border-yellow-400/60 px-2 text-sm font-semibold text-yellow-200">+ {t("live.addExercise")}</button>
              <button type="button" onClick={() => setDraft({ ...draft, items: addGroup(draft.items, blankItem(), blankItem()) })} className="min-h-12 rounded-xl border border-dashed border-yellow-400/60 px-2 text-sm font-semibold text-yellow-200">+ {t("superset.add")}</button>
            </div>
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
                {query ? (
                  <>
                    <p className="text-sm text-zinc-300">{t("lib.found", { count: shownTemplates.length })}</p>
                    <ul className="mt-3 space-y-3">{groups.flatMap(([, group]) => group).map(card)}</ul>
                  </>
                ) : openProgram === null ? (
                  <>
                    <details className="mb-4 rounded-2xl border border-white/10 bg-[#111] px-4 py-1">
                      <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold">{t("lib.how")}</summary>
                      <ol className="list-decimal space-y-1 pb-3 pl-5 text-sm leading-6 text-zinc-300"><li>{t("lib.how1")}</li><li>{t("lib.how2")}</li><li>{t("lib.how3")}</li></ol>
                    </details>
                    <ProgramFinder programs={programs} counts={new Map(groups.map(([name, group]) => [name || "", group.length]))} filter={filter} onFilter={setFilter} onOpen={(name) => { setOpenProgram(name); setEditingProgram(false); setBuilding(false); setMaking(false); setMessage(""); window.scrollTo({ top: 0 }); }} />
                    {canWrite ? making ? <NewProgram onMade={made} onCancel={() => setMaking(false)} /> : <button type="button" onClick={() => setMaking(true)} className="mr-2 mt-4 min-h-12 rounded-xl bg-yellow-400 px-4 text-base font-bold text-black">+ {t("build.newProgram")}</button> : null}
                    {canWrite ? <button type="button" onClick={() => { setMessage(""); setDraft(emptyDraft()); }} className="mt-4 min-h-11 rounded-xl border border-yellow-400/60 px-4 text-sm font-bold text-yellow-300">{t("workout.newTemplate")}</button> : null}
                  </>
                ) : (
                  <>
                    <button type="button" onClick={() => { setOpenProgram(null); setMaking(false); }} className="min-h-11 text-sm font-semibold text-yellow-300">{t("lib.allPrograms")}</button>
                    <h2 className="mt-1 text-2xl font-semibold">{openProgram ? inLanguage(lang, program?.title, program?.title_en) || openProgram : t("lib.others")}</h2>
                    {program ? (
                      <>
                        <p className="mt-1 text-base text-zinc-200">{inLanguage(lang, program.goal, program.goal_en)}</p>
                        {programFacts(program) ? <p className="mt-1 text-sm text-zinc-300">{programFacts(program)}</p> : null}
                        {program.best_for ? <p className="mt-2 text-sm leading-6 text-zinc-300"><b>{t("lib.bestFor")}:</b> {inLanguage(lang, program.best_for, program.best_for_en)}</p> : null}
                        <p className="mt-2 text-sm leading-6 text-zinc-300"><b>{t("lib.howProgram")}:</b> {inLanguage(lang, program.how_to, program.how_to_en)}</p>
                        {program.details ? <ProgramDetails details={program.details} sessionName={(key) => { const found = templates.find((tpl) => tpl.plan?.session_key === key); return found ? inLanguage(lang, found.title, found.title_en) : key; }} /> : null}
                        {drafts.length ? (
                          <div className="mt-2 rounded-2xl border border-amber-300/40 bg-amber-300/10 p-3 text-sm text-amber-50">
                            <p><b>{t("plan.draft")}.</b> {t(drafts.every((d) => d.created_by === access.userId) ? "build.draftHint" : "plan.draftHint")}</p>
                            {canWrite && drafts.every((d) => d.created_by === access.userId) ? <button type="button" onClick={() => void publish(program.name)} className="mt-2 min-h-12 w-full rounded-xl bg-yellow-400 px-4 text-base font-bold text-black">{t("build.publish")}</button> : access.role === "admin" ? <button type="button" onClick={() => approve(drafts)} className="mt-2 min-h-12 w-full rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("plan.approve")}</button> : null}
                          </div>
                        ) : null}
                        {access.role === "trainer" && !drafts.length ? <button type="button" onClick={() => void trainMyself(program.name)} className="mt-3 min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-lg font-bold text-black">{t("pick.self")}</button> : null}
                        {canWrite && clients.length && !drafts.length ? (
                          <div className="mt-3"><ClientPicker showLeft label={t("prog.assignFromLibrary")} clients={clients} value="" onChange={(id) => router.push(`/coaching/clients/${id}?assign=${encodeURIComponent(program.name)}`)} /></div>
                        ) : null}
                        {canWrite && !tracks.filter(Boolean).length ? <button type="button" aria-expanded={building} onClick={() => setBuilding(!building)} className="mr-5 min-h-11 text-sm font-semibold text-yellow-300">{t("build.title")}</button> : null}
                        {canWrite ? <button type="button" aria-expanded={making} onClick={() => setMaking(!making)} className="mr-5 min-h-11 text-sm text-zinc-300 underline">{t("build.copyProgram")}</button> : null}
                        {canWrite ? <button type="button" aria-expanded={editingProgram} onClick={() => setEditingProgram(!editingProgram)} className="min-h-11 text-sm text-zinc-300 underline">{t("lib.editProgram")}</button> : null}
                        {editingProgram ? <ProgramForm key={program.name} program={program} onSaved={() => { setEditingProgram(false); setMessage(t("workout.saved")); void load(); }} onCancel={() => setEditingProgram(false)} /> : null}
                        {making && canWrite ? <NewProgram key={`copy-${program.name}`} from={program} onMade={made} onCancel={() => setMaking(false)} /> : null}
                        {building && canWrite ? <ProgramBuilder key={`build-${program.name}`} program={program} templates={inProgram} onEdit={editTemplate} onNew={(day) => newDay(program, day, drafts.length > 0 || !inProgram.length)} onHide={async (template) => { await supabase.from("workout_templates").update({ is_active: false }).eq("id", template.id); }} onChanged={load} /> : null}
                      </>
                    ) : null}
                    {tracks.map((track) => (
                      <div key={track || "all"}>
                        {track ? <h3 className="mt-5 text-lg font-semibold text-yellow-300">{trackName(track)}</h3> : null}
                        <ul className="mt-4 space-y-3">{inTrainingOrder(inProgram.filter((tpl) => (tpl.track_key || "") === track)).map(card)}</ul>
                      </div>
                    ))}
                    {canWrite ? <button type="button" onClick={() => { setMessage(""); setDraft({ ...emptyDraft(), program: openProgram }); }} className="mt-4 min-h-11 rounded-xl border border-yellow-400/60 px-4 text-sm font-bold text-yellow-300">{t("workout.newTemplate")}</button> : null}
                  </>
                )}
              </section>
            ) : (
              <section className="mt-4">
                {canWrite ? <div className="rounded-2xl border border-white/[0.08] bg-[#111] p-4">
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
                </div> : null}
                <ul className="mt-4 divide-y divide-white/[0.06] rounded-2xl border border-white/[0.08] bg-[#111]">
                  {shownExercises.map((exercise) => (
                    <li key={exercise.id} className={`flex items-center justify-between gap-3 p-3 ${exercise.is_active ? "" : "opacity-50"}`}>
                      <div className="min-w-0">
                        <p className="truncate font-semibold">{libraryName(exercise, lang)}</p>
                        <p className="truncate text-xs text-zinc-400">{[exercise.name_en, exercise.category, exercise.equipment].filter(Boolean).join(" · ")}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs font-semibold">
                        {exercise.video_url ? <a href={exercise.video_url} target="_blank" rel="noreferrer" className="text-yellow-300 underline">{t("workout.watch")}</a> : null}
                        {canWrite ? <>
                        <button type="button" onClick={() => editExercise(exercise)} className="min-h-11 text-yellow-300">{t("workout.edit")}</button>
                        <button type="button" onClick={() => toggleExercise(exercise)} className="min-h-11 text-zinc-300">{exercise.is_active ? t("workout.hide") : t("workout.restore")}</button>
                        </> : null}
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
