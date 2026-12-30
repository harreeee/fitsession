"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useState } from "react";
import ClientEmail from "@/components/ClientEmail";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { useI18n } from "@/lib/i18n";
import { KINDS, studioLink, type FeedbackKind } from "@/lib/studioCode";
import { supabase } from "@/lib/supabaseClient";

type Row = { id: string; client_id: string; kind: FeedbackKind; rating: number | null; message: string | null; status: "new" | "handled"; admin_note: string | null; created_at: string; clients: { full_name: string | null; phone: string | null } | null };
const TONE: Record<FeedbackKind, string> = { review: "text-yellow-200", compliment: "text-emerald-200", complaint: "text-rose-200", report: "text-sky-200" };

/** The code for the studio wall and what clients sent through it. Admin only. */
export default function StudioFeedback() {
  const { t, date, time } = useI18n();
  const [token, setToken] = useState<string | null>(null);
  const [image, setImage] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null);
  const [kind, setKind] = useState<FeedbackKind | "all">("all");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [codes, sent] = await Promise.all([
      supabase.from("studio_codes").select("token").eq("is_active", true).maybeSingle(),
      supabase.from("studio_feedback").select("id, client_id, kind, rating, message, status, admin_note, created_at, clients(full_name, phone)").order("created_at", { ascending: false }).limit(300),
    ]);
    setError(codes.error?.message || sent.error?.message || "");
    const active = (codes.data as { token: string } | null)?.token || null;
    setToken(active);
    setImage(active ? await QRCode.toDataURL(studioLink(active), { margin: 1, width: 480 }) : "");
    setRows((sent.data || []) as unknown as Row[]);
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function run(name: string, args: Record<string, unknown> = {}) {
    setBusy(true);
    const { error: failure } = await supabase.rpc(name, args);
    setBusy(false);
    if (failure) return setError(failure.message);
    void load();
  }

  if (!rows) return <PageSkeleton />;
  const shown = rows.filter((r) => kind === "all" || r.kind === kind);
  const open = shown.filter((r) => r.status === "new");
  const done = shown.filter((r) => r.status === "handled");
  const body = (r: Row) => (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <p className={`text-base font-semibold ${TONE[r.kind]}`}>{t(`voice.kind.${r.kind}`)}{r.rating ? <span aria-label={t("voice.stars", { count: r.rating })}> {"★".repeat(r.rating)}</span> : null}</p>
        <p className="shrink-0 text-sm text-zinc-400">{date(r.created_at)} {time(r.created_at)}</p>
      </div>
      <Link href={`/admin/clients/${r.client_id}`} className="mt-1 inline-block font-semibold text-white underline decoration-white/30">{r.clients?.full_name || "—"}<ClientEmail id={r.client_id} /></Link>
      {r.message ? <p className="mt-2 whitespace-pre-wrap break-words text-base leading-7 text-zinc-100">{r.message}</p> : null}
    </>
  );

  return (
    <div className="space-y-5">
      {error ? <p role="alert" className="text-sm text-rose-200">{error}</p> : null}
      <section className="rounded-3xl border border-white/10 bg-[#121212] p-4">
        <h2 className="text-lg font-semibold">{t("voice.wallTitle")}</h2>
        <p className="mt-1 text-sm leading-6 text-zinc-300">{t("voice.wallHint")}</p>
        {token ? (
          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-center">
            {/* eslint-disable-next-line @next/next/no-img-element -- drawn on this device */}
            {image ? <img src={image} alt={t("voice.wallTitle")} className="mx-auto w-48 rounded-2xl bg-white p-2 sm:mx-0" /> : null}
            <div className="flex-1 space-y-2">
              <Link href="/admin/studio-code" className="flex min-h-14 items-center justify-center rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t("voice.print")}</Link>
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("voice.renewAsk"))) void run("new_studio_code"); }} className="min-h-12 w-full rounded-2xl border border-white/20 px-4 text-sm font-semibold text-zinc-200">{t("voice.renew")}</button>
            </div>
          </div>
        ) : <button type="button" disabled={busy} onClick={() => void run("new_studio_code")} className="mt-4 min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">{t("voice.make")}</button>}
      </section>

      <section>
        <h2 className="text-lg font-semibold">{t("voice.inbox")}</h2>
        <p className="mt-1 text-sm text-zinc-300">{t("voice.adminOnly")}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {(["all", ...KINDS] as const).map((key) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${kind === key ? "border-white bg-white text-black" : "border-white/20 text-zinc-200"}`}>{t(key === "all" ? "voice.all" : `voice.kind.${key}`)}</button>)}
        </div>
        {open.length ? (
          <ul className="mt-3 space-y-3">
            {open.map((r) => (
              <li key={r.id} className="rounded-3xl border border-white/10 bg-[#121212] p-4">
                {body(r)}
                {r.clients?.phone ? <a href={`tel:${r.clients.phone}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("leads.call")} {r.clients.phone}</a> : null}
                <input aria-label={t("voice.note")} placeholder={t("voice.note")} maxLength={1000} value={notes[r.id] || ""} onChange={(e) => setNotes({ ...notes, [r.id]: e.target.value })} className="mt-3 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
                <button type="button" disabled={busy} onClick={() => void run("handle_studio_feedback", { p_id: r.id, p_handled: true, p_note: notes[r.id] || null })} className="mt-2 min-h-12 w-full rounded-2xl border border-yellow-400/70 text-base font-semibold text-yellow-200">{t("voice.handled")}</button>
              </li>
            ))}
          </ul>
        ) : <p className="mt-3 rounded-3xl border border-white/10 p-6 text-center text-sm text-zinc-300">{t("voice.none")}</p>}
        {done.length ? (
          <details className="mt-3">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-zinc-300">{t("voice.done", { count: done.length })}</summary>
            <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 px-4">
              {done.map((r) => <li key={r.id} className="py-4">{body(r)}{r.admin_note ? <p className="mt-2 text-sm text-emerald-200">{r.admin_note}</p> : null}<button type="button" disabled={busy} onClick={() => void run("handle_studio_feedback", { p_id: r.id, p_handled: false })} className="min-h-11 text-sm text-zinc-300 underline">{t("voice.reopen")}</button></li>)}
            </ul>
          </details>
        ) : null}
      </section>
    </div>
  );
}

/** On the admin home page: how many messages wait. Others get nothing back from the database. */
export function StudioFeedbackAlert() {
  const { t } = useI18n();
  const [count, setCount] = useState(0);
  useEffect(() => {
    let alive = true;
    void supabase.from("studio_feedback").select("id", { count: "exact", head: true }).eq("status", "new").then(({ count: waiting }) => { if (alive) setCount(waiting || 0); });
    return () => { alive = false; };
  }, []);
  if (!count) return null;
  return <Link href="/admin/surveys?tab=wall" className="mb-6 flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-yellow-400/50 bg-yellow-400/10 px-4 py-3 text-base font-bold text-yellow-100">{t("voice.alert", { count })} <span aria-hidden="true">→</span></Link>;
}
