"use client";

import ClientAvatar from "@/components/ClientAvatar";
import ClientEmail from "@/components/ClientEmail";
import { plainText, useClientEmails, useSessionsLeft } from "@/lib/clientCards";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { celebrateWorkout } from "@/lib/celebrateWorkout";
import ExpiredHint from "@/components/checkin/ExpiredHint";
import WorkoutLogger from "@/components/workouts/WorkoutLogger";
import TrainerNav from "@/components/TrainerNav";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";
import { fetchMyClients, type MyClient } from "@/lib/staffNames";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import { addDays, businessDate, torontoInstant } from "@/lib/businessTime";
import { assignWorkouts, loadTrainingOverview, newRequestId, programError, programResult } from "@/lib/programApi";
import { inTrainingOrder, type ClientProgram } from "@/lib/programs";
import { loadOpenDraftIds } from "@/lib/workoutDraft";
import { checkinError } from "@/lib/checkin";
import { onlineLeft, type OnlineClient, type OnlineResult } from "@/lib/onlineTeaching";
import {
  byProgram,
  inLanguage,
  isMissingWorkoutSchema,
  lastSetsByItem,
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
  const [requestId, setRequestId] = useState(newRequestId);
  const [templateId, setTemplateId] = useState("");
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
    setTemplateId("");
    setBusy(true);
    const [workoutRes, sessionRes, drafts, overview] = await Promise.all([loadClientWorkouts(picked.id), loadWorkoutSessions(picked.id, 20), loadOpenDraftIds(), loadTrainingOverview([picked.id])]);
    setProgram(overview.data[0]?.program || null);
    setOpenDrafts(drafts);
    setBusy(false);
    const failure = workoutRes.error || sessionRes.error;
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


  // A library workout for this online session only; the client's program stays as it is.
  async function startOnline() {
    if (!client || !templateId) return;
    setBusy(true);
    setError("");
    const { data: id, error: rpcError } = await supabase.rpc("start_online_workout", { p_client_id: client.id, p_template_id: templateId });
    const { data: rows } = rpcError ? { data: null } : await loadClientWorkouts(client.id);
    setBusy(false);
    const found = ((rows || []) as ClientWorkout[]).find((w) => w.id === id);
    if (!found) {
      const said = rpcError && !rpcError.hint ? programError(rpcError) : null;
      return setError(!rpcError ? t("common.unavailable") : said && "key" in said ? t(said.key) : checkinError(rpcError, t));
    }
    setWorkouts(((rows || []) as ClientWorkout[]).filter((w) => w.status === "active"));
    setWorkout(found);
    setStep("log");
  }

  async function assignAndStart() {
    if (!client || !templateId) return;
    setBusy(true);
    const { ids, error: rpcError } = await assignWorkouts({ requestId, clientId: client.id, items: [{ template_id: templateId, mode: "pt" }], confirmDuplicate: (titles) => window.confirm(t("prog.duplicate", { titles })) });
    if (rpcError || !ids) {
      setBusy(false);
      const said = rpcError ? programError(rpcError) : null;
      setError(said ? ("key" in said ? t(said.key) : said.text) : "");
      return;
    }
    setRequestId(newRequestId());
    const { data: rows } = await loadClientWorkouts(client.id);
    setBusy(false);
    const active = ((rows || []) as ClientWorkout[]).filter((w) => w.status === "active");
    setWorkouts(active);
    const created = active.find((w) => w.id === ids[0]);
    if (created) {
      setWorkout(created);
      setStep("log");
    }
  }

  const nextWorkout = program?.status === "active" ? workouts.find((w) => w.id === program.next_id) : undefined;
  // The rest of the program in its order, then single workouts.
  const otherWorkouts = workouts.filter((w) => w.id !== nextWorkout?.id).sort((a, b) => (a.program_position ?? 99) - (b.program_position ?? 99));

  const lastSets = useMemo(() => lastSetsByItem(sessions), [sessions]);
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
  const left = useSessionsLeft(clients.map((c) => c.id));
  const matches = query ? clients.filter((c) => plainText(`${c.full_name} ${emailOf(c.id)}`).includes(query)).slice(0, 30) : [];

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
            {row.relation === "substitute" ? <span className="block text-sky-300">{t("session.covering")}</span> : row.relation === "other" ? <span className="block text-zinc-300">{t("session.other")}</span> : null}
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
            {program && nextWorkout ? (
              <div className="rounded-3xl border border-yellow-400/60 bg-yellow-400/[0.06] p-4">
                <p className="text-sm text-zinc-200">{inLanguage(lang, program.title, program.title_en)} · {t("prog.cycle", { count: program.cycle })} · {t("prog.progress", { done: program.done, total: program.total })}</p>
                <p className="mt-1 text-xl font-semibold leading-7">{inLanguage(lang, nextWorkout.title, nextWorkout.title_en)}</p>
                <p className="mt-1 text-sm leading-6 text-zinc-300">{sortItems(nextWorkout.client_workout_items).map((i) => recordedName(i, lang)).join(" · ")}</p>
                <button type="button" onClick={() => { setWorkout(nextWorkout); setStep("log"); }} className="mt-3 min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t(openDrafts.has(nextWorkout.id) ? "prog.continueDraft" : "prog.startNext")}</button>
              </div>
            ) : program?.status === "paused" ? <p className="rounded-2xl border border-white/15 p-3 text-sm text-zinc-300">{t("prog.pausedHint")}</p> : null}
            {nextWorkout && otherWorkouts.length ? <h2 className="pt-2 font-semibold">{t("prog.other")}</h2> : null}
            {otherWorkouts.length ? (
              <ul className="space-y-2">
                {otherWorkouts.map((w) => (
                  <li key={w.id}>
                    <button type="button" onClick={() => { setWorkout(w); setStep("log"); }} className="w-full rounded-2xl border border-white/10 bg-[#111] p-4 text-left hover:border-yellow-400/50">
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
            {picked || client.relation === "assigned" ? (
              <div className="rounded-2xl border border-white/10 bg-[#111] p-4">
              <p className="text-sm text-zinc-300">{t(picked ? "online.pickTemplate" : workouts.length ? "session.otherTemplate" : "session.noWorkout")}</p>
              <select aria-label={t("workout.assignFrom")} value={templateId} onChange={(e) => setTemplateId(e.target.value)} className={`${input} mt-3`}>
                <option value="">{t("workout.assignFrom")}…</option>
                {byProgram(templates).map(([code, group]) => {
                  const options = inTrainingOrder(group).map((tpl) => <option key={tpl.id} value={tpl.id}>{inLanguage(lang, tpl.title, tpl.title_en)}</option>);
                  const info = programNames.find((p) => p.name === code);
                  return code ? <optgroup key={code} label={inLanguage(lang, info?.title, info?.title_en) || code}>{options}</optgroup> : options;
                })}
              </select>
              <button type="button" onClick={() => void (picked ? startOnline() : assignAndStart())} disabled={!templateId || busy} className="mt-3 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-40">
                {t(picked ? "online.start" : "session.assignAndStart")}
              </button>
            </div>
            ) : (
              <p className="rounded-2xl border border-sky-300/20 bg-sky-300/[0.06] p-4 text-sm text-sky-100">{t(!workouts.length ? "session.coveringNoWorkout" : client.relation === "other" ? "session.otherHint" : "session.coveringHint")}</p>
            )}
            <Link href={`/coaching/clients/${client.id}`} className="block text-center text-sm text-zinc-400 underline">{t(client.relation === "assigned" ? "session.editWorkouts" : "workout.openWorkouts")}</Link>
          </section>
        ) : null}

        {step === "log" && workout ? (
          <div className="mt-4">
            <ExpiredHint clientId={client?.id || ""} />
            <WorkoutLogger noteRequired workout={workout} lastSets={lastSets} online={picked ? { left: onlineLeft(picked) } : undefined} onCancel={() => { setStep("workout"); void loadOpenDraftIds().then(setOpenDrafts); }} onSaved={(sets, sessionId, spent) => { setUsed(spent); if (spent) void supabase.rpc("online_session_clients").then(({ data }) => { if (data) setOnline(data as OnlineClient[]); }); setStep("done"); if (client) void programResult({ clientId: client.id, workout, t, lang }).then(setResult); if (client) void celebrateWorkout({ clientId: client.id, clientName: client.full_name, sets, sessionId, staff: true, t, lang }); }} />
          </div>
        ) : null}

        {step === "done" && client ? (
          <section className="mt-6 rounded-3xl border border-emerald-400/30 bg-emerald-400/[0.07] p-5 text-center">
            <p className="text-xl font-semibold text-emerald-200">{t("session.doneTitle", { name: client.full_name })}</p>
            {result ? <p role="status" className="mt-2 text-base font-semibold text-white">{result}</p> : null}
            {used ? <p className="mt-2 text-base font-semibold text-white">{t("online.deducted")}{(used.online_left ?? used.remaining) !== null ? ` ${t(used.online_left == null ? "online.nowLeft" : "online.nowLeftOnline", { count: used.online_left ?? used.remaining ?? 0 })}` : ""}</p> : (
              <>
                <p className="mt-2 text-sm text-zinc-300">{t(picked ? "online.savedOnly" : "session.doneBody")}</p>
                {picked?.mode === "online" ? null : (
                  <Link href="/trainer/scan?tab=scan" className="mt-5 flex min-h-14 items-center justify-center rounded-2xl bg-yellow-400 text-base font-black text-black">
                    {t("session.scanNow")}
                  </Link>
                )}
              </>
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
