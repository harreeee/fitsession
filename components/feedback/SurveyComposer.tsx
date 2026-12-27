"use client";

import ClientAvatar from "@/components/ClientAvatar";
import { withEmail } from "@/lib/clientCards";
import { useEffect, useState } from "react";
import { businessDate } from "@/lib/businessTime";
import { QUESTION_TYPES, questionsAreReady, splitLines, SURVEY_TEMPLATES, type Question, type QuestionType } from "@/lib/feedback";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type ClientRow = { id: string; full_name: string; email: string | null; profile_id: string | null; assigned_trainer_id: string | null; assigned_nutrition_coach_id: string | null };
/** Options stay as typed text while editing. */
type Draft = { type: QuestionType; text: string; text_en: string; required: boolean; options: string; options_en: string };

const field = "mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const card = "rounded-3xl border border-white/10 bg-[#121212] p-4";
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
const toDraft = (q: Question): Draft => ({ type: q.type, text: q.text, text_en: q.text_en || "", required: Boolean(q.required), options: (q.options || []).join("\n"), options_en: (q.options_en || []).join("\n") });
const toQuestion = (d: Draft): Question => ({
  type: d.type,
  text: d.text.trim(),
  ...(d.text_en.trim() ? { text_en: d.text_en.trim() } : {}),
  required: d.required,
  ...(d.type === "choice" ? { options: splitLines(d.options), ...(splitLines(d.options_en).length ? { options_en: splitLines(d.options_en) } : {}) } : {}),
});

/** Write a survey, choose who gets it, send it. */
export default function SurveyComposer({ staff, onCancel, onSent }: { staff: StaffEntry[]; onCancel: () => void; onSent: (count: number) => void }) {
  const { t, lang } = useI18n();
  // One key per form: pressing Send again after a lost connection cannot send twice.
  const [key] = useState(() => crypto.randomUUID());
  const [meta, setMeta] = useState({ title: SURVEY_TEMPLATES[0].title, title_en: SURVEY_TEMPLATES[0].title_en, message: "", message_en: "", closes_on: "", anonymous: false });
  const [template, setTemplate] = useState<string>("general");
  const [questions, setQuestions] = useState<Draft[]>(SURVEY_TEMPLATES[0].questions.map(toDraft));
  const [clients, setClients] = useState<ClientRow[]>([]);
  const [everyone, setEveryone] = useState(true);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void supabase.from("clients").select("id, full_name, email, profile_id, assigned_trainer_id, assigned_nutrition_coach_id").eq("status", "active").order("full_name").limit(2000).then(({ data, error: failure }) => {
      if (failure) setError(failure.message);
      setClients((data || []) as ClientRow[]);
    });
  }, []);

  const name = (id: string | null) => staff.find((s) => s.id === id)?.full_name || "";
  const reachable = clients.filter((c) => c.profile_id);
  const query = plain(search.trim());
  const shown = reachable.filter((c) => !query || plain(`${c.full_name} ${c.email || ""} ${name(c.assigned_trainer_id)} ${name(c.assigned_nutrition_coach_id)}`).includes(query));
  const count = everyone ? reachable.length : chosen.size;
  const patch = (index: number, change: Partial<Draft>) => setQuestions((all) => all.map((q, i) => (i === index ? { ...q, ...change } : q)));

  function applyTemplate(id: string) {
    const found = SURVEY_TEMPLATES.find((s) => s.id === id);
    if (!found) return;
    setTemplate(id);
    setMeta((m) => ({ ...m, title: found.title, title_en: found.title_en }));
    setQuestions(found.questions.map(toDraft));
  }

  async function send() {
    const ready = questions.map(toQuestion);
    if (!meta.title.trim()) return setError(t("fbAdmin.needTitle"));
    if (!questionsAreReady(ready)) return setError(t("fbAdmin.needQuestions"));
    if (!count) return setError(t("fbAdmin.needClients"));
    if (!window.confirm(t("fbAdmin.confirmSend", { title: meta.title.trim(), count }))) return;
    setBusy(true);
    setError("");
    const { data, error: failure } = await supabase.rpc("send_survey", { p_id: key, p_survey: { ...meta, questions: ready }, p_everyone: everyone, p_client_ids: everyone ? [] : [...chosen] });
    setBusy(false);
    if (failure) return setError(failure.message);
    onSent(Number((data as { sent: number }).sent));
  }

  return (
    <div className="space-y-4">
      <section className={card}>
        <h2 className="text-lg font-semibold">{t("fbAdmin.newSurvey")}</h2>
        <p className="mt-3 text-sm text-zinc-300">{t("fbAdmin.template")}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {SURVEY_TEMPLATES.map((s) => <button key={s.id} type="button" aria-pressed={template === s.id} onClick={() => applyTemplate(s.id)} className={`min-h-11 rounded-full px-4 text-sm font-semibold ${template === s.id ? "bg-white text-black" : "border border-white/20 text-zinc-200"}`}>{t(`fbAdmin.tpl.${s.id}` as MessageKey)}</button>)}
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="text-sm text-zinc-300">{t("fbAdmin.surveyTitle")}<input maxLength={120} value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} className={field} /></label>
          <label className="text-sm text-zinc-300">{t("fbAdmin.surveyTitleEn")}<input maxLength={120} value={meta.title_en} onChange={(e) => setMeta({ ...meta, title_en: e.target.value })} className={field} /></label>
          <label className="text-sm text-zinc-300">{t("fbAdmin.message")}<textarea rows={2} maxLength={500} value={meta.message} onChange={(e) => setMeta({ ...meta, message: e.target.value })} className={`${field} py-2`} /></label>
          <label className="text-sm text-zinc-300">{t("fbAdmin.messageEn")}<textarea rows={2} maxLength={500} value={meta.message_en} onChange={(e) => setMeta({ ...meta, message_en: e.target.value })} className={`${field} py-2`} /></label>
        </div>
      </section>

      <section className={card}>
        <h2 className="text-lg font-semibold">{t("fbAdmin.questions")}</h2>
        <ol className="mt-2 divide-y divide-white/10">
          {questions.map((q, index) => (
            <li key={index} className="py-4">
              <div className="flex items-center justify-between gap-3">
                <span className="font-semibold">{index + 1}.</span>
                <select aria-label={t("fbAdmin.questions")} value={q.type} onChange={(e) => patch(index, { type: e.target.value as QuestionType })} className={`${field} mt-0 max-w-52`}>
                  {QUESTION_TYPES.map((type) => <option key={type} value={type}>{t(`fbAdmin.type.${type}` as MessageKey)}</option>)}
                </select>
              </div>
              <label className="mt-2 block text-sm text-zinc-300">{t("fbAdmin.questionText")}<input maxLength={300} value={q.text} onChange={(e) => patch(index, { text: e.target.value })} className={field} /></label>
              <label className="mt-2 block text-sm text-zinc-300">{t("fbAdmin.questionTextEn")}<input maxLength={300} value={q.text_en} onChange={(e) => patch(index, { text_en: e.target.value })} className={field} /></label>
              {q.type === "choice" ? (
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm text-zinc-300">{t("fbAdmin.options")}<textarea rows={4} value={q.options} onChange={(e) => patch(index, { options: e.target.value })} className={`${field} py-2`} /></label>
                  <label className="text-sm text-zinc-300">{t("fbAdmin.optionsEn")}<textarea rows={4} value={q.options_en} onChange={(e) => patch(index, { options_en: e.target.value })} className={`${field} py-2`} /></label>
                </div>
              ) : null}
              <div className="mt-1 flex items-center justify-between gap-3">
                <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={q.required} onChange={(e) => patch(index, { required: e.target.checked })} className="h-5 w-5 accent-yellow-400" />{t("fbAdmin.requiredToggle")}</label>
                {questions.length > 1 ? <button type="button" onClick={() => setQuestions(questions.filter((_, i) => i !== index))} className="min-h-11 text-sm font-semibold text-rose-300">{t("workout.remove")}</button> : null}
              </div>
            </li>
          ))}
        </ol>
        {questions.length < 15 ? <button type="button" onClick={() => setQuestions([...questions, toDraft({ type: "stars", text: "" })])} className="min-h-11 text-sm font-semibold text-yellow-300">{t("fbAdmin.addQuestion")}</button> : null}
      </section>

      <section className={card}>
        <h2 className="text-lg font-semibold">{t("fbAdmin.recipients")}</h2>
        <div role="radiogroup" aria-label={t("fbAdmin.recipients")} className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.06] p-1">
          {[true, false].map((all) => <button key={String(all)} type="button" role="radio" aria-checked={everyone === all} onClick={() => setEveryone(all)} className={`min-h-12 rounded-xl px-2 text-sm font-bold ${everyone === all ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>{all ? t("fbAdmin.everyone", { count: reachable.length }) : t("fbAdmin.chosen")}</button>)}
        </div>
        {clients.length > reachable.length ? <p className="mt-2 text-sm text-zinc-300">{t("fbAdmin.noLogin", { count: clients.length - reachable.length })}</p> : null}
        {everyone ? null : (
          <>
            <input type="search" aria-label={t("fbAdmin.findClient")} placeholder={t("fbAdmin.findClient")} value={search} onChange={(e) => setSearch(e.target.value)} className={`${field} mt-3`} />
            <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
              <span>{t("fbAdmin.selected", { count: chosen.size })}</span>
              <span className="flex gap-4">
                <button type="button" onClick={() => setChosen(new Set([...chosen, ...shown.map((c) => c.id)]))} className="min-h-11 font-semibold text-yellow-300">{t("fbAdmin.selectShown")}</button>
                <button type="button" onClick={() => setChosen(new Set())} className="min-h-11 text-zinc-300">{t("fbAdmin.clear")}</button>
              </span>
            </div>
            <ul className="max-h-80 divide-y divide-white/10 overflow-y-auto rounded-2xl border border-white/10 px-3">
              {shown.map((c) => (
                <li key={c.id}>
                  <label className="flex min-h-12 cursor-pointer items-center gap-3 py-2">
                    <input type="checkbox" checked={chosen.has(c.id)} onChange={() => { const next = new Set(chosen); if (!next.delete(c.id)) next.add(c.id); setChosen(next); }} className="h-5 w-5 shrink-0 accent-yellow-400" />
                    <ClientAvatar id={c.id} name={c.full_name} />
                    <span className="min-w-0"><span className="block truncate">{withEmail(c.full_name, c.email)}</span><span className="block truncate text-sm text-zinc-400">{[name(c.assigned_trainer_id), name(c.assigned_nutrition_coach_id)].filter(Boolean).join(" · ")}</span></span>
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        <label className="mt-4 block text-sm text-zinc-300">{t("fbAdmin.closesOn")}<input type="date" lang={lang} min={businessDate()} value={meta.closes_on} onChange={(e) => setMeta({ ...meta, closes_on: e.target.value })} className={field} /></label>
        <label className="mt-3 flex min-h-12 items-start gap-3"><input type="checkbox" checked={meta.anonymous} onChange={(e) => setMeta({ ...meta, anonymous: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-yellow-400" /><span><span className="block font-semibold">{t("fbAdmin.anonymousToggle")}</span><span className="block text-sm text-zinc-300">{t("fbAdmin.anonymousHint")}</span></span></label>
      </section>

      {error ? <p role="alert" className="text-sm text-rose-200">{error}</p> : null}
      <div className="flex gap-2">
        <button type="button" disabled={busy} onClick={send} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 px-5 text-sm font-bold text-black disabled:opacity-40">{busy ? t("fb.sending") : t("fbAdmin.sendTo", { count })}</button>
        <button type="button" onClick={onCancel} className="min-h-12 rounded-2xl border border-white/20 px-5 text-sm">{t("common.cancel")}</button>
      </div>
    </div>
  );
}
