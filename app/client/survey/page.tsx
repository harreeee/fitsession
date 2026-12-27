"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Stars from "@/components/feedback/Stars";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { getCurrentUserRole } from "@/lib/checkUserRole";
import { pick, questionOptions, tagKey, tagsFor, type Answer, type FeedbackSession, type MyFeedback, type OpenSurvey } from "@/lib/feedback";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";

const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";
const area = "mt-1 w-full rounded-2xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none focus:border-yellow-400";
const main = "min-h-14 w-full rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-40";

export default function ClientFeedbackPage() {
  return <Suspense fallback={<PageSkeleton />}><Feedback /></Suspense>;
}

/** Tells the server to email management about a new case. The feedback is already saved. */
async function notifyManagement() {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) void fetch("/api/client/survey-alerts", { method: "POST", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
}

function Feedback() {
  const router = useRouter();
  const params = useSearchParams();
  const { t, lang, date, time } = useI18n();
  const [data, setData] = useState<MyFeedback | null>(null);
  const [failed, setFailed] = useState(false);
  const [thanks, setThanks] = useState<"" | "fb.thanks" | "fb.thanksSurvey">("");
  const sessionId = params.get("session");
  const surveyId = params.get("survey");

  const load = useCallback(async () => {
    const { data: result, error } = await supabase.rpc("my_feedback");
    setFailed(Boolean(error));
    if (!error) setData(result as MyFeedback);
  }, []);
  useEffect(() => {
    void getCurrentUserRole().then(({ user, role }) => {
      if (!user) return router.push("/client/login");
      if (role !== "client") return router.push("/");
      return load();
    });
  }, [load, router]);

  function open(query: string) {
    setThanks("");
    router.push(`/client/survey${query}`);
  }
  async function sent(hasCase: boolean, message: "fb.thanks" | "fb.thanksSurvey") {
    if (hasCase) void notifyManagement();
    await load();
    setThanks(message);
    router.replace("/client/survey");
    window.scrollTo({ top: 0 });
  }

  if (failed) return <div><PageTitle title={t("fb.title")} /><p className={`${card} text-sm text-zinc-300`}>{t("fb.unavailable")}</p></div>;
  if (!data) return <PageSkeleton />;
  const session = data.sessions.find((s) => s.id === sessionId);
  const survey = data.surveys.find((s) => s.id === surveyId);
  const back = <button type="button" onClick={() => open("")} className="mb-3 min-h-11 text-sm font-semibold text-yellow-300">← {t("fb.title")}</button>;
  if (session) return <div>{back}<SessionForm key={session.id} session={session} rating={Number(params.get("rating")) || session.rating} onSent={(hasCase) => sent(hasCase, "fb.thanks")} /></div>;
  if (survey) return <div>{back}<SurveyForm key={survey.id} survey={survey} onSent={(hasCase) => sent(hasCase, "fb.thanksSurvey")} /></div>;

  return (
    <div>
      <PageTitle title={t("fb.title")} subtitle={t("fb.subtitle")} />
      {thanks ? <p role="status" className="mb-4 rounded-2xl border border-emerald-400/30 bg-emerald-400/10 p-4 text-sm text-emerald-100">{t(thanks)}</p> : null}
      {data.surveys.length ? (
        <section className="mb-6">
          <h2 className="mb-2 text-lg font-semibold">{t("fb.surveys")}</h2>
          <ul className="space-y-3">
            {data.surveys.map((s) => (
              <li key={s.id} className="rounded-3xl border border-yellow-400/40 bg-yellow-400/[0.08] p-4">
                <p className="font-semibold">{pick(lang, s.title, s.title_en)}</p>
                {s.closes_on ? <p className="mt-0.5 text-sm text-zinc-300">{t("fb.until", { date: date(s.closes_on) })}</p> : null}
                <button type="button" onClick={() => open(`?survey=${s.id}`)} className="mt-3 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black">{t("fb.answer")}</button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <h2 className="mb-2 text-lg font-semibold">{t("fb.sessions")}</h2>
      {data.sessions.length ? (
        <ul className="divide-y divide-white/10 rounded-3xl border border-white/10 bg-fxa-surface px-4">
          {data.sessions.map((s) => (
            <li key={s.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-semibold">{date(s.at)}, {time(s.at)}</p>
                <p className="truncate text-sm text-zinc-400">{[s.coach, s.topic].filter(Boolean).join(" · ")}</p>
                {s.rating !== null ? <p className="text-sm text-yellow-300">{t("fb.sent")} · {s.rating}/5</p> : null}
              </div>
              <button type="button" onClick={() => open(`?session=${s.id}`)} className="min-h-11 shrink-0 rounded-2xl border border-white/20 px-3 text-sm font-semibold">{t(s.rating === null ? "fb.rate" : "fb.change")}</button>
            </li>
          ))}
        </ul>
      ) : <p className={`${card} text-sm text-zinc-300`}>{t("fb.noSessions")}</p>}
    </div>
  );
}

function SessionForm({ session, rating: first, onSent }: { session: FeedbackSession; rating: number | null; onSent: (hasCase: boolean) => Promise<void> }) {
  const { t, date } = useI18n();
  const [rating, setRating] = useState<number | null>(first && first >= 1 && first <= 5 ? first : null);
  const [tags, setTags] = useState<string[]>(session.tags);
  const [comment, setComment] = useState(session.comment || "");
  const [contact, setContact] = useState(session.wants_contact);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function send() {
    if (!rating) return;
    setBusy(true);
    setError("");
    const { data, error: sendError } = await supabase.rpc("submit_session_feedback", {
      p_session_id: session.id,
      p_rating: rating,
      p_tags: tags.filter((tag) => tagsFor(rating).includes(tag)),
      p_comment: comment,
      p_wants_contact: contact,
    });
    if (sendError) {
      setBusy(false);
      return setError(sendError.message);
    }
    await onSent(Boolean((data as { has_case?: boolean } | null)?.has_case));
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold">{t("fb.question")}</h1>
      <p className="mt-1 text-sm text-zinc-400">{[date(session.at), session.coach, session.topic].filter(Boolean).join(" · ")}</p>
      <div className="mt-5"><Stars value={rating} onChange={setRating} label={t("fb.question")} /></div>
      <p className="mt-2 min-h-6 text-center text-sm font-semibold text-yellow-300">{rating ? t(`fb.r${rating}` as MessageKey) : ""}</p>
      {rating ? (
        <>
          <p className="mt-4 text-sm text-zinc-300">{t(rating >= 4 ? "fb.tagsGood" : "fb.tagsBad")}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {tagsFor(rating).map((tag) => {
              const on = tags.includes(tag);
              return <button key={tag} type="button" aria-pressed={on} onClick={() => setTags(on ? tags.filter((x) => x !== tag) : [...tags, tag])} className={`min-h-11 rounded-full px-4 text-sm font-semibold ${on ? "bg-white text-black" : "border border-white/20 text-zinc-200"}`}>{t(tagKey(tag))}</button>;
            })}
          </div>
          <label className="mt-5 block text-sm text-zinc-300">{t("fb.comment")}<textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} className={area} /></label>
          <label className="mt-2 flex min-h-12 items-center gap-3 text-sm text-zinc-200"><input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} className="h-5 w-5 accent-yellow-400" />{t("fb.contact")}</label>
          <p className="mt-2 text-sm leading-6 text-zinc-400">{t("fb.privacy")}</p>
        </>
      ) : null}
      {error ? <p role="alert" className="mt-4 text-sm text-rose-200">{error}</p> : null}
      <button type="button" disabled={!rating || busy} onClick={send} className={`${main} mt-5`}>{t(busy ? "fb.sending" : "fb.send")}</button>
    </div>
  );
}

function SurveyForm({ survey, onSent }: { survey: OpenSurvey; onSent: (hasCase: boolean) => Promise<void> }) {
  const { t, lang } = useI18n();
  const [answers, setAnswers] = useState<Answer[]>(() => survey.questions.map(() => null));
  const [contact, setContact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (index: number, value: Answer) => setAnswers((all) => all.map((a, i) => (i === index ? value : a)));
  const message = pick(lang, survey.message, survey.message_en);

  async function send() {
    if (survey.questions.some((q, i) => q.required && (answers[i] === null || answers[i] === ""))) return setError(t("fb.missing"));
    setBusy(true);
    setError("");
    const { data, error: sendError } = await supabase.rpc("submit_survey", { p_id: survey.id, p_answers: answers, p_wants_contact: contact });
    if (sendError) {
      setBusy(false);
      return setError(sendError.message);
    }
    await onSent(Boolean((data as { has_case?: boolean } | null)?.has_case));
  }

  return (
    <div>
      <h1 className="text-2xl font-semibold">{pick(lang, survey.title, survey.title_en)}</h1>
      {message ? <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-zinc-300">{message}</p> : null}
      {survey.anonymous ? <p className="mt-3 rounded-2xl bg-white/[0.06] p-3 text-sm text-zinc-200">{t("fb.anonymous")}</p> : null}
      <ol className="mt-5 space-y-6">
        {survey.questions.map((q, index) => {
          const text = pick(lang, q.text, q.text_en);
          const value = answers[index];
          return (
            <li key={index}>
              <p className="mb-3 text-base font-semibold leading-6">{index + 1}. {text}{q.required ? <span className="font-normal text-zinc-400"> ({t("fb.required")})</span> : null}</p>
              {q.type === "stars" ? <Stars value={value as number | null} onChange={(n) => set(index, n)} label={text} /> : null}
              {q.type === "score" ? (
                <div role="radiogroup" aria-label={text} className="grid grid-cols-6 gap-2 sm:grid-cols-11">
                  {Array.from({ length: 11 }, (_, n) => <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => set(index, n)} className={`min-h-12 rounded-xl text-base font-semibold ${value === n ? "bg-yellow-400 text-black" : "border border-white/15 text-zinc-200"}`}>{n}</button>)}
                </div>
              ) : null}
              {q.type === "choice" ? (
                <div role="radiogroup" aria-label={text} className="grid gap-2">
                  {questionOptions(q, lang).map((option, n) => <button key={n} type="button" role="radio" aria-checked={value === n} onClick={() => set(index, n)} className={`min-h-12 rounded-2xl px-4 py-2 text-left text-sm font-semibold ${value === n ? "bg-yellow-400 text-black" : "border border-white/15 text-zinc-200"}`}>{option}</button>)}
                </div>
              ) : null}
              {q.type === "text" ? <textarea aria-label={text} rows={3} maxLength={1000} value={(value as string) || ""} onChange={(e) => set(index, e.target.value || null)} className={area} /> : null}
            </li>
          );
        })}
      </ol>
      {!survey.anonymous ? <label className="mt-4 flex min-h-12 items-center gap-3 text-sm text-zinc-200"><input type="checkbox" checked={contact} onChange={(e) => setContact(e.target.checked)} className="h-5 w-5 accent-yellow-400" />{t("fb.contact")}</label> : null}
      {error ? <p role="alert" className="mt-4 text-sm text-rose-200">{error}</p> : null}
      <button type="button" disabled={busy} onClick={send} className={`${main} mt-5`}>{t(busy ? "fb.sending" : "fb.send")}</button>
    </div>
  );
}
