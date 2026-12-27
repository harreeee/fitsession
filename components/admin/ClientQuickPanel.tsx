"use client";

import { useEffect, useState } from "react";
import ClientStatusLog from "@/components/admin/ClientStatusLog";
import { businessDate } from "@/lib/businessTime";
import { HOLD_COLUMNS, daysBetween, holdErrorKey, type PackageHold } from "@/lib/clientStatus";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

type Person = { id: string; full_name: string | null; role?: string | null };
type Client = { id: string; full_name: string; email: string | null; phone: string | null; status: string | null; assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null };
type Update = (values: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
const input = "mt-1 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400 disabled:opacity-60";
const ghost = "min-h-12 rounded-xl border border-white/25 px-5 text-sm font-bold text-white disabled:opacity-50";
const primary = "min-h-12 rounded-xl bg-yellow-400 px-5 text-sm font-bold text-black disabled:opacity-40";

/** The everyday changes to a client in one place: coaches, contact, package hold, pause. */
export default function ClientQuickPanel({ client, trainers, coaches, expiresAt, canEdit, isAdmin, update, onChanged }: { client: Client; trainers: Person[]; coaches: Person[]; expiresAt: string | null; canEdit: boolean; isAdmin: boolean; update: Update; onChanged: () => Promise<void> | void }) {
  const { t, date } = useI18n();
  const today = businessDate();
  const [form, setForm] = useState({ pt: client.assigned_trainer_id || "", nc: client.assigned_nutrition_coach_id || "", email: client.email || "", phone: client.phone || "" });
  const [hold, setHold] = useState<PackageHold | null>(null);
  const [open, setOpen] = useState<"" | "pause" | "resume" | "hold" | "endHold" | "log">("");
  const [details, setDetails] = useState({ reason: "", from: today, until: "", end: today, withHold: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; bad?: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  const paused = client.status === "inactive";
  const day = (value: string) => date(value, { day: "numeric", month: "short", year: "numeric" });

  useEffect(() => {
    let alive = true;
    void supabase.from("package_holds").select(HOLD_COLUMNS).eq("client_id", client.id).is("ended_on", null).maybeSingle().then(({ data }) => { if (alive) setHold((data as PackageHold | null) || null); });
    return () => { alive = false; };
  }, [client.id, tick]);

  const values: Record<string, unknown> = {
    ...(form.pt !== (client.assigned_trainer_id || "") ? { assigned_trainer_id: form.pt || null } : {}),
    ...(form.nc !== (client.assigned_nutrition_coach_id || "") ? { assigned_nutrition_coach_id: form.nc || null } : {}),
    ...(form.email.trim() !== (client.email || "") ? { email: form.email.trim() || null } : {}),
    ...(form.phone.trim() !== (client.phone || "") ? { phone: form.phone.trim() || null } : {}),
  };
  const changed = Object.keys(values).length > 0;

  function show(next: typeof open) {
    setMessage(null);
    setDetails({ reason: "", from: today, until: "", end: today, withHold: Boolean(next === "resume" ? hold : false) });
    setOpen(open === next ? "" : next);
  }
  const fail = (text: string) => {
    const key = holdErrorKey(text);
    setMessage({ text: key ? t(key, { count: text.match(/HOLD_BOOKED:(\d+)/)?.[1] || "" }) : text, bad: true });
  };
  async function run(work: () => Promise<string>) {
    setBusy(true);
    setMessage(null);
    try {
      const text = await work();
      setOpen("");
      setTick((n) => n + 1);
      await onChanged();
      setMessage({ text });
    } catch (error) {
      setTick((n) => n + 1);
      fail(error instanceof Error ? error.message : String((error as { message?: string })?.message || error));
    }
    setBusy(false);
  }
  async function call(name: string, args: Record<string, unknown>) {
    const { data, error } = await supabase.rpc(name, args);
    if (error) throw error;
    return data;
  }
  const holdEnded = (data: unknown) => {
    const result = data as { days: number; new_expiry: string | null };
    return result.new_expiry ? t("hold.ended", { count: result.days, date: day(result.new_expiry) }) : t("hold.days", { count: result.days });
  };

  const save = () => run(async () => {
    if (values.email && !/^[^\s@,()]+@[^\s@,()]+\.[^\s@,()]+$/.test(String(values.email))) throw new Error(t("contact.badEmail"));
    const { error } = await update(values);
    if (error) throw new Error(error.message);
    return t("common.saved");
  });
  const pause = () => run(async () => {
    if (details.withHold && !hold) await call("start_package_hold", { p_client_id: client.id, p_starts_on: today, p_until: null, p_reason: details.reason });
    await call("set_client_status", { p_client_id: client.id, p_status: "inactive", p_reason: details.reason });
    return t("status.nowPaused");
  });
  const resume = () => run(async () => {
    await call("set_client_status", { p_client_id: client.id, p_status: "active", p_reason: details.reason });
    return details.withHold && hold ? `${t("status.nowActive")} ${holdEnded(await call("end_package_hold", { p_client_id: client.id, p_ends_on: today }))}` : t("status.nowActive");
  });
  const startHold = () => run(async () => {
    await call("start_package_hold", { p_client_id: client.id, p_starts_on: details.from, p_until: details.until || null, p_reason: details.reason });
    return t("hold.started");
  });
  const endHold = () => run(async () => holdEnded(await call("end_package_hold", { p_client_id: client.id, p_ends_on: details.end })));

  const people = (list: Person[], id: string) => (id && !list.some((p) => p.id === id) ? [...list, { id, full_name: t("status.formerStaff") }] : list);
  const reason = (
    <label className="block text-sm text-zinc-200">{t("status.reason")}
      <input maxLength={500} value={details.reason} onChange={(e) => setDetails({ ...details, reason: e.target.value })} className={input} />
    </label>
  );
  const check = (label: string) => (
    <label className="flex min-h-12 items-center gap-3 text-base text-white">
      <input type="checkbox" checked={details.withHold} onChange={(e) => setDetails({ ...details, withHold: e.target.checked })} className="h-5 w-5 shrink-0 accent-yellow-400" />{label}
    </label>
  );
  const cancel = <button type="button" disabled={busy} onClick={() => setOpen("")} className={ghost}>{t("common.cancel")}</button>;

  return (
    <section aria-label={t("status.panel")} className="mb-6 rounded-3xl border border-white/20 bg-[#121212] p-4 md:p-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-sm font-semibold text-zinc-200">PT
          <select value={form.pt} disabled={!canEdit || busy} onChange={(e) => setForm({ ...form, pt: e.target.value })} className={input}>
            <option value="">{t("dir.none.pt")}</option>
            {people(trainers, form.pt).map((p) => <option key={p.id} value={p.id}>{p.full_name}{p.role === "nutrition_coach" ? " · Nutrition Coach" : ""}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-zinc-200">Nutrition Coach
          <select value={form.nc} disabled={!canEdit || busy} onChange={(e) => setForm({ ...form, nc: e.target.value })} className={input}>
            <option value="">{t("dir.none.nc")}</option>
            {people(coaches, form.nc).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
          </select>
        </label>
        <label className="text-sm font-semibold text-zinc-200">{t("client.email")}
          <input type="email" inputMode="email" autoCapitalize="none" value={form.email} disabled={!canEdit || busy} onChange={(e) => setForm({ ...form, email: e.target.value })} className={input} />
        </label>
        <label className="text-sm font-semibold text-zinc-200">{t("client.phone")}
          <input type="tel" value={form.phone} disabled={!canEdit || busy} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={input} />
        </label>
      </div>
      {changed ? <button type="button" disabled={busy} onClick={save} className={`${primary} mt-3 w-full sm:w-auto`}>{busy ? t("common.saving") : t("common.save")}</button> : null}

      {hold ? (
        <p className="mt-4 rounded-xl border border-sky-300/40 bg-sky-300/10 p-3 text-base text-sky-50">
          <b>{t("hold.on", { date: day(hold.starts_on), count: daysBetween(hold.starts_on, today) })}</b>
          {hold.planned_until ? <span className={`block text-sm ${hold.planned_until <= today ? "font-semibold text-amber-200" : ""}`}>{t(hold.planned_until <= today ? "hold.plannedPassed" : "hold.planned", { date: day(hold.planned_until) })}</span> : null}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap gap-2">
        {isAdmin ? <button type="button" aria-expanded={open === "hold" || open === "endHold"} onClick={() => show(hold ? "endHold" : "hold")} className={ghost}>{t(hold ? "hold.endAction" : "hold.action")}</button> : null}
        {canEdit ? <button type="button" aria-expanded={open === "pause" || open === "resume"} onClick={() => show(paused ? "resume" : "pause")} className={paused ? primary : ghost}>{t(paused ? "status.resume" : "status.pause")}</button> : null}
        <button type="button" aria-expanded={open === "log"} onClick={() => show("log")} className="min-h-12 px-2 text-sm font-bold text-yellow-300">{t("status.log")}</button>
      </div>

      {open === "pause" ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/15 p-4">
          <p className="text-base text-zinc-100">{t("status.pauseHint", { name: client.full_name })}</p>
          {isAdmin && !hold ? check(t("status.pauseWithHold")) : null}
          {reason}
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={pause} className="min-h-12 rounded-xl bg-rose-500 px-5 text-sm font-bold text-white disabled:opacity-40">{t("status.pause")}</button>{cancel}</div>
        </div>
      ) : null}
      {open === "resume" ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/15 p-4">
          <p className="text-base text-zinc-100">{t("status.resumeHint", { name: client.full_name })}</p>
          {isAdmin && hold ? check(t("status.resumeEndHold", { count: daysBetween(hold.starts_on, today) })) : null}
          {reason}
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={resume} className={primary}>{t("status.resume")}</button>{cancel}</div>
        </div>
      ) : null}
      {open === "hold" ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/15 p-4">
          <p className="text-base leading-7 text-zinc-100">{t("hold.hint")}{expiresAt ? ` ${t("hold.currentExpiry", { date: day(expiresAt) })}` : ""}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-zinc-200">{t("hold.from")}<input type="date" max={today} value={details.from} onChange={(e) => setDetails({ ...details, from: e.target.value })} className={input} /></label>
            <label className="text-sm text-zinc-200">{t("hold.until")}<input type="date" min={details.from} value={details.until} onChange={(e) => setDetails({ ...details, until: e.target.value })} className={input} /></label>
          </div>
          {reason}
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !details.from} onClick={startHold} className={primary}>{t("hold.action")}</button>{cancel}</div>
        </div>
      ) : null}
      {open === "endHold" && hold ? (
        <div className="mt-3 space-y-3 rounded-2xl border border-white/15 p-4">
          <label className="block text-sm text-zinc-200 sm:max-w-xs">{t("hold.backOn")}<input type="date" min={hold.starts_on} max={today} value={details.end} onChange={(e) => setDetails({ ...details, end: e.target.value })} className={input} /></label>
          {details.end ? <p className="text-base text-zinc-100">{expiresAt ? t("hold.preview", { count: daysBetween(hold.starts_on, details.end), from: day(expiresAt), to: day(new Date(Date.parse(expiresAt.slice(0, 10)) + daysBetween(hold.starts_on, details.end) * 86400000).toISOString().slice(0, 10)) }) : t("hold.days", { count: daysBetween(hold.starts_on, details.end) })}</p> : null}
          <div className="flex flex-wrap gap-2"><button type="button" disabled={busy || !details.end} onClick={endHold} className={primary}>{t("hold.endAction")}</button>{cancel}</div>
        </div>
      ) : null}
      {open === "log" ? <div className="mt-3 rounded-2xl border border-white/15 p-4"><ClientStatusLog clientId={client.id} status={client.status} refresh={tick} /></div> : null}
      {message ? <p role={message.bad ? "alert" : "status"} className={`mt-3 text-base ${message.bad ? "text-rose-200" : "text-emerald-200"}`}>{message.text}</p> : null}
    </section>
  );
}
