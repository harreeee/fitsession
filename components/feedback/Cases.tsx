"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { reasonKey } from "@/lib/feedback";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Case = {
  id: string;
  client_id: string | null;
  trainer_id: string | null;
  is_anonymous: boolean;
  reasons: string[];
  detail?: string | null;
  status: "new" | "assigned" | "in_progress" | "resolved";
  assigned_to: string | null;
  resolution_note: string | null;
  created_at: string;
  clients: { full_name: string | null; phone: string | null } | null;
};
const field = "min-h-11 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** Low ratings, pain and contact requests, from new to handled. */
export default function Cases({ staff, onCount }: { staff: StaffEntry[]; onCount: (open: number) => void }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Case[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const { data, error: failure } = await supabase.from("survey_red_flags").select("*, clients(full_name, phone)").order("created_at", { ascending: false }).limit(300);
    if (failure) setError(failure.message);
    const list = (data || []) as unknown as Case[];
    setRows(list);
    onCount(list.filter((c) => c.status !== "resolved").length);
  }, [onCount]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function run(id: string, name: string, args: Record<string, string>) {
    setBusy(id);
    setError("");
    const { error: failure } = await supabase.rpc(name, { p_flag_id: id, ...args });
    setBusy("");
    if (failure) return setError(failure.message);
    void load();
  }

  if (!rows) return <PageSkeleton />;
  const name = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "—";
  const open = rows.filter((c) => c.status !== "resolved");
  const done = rows.filter((c) => c.status === "resolved");
  const head = (c: Case) => (
    <>
      <div className="flex items-baseline justify-between gap-3">
        {c.client_id ? <Link href={`/admin/clients/${c.client_id}`} className="text-base font-semibold hover:text-yellow-300">{c.clients?.full_name || "—"}<ClientEmail id={c.client_id} /></Link> : <p className="text-base font-semibold">{t("fbAdmin.anonymousClient")}</p>}
        <span className={`shrink-0 text-sm font-semibold ${c.status === "new" ? "text-rose-300" : c.status === "resolved" ? "text-emerald-300" : "text-amber-200"}`}>{t(`fbAdmin.case.${c.status}` as MessageKey)}</span>
      </div>
      <p className="mt-0.5 text-sm text-zinc-400">{date(c.created_at)} · {t("fbAdmin.coach")} {name(c.trainer_id)}</p>
      <ul className="mt-2 list-disc space-y-0.5 pl-5 text-sm">{c.reasons.map((r) => { const key = reasonKey(r); return <li key={r}>{key ? t(key) : r}</li>; })}</ul>
      {c.detail ? <p className="mt-2 whitespace-pre-wrap leading-6">{c.detail}</p> : null}
    </>
  );

  return (
    <div className="space-y-4">
      {error ? <p role="alert" className="text-sm text-rose-200">{error}</p> : null}
      {open.length ? (
        <ul className="space-y-3">
          {open.map((c) => (
            <li key={c.id} className="rounded-3xl border border-white/10 bg-[#121212] p-4">
              {head(c)}
              {c.clients?.phone ? <a href={`tel:${c.clients.phone}`} className="mt-1 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("leads.call")} {c.clients.phone}</a> : null}
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <label className="text-sm text-zinc-300">{t("fbAdmin.assignee")}
                  <select value={c.assigned_to || ""} disabled={busy === c.id} onChange={(e) => e.target.value && run(c.id, "assign_survey_red_flag", { p_assignee: e.target.value })} className={`${field} mt-1`}>
                    <option value="">—</option>
                    {staff.filter((s) => !["deactivated", "client"].includes(s.role)).map((s) => <option key={s.id} value={s.id}>{s.full_name}</option>)}
                  </select>
                </label>
                {c.status !== "in_progress" ? <button type="button" disabled={busy === c.id} onClick={() => run(c.id, "start_survey_red_flag", {})} className="min-h-11 self-end rounded-xl border border-white/20 text-sm font-semibold">{t("fbAdmin.start")}</button> : null}
              </div>
              <label className="mt-3 block text-sm text-zinc-300">{t("fbAdmin.note")}<textarea rows={2} value={notes[c.id] || ""} onChange={(e) => setNotes({ ...notes, [c.id]: e.target.value })} className={`${field} mt-1 py-2`} /></label>
              <button type="button" disabled={busy === c.id || !notes[c.id]?.trim()} onClick={() => run(c.id, "resolve_survey_red_flag", { p_note: notes[c.id] })} className="mt-2 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-40">{t("fbAdmin.resolve")}</button>
            </li>
          ))}
        </ul>
      ) : <p className="rounded-3xl border border-white/10 p-8 text-center text-sm text-zinc-300">{t("fbAdmin.noCases")}</p>}
      {done.length ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-zinc-300">{t("fbAdmin.showResolved", { count: done.length })}</summary>
          <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 px-4">
            {done.map((c) => <li key={c.id} className="py-4">{head(c)}<p className="mt-2 text-sm text-emerald-200">{c.resolution_note}</p></li>)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}
