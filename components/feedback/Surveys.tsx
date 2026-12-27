"use client";

import ClientEmail from "@/components/ClientEmail";
import { useCallback, useEffect, useState } from "react";
import SurveyComposer from "@/components/feedback/SurveyComposer";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { isMissingFeedback, pick, questionOptions, summarizeAnswers, type Answer, type Question } from "@/lib/feedback";
import { useI18n } from "@/lib/i18n";
import type { StaffEntry } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";

type Sent = { id: string; title: string; title_en: string | null; anonymous: boolean; closes_on: string | null; is_open: boolean; created_at: string; sent: number; answered: number };
type Results = {
  questions: Question[];
  held_back: boolean;
  responses: { answers: Answer[]; client_id?: string; client_name?: string; day?: string; wants_contact?: boolean }[];
  waiting: string[];
};

/** Surveys management has sent, their answers, and the form for a new one. */
export default function Surveys({ staff }: { staff: StaffEntry[] }) {
  const { t, lang, date } = useI18n();
  const [rows, setRows] = useState<Sent[] | null>(null);
  const [writing, setWriting] = useState(false);
  const [openId, setOpenId] = useState("");
  const [message, setMessage] = useState("");
  const [missing, setMissing] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc("survey_list");
    if (error) {
      setMissing(isMissingFeedback(error));
      setMessage(isMissingFeedback(error) ? t("fbAdmin.migration") : error.message);
    }
    setRows((data || []) as Sent[]);
  }, [t]);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  async function close(id: string) {
    if (!window.confirm(t("fbAdmin.confirmClose"))) return;
    const { error } = await supabase.rpc("close_survey", { p_id: id });
    if (error) setMessage(error.message);
    void load();
  }

  if (!rows) return <PageSkeleton />;
  if (writing) return <SurveyComposer staff={staff} onCancel={() => setWriting(false)} onSent={(count) => { setWriting(false); setMessage(t("fbAdmin.sentDone", { count })); void load(); }} />;
  return (
    <div className="space-y-4">
      {message ? <p role="status" className="rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-4 text-sm text-yellow-100">{message}</p> : null}
      {missing ? null : <button type="button" onClick={() => { setMessage(""); setWriting(true); }} className="min-h-12 rounded-2xl bg-yellow-400 px-5 text-sm font-bold text-black">{t("fbAdmin.newSurvey")}</button>}
      {rows.length ? (
        <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-[#121212] px-4">
          {rows.map((s) => (
            <li key={s.id} className="py-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold">{pick(lang, s.title, s.title_en)}</h3>
                  <p className="mt-0.5 text-sm text-zinc-400">{[date(s.created_at), t(s.is_open ? "fbAdmin.open" : "fbAdmin.closed"), s.anonymous ? t("fbAdmin.anonymousBadge") : "", s.closes_on && s.is_open ? t("fb.until", { date: date(s.closes_on) }) : ""].filter(Boolean).join(" · ")}</p>
                  <p className="mt-1 text-sm font-semibold">{t("fbAdmin.answered", { answered: s.answered, sent: s.sent })}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end">
                  <button type="button" aria-expanded={openId === s.id} onClick={() => setOpenId(openId === s.id ? "" : s.id)} className="min-h-11 text-sm font-semibold text-yellow-300">{t(openId === s.id ? "lib.hideList" : "fbAdmin.results")}</button>
                  {s.is_open ? <button type="button" onClick={() => close(s.id)} className="min-h-11 text-sm text-zinc-300">{t("fbAdmin.close")}</button> : null}
                </div>
              </div>
              {openId === s.id ? <ResultView id={s.id} /> : null}
            </li>
          ))}
        </ul>
      ) : missing ? null : <p className="rounded-3xl border border-white/10 p-8 text-center text-sm text-zinc-300">{t("fbAdmin.noSurveys")}</p>}
    </div>
  );
}

function ResultView({ id }: { id: string }) {
  const { t, lang } = useI18n();
  const [data, setData] = useState<Results | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    void supabase.rpc("survey_results", { p_id: id }).then(({ data: result, error: failure }) => {
      if (failure) setError(failure.message);
      else setData(result as Results);
    });
  }, [id]);
  if (error) return <p role="alert" className="mt-3 text-sm text-rose-200">{error}</p>;
  if (!data) return <p className="mt-3 text-sm text-zinc-400">{t("common.loading")}</p>;
  if (data.held_back) return <p className="mt-3 text-sm text-zinc-300">{t("fbAdmin.heldBack")}</p>;
  return (
    <div className="mt-4 space-y-5 border-t border-white/10 pt-4">
      {data.responses.length === 0 ? <p className="text-sm text-zinc-300">{t("fbAdmin.noAnswers")}</p> : data.questions.map((q, index) => {
        const given = data.responses.map((r) => ({ value: r.answers[index], who: r.client_name, id: r.client_id })).filter((a) => a.value !== null && a.value !== "");
        const sum = summarizeAnswers(q, data.responses.map((r) => r.answers[index]));
        return (
          <section key={index}>
            <h4 className="font-semibold leading-6">{index + 1}. {pick(lang, q.text, q.text_en)}</h4>
            {sum.average !== null && q.type !== "choice" ? <p className="mt-1"><b className="text-2xl tabular-nums">{sum.average.toFixed(1)}</b> <span className="text-sm text-zinc-400">/ {q.type === "stars" ? 5 : 10} · {sum.count}</span></p> : null}
            {sum.options ? (
              <ul className="mt-2 space-y-2">
                {questionOptions(q, lang).map((option, n) => (
                  <li key={n} className="text-sm">
                    <div className="flex justify-between gap-3"><span>{option}</span><span className="tabular-nums">{sum.options![n]}</span></div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10"><div className="h-full rounded-full bg-yellow-400" style={{ width: `${sum.count ? (sum.options![n] / sum.count) * 100 : 0}%` }} /></div>
                  </li>
                ))}
              </ul>
            ) : null}
            {q.type === "text" ? <ul className="mt-2 space-y-2">{given.map((a, n) => <li key={n} className="rounded-2xl bg-white/[0.05] p-3 text-sm leading-6"><span className="whitespace-pre-wrap">{a.value}</span>{a.who ? <span className="mt-1 block text-zinc-400">{a.who}<ClientEmail id={a.id} /></span> : null}</li>)}</ul> : null}
            {given.length && given[0].who && q.type !== "text" ? (
              <details className="mt-1 text-sm text-zinc-300">
                <summary className="flex min-h-11 cursor-pointer items-center">{t("common.seeAll")}</summary>
                <ul className="space-y-1">{given.map((a, n) => <li key={n} className="flex justify-between gap-3"><span className="min-w-0">{a.who}<ClientEmail id={a.id} /></span><span className="text-right">{q.type === "choice" ? questionOptions(q, lang)[Number(a.value)] : a.value}</span></li>)}</ul>
              </details>
            ) : null}
          </section>
        );
      })}
      {data.waiting.length ? <details className="text-sm text-zinc-300"><summary className="flex min-h-11 cursor-pointer items-center">{t("fbAdmin.waiting", { count: data.waiting.length })}</summary><p className="leading-6">{data.waiting.join(", ")}</p></details> : null}
    </div>
  );
}
