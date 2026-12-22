"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { formatBusinessDate } from "@/lib/businessTime";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import {
  Q1,
  Q2,
  Q3,
  Q4,
  Q5,
  SURVEY_INTRO,
  SURVEY_THANK_YOU,
  q3Options,
  q4Options,
  starOptions,
  type SurveyLanguage,
  type SurveyOption,
} from "@/lib/clientSurvey";

type SurveyHistoryItem = {
  id: string;
  submitted_at: string;
  trainer_name: string | null;
  anonymous: boolean;
  q1_rating: number | null;
  q2_rating: number;
  q4_score: number;
  q5_text: string | null;
};

type SurveyStatus = {
  eligible: boolean;
  reason: string | null;
  trainer_name: string | null;
  surveys_this_month: number;
  points_balance: number;
};

const LANGUAGE_KEY = "fxa-survey-language";
const GOOGLE_REVIEW_URL = process.env.NEXT_PUBLIC_GOOGLE_REVIEW_URL || "";
const STEPS = 5;

const UI = {
  vi: {
    start: "Bắt đầu",
    next: "Tiếp tục",
    back: "Quay lại",
    submit: "Gửi khảo sát",
    sending: "Đang gửi...",
    anonymous: "Gửi câu 1 và 3 ẩn danh",
    anonymousBadge: "Ẩn danh",
    anonymousHint: "HLV và FxA sẽ không biết ai đã chấm câu 1 và 3.",
    optional: "Không bắt buộc",
    whatWentWrong: "Điều gì chưa tốt? (chọn nhanh)",
    whatWentWell: "Điều gì làm tốt? (không bắt buộc)",
    why: "Vì sao? (chọn nhanh)",
    invite: "Mời bạn đi cùng",
    google: "Chia sẻ lên Google",
    q5Placeholder: "Ví dụ: muốn HLV gửi thực đơn mẫu cho tuần tới",
    wantsContact: "Tôi muốn quản lý FxA liên hệ với tôi",
    safetyConcern: "Tôi có lo ngại về an toàn hoặc chấn thương",
    history: "Các lần đánh giá trước",
    question: "Câu",
    of: "/",
    notEligible: {
      monthly_limit: "Bạn đã làm đủ 2 khảo sát trong tháng này. Hẹn bạn tháng sau nhé 💛",
      recently_submitted: "Bạn vừa làm khảo sát gần đây. Cảm ơn bạn 💛",
      no_recent_session: "Khảo sát sẽ mở sau khi bạn có buổi tập trong tuần.",
      not_due_yet: "Lần đánh giá tiếp theo sẽ mở sau 2 tuần tập (khoảng 6 buổi). Cảm ơn bạn 💛",
      no_trainer: "Bạn chưa được gán HLV nên chưa làm khảo sát được.",
    } as Record<string, string>,
    home: "Về trang chính",
    points: "Điểm FxA",
    inviteText: "Mình đang tập ở FxA Fitness, bạn đi tập cùng mình nhé!",
    copied: "Đã sao chép lời mời.",
    loading: "Đang tải...",
    unavailable: "Khảo sát chưa sẵn sàng. Vui lòng thử lại sau.",
    trainer: "HLV",
  },
  en: {
    start: "Start",
    next: "Next",
    back: "Back",
    submit: "Send survey",
    sending: "Sending...",
    anonymous: "Answer questions 1 and 3 anonymously",
    anonymousBadge: "Anonymous",
    anonymousHint: "Your coach and FxA will not know who rated questions 1 and 3.",
    optional: "Optional",
    whatWentWrong: "What was not good? (quick pick)",
    whatWentWell: "What went well? (optional)",
    why: "Why? (quick pick)",
    invite: "Invite a friend",
    google: "Share on Google",
    q5Placeholder: "e.g. a sample meal plan for next week",
    wantsContact: "I would like FxA management to contact me",
    safetyConcern: "I have a safety or injury concern",
    history: "Previous check-ins",
    question: "Question",
    of: "/",
    notEligible: {
      monthly_limit: "You have completed 2 surveys this month. See you next month 💛",
      recently_submitted: "You completed a survey recently. Thank you 💛",
      no_recent_session: "The survey opens after you have a session this week.",
      not_due_yet: "Your next check-in opens after 2 weeks of training (about 6 sessions). Thank you 💛",
      no_trainer: "You do not have a coach assigned yet.",
    } as Record<string, string>,
    home: "Back to home",
    points: "FxA points",
    inviteText: "I train at FxA Fitness. Come train with me!",
    copied: "Invite copied.",
    loading: "Loading...",
    unavailable: "The survey is not available yet. Please try again later.",
    trainer: "Coach",
  },
};

