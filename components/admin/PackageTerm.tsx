"use client";

import { useState } from "react";
import { addDays, businessDate } from "@/lib/businessTime";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { termText } from "@/lib/packageStatus";
import { supabase } from "@/lib/supabaseClient";

export type Term = "date" | "none" | "later";
const input = "min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base font-normal text-white outline-none focus:border-yellow-400 [color-scheme:dark]";

/** Expiry date, no time limit, or set it later. */
export function TermPicker({ term, date, onChange, min }: { term: Term; date: string; onChange: (term: Term, date: string) => void; min?: string }) {
  const { t } = useI18n();
  return (
    <fieldset>
      <legend className="mb-2 text-base font-semibold text-white">{t("term.title")}</legend>
      <div className="grid grid-cols-3 gap-2">
        {(["date", "none", "later"] as const).map((key) => (
          <button key={key} type="button" aria-pressed={term === key} onClick={() => onChange(key, key === "date" ? date : "")} className={`min-h-12 rounded-xl px-1 text-sm font-bold leading-tight ${term === key ? "bg-yellow-400 text-black" : "border border-white/25 text-zinc-100"}`}>{t(`term.${key}` as MessageKey)}</button>
        ))}
      </div>
      {term === "date" ? <input type="date" required min={min || undefined} aria-label={t("term.date")} value={date} onChange={(e) => onChange("date", e.target.value)} className={`mt-2 ${input}`} /> : <p className="mt-2 text-sm leading-6 text-zinc-300">{t(term === "none" ? "term.noneHint" : "term.laterHint")}</p>}
    </fieldset>
  );
}

export type TermPackage = { id: string; expires_at: string | null; no_expiry?: boolean | null; starts_at?: string | null };
/** Changes the term of an existing package, with a reason. Sessions, payments and history stay as they are. */
export function TermEditor({ pkg, onSaved, onCancel }: { pkg: TermPackage; onSaved: () => void; onCancel: () => void }) {
  const { t } = useI18n();
  const today = businessDate();
  const [term, setTerm] = useState<Term>(pkg.expires_at ? "date" : pkg.no_expiry ? "none" : "date");
  const [date, setDate] = useState(pkg.expires_at?.slice(0, 10) || "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  // Extending an expired package counts from today, otherwise from its current end.
  const from = pkg.expires_at && pkg.expires_at.slice(0, 10) > today ? pkg.expires_at.slice(0, 10) : today;

  async function save() {
    if (term === "date" && !date) return setMessage(t("term.pickDate"));
    if (reason.trim().length < 3) return setMessage(t("term.needReason"));
    setBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("set_package_term", { p_package_id: pkg.id, p_expected: pkg.expires_at?.slice(0, 10) || null, p_expires_at: term === "date" ? date : null, p_no_expiry: term === "none", p_reason: reason.trim() });
    setBusy(false);
    if (error) return setMessage(/TERM_CHANGED/.test(error.message) ? t("term.changed") : /TERM_BEFORE_START/.test(error.message) ? t("term.beforeStart") : /REASON_REQUIRED/.test(error.message) ? t("term.needReason") : error.message);
    onSaved();
  }
  return (
    <div className="mt-3 space-y-3 rounded-2xl border border-yellow-400/40 bg-black/50 p-4">
      <TermPicker term={term} date={date} min={pkg.starts_at?.slice(0, 10)} onChange={(next, value) => { setTerm(next); setDate(value); }} />
      {term === "date" ? <div className="flex flex-wrap gap-2">{[7, 30, 60, 90].map((days) => <button key={days} type="button" onClick={() => setDate(addDays(from, days))} className="min-h-11 rounded-full border border-white/25 px-4 text-sm font-bold">{t("term.plus", { count: days })}</button>)}</div> : null}
      <label className="block text-sm text-zinc-300">{t("term.reason")}<input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={t("term.reasonHint")} className={`mt-1 ${input}`} /></label>
      {message ? <p role="alert" className="text-base text-rose-200">{message}</p> : null}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={() => void save()} className="min-h-12 flex-1 rounded-xl bg-yellow-400 text-base font-bold text-black disabled:opacity-50">{busy ? "…" : t("term.save")}</button>
        <button type="button" disabled={busy} onClick={onCancel} className="min-h-12 rounded-xl border border-white/25 px-4 text-base font-bold">{t("common.cancel")}</button>
      </div>
    </div>
  );
}

/** The term on the client's page; admins change it there. */
export function PackageTermCard({ pkg, isAdmin, onSaved }: { pkg: TermPackage; isAdmin: boolean; onSaved: () => void }) {
  const i18n = useI18n();
  const [editing, setEditing] = useState(false);
  const info = termText(pkg, i18n);
  return (
    <section className="mb-4 rounded-2xl border border-white/15 bg-[#121212] p-4 text-white">
      <div className="flex items-center justify-between gap-3">
        <div><h2 className="text-sm font-semibold text-zinc-300">{i18n.t("term.title")}</h2><p className={`text-lg font-bold ${info.tone}`}>{info.text}</p></div>
        {isAdmin && !editing ? <button type="button" onClick={() => setEditing(true)} className="min-h-12 shrink-0 rounded-xl border border-white/25 px-4 text-base font-bold">{i18n.t("term.change")}</button> : null}
      </div>
      {editing ? <TermEditor pkg={pkg} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); onSaved(); }} /> : null}
    </section>
  );
}
