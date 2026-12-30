"use client";

import ClientEmail from "@/components/ClientEmail";
import { useClientEmails, withEmail } from "@/lib/clientCards";
import { Suspense, useCallback, useEffect, useState, useRef } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import TrainerNav from "@/components/TrainerNav";
import ClientTabs from "@/components/goals/ClientTabs";
import NutritionTabs from "@/components/goals/NutritionTabs";
import MealCard from "@/components/meals/MealCard";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { fetchMyClients } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { playAllClear, prepareCelebrations } from "@/lib/celebrate";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { useCoachingAccess } from "@/lib/useCoachingAccess";
import { addDays } from "@/lib/businessTime";
import { dayRange, isMealChanged, isMissingNutritionSchema, MEAL_SELECT, reviewMeal, signedPhotoUrls, today, type Meal } from "@/lib/meals";

type Row = Meal & { clients: { full_name: string } | null };
const FILTERS = ["pending", "needs_changes", "reviewed"] as const;

export default function MealReviewPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MealReview />
    </Suspense>
  );
}

// Review queue. Coaches see the queue of their own clients here and any single client through
// ?client=; only the assigned nutrition coach or an admin can review.
function MealReview() {
  const access = useCoachingAccess();
  const { t, date } = useI18n();
  const params = useSearchParams();
  const clientFilter = params.get("client");
  // One day of one client, whatever the review status: opened from a notice.
  const dayParam = params.get("day");
  const dayFilter = clientFilter && dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && !Number.isNaN(Date.parse(dayParam)) ? dayParam : null;
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("pending");
  const [rows, setRows] = useState<Row[]>([]);
  const emailOf = useClientEmails(rows.map((row) => row.client_id));
  const [photos, setPhotos] = useState<Map<string, string>>(new Map());
  const [feedback, setFeedback] = useState<Record<string, string>>({});
  const [mine, setMine] = useState<string[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [reviews, setReviews] = useState<string[]>([]);
  const replyIds = useRef<Record<string, string>>({});
  const loadId = useRef(0);

  const load = useCallback(async () => {
    const id = ++loadId.current;
    let query = supabase
      .from("meals")
      .select(`${MEAL_SELECT}, clients(full_name)`)
      .order("eaten_at", { ascending: Boolean(dayFilter) || filter !== "reviewed" })
      .order("id")
      .limit(60);
    // Pending/change-requested reviews never silently disappear after 30 days.
    // Reviewed history is a recent view; explicit day links always show that day.
    if (dayFilter) query = query.gte("eaten_at", dayRange(dayFilter).from).lt("eaten_at", dayRange(dayFilter).to);
    else {
      query = query.eq("review_status", filter).lt("eaten_at", dayRange(today()).to);
      if (filter === "reviewed") query = query.gte("eaten_at", dayRange(addDays(today(), -30)).from);
    }
    const isCoach = access.role === "trainer" || access.role === "nutrition_coach";
    const assigned = isCoach ? (await fetchMyClients()).data.filter((c) => c.relation === "assigned").map((c) => c.id) : [];
    if (id !== loadId.current) return;
    setMine(assigned);
    // A nutrition coach may also be someone's PT: only the clients they do nutrition for are theirs to review.
    if (access.role === "nutrition_coach") {
      const { data: own } = await supabase.from("clients").select("id").eq("assigned_nutrition_coach_id", access.userId);
      if (id !== loadId.current) return;
      setReviews((own || []).map((c) => c.id));
    } else setReviews([]);
    if (clientFilter) query = query.eq("client_id", clientFilter);
    else if (isCoach) {
      if (!assigned.length) {
        setError("");
        setRows([]);
        setPhotos(new Map());
        return 0;
      }
      query = query.in("client_id", assigned);
    }
    const { data, error: loadError } = await query;
    if (id !== loadId.current) return;
    if (loadError) {
      setError(isMissingNutritionSchema(loadError) ? t("meal.migrationMissing") : loadError.message);
      return;
    }
    const list = (data || []) as unknown as Row[];
    setError("");
    setRows(list);
    setFeedback(Object.fromEntries(list.map((m) => [m.id, access.role === "trainer" ? "" : m.coach_feedback || ""])));
    setPhotos(new Map());
    const urls = await signedPhotoUrls(list.flatMap((m) => (m.photo_path ? [m.photo_path] : []))).catch(() => new Map<string, string>());
    if (id !== loadId.current) return;
    setPhotos(urls);
    return list.length;
  }, [filter, clientFilter, dayFilter, t, access.role, access.userId]);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
    return () => { loadId.current += 1; };
  }, [access.ready, load]);

  async function reply(meal: Row) {
    const text = (feedback[meal.id] || "").trim();
    if (!text) return;
    setBusy(meal.id);
    // The same id is used again after a failed attempt, so a reply is never sent twice.
    replyIds.current[meal.id] ??= crypto.randomUUID();
    const { error: replyError } = await supabase.rpc("reply_to_meal", { p_id: replyIds.current[meal.id], p_meal_id: meal.id, p_body: text });
    setBusy(null);
    if (replyError) return setMessage(/CHAT_PAUSED/.test(replyError.message) ? t("chat.paused") : /CHAT_SLOW/.test(replyError.message) ? t("chat.slow") : t("chat.sendFailed"));
    delete replyIds.current[meal.id];
    setFeedback((current) => ({ ...current, [meal.id]: "" }));
    setMessage(t("meal.replySent", { name: meal.clients?.full_name || "" }));
  }

  async function review(meal: Row, status: "reviewed" | "needs_changes") {
    const text = (feedback[meal.id] || "").trim();
    if (status === "needs_changes" && !text) return setMessage(t("meal.feedbackRequired"));
    setBusy(meal.id);
    const { error: reviewError } = await reviewMeal(meal, status, text);
    setBusy(null);
    if (reviewError) {
      setMessage(isMealChanged(reviewError) ? t("meal.reviewStale", { name: meal.clients?.full_name || "" }) : reviewError.message);
      if (isMealChanged(reviewError)) void load();
      return;
    }
    setMessage(t("meal.reviewSaved", { name: meal.clients?.full_name || "" }));
    // The last waiting meal in the whole queue, not just one client's.
    const left = await load();
    if (left === 0 && rows.length > 0 && filter === "pending" && !clientFilter) {
      await prepareCelebrations();
      playAllClear({ title: t("celebrate.allClear"), detail: t("celebrate.allClearHint") });
    }
  }

  if (!access.ready) return <PageSkeleton />;
  // Official nutrition reviews belong to the nutrition coach; PTs and managers read.
  const readOnly = access.role !== "admin" && access.role !== "nutrition_coach";
  const adminSide = access.role === "admin" || access.role === "manager";

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        {adminSide ? <Link href="/admin" className="mb-4 inline-block text-sm font-semibold text-yellow-300">← Admin</Link> : <TrainerNav active="Meals" />}
        {clientFilter ? <ClientTabs clientId={clientFilter} active="nutrition" adminSide={adminSide} /> : access.role === "trainer" ? null : <NutritionTabs active="meals" role={access.role} />}
        <h1 className="text-3xl font-black">{t("meal.reviewTitle")}</h1>
        {readOnly || (!dayFilter && filter === "reviewed") ? <p className="mt-1 text-sm text-zinc-400">{t(readOnly ? "meal.readOnlyHint" : "meal.reviewHint")}</p> : null}
        {clientFilter ? <Link href={`/coaching/clients/${clientFilter}/meal-plan`} className="mt-3 flex min-h-14 items-center justify-between rounded-2xl border border-yellow-400/60 px-4 text-base font-bold text-yellow-200">{t("mealPlan.title")} <span aria-hidden="true">→</span></Link> : null}
        <Link href="/coaching/foods" className="mt-2 inline-flex min-h-11 items-center text-sm font-bold text-yellow-300">{t("food.title")} →</Link>
        {clientFilter && rows[0]?.clients ? (
          <p className="mt-2 text-sm text-yellow-200">
            {withEmail(rows[0].clients.full_name, emailOf(rows[0].client_id))} · <Link href="/coaching/meals" className="underline">{t("meal.allClients")}</Link>
          </p>
        ) : null}

        {dayFilter ? (
          <p className="mt-4 text-lg font-semibold">
            {date(dayFilter + "T12:00:00", { weekday: "long", day: "numeric", month: "long" })} · <Link href={`/coaching/meals?client=${clientFilter}`} className="text-sm font-bold text-yellow-300 underline">{t("goal.allDays")}</Link>
          </p>
        ) : <div role="tablist" className="mt-4 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.05] p-1">
          {FILTERS.map((f) => (
            <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`min-h-11 rounded-xl text-sm font-bold ${filter === f ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
              {t(`meal.status.${f}` as MessageKey)}
            </button>
          ))}
        </div>}

        {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
        {!error && rows.length === 0 ? <p className="mt-6 text-sm text-zinc-400">{t("meal.queueEmpty")}</p> : null}

        <div className="mt-4 space-y-4">
          {rows.map((meal) => (
            <div key={meal.id}>
              <p className="mb-1 text-sm font-bold text-zinc-200">
                <Link href={`/coaching/clients/${meal.client_id}`} className="hover:text-yellow-300">{meal.clients?.full_name || "—"}<ClientEmail id={meal.client_id} /></Link>
                <span className="font-normal text-zinc-500"> · {date(meal.eaten_at)}</span>
              </p>
              <MealCard
                meal={meal}
                photoUrl={meal.photo_path ? photos.get(meal.photo_path) : null}
                actions={
                  access.role !== "admin" && !reviews.includes(meal.client_id) ? (mine.includes(meal.client_id) ? (
                    <div className="w-full space-y-2">
                      <label className="block text-sm text-zinc-300">
                        {t("meal.replyLabel")}
                        <textarea rows={2} maxLength={2000} value={feedback[meal.id] ?? ""} onChange={(e) => setFeedback({ ...feedback, [meal.id]: e.target.value })} className="mt-1 w-full rounded-xl border border-white/20 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" />
                      </label>
                      <div className="flex items-center justify-between gap-3">
                        <Link href={`/coaching/chat/${meal.client_id}`} className="flex min-h-12 items-center text-sm font-bold text-yellow-300">{t("meal.openChat")} →</Link>
                        <button type="button" disabled={busy === meal.id || !(feedback[meal.id] || "").trim()} onClick={() => void reply(meal)} className="min-h-12 rounded-2xl bg-yellow-400 px-6 text-base font-bold text-black disabled:opacity-40">{t("chat.reply")}</button>
                      </div>
                    </div>
                  ) : null) : (
                    <div className="w-full space-y-2">
                      {meal.photo_path ? <Link href={`/coaching/chat/${meal.client_id}?meal=${meal.id}`} className="flex min-h-11 items-center text-sm font-bold text-yellow-300">{t("chat.replyInChat")} →</Link> : null}
                      <label className="block text-xs text-zinc-400">
                        {t("meal.feedback")}
                        <textarea
                          rows={2}
                          maxLength={2000}
                          value={feedback[meal.id] ?? ""}
                          onChange={(e) => setFeedback({ ...feedback, [meal.id]: e.target.value })}
                          className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400"
                        />
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" disabled={busy === meal.id} onClick={() => review(meal, "needs_changes")} className="min-h-12 rounded-2xl border border-amber-300/40 text-sm font-bold text-amber-200 disabled:opacity-50">{t("meal.markNeedsChanges")}</button>
                        <button type="button" disabled={busy === meal.id} onClick={() => review(meal, "reviewed")} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{t("meal.markReviewed")}</button>
                      </div>
                    </div>
                  )
                }
              />
            </div>
          ))}
        </div>
      </div>
    </main>
  );
}
