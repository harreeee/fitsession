"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Stars from "@/components/feedback/Stars";
import { pick, type MyFeedback } from "@/lib/feedback";
import { useI18n } from "@/lib/i18n";

const SKIPPED = "fxa-feedback-skipped";
const FRESH_MS = 3 * 86400000;

const readSkipped = () => {
  try {
    return window.localStorage.getItem(SKIPPED) || "";
  } catch {
    return "";
  }
};

/** On the client's home: a survey management sent, else the newest session if it is fresh and not rated or skipped. */
export default function HomeFeedback({ data, now }: { data: MyFeedback; now: number }) {
  const { t, lang, date } = useI18n();
  const router = useRouter();
  const [skipped, setSkipped] = useState(readSkipped);

  const survey = data.surveys[0];
  if (survey) {
    return (
      <Link href={`/client/survey?survey=${survey.id}`} className="flex min-h-16 items-center justify-between gap-3 rounded-3xl border border-yellow-400/40 bg-yellow-400/[0.08] p-4">
        <span className="min-w-0">
          <span className="block text-base font-semibold text-white">{t("fb.homeSurvey")}</span>
          <span className="mt-0.5 block text-sm text-zinc-300">{pick(lang, survey.title, survey.title_en)}</span>
        </span>
        <span className="shrink-0 rounded-2xl bg-yellow-400 px-4 py-3 text-sm font-bold text-black">{t("fb.answer")}</span>
      </Link>
    );
  }

  const session = data.sessions[0];
  if (!session || session.rating !== null || session.id === skipped || now - Date.parse(session.at) > FRESH_MS) return null;
  function skip() {
    setSkipped(session.id);
    try {
      window.localStorage.setItem(SKIPPED, session.id);
    } catch {
      /* Storage blocked: hidden for this visit only. */
    }
  }
  return (
    <section className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-white">{session.coach ? t("fb.homeAsk", { name: session.coach }) : t("fb.homeAskNoName")}</h2>
          <p className="mt-0.5 text-sm text-zinc-400">{date(session.at)} · {t("fb.homeHint")}</p>
        </div>
        <button type="button" onClick={skip} className="-mr-2 -mt-2 min-h-11 shrink-0 px-2 text-sm text-zinc-300">{t("common.later")}</button>
      </div>
      <div className="mt-3"><Stars value={null} label={t("fb.question")} onChange={(n) => router.push(`/client/survey?session=${session.id}&rating=${n}`)} /></div>
    </section>
  );
}
