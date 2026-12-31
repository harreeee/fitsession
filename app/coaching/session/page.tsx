"use client";

import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import { plainText, useClientEmails, useSessionsLeft } from "@/lib/clientCards";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import ExpiredHint from "@/components/checkin/ExpiredHint";
import SessionsToScan, { SCAN_NOW } from "@/components/checkin/SessionsToScan";
import EarlierSessions from "@/components/workouts/EarlierSessions";
import NoteChips from "@/components/workouts/NoteChips";
import TemplatePicker from "@/components/workouts/TemplatePicker";
import WorkoutLogger, { type AfterSave } from "@/components/workouts/WorkoutLogger";
import TrainerNav from "@/components/TrainerNav";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { fetchMyClients, type MyClient } from "@/lib/staffNames";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import { addDays, businessDate, torontoInstant } from "@/lib/businessTime";
import { loadTrainingOverview, programError, programResult } from "@/lib/programApi";
import { type ClientProgram } from "@/lib/programs";
import { loadOpenDraftIds } from "@/lib/workoutDraft";
import { checkinError } from "@/lib/checkin";
import { finishWithoutCode, useWithoutCode } from "@/lib/withoutCode";
import { onlineLeft, type OnlineClient, type OnlineResult } from "@/lib/onlineTeaching";
import {
  inLanguage,
  isMissingWorkoutSchema,
  allLastSets,
  loadClientWorkouts,
  loadWorkoutSessions,
  recordedName,
  sortItems,
  type ClientWorkout,
  type Template,
  type WorkoutSession,
} from "@/lib/workouts";

type ClientRow = MyClient;
type Step = "client" | "workout" | "log" | "done";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

