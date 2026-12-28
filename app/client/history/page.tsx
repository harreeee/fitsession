"use client";

import { sessionTypeKey } from "@/lib/sessionMode";
import type { MyFeedback } from "@/lib/feedback";
import { splitSessionText } from "@/lib/sessionRecord";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import { useI18n, type MessageKey } from "@/lib/i18n";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";

const STATUS_KEYS: Record<string, MessageKey> = {
  success: "status.success",
  no_show: "status.no_show",
  late_cancel: "status.late_cancel",
  cancelled: "status.cancelled",
};

type TrainingRecord = {
  id: string;
  trainer_id: string | null;
  session_type: string | null;
  session_mode?: string | null;
  status: string;
  message: string | null;
  session_topic: string | null;
  session_content: string | null;
  trainer_note: string | null;
  photo_path: string | null;
  photo_url: string | null;
  remaining_after: number | null;
  created_at: string;
  trainer_name: string;
  source: string;
};


function getStatusClass(status: string) {
  if (status === "success") {
    return "border-green-400/30 bg-green-400/10 text-green-300";
  }

  if (
    status === "manual_subtract" ||
    status === "no_show" ||
    status === "late_cancel"
  ) {
    return "border-yellow-400/30 bg-yellow-400/10 text-yellow-300";
  }

  if (status === "failed" || status === "cancelled") {
    return "border-red-400/30 bg-red-400/10 text-red-300";
  }

  return "border-gray-400/30 bg-gray-400/10 text-gray-300";
}


function getRemainingClass(value: number | null | undefined) {
  const cleanValue = Number(value ?? 0);
  if (cleanValue <= 0) return "text-red-300";
  if (cleanValue <= 3) return "text-yellow-300";
  return "text-green-300";
}


function hasDistinctCoachNote(record: TrainingRecord) {
  return Boolean(splitSessionText(record).note);
}

