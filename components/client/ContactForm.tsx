"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

const input = "mt-1 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** The client's own contact email and phone. Signing in keeps using the sign-in email. */
export default function ContactForm({ email, phone, onSaved }: { email: string | null; phone: string | null; onSaved: (email: string, phone: string | null) => void }) {
  const { t } = useI18n();
  const [edit, setEdit] = useState(false);
  const [values, setValues] = useState({ email: email || "", phone: phone || "" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save() {
    setBusy(true);
    setMessage("");
    const { error } = await supabase.rpc("set_own_contact", { p_email: values.email, p_phone: values.phone });
    setBusy(false);
    if (error) return setMessage(/EMAIL_INVALID/.test(error.message) ? t("contact.badEmail") : /PHONE_INVALID/.test(error.message) ? t("contact.badPhone") : /EMAIL_TAKEN/.test(error.message) ? t("contact.taken") : t("contact.failed"));
    onSaved(values.email.trim().toLowerCase(), values.phone.trim() || null);
    setEdit(false);
    setMessage(t("common.saved"));
  }

  if (!edit) {
    return (
      <div className="py-2">
        {([["client.email", email], ["client.phone", phone]] as const).map(([label, value]) => (
          <p key={label} className="flex min-h-12 items-center justify-between gap-4 text-base">
            <span className="text-zinc-300">{t(label)}</span><span className="min-w-0 truncate text-right text-white">{value || "-"}</span>
          </p>
        ))}
        <button type="button" onClick={() => { setValues({ email: email || "", phone: phone || "" }); setMessage(""); setEdit(true); }} className="min-h-12 w-full rounded-2xl border border-white/20 text-base font-semibold text-white">{t("contact.edit")}</button>
        {message ? <p role="status" className="mt-2 text-sm text-emerald-200">{message}</p> : null}
      </div>
    );
  }
  return (
    <form className="space-y-3 py-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label className="block text-sm text-zinc-200">{t("client.email")}<input type="email" required inputMode="email" autoComplete="email" autoCapitalize="none" value={values.email} onChange={(e) => setValues({ ...values, email: e.target.value })} className={input} /></label>
      <label className="block text-sm text-zinc-200">{t("client.phone")}<input type="tel" autoComplete="tel" value={values.phone} onChange={(e) => setValues({ ...values, phone: e.target.value })} className={input} /></label>
      <p className="text-sm leading-6 text-zinc-300">{t("contact.loginNote")}</p>
      {message ? <p role="alert" className="text-sm text-rose-200">{message}</p> : null}
      <div className="grid grid-cols-2 gap-2">
        <button type="submit" disabled={busy} className="min-h-12 rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-50">{busy ? t("common.saving") : t("common.save")}</button>
        <button type="button" disabled={busy} onClick={() => setEdit(false)} className="min-h-12 rounded-2xl border border-white/20 text-base text-white">{t("common.cancel")}</button>
      </div>
    </form>
  );
}