// Studio flow: client arrives -> PT picks the client and the workout ->
// PT records the weights -> PT scans the client's QR on the scanner.
// Online: the coach picks an online or mix client, takes any workout, and finishing uses one online session.
export default function StartSessionPage() {
  const access = useCoachingAccess();
  const { t, lang, time: formatClock } = useI18n();
  const [step, setStep] = useState<Step>("client");
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [booked, setBooked] = useState<{ client_id: string; starts_at: string }[]>([]);
  const [search, setSearch] = useState("");
  const [client, setClient] = useState<ClientRow | null>(null);
  const [workouts, setWorkouts] = useState<ClientWorkout[]>([]);
  const [sessions, setSessions] = useState<WorkoutSession[]>([]);
  const [templates, setTemplates] = useState<Pick<Template, "id" | "title" | "title_en" | "program" | "program_day" | "program_extra">[]>([]);
  const [programNames, setProgramNames] = useState<{ name: string; title: string; title_en: string | null }[]>([]);
  const [program, setProgram] = useState<ClientProgram | null>(null);
  const [result, setResult] = useState("");
  const router = useRouter();
  const withoutCode = useWithoutCode(access.ready);
  const [oneOff, setOneOff] = useState(false);
  const [tab, setTab] = useState<"assigned" | "library" | "note" | "">("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState("");
  const [tick, setTick] = useState(0);
  const noteId = useRef("");
  const [workout, setWorkout] = useState<ClientWorkout | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [online, setOnline] = useState<OnlineClient[]>([]);
  const [used, setUsed] = useState<OnlineResult | null>(null);
  const [openDrafts, setOpenDrafts] = useState<Set<string>>(new Set());

  const chooseClient = useCallback(async (picked: ClientRow) => {
    setClient(picked);
    setWorkout(null);
    setError("");
    setResult("");
    setUsed(null);
    setSaved("");
    setNote("");
    setTab("");
    noteId.current = crypto.randomUUID();
    setBusy(true);
    const [workoutRes, sessionRes, drafts, overview] = await Promise.all([loadClientWorkouts(picked.id), loadWorkoutSessions(picked.id, 40), loadOpenDraftIds(), loadTrainingOverview([picked.id])]);
    setProgram(overview.data[0]?.program || null);
    setOpenDrafts(drafts);
    setBusy(false);
    const failure = workoutRes.error || sessionRes.error || overview.error;
    if (failure) {
      setError(isMissingWorkoutSchema(failure) ? t("workout.migrationMissing") : failure.message);
      return;
    }
    const active = ((workoutRes.data || []) as ClientWorkout[]).filter((w) => w.status === "active");
    setWorkouts(active);
    setSessions((sessionRes.data || []) as WorkoutSession[]);
    setStep("workout");
  }, [t]);

  useEffect(() => {
    if (!access.ready || !access.userId) return;
    const today = businessDate();
    void Promise.all([
      fetchMyClients(),
      supabase
        .from("bookings")
        .select("client_id, starts_at")
        .eq("trainer_id", access.userId)
        .eq("status", "booked")
        .gte("starts_at", torontoInstant(today)!)
        .lt("starts_at", torontoInstant(addDays(today, 1))!)
        .order("starts_at"),
      supabase.from("workout_templates").select("*").eq("is_active", true).eq("status", "ready").order("title"),
      supabase.from("workout_programs").select("name, title, title_en"),
      supabase.rpc("online_session_clients"),
    ]).then(([clientRes, bookingRes, templateRes, programRes, onlineRes]) => {
      setOnline((onlineRes.data || []) as OnlineClient[]);
      setProgramNames(programRes.data || []);
      if (templateRes.error && isMissingWorkoutSchema(templateRes.error)) setError(t("workout.migrationMissing"));
      setClients((clientRes.data || []) as ClientRow[]);
      setBooked((bookingRes.data || []) as { client_id: string; starts_at: string }[]);
      setTemplates((templateRes.data || []) as Template[]);
      // Opened from another screen with ?client=<id>: skip to the workout step.
      const preset = new URLSearchParams(window.location.search).get("client");
      const found = ((clientRes.data || []) as ClientRow[]).find((c) => c.id === preset);
      if (found) void chooseClient(found);
    });
  }, [access.ready, access.userId, chooseClient, t]);


  function open(row: ClientWorkout, once = false) {
    setWorkout(row);
    setOneOff(once);
    setStep("log");
    window.scrollTo({ top: 0 });
  }

  // A library workout, or an empty one, for this session only; the client's program stays as it is.
  async function startOnce(templateId: string | null) {
    if (!client) return;
    setBusy(true);
    setError("");
    const { data: id, error: rpcError } = await supabase.rpc("start_session_workout", { p_client_id: client.id, p_template_id: templateId, p_title: t("record.defaultTopic") });
    const { data: rows } = rpcError ? { data: null } : await loadClientWorkouts(client.id);
    setBusy(false);
    const found = ((rows || []) as ClientWorkout[]).find((w) => w.id === id);
    if (!found) {
      const said = rpcError && !rpcError.hint ? programError(rpcError) : null;
      return setError(!rpcError ? t("common.unavailable") : said && "key" in said ? t(said.key) : checkinError(rpcError, t));
    }
    open(found, true);
  }

  function backToClients(message: string) {
    setSaved(message);
    setStep("client");
    setClient(null);
    setWorkout(null);
    setSearch("");
    setTick((n) => n + 1);
    window.scrollTo({ top: 0 });
  }

  async function saveNote(scan: boolean) {
    if (!client) return;
    if (!note.trim()) return setError(t("workout.needNote"));
    setBusy(true);
    setError("");
    const { error: noteError } = await supabase.rpc("save_session_note", { p_id: noteId.current, p_client_id: client.id, p_topic: t("record.defaultTopic"), p_note: note.trim() });
    setBusy(false);
    if (noteError) return setError(checkinError(noteError, t));
    if (scan) return router.push(SCAN_NOW);
    backToClients(t("live.savedLater", { name: client.full_name }));
  }

  // An online session with only a note: recorded at once, nothing is scanned.
  async function finishOnlineNote() {
    if (!client) return;
    if (!note.trim()) return setError(t("workout.needNote"));
    setBusy(true);
    setError("");
    const { data: code, error: codeError } = await supabase.from("clients").select("qr_token").eq("id", client.id).maybeSingle();
    const { data, error: noteError } = codeError || !code?.qr_token ? { data: null, error: codeError || { message: t("common.unavailable") } } : await supabase.rpc("finalize_session", {
      p_request_id: noteId.current, p_qr_token: code.qr_token, p_session_type: "training", p_session_status: "success", p_topic: t("record.defaultTopic"), p_content: note.trim(), p_note: null, p_photo_path: null, p_booking_id: null, p_session_mode: "online",
    });
    const { data: rows } = await supabase.rpc("online_session_clients");
    setBusy(false);
    if (rows) setOnline(rows as OnlineClient[]);
    if (noteError) return setError(checkinError(noteError, t));
    const row = ((rows || []) as OnlineClient[]).find((item) => item.id === client.id);
    setUsed({ workout_session_id: "", remaining: (data as { remaining_after?: number } | null)?.remaining_after ?? row?.remaining ?? null, online_left: row?.online_left ?? null, offline_left: row?.offline_left ?? null });
    setResult("");
    setStep("done");
    window.scrollTo({ top: 0 });
  }

  /** The session is saved already; this only keeps its workout. Says which part failed, if any. */
  async function keepWorkout(row: ClientWorkout, after: AfterSave) {
    const problems: string[] = [];
    const items = after.items.map((item) => ({ ...item, id: oneOff ? null : item.id || null }));
    if (after.keep && client) {
      const { error: keepError } = oneOff
        ? await supabase.rpc("keep_client_workout", { p_id: crypto.randomUUID(), p_client_id: client.id, p_title: after.title, p_items: items })
        : await supabase.rpc("save_client_workout_items", { p_workout_id: row.id, p_expected_updated_at: row.updated_at, p_items: items });
      if (keepError) problems.push(t("live.keepFailed"));
    }
    if (after.library) {
      const known = after.items.filter((item) => item.exercise_id);
      const { error: libraryError } = await supabase.rpc("save_workout_template", { p_template_id: null, p_expected_updated_at: null, p_template: { title: after.title }, p_items: known.map((item) => ({ exercise_id: item.exercise_id, sets: item.sets, reps: item.reps, rest_seconds: item.rest_seconds, notes: item.notes, plan: item.plan || null })) });
      if (libraryError) problems.push(t("live.libraryFailed"));
    }
    return problems.join(" ");
  }

  const assigned = workouts.some((w) => !w.one_off);
  const nextWorkout = program?.status === "active" ? workouts.find((w) => w.id === program.next_id) : undefined;
  // The rest of the program in its order, then single workouts.
  const otherWorkouts = workouts.filter((w) => w.id !== nextWorkout?.id && !w.one_off).sort((a, b) => (a.program_position ?? 99) - (b.program_position ?? 99));

  const lastSets = useMemo(() => allLastSets(sessions), [sessions]);
  const query = plainText(search.trim());
  const bookedIds = new Map(booked.map((b) => [b.client_id, b.starts_at]));
  const todayClients = clients.filter((c) => bookedIds.has(c.id));
  const isManagement = access.role === "admin" || access.role === "manager";
  const mine = isManagement ? [] : clients.filter((c) => c.relation !== "other" && !bookedIds.has(c.id));
  const onlineOf = new Map(online.map((row) => [row.id, row]));
  const picked = client ? onlineOf.get(client.id) : undefined;
  const listed = new Set([...mine, ...todayClients].map((c) => c.id));
  const onlineOthers = online.flatMap((row) => clients.filter((c) => c.id === row.id && !listed.has(c.id)));
  const emailOf = useClientEmails(clients.map((c) => c.id));
  const left = useSessionsLeft(clients.map((c) => c.id), true, tick);
  const matches = query ? clients.filter((c) => plainText(`${c.full_name} ${emailOf(c.id)}`).includes(query)).slice(0, 30) : [];

  const tabs = ([["assigned", "live.tabAssigned", assigned], ["library", "live.tabToday", true], ["note", "live.tabNote", true]] as const).filter(([, , on]) => on);
  const shownTab = tab || (assigned ? "assigned" : "library");
  const atStudio = picked?.mode !== "online";
  const noCode = atStudio && Boolean(client && withoutCode.has(client.id));
  const steps: { id: Step; label: string }[] = [
    { id: "client", label: t("session.step1") },
    { id: "workout", label: t("session.step2") },
    { id: "log", label: t("session.step3") },
    { id: "done", label: t(picked?.mode === "online" ? "online.step4" : "session.step4") },
  ];
  const stepIndex = steps.findIndex((s) => s.id === step);

  function leftText(id: string) {
    const remote = onlineOf.get(id);
    const count = left.get(id) ?? remote?.remaining;
    if (count === undefined) return null;
    const split = remote?.mode === "mix" && remote.online_left !== null ? ` · ${remote.online_left} online` : "";
    return <span className={`block text-sm font-semibold ${count > 0 ? "text-emerald-200" : "text-rose-200"}`}>{t("picker.left", { count })}{split}</span>;
  }

  function clientButton(row: ClientRow) {
    const startsAt = bookedIds.get(row.id);
    const remote = onlineOf.get(row.id);
    return (
      <li key={row.id}>
        <button type="button" onClick={() => chooseClient(row)} disabled={busy} className="flex min-h-14 w-full items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111] px-4 text-left disabled:opacity-50">
          <ClientAvatar id={row.id} name={row.full_name} className="h-12 w-12 text-base" />
          <span className="min-w-0 flex-1 py-2 text-base font-semibold text-white"><span className="block truncate">{row.full_name}</span><ClientEmail id={row.id} />{leftText(row.id)}</span>
          <span className="shrink-0 text-right text-sm font-semibold">
            {startsAt ? <span className="block text-yellow-300">{formatClock(startsAt)}</span> : null}
            {remote ? <span className="block text-sky-300">{remote.mode === "mix" ? "Mix" : "Online"}</span> : null}
            {withoutCode.has(row.id) ? <span className="block text-emerald-200">{t("nocode.tag")}</span> : null}
            {row.relation !== "assigned" ? <span className="block text-zinc-300">{t("session.other")}</span> : null}
          </span>
        </button>
      </li>
    );
  }

  if (!access.ready) {
    return <main className="min-h-screen bg-black px-3 pt-5"><div className="mx-auto max-w-xl"><PageSkeleton /></div></main>;
  }

  return (
    <main className="min-h-screen bg-black px-3 pb-28 pt-5 text-white md:p-5">
      <div className="mx-auto max-w-xl md:max-w-3xl">
        <TrainerNav active="Session" />
        <PageTitle eyebrow={t("nav.session")} title={t("session.start")} />

        <ol className="mt-4 grid grid-cols-4 gap-1" aria-label={t("session.start")}>
          {steps.map((s, index) => (
            <li
              key={s.id}
              aria-current={index === stepIndex ? "step" : undefined}
              className={`rounded-xl px-1 py-2 text-center text-[11px] font-semibold leading-tight ${
                index === stepIndex ? "bg-yellow-400 text-black" : index < stepIndex ? "bg-yellow-400/15 text-yellow-200" : "bg-white/[0.05] text-zinc-500"
              }`}
            >
              {s.label}
            </li>
          ))}
        </ol>

        {client && step !== "client" ? (
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111] px-4 py-3">
            <ClientAvatar id={client.id} name={client.full_name} className="h-12 w-12 text-base" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-lg font-semibold">{client.full_name}</p>
              <ClientEmail id={client.id} />
              {step === "done" ? null : leftText(client.id)}
              {noCode ? <span className="block text-sm font-semibold text-emerald-200">{t("nocode.tag")}</span> : null}
            </div>
            {step !== "done" ? (
              <button type="button" onClick={() => { setStep("client"); setClient(null); setWorkout(null); }} className="shrink-0 text-sm text-zinc-300 underline">
                {t("session.changeClient")}
              </button>
            ) : null}
          </div>
        ) : null}

        {error ? <p role="alert" className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}

        {step === "client" ? (
          <section className="mt-4 space-y-4">
            {saved ? <p role="status" className="rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-base leading-7 text-emerald-100">{saved}</p> : null}
            <SessionsToScan refresh={tick} />
            <input aria-label={t("session.searchClient")} placeholder={t("session.searchClient")} value={search} onChange={(e) => setSearch(e.target.value)} className={input} />
            {query ? (
              matches.length ? <ul className="space-y-2">{matches.map(clientButton)}</ul> : <p className="text-sm text-zinc-400">{t("session.noMatch")}</p>
            ) : (
              <>
                {todayClients.length ? (
                  <div>
                    <h2 className="mb-2 text-sm font-semibold text-zinc-400">{t("session.todayBookings")}</h2>
                    <ul className="space-y-2">{[...todayClients].sort((a, b) => (bookedIds.get(a.id) || "").localeCompare(bookedIds.get(b.id) || "")).map(clientButton)}</ul>
                  </div>
                ) : null}
                {!mine.length && !todayClients.length ? <p className="text-sm text-zinc-400">{t(isManagement ? "session.searchHint" : "session.noClients")}</p> : null}
                {clients.some((c) => c.relation === "other") ? <p className="text-sm text-zinc-400">{t("session.searchAll")}</p> : null}
                {mine.length ? (
                  <div>
                    <h2 className="mb-2 text-sm font-semibold text-zinc-400">{t("session.myClients")}</h2>
                    <ul className="space-y-2">{mine.map(clientButton)}</ul>
                  </div>
                ) : null}
                {onlineOthers.length ? (
                  <div>
                    <h2 className="mb-2 text-sm font-semibold text-zinc-400">{t("online.title")}</h2>
                    <ul className="space-y-2">{onlineOthers.map(clientButton)}</ul>
                  </div>
                ) : null}
              </>
            )}
          </section>
        ) : null}

        {step === "workout" && client ? (
          <section className="mt-4 space-y-3">
            <EarlierSessions key={client.id} clientId={client.id} />
            <div role="tablist" aria-label={t("session.step2")} className="grid auto-cols-fr grid-flow-col gap-1 rounded-2xl border border-white/15 bg-[#111] p-1">
              {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={shownTab === id} onClick={() => setTab(id)} className={`min-h-12 rounded-xl px-1 text-sm font-semibold leading-5 ${shownTab === id ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(label)}</button>)}
            </div>
            {shownTab === "assigned" ? <>
            {program && nextWorkout ? (
              <div className="rounded-3xl border border-yellow-400/60 bg-yellow-400/[0.06] p-4">
                <p className="text-sm text-zinc-200">{inLanguage(lang, program.title, program.title_en)} · {t("prog.cycle", { count: program.cycle })} · {t("prog.progress", { done: program.done, total: program.total })}</p>
                <p className="mt-1 text-xl font-semibold leading-7">{inLanguage(lang, nextWorkout.title, nextWorkout.title_en)}</p>
                <p className="mt-1 text-sm leading-6 text-zinc-300">{sortItems(nextWorkout.client_workout_items).map((i) => recordedName(i, lang)).join(" · ")}</p>
                <button type="button" onClick={() => open(nextWorkout)} className="mt-3 min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t(openDrafts.has(nextWorkout.id) ? "prog.continueDraft" : "prog.startNext")}</button>
              </div>
            ) : program?.status === "paused" ? <p className="rounded-2xl border border-white/15 p-3 text-sm text-zinc-300">{t("prog.pausedHint")}</p> : null}
            {otherWorkouts.length ? <h2 className="pt-2 text-base font-semibold">{t(nextWorkout ? "prog.other" : "live.assigned")}</h2> : null}
            {otherWorkouts.length ? (
              <ul className="space-y-2">
                {otherWorkouts.map((w) => (
                  <li key={w.id}>
                    <button type="button" onClick={() => open(w)} className="w-full rounded-2xl border border-white/10 bg-[#111] p-4 text-left hover:border-yellow-400/50">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold">{inLanguage(lang, w.title, w.title_en)}</span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${w.mode === "pt" ? "bg-yellow-400/10 text-yellow-300" : "bg-emerald-400/10 text-emerald-300"}`}>
                          {w.mode === "pt" ? t("workout.modePt") : t("workout.modeSelf")}
                        </span>
                      </div>
                      {openDrafts.has(w.id) ? <p className="mt-1 text-xs font-semibold text-yellow-300">{t("draft.continue")}</p> : null}
                      <p className="mt-1 text-xs text-zinc-400">{sortItems(w.client_workout_items).map((i) => recordedName(i, lang)).join(" · ")}</p>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            </> : null}
            {shownTab === "library" ? (
              <div className="rounded-2xl border border-white/15 bg-[#111] p-4">
                <button type="button" disabled={busy} onClick={() => void startOnce(null)} className="mb-3 min-h-12 w-full rounded-2xl border border-dashed border-yellow-400/60 text-base font-semibold text-yellow-200 disabled:opacity-50">+ {t("live.makeOwn")}</button>
                <TemplatePicker templates={templates} programs={programNames} disabled={busy} onPick={(id) => void startOnce(id)} />
              </div>
            ) : null}

            {shownTab === "note" ? (
              <div className="rounded-2xl border border-white/15 bg-[#111] p-4">
                {noCode ? <p className="mb-3 text-sm leading-6 text-amber-200">{t("nocode.noteHint")}</p> : null}
                <label className="block text-base font-semibold text-white">{t("live.noteOnly")}
                  <textarea value={note} onChange={(e) => setNote(e.target.value.slice(0, 2000))} rows={2} placeholder={t("workout.noteHint")} className="mt-2 w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-base font-normal text-white outline-none placeholder:text-zinc-500 focus:border-yellow-400" />
                </label>
                <NoteChips value={note} onChange={setNote} />
                {picked && onlineLeft(picked) > 0 ? <button type="button" disabled={busy || !note.trim()} onClick={() => void finishOnlineNote()} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-3 text-base font-bold text-black disabled:opacity-40">{t("online.finish")}</button> : null}
                {picked ? <p className="mt-2 text-center text-sm text-zinc-300">{t(onlineLeft(picked) > 0 ? "online.leftBefore" : "online.usedUp", { count: onlineLeft(picked) })}</p> : null}
                {atStudio ? <>
                  <button type="button" disabled={busy || !note.trim()} onClick={() => void saveNote(true)} className={`mt-4 min-h-14 w-full rounded-2xl px-3 text-base font-bold disabled:opacity-40 ${picked ? "border border-yellow-400 text-yellow-200" : "bg-yellow-400 text-black"}`}>{t(picked ? "live.saveScanOffline" : "live.saveScan")}</button>
                  <button type="button" disabled={busy || !note.trim()} onClick={() => void saveNote(false)} className="mt-2 min-h-12 w-full rounded-2xl border border-white/20 text-sm font-bold text-zinc-200 disabled:opacity-40">{t("live.saveOnly")}</button>
                </> : null}
              </div>
            ) : null}
            <Link href={`/coaching/clients/${client.id}`} className="flex min-h-11 items-center justify-center text-sm text-zinc-300 underline">{t("session.editWorkouts")}</Link>
          </section>
        ) : null}

        {step === "log" && workout ? (
          <div className="mt-4">
            <ExpiredHint clientId={client?.id || ""} />
            <WorkoutLogger key={workout.id} noteRequired scan={atStudio} noCode={noCode} oneOff={oneOff} workout={workout} lastSets={lastSets} online={picked ? { left: onlineLeft(picked) } : undefined} onCancel={() => { setStep("workout"); void loadOpenDraftIds().then(setOpenDrafts); }} onSaved={async (sets, sessionId, spent, after) => {
              const failed = await keepWorkout(workout, after);
              if (after.scan && noCode && client) {
                // Saved already. If finishing fails, it stays on the list of this page to try again.
                const finished = await finishWithoutCode(client.id, client.full_name, t, (e) => checkinError(e, t));
                backToClients(finished.ok ? [finished.text, failed].filter(Boolean).join(" ") : "");
                if (!finished.ok) setError([t("nocode.savedNotFinished"), finished.text, failed].filter(Boolean).join(" "));
                void celebrateWorkout({ clientId: client.id, clientName: client.full_name, sets, sessionId, staff: true, t, lang });
                return;
              }
              if (after.scan && !failed) return router.push(SCAN_NOW);
              if (!spent && atStudio) {
                backToClients([t("live.savedLater", { name: client?.full_name || "" }), failed].filter(Boolean).join(" "));
              } else {
                setUsed(spent);
                setError(failed);
                if (spent) void supabase.rpc("online_session_clients").then(({ data }) => { if (data) setOnline(data as OnlineClient[]); });
                setStep("done");
                if (client) void programResult({ clientId: client.id, workout, t, lang }).then(setResult);
              }
              if (client) void celebrateWorkout({ clientId: client.id, clientName: client.full_name, sets, sessionId, staff: true, t, lang });
            }} />
          </div>
        ) : null}

        {step === "done" && client ? (
          <section className="mt-6 rounded-3xl border border-emerald-400/30 bg-emerald-400/[0.07] p-5 text-center">
            <p className="text-xl font-semibold text-emerald-200">{t("session.doneTitle", { name: client.full_name })}</p>
            {result ? <p role="status" className="mt-2 text-base font-semibold text-white">{result}</p> : null}
            {used ? <p className="mt-2 text-base font-semibold text-white">{t("online.deducted")}{(used.online_left ?? used.remaining) !== null ? ` ${t(used.online_left == null ? "online.nowLeft" : "online.nowLeftOnline", { count: used.online_left ?? used.remaining ?? 0 })}` : ""}</p> : (
              <p className="mt-2 text-sm text-zinc-300">{t("online.savedOnly")}</p>
            )}
            <button
              type="button"
              onClick={() => { setStep("client"); setClient(null); setWorkout(null); setSearch(""); }}
              className="mt-3 min-h-12 w-full rounded-2xl border border-white/15 text-sm font-semibold text-white"
            >
              {t("session.nextClient")}
            </button>
          </section>
        ) : null}
      </div>
    </main>
  );
}
