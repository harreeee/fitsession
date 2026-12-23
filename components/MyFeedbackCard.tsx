"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabaseClient";
import { useI18n } from "@/lib/i18n";

type Feedback = {
  period_days: number;
  reviews: number;
  session_rating_avg: number | null;
  professionalism_avg: number | null;
  nutrition_reviews: number;
  nutrition_rating_avg: number | null;
  approved_comments: { submitted_at: string; text: string }[];
};

function stars(value: number | null) {
  return value === null || value === undefined ? "–" : `${Number(value).toFixed(1)}★`;
}

// Client check-in results for the signed-in PT or nutrition coach: averages over
// 90 days and only the written comments management approved for them.
export default function MyFeedbackCard({ className = "" }: { className?: string }) {
  const { t, date: formatDay } = useI18n();
  const [data, setData] = useState<Feedback | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void supabase.rpc("get_my_trainer_feedback").then(({ data: result, error: rpcError }) => {
      if (rpcError) setError(rpcError.message);
      else setData(result as Feedback);
    });
  }, []);

  if (error) return null;

  return (
    <section className={className} aria-label={t("feedback.title")}>
      <h2 className="text-2xl font-black">{t("feedback.title")}</h2>
      <p className="mt-1 text-xs text-gray-500">{t("feedback.period", { days: data?.period_days ?? 90 })}</p>
      {data ? (
        <>
          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-2xl bg-black/40 p-3">
              <p className="text-xl font-black text-yellow-300">{stars(data.session_rating_avg)}</p>
              <p className="text-[11px] text-gray-400">{t("feedback.session")}</p>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <p className="text-xl font-black text-yellow-300">{stars(data.professionalism_avg)}</p>
              <p className="text-[11px] text-gray-400">{t("feedback.professionalism")}</p>
            </div>
            <div className="rounded-2xl bg-black/40 p-3">
              <p className="text-xl font-black">{data.reviews}</p>
              <p className="text-[11px] text-gray-400">{t("feedback.count")}</p>
            </div>
          </div>
          {data.nutrition_reviews > 0 ? (
            <p className="mt-3 text-sm text-gray-300">
              {t("feedback.nutrition")}: <span className="font-semibold text-yellow-300">{stars(data.nutrition_rating_avg)}</span> ({data.nutrition_reviews})
            </p>
          ) : null}
          {data.approved_comments.length > 0 ? (
            <ul className="mt-4 space-y-2">
              {data.approved_comments.slice(0, 5).map((comment) => (
                <li key={comment.submitted_at} className="rounded-2xl bg-black/40 p-3 text-sm text-gray-200">
                  “{comment.text}”
                  <span className="mt-1 block text-[11px] text-gray-500">{formatDay(comment.submitted_at, { day: "numeric", month: "short", year: "numeric" })}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : (
        <p className="mt-4 text-sm text-gray-500">{t("common.loading")}</p>
      )}
    </section>
  );
}