function StarRating({
  value,
  onChange,
  label,
}: {
  value: number | null;
  onChange: (value: number) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex justify-between gap-2">
      {[1, 2, 3, 4, 5].map((star) => {
        const active = value !== null && star <= value;
        return (
          <button
            key={star}
            type="button"
            role="radio"
            aria-checked={value === star}
            aria-label={`${star}`}
            onClick={() => onChange(star)}
            className={`flex h-14 flex-1 items-center justify-center rounded-2xl border transition active:scale-95 ${
              active ? "border-yellow-400 bg-yellow-400/15 text-yellow-300" : "border-white/10 bg-white/[0.04] text-zinc-600"
            }`}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
              <path d="M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

function ScoreScale({
  value,
  onChange,
  label,
}: {
  value: number | null;
  onChange: (value: number) => void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-6 gap-2 sm:grid-cols-11">
      {Array.from({ length: 11 }, (_, score) => (
        <button
          key={score}
          type="button"
          role="radio"
          aria-checked={value === score}
          onClick={() => onChange(score)}
          className={`h-12 rounded-xl border text-base font-semibold transition active:scale-95 ${
            value === score
              ? "border-yellow-400 bg-yellow-400 text-black"
              : "border-white/10 bg-white/[0.04] text-zinc-300"
          }`}
        >
          {score}
        </button>
      ))}
    </div>
  );
}

function OptionChips({
  options,
  selected,
  onToggle,
  language,
  label,
}: {
  options: SurveyOption[];
  selected: string[];
  onToggle: (key: string) => void;
  language: SurveyLanguage;
  label: string;
}) {
  if (options.length === 0) return null;
  return (
    <div className="mt-6">
      <p className="text-sm text-zinc-400">{label}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {options.map((option) => {
          const active = selected.includes(option.key);
          return (
            <button
              key={option.key}
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(option.key)}
              className={`min-h-11 rounded-full border px-4 py-2 text-left text-sm transition active:scale-[0.98] ${
                active ? "border-yellow-400 bg-yellow-400 font-semibold text-black" : "border-white/15 bg-white/[0.04] text-zinc-200"
              }`}
            >
              {option.label[language]}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function toggle(list: string[], key: string) {
  return list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
}

export default function ClientSurveyPage() {
  const router = useRouter();
  const [language, setLanguage] = useState<SurveyLanguage>("vi");
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<SurveyStatus | null>(null);
  const [loadError, setLoadError] = useState("");
  const [step, setStep] = useState(0); // 0 intro, 1..5 questions, 6 done
  const [anonymous, setAnonymous] = useState(false);
  const [q1, setQ1] = useState<number | null>(null);
  const [q1Opts, setQ1Opts] = useState<string[]>([]);
  const [q2, setQ2] = useState<number | null>(null);
  const [q2Opts, setQ2Opts] = useState<string[]>([]);
  const [q3, setQ3] = useState<number | null>(null);
  const [q3Opts, setQ3Opts] = useState<string[]>([]);
  const [q4, setQ4] = useState<number | null>(null);
  const [q4Opts, setQ4Opts] = useState<string[]>([]);
  const [q5, setQ5] = useState("");
  const [history, setHistory] = useState<SurveyHistoryItem[]>([]);
  const [wantsContact, setWantsContact] = useState(false);
  const [safetyConcern, setSafetyConcern] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [pointsBalance, setPointsBalance] = useState<number | null>(null);

  const t = UI[language];

  useEffect(() => {
    const saved = window.localStorage.getItem(LANGUAGE_KEY);
    if (saved === "vi" || saved === "en") setLanguage(saved);
  }, []);

  useEffect(() => {
    async function load() {
      const { user, role } = await getCurrentUserRole();
      if (!user) {
        router.push("/client/login");
        return;
      }
      if (role !== "client") {
        router.push("/client");
        return;
      }
      const { data, error: statusError } = await supabase.rpc("get_client_survey_status");
      if (statusError) {
        setLoadError(statusError.message);
      } else {
        setStatus(data as SurveyStatus);
      }
      const { data: historyData } = await supabase.rpc("get_my_survey_history");
      setHistory(Array.isArray(historyData) ? (historyData as SurveyHistoryItem[]) : []);
      setLoading(false);
    }
    void load();
  }, [router]);

  function changeLanguage(next: SurveyLanguage) {
    setLanguage(next);
    window.localStorage.setItem(LANGUAGE_KEY, next);
  }

  function canContinue() {
    if (step === 1) return q1 !== null;
    if (step === 2) return q2 !== null;
    if (step === 3) return q3 !== null;
    if (step === 4) return q4 !== null;
    return true;
  }

  async function submit() {
    if (q1 === null || q2 === null || q3 === null || q4 === null) return;
    setSending(true);
    setError("");
    const { data, error: submitError } = await supabase.rpc("submit_client_survey", {
      p_anonymous: anonymous,
      p_q1_rating: q1,
      p_q1_options: q1Opts,
      p_q2_rating: q2,
      p_q2_options: q2Opts,
      p_q3_rating: q3,
      p_q3_options: q3 >= 5 ? [] : q3Opts,
      p_q4_score: q4,
      p_q4_options: q4 > 6 ? [] : q4Opts,
      p_q5_text: q5.trim() || null,
      p_language: language,
      p_wants_contact: wantsContact,
      p_safety_concern: safetyConcern,
    });
    setSending(false);

    if (submitError) {
      setError(submitError.message);
      return;
    }

    const result = data as { points_balance?: number; has_red_flag?: boolean } | null;
    setPointsBalance(result?.points_balance ?? null);
    setStep(6);

    if (result?.has_red_flag) {
      // Let the server email the follow-up team; the survey is already saved.
      const { data: sessionData } = await supabase.auth.getSession();
      const token = sessionData.session?.access_token;
      if (token) {
        void fetch("/api/client/survey-alerts", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => undefined);
      }
    }
  }

  async function inviteFriend() {
    const url = "https://www.fxafitness.app";
    try {
      if (navigator.share) {
        await navigator.share({ text: t.inviteText, url });
        return;
      }
      await navigator.clipboard.writeText(`${t.inviteText} ${url}`);
      setNotice(t.copied);
    } catch {
      // The person closed the share sheet.
    }
  }

  // Changing a score resets quick picks that belong to the other score band.
  function pickQ1(value: number) {
    if (q1 === null || (q1 <= 3) !== (value <= 3)) setQ1Opts([]);
    setQ1(value);
  }
  function pickQ2(value: number) {
    if (q2 === null || (q2 <= 3) !== (value <= 3)) setQ2Opts([]);
    setQ2(value);
  }
  function pickQ3(value: number) {
    if (value >= 5) setQ3Opts([]);
    setQ3(value);
  }
  function pickQ4(value: number) {
    if (value > 6) setQ4Opts([]);
    setQ4(value);
  }

  const header = (
    <div className="flex items-center justify-between gap-3">
      <Link href="/client" className="flex min-h-11 items-center text-sm text-zinc-400">
        ← {t.home}
      </Link>
      <div role="group" aria-label="Language" className="flex rounded-full border border-white/10 p-1">
        {(["vi", "en"] as const).map((code) => (
          <button
            key={code}
            type="button"
            aria-pressed={language === code}
            onClick={() => changeLanguage(code)}
            className={`min-h-9 rounded-full px-3 text-xs font-semibold uppercase ${language === code ? "bg-yellow-400 text-black" : "text-zinc-400"}`}
          >
            {code}
          </button>
        ))}
      </div>
    </div>
  );

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#080808] text-yellow-400">{t.loading}</main>
    );
  }

  const questionMeta = [null, Q1, Q2, Q3, Q4, Q5][step];

  return (
    <main className="min-h-screen bg-[#080808] px-4 pb-10 pt-5 text-white">
      <div className="mx-auto flex min-h-[calc(100vh-60px)] max-w-md flex-col">
        {header}

        {loadError || !status ? (
          <div className="mt-10 rounded-3xl border border-white/10 bg-white/[0.04] p-6 text-sm text-zinc-300">{t.unavailable}</div>
        ) : step === 6 ? (
          <section className="mt-16 flex flex-1 flex-col items-center text-center">
            <div className="flex h-16 w-16 items-center justify-center rounded-full bg-yellow-400 text-3xl font-bold text-black">+1</div>
            <h1 className="mt-6 text-2xl font-semibold leading-snug">{SURVEY_THANK_YOU[language]}</h1>
            {pointsBalance !== null ? (
              <p className="mt-4 text-sm text-zinc-400">
                {t.points}: <span className="font-semibold text-yellow-300">{pointsBalance}</span>
              </p>
            ) : null}
            <Link href="/client" className="mt-10 flex min-h-12 w-full items-center justify-center rounded-2xl bg-yellow-400 font-semibold text-black">
              {t.home}
            </Link>
          </section>
        ) : !status.eligible ? (
          <div className="mt-10 rounded-3xl border border-white/10 bg-white/[0.04] p-6 text-sm leading-6 text-zinc-300">
            {t.notEligible[status.reason || ""] || t.unavailable}
            <p className="mt-4 text-zinc-500">
              {t.points}: <span className="font-semibold text-yellow-300">{status.points_balance}</span>
            </p>
            {history.length > 0 ? (
              <section className="mt-6 border-t border-white/10 pt-4">
                <h2 className="text-sm font-semibold text-white">{t.history}</h2>
                <ul className="mt-3 space-y-2">
                  {history.map((item) => (
                    <li key={item.id} className="rounded-2xl bg-black/40 p-3">
                      <div className="flex justify-between gap-2 text-xs text-zinc-400">
                        <span>{formatBusinessDate(item.submitted_at)}</span>
                        <span>{item.trainer_name || ""}</span>
                      </div>
                      <p className="mt-1 text-sm text-zinc-200">
                        {item.anonymous ? t.anonymousBadge : `${item.q1_rating ?? "–"}★`} · {item.q2_rating}★ · {item.q4_score}/10
                      </p>
                      {item.q5_text ? <p className="mt-1 text-sm text-zinc-400">“{item.q5_text}”</p> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : step === 0 ? (
          <section className="mt-12 flex flex-1 flex-col">
            <p className="text-xs font-semibold uppercase tracking-[0.25em] text-yellow-400">FxA · 90s</p>
            <h1 className="mt-3 text-2xl font-semibold leading-snug">{SURVEY_INTRO[language]}</h1>
            {status.trainer_name ? <p className="mt-3 text-sm text-zinc-400">{t.trainer}: {status.trainer_name}</p> : null}
            <label className="mt-8 flex min-h-14 cursor-pointer items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} className="mt-1 h-5 w-5 accent-yellow-400" />
              <span>
                <span className="block text-sm font-semibold">{t.anonymous}</span>
                <span className="mt-1 block text-xs leading-5 text-zinc-400">{t.anonymousHint}</span>
              </span>
            </label>
            <button type="button" onClick={() => setStep(1)} className="mt-auto flex min-h-14 w-full items-center justify-center rounded-2xl bg-yellow-400 text-base font-semibold text-black">
              {t.start}
            </button>
          </section>
        ) : (
          <section className="mt-8 flex flex-1 flex-col">
            <div className="flex items-center justify-between text-xs text-zinc-500">
              <span>{t.question} {step}{t.of}{STEPS}</span>
              {(step === 1 || step === 3) && anonymous ? <span className="rounded-full border border-sky-400/30 px-2 py-0.5 text-sky-300">{t.anonymousBadge}</span> : null}
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.07]">
              <div className="h-full rounded-full bg-yellow-400 transition-all" style={{ width: `${(step / STEPS) * 100}%` }} />
            </div>

            <p className="mt-8 text-xs font-semibold uppercase tracking-[0.2em] text-yellow-400">{questionMeta?.title[language]}</p>
            <h1 className="mt-2 text-xl font-semibold leading-snug">{questionMeta?.question[language]}</h1>

            <div className="mt-6">
              {step === 1 ? (
                <>
                  <StarRating value={q1} onChange={pickQ1} label={Q1.question[language]} />
                  <OptionChips options={starOptions(Q1, q1)} selected={q1Opts} onToggle={(key) => setQ1Opts((current) => toggle(current, key))} language={language} label={q1 !== null && q1 <= 3 ? t.whatWentWrong : t.whatWentWell} />
                </>
              ) : null}
              {step === 2 ? (
                <>
                  <StarRating value={q2} onChange={pickQ2} label={Q2.question[language]} />
                  <OptionChips options={starOptions(Q2, q2)} selected={q2Opts} onToggle={(key) => setQ2Opts((current) => toggle(current, key))} language={language} label={q2 !== null && q2 <= 3 ? t.whatWentWrong : t.whatWentWell} />
                </>
              ) : null}
              {step === 3 ? (
                <>
                  <StarRating value={q3} onChange={pickQ3} label={Q3.question[language]} />
                  <OptionChips options={q3Options(q3)} selected={q3Opts} onToggle={(key) => setQ3Opts((current) => toggle(current, key))} language={language} label={t.whatWentWrong} />
                </>
              ) : null}
              {step === 4 ? (
                <>
                  <ScoreScale value={q4} onChange={pickQ4} label={Q4.question[language]} />
                  <div className="mt-2 flex justify-between text-[11px] text-zinc-500"><span>0</span><span>10</span></div>
                  <OptionChips options={q4Options(q4)} selected={q4Opts} onToggle={(key) => setQ4Opts((current) => toggle(current, key))} language={language} label={t.why} />
                  {q4 !== null && q4 >= 9 ? (
                    <div className="mt-6 grid gap-2">
                      <button type="button" onClick={() => void inviteFriend()} className="min-h-12 rounded-2xl border border-yellow-400/60 text-sm font-semibold text-yellow-300">{t.invite}</button>
                      {GOOGLE_REVIEW_URL ? (
                        <a href={GOOGLE_REVIEW_URL} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center rounded-2xl border border-white/15 text-sm font-semibold text-white">{t.google}</a>
                      ) : null}
                      {notice ? <p className="text-xs text-zinc-400">{notice}</p> : null}
                    </div>
                  ) : null}
                </>
              ) : null}
              {step === 5 ? (
                <>
                  <label htmlFor="q5" className="text-sm text-zinc-400">{t.optional}</label>
                  <textarea id="q5" value={q5} onChange={(event) => setQ5(event.target.value.slice(0, 500))} placeholder={t.q5Placeholder} rows={4} className="mt-2 w-full rounded-2xl border border-white/15 bg-black px-4 py-3 text-base text-white outline-none placeholder:text-zinc-600 focus:border-yellow-400" />
                  <label className="mt-4 flex min-h-11 items-center gap-3 text-sm text-zinc-200">
                    <input type="checkbox" checked={wantsContact} onChange={(event) => setWantsContact(event.target.checked)} className="h-5 w-5 accent-yellow-400" />
                    {t.wantsContact}
                  </label>
                  <label className="flex min-h-11 items-center gap-3 text-sm text-zinc-200">
                    <input type="checkbox" checked={safetyConcern} onChange={(event) => setSafetyConcern(event.target.checked)} className="h-5 w-5 accent-yellow-400" />
                    {t.safetyConcern}
                  </label>
                  <p className="mt-1 text-right text-[11px] text-zinc-600">{q5.length}/500</p>
                </>
              ) : null}
            </div>

            {error ? <p role="alert" className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">{error}</p> : null}

            <div className="mt-auto grid grid-cols-[auto_1fr] gap-3 pt-8">
              <button type="button" onClick={() => setStep((current) => Math.max(0, current - 1))} className="min-h-14 rounded-2xl border border-white/15 px-5 text-sm text-zinc-300">{t.back}</button>
              {step < STEPS ? (
                <button type="button" disabled={!canContinue()} onClick={() => setStep((current) => current + 1)} className="min-h-14 rounded-2xl bg-yellow-400 text-base font-semibold text-black disabled:opacity-40">{t.next}</button>
              ) : (
                <button type="button" disabled={sending} onClick={() => void submit()} className="min-h-14 rounded-2xl bg-yellow-400 text-base font-semibold text-black disabled:opacity-40">{sending ? t.sending : t.submit}</button>
              )}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