export default function ClientHistoryPage() {
  const router = useRouter();
  const { t, date: formatDay, time: formatClock } = useI18n();
  const [records, setRecords] = useState<TrainingRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [checkingRole, setCheckingRole] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  // Sessions still open for a rating (14 days), with the rating given so far.
  const [ratings, setRatings] = useState<Map<string, number | null>>(new Map());

  async function fetchTrainingRecords() {
    setLoading(true);
    setErrorMessage("");

    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session?.access_token) {
        setErrorMessage("No active session found. Please log in again.");
        setRecords([]);
        return;
      }

      const response = await fetch("/api/client/training-records", {
        method: "GET",
        headers: {
          Authorization: `Bearer ${session.access_token}`,
        },
        cache: "no-store",
      });

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        setErrorMessage(result?.error || "Could not load training records.");
        setRecords([]);
        return;
      }

      setRecords((result?.logs || []) as TrainingRecord[]);
      const { data: feedback } = await supabase.rpc("my_feedback");
      setRatings(new Map(((feedback as MyFeedback | null)?.sessions || []).map((row) => [row.id, row.rating])));
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : "Could not load training records.",
      );
      setRecords([]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    async function protectPage() {
      const { user, role } = await getCurrentUserRole();

      if (!user) {
        router.push("/client/login");
        return;
      }

      if (role !== "client") {
        if (role === "admin" || role === "manager") {
          router.push("/admin");
          return;
        }

        if (role === "trainer" || role === "nutrition_coach") {
          router.push("/trainer/scan");
          return;
        }

        await supabase.auth.signOut();
        router.push("/client/login");
        return;
      }

      setCheckingRole(false);
      await fetchTrainingRecords();
    }

    void protectPage();
  }, [router]);

  if (checkingRole) {
    return <PageSkeleton />;
  }

  const statusLabel = (status: string) => {
    const key = STATUS_KEYS[status];
    return key ? t(key) : status || t("status.unknown");
  };

  return (
    <div>
      <PageTitle
        eyebrow={t("nav.history")}
        title={t("history.title")}
        subtitle={t("history.subtitle")}
        action={
          <button
            type="button"
            onClick={fetchTrainingRecords}
            disabled={loading}
            className="min-h-10 rounded-xl border border-white/15 px-3 text-xs font-semibold text-zinc-200 disabled:opacity-50"
          >
            {t("history.refresh")}
          </button>
        }
      />

      {loading ? (
        <PageSkeleton />
      ) : errorMessage ? (
        <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{errorMessage}</p>
      ) : records.length === 0 ? (
        <div className="rounded-3xl border border-dashed border-white/10 bg-white/[0.03] p-8 text-center">
          <p className="text-base font-semibold text-white">{t("history.empty")}</p>
          <p className="mt-2 text-sm text-zinc-500">{t("history.emptyBody")}</p>
        </div>
      ) : (
        <>
          <div className="mb-3 flex items-center justify-between gap-3">
            <p className="text-xs text-zinc-500">{t("history.total", { count: records.length })}</p>
            <Link href="/client/survey" className="inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">{t("fb.rate")} →</Link>
          </div>
          <ul className="space-y-3">
            {records.map((record) => {
              const parts = splitSessionText(record);
              return (
                <li key={`${record.source}-${record.id}`} className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap gap-1.5">
                        <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${getStatusClass(record.status)}`}>
                          {statusLabel(record.status)}
                        </span>
                        <span className="rounded-full border border-yellow-400/25 bg-yellow-400/10 px-2.5 py-0.5 text-[11px] font-semibold text-yellow-300">
                          {t(sessionTypeKey(record.session_type, record.session_mode))}
                        </span>
                      </div>
                      <p className="mt-2 text-sm font-semibold text-white">
                        {formatDay(record.created_at, { weekday: "short", day: "numeric", month: "short", year: "numeric" })} · {formatClock(record.created_at)}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {t("history.coach")}: <span className="text-zinc-200">{record.trainer_name}</span>
                      </p>
                    </div>
                    <div className="shrink-0 rounded-2xl bg-black/40 px-3 py-2 text-right">
                      <p className="text-[10px] uppercase tracking-widest text-zinc-500">{t("history.left")}</p>
                      <p className={`text-xl font-bold ${getRemainingClass(record.remaining_after)}`}>{record.remaining_after ?? "-"}</p>
                    </div>
                  </div>

                  {record.session_topic ? (
                    <p className="mt-3 text-sm font-semibold text-white">{record.session_topic}</p>
                  ) : null}
                  {parts.content ? (
                    <p className="mt-2 whitespace-pre-wrap rounded-2xl bg-black/40 p-3 text-sm leading-6 text-zinc-200">{parts.content}</p>
                  ) : (
                    <p className="mt-2 text-xs text-zinc-600">{t("history.noContent")}</p>
                  )}
                  {hasDistinctCoachNote(record) ? (
                    <div className="mt-2 rounded-2xl border border-yellow-400/20 bg-yellow-400/[0.07] p-3">
                      <p className="text-[10px] font-semibold uppercase tracking-widest text-yellow-400">{t("history.coachNote")}</p>
                      <p className="mt-1 whitespace-pre-wrap text-sm leading-6 text-yellow-100">{parts.note}</p>
                    </div>
                  ) : null}
                  {ratings.has(record.id) ? (
                    <Link href={`/client/survey?session=${record.id}`} className={`mt-3 flex min-h-12 items-center justify-center rounded-2xl px-4 text-base font-bold ${ratings.get(record.id) == null ? "bg-yellow-400 text-black" : "border border-white/20 text-yellow-200"}`}>
                      {ratings.get(record.id) == null ? t("fb.rateSession") : t("fb.yours", { rating: ratings.get(record.id)! })}
                    </Link>
                  ) : null}
                  {record.photo_url ? (
                    <a href={record.photo_url} target="_blank" rel="noreferrer" className="mt-2 block overflow-hidden rounded-2xl border border-white/10">
                      <img src={record.photo_url} alt={t("history.photo")} loading="lazy" className="max-h-72 w-full object-cover" />
                    </a>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}
