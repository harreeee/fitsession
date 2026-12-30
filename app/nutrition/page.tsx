"use client";

import { useClientEmails } from "@/lib/clientCards";
import ClientEmail from "@/components/ClientEmail";
import NutritionTabs from "@/components/goals/NutritionTabs";
import StaffBottomNav from "@/components/StaffBottomNav";
import PageTitle, { PageSkeleton } from "@/components/ui/PageTitle";
import { isMissingGoalSchema } from "@/lib/goals";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { matchesFilter, NUTRITION_FILTERS, nutritionOf, type GoalRow, type MealRow, type NutritionFilter } from "@/lib/nutritionOverview";
import { fetchAllPages } from "@/lib/paginate";
import { supabase } from "@/lib/supabaseClient";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { staffFetch } from "@/lib/staffFetch";
import {
  FOLLOW_METHOD_LABELS,
  FOLLOW_OUTCOME_LABELS,
  FOLLOW_REASON_OPTIONS,
  FOLLOW_REQUIREMENT_LABELS,
  WORKFLOW_STATUS_LABELS,
  type FollowRequirement,
  type NutritionFollowMethod,
  type NutritionFollowOutcome,
  type NutritionPriority,
  type NutritionWorkflowStatus,
} from "@/lib/nutrition";

type ClientRow = {
  id: string;
  profile_id: string | null;
  client_code: string | null;
  full_name: string;
  status: string | null;
  assigned_trainer_id: string | null;
  assigned_nutrition_coach_id: string | null;
};

type StatusRow = {
  client_id: string;
  follow_requirement: FollowRequirement;
  follow_reason: string | null;
  workflow_status: NutritionWorkflowStatus;
  priority: NutritionPriority | null;
  nutrition_coach_id: string | null;
  next_follow_at: string | null;
  admin_note: string | null;
  updated_at: string | null;
};

type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
};

type FollowLog = {
  id: string;
  client_id: string;
  nutrition_coach_id: string;
  follow_date: string;
  method: NutritionFollowMethod;
  client_responded: boolean | null;
  nutrition_summary: string | null;
  body_comp: string | null;
  activity: string | null;
  current_issue: string | null;
  action_taken: string | null;
  follow_result: string | null;
  next_action: string | null;
  next_follow_at: string | null;
  outcome: NutritionFollowOutcome;
  result_4r: boolean;
  result_4r_detail: string | null;
  review_4r: boolean;
  review_4r_detail: string | null;
  refer_4r: boolean;
  refer_4r_detail: string | null;
  renew_4r: boolean;
  renew_4r_detail: string | null;
  created_at: string;
  updated_at: string | null;
};

type NutritionSession = {
  id: string;
  client_id: string;
  trainer_id: string | null;
  session_type: string | null;
  status: string | null;
  message: string | null;
  session_topic: string | null;
  session_content: string | null;
  trainer_note: string | null;
  photo_path: string | null;
  created_at: string | null;
};

type NutritionPayload = {
  viewer: { id: string; role: string; fullName: string };
  permissions: {
    canManageAssignments: boolean;
    canEditRequirement: boolean;
    canRecordFollow: boolean;
  };
  clients: ClientRow[];
  statuses: StatusRow[];
  profiles: ProfileRow[];
  logs: FollowLog[];
  nutritionSessions: NutritionSession[];
};

type FourRKey = "renew" | "refer" | "result" | "review";

type FourRConfig = {
  key: FourRKey;
  label: "Renew" | "Refer" | "Result" | "Review";
  flag: "renew_4r" | "refer_4r" | "result_4r" | "review_4r";
  detail: "renew_4r_detail" | "refer_4r_detail" | "result_4r_detail" | "review_4r_detail";
  formFlag: "renew4r" | "refer4r" | "result4r" | "review4r";
  formDetail: "renew4rDetail" | "refer4rDetail" | "result4rDetail" | "review4rDetail";
  help: string;
  color: string;
};

const FOUR_R: FourRConfig[] = [
  {
    key: "renew",
    label: "Renew",
    flag: "renew_4r",
    detail: "renew_4r_detail",
    formFlag: "renew4r",
    formDetail: "renew4rDetail",
    help: "Khách đã gia hạn hoặc xác nhận renewal. Ghi rõ package/số buổi hoặc nội dung xác nhận.",
    color: "text-emerald-300",
  },
  {
    key: "refer",
    label: "Refer",
    flag: "refer_4r",
    detail: "refer_4r_detail",
    formFlag: "refer4r",
    formDetail: "refer4rDetail",
    help: "Khách đã giới thiệu lead/khách mới. Ghi rõ tên hoặc thông tin referral.",
    color: "text-sky-300",
  },
  {
    key: "result",
    label: "Result",
    flag: "result_4r",
    detail: "result_4r_detail",
    formFlag: "result4r",
    formDetail: "result4rDetail",
    help: "Có kết quả thực tế. Ghi rõ cân nặng, số đo, body comp, thói quen hoặc progress đạt được.",
    color: "text-yellow-300",
  },
  {
    key: "review",
    label: "Review",
    flag: "review_4r",
    detail: "review_4r_detail",
    formFlag: "review4r",
    formDetail: "review4rDetail",
    help: "Đã nhận review/testimonial. Ghi rõ nền tảng hoặc nội dung review đã nhận.",
    color: "text-violet-300",
  },
];

function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-CA", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/Toronto",
  });
}

function torontoMonth(value: Date | string) {
  const date = typeof value === "string" ? new Date(value) : value;
  if (!Number.isFinite(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Toronto",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(date);
  const year = parts.find((part) => part.type === "year")?.value || "";
  const month = parts.find((part) => part.type === "month")?.value || "";
  return year && month ? `${year}-${month}` : "";
}

function formatMonthLabel(month: string) {
  const date = new Date(`${month}-15T12:00:00Z`);
  return date.toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "America/Toronto" });
}

function fourRFlags(logs: FollowLog[], month: string) {
  const current = logs.filter((log) => torontoMonth(log.follow_date) === month);
  return {
    renew: current.some((log) => log.renew_4r),
    refer: current.some((log) => log.refer_4r),
    result: current.some((log) => log.result_4r),
    review: current.some((log) => log.review_4r),
  };
}

export default function NutritionPage() {
  const router = useRouter();
  const { t, date } = useI18n();
  const [data, setData] = useState<NutritionPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<NutritionFilter>("all");
  // "" = everyone; a nutrition coach starts with their own clients.
  const [coachFilter, setCoachFilter] = useState<string | null>(null);
  const [goals, setGoals] = useState<GoalRow[] | null>(null);
  const [meals, setMeals] = useState<MealRow[] | null>(null);
  const [partial, setPartial] = useState("");
  const [reportMonth, setReportMonth] = useState(torontoMonth(new Date()));
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [showFollowForm, setShowFollowForm] = useState(false);
  const [editing4RLogId, setEditing4RLogId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const payload = await staffFetch<NutritionPayload>("/api/nutrition");
      setData(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Could not load Nutrition.";
      setError(message);
      if (/sign in/i.test(message)) router.push("/login");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void Promise.resolve().then(load);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Goals and meals come straight from the client's own nutrition records.
  useEffect(() => {
    async function loadRecords() {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const goalRes = await supabase.from("client_nutrition_goals").select("client_id, kcal, starts_on, ended_on").order("starts_on", { ascending: false }).limit(1000);
      if (goalRes.error) setPartial(isMissingGoalSchema(goalRes.error) ? t("nut.partial") : goalRes.error.message);
      else setGoals((goalRes.data || []) as GoalRow[]);
      try {
        setMeals(await fetchAllPages<MealRow>((from, to) => supabase.from("meals").select("id, client_id, eaten_at, review_status").or(`review_status.eq.pending,eaten_at.gte.${since}`).order("eaten_at", { ascending: false }).order("id").range(from, to)));
      } catch (failure) {
        setPartial(t("nut.partialMeals", { message: failure instanceof Error ? failure.message : String(failure) }));
      }
    }
    void loadRecords();
  }, [t]);

  const profilesById = useMemo(() => {
    const map = new Map<string, ProfileRow>();
    data?.profiles.forEach((profile) => map.set(profile.id, profile));
    return map;
  }, [data]);

  const statusesByClient = useMemo(() => {
    const map = new Map<string, StatusRow>();
    data?.statuses.forEach((row) => map.set(row.client_id, row));
    return map;
  }, [data]);

  const logsByClient = useMemo(() => {
    const map = new Map<string, FollowLog[]>();
    data?.logs.forEach((log) => {
      const rows = map.get(log.client_id) || [];
      rows.push(log);
      map.set(log.client_id, rows);
    });
    return map;
  }, [data]);

  const sessionsByClient = useMemo(() => {
    const map = new Map<string, NutritionSession[]>();
    data?.nutritionSessions.forEach((session) => {
      const rows = map.get(session.client_id) || [];
      rows.push(session);
      map.set(session.client_id, rows);
    });
    return map;
  }, [data]);

  const nutritionCoaches = useMemo(
    () => data?.profiles.filter((profile) => profile.role === "nutrition_coach") || [],
    [data],
  );

  const availableMonths = useMemo(() => {
    const months = new Set<string>([torontoMonth(new Date())]);
    data?.logs.forEach((log) => {
      const month = torontoMonth(log.follow_date);
      if (month) months.add(month);
    });
    data?.nutritionSessions.forEach((session) => {
      if (!session.created_at) return;
      const month = torontoMonth(session.created_at);
      if (month) months.add(month);
    });
    return Array.from(months).filter(Boolean).sort((a, b) => b.localeCompare(a));
  }, [data]);

  const coachChoice = coachFilter ?? (data?.viewer.role === "nutrition_coach" ? data.viewer.id : "");
  const people = useMemo(() => {
    if (!data) return [];
    return data.clients.map((client) => {
      const saved = statusesByClient.get(client.id);
      // The client's own assignment decides who works with them; the follow-up record can be older.
      const coachId = client.assigned_nutrition_coach_id;
      const lastLog = logsByClient.get(client.id)?.[0]?.follow_date || null;
      const lastScan = sessionsByClient.get(client.id)?.[0]?.created_at || null;
      return {
        client,
        saved,
        coachId,
        coachName: coachId ? profilesById.get(coachId)?.full_name || "—" : null,
        oldCoach: !coachId && saved?.nutrition_coach_id ? profilesById.get(saved.nutrition_coach_id)?.full_name || null : null,
        lastFollow: [lastLog, lastScan].filter((v): v is string => Boolean(v)).sort((a, b) => Date.parse(b) - Date.parse(a))[0] || null,
        ...nutritionOf(client.id, coachId, saved, goals, meals),
      };
    });
  }, [data, statusesByClient, logsByClient, sessionsByClient, profilesById, goals, meals]);
  const emailOf = useClientEmails(people.map((row) => row.client.id));
  const scoped = people.filter((row) => !coachChoice || row.coachId === coachChoice || (coachChoice === "unassigned" && !row.coachId));
  const query = search.trim().toLowerCase();
  const rows = scoped
    .filter((row) => matchesFilter(row, filter) && (!query || `${row.client.client_code || ""} ${row.client.full_name} ${emailOf(row.client.id)}`.toLowerCase().includes(query)))
    .sort((a, b) => b.waiting - a.waiting || Number(b.followDue) - Number(a.followDue) || a.client.full_name.localeCompare(b.client.full_name));

  const fourRMetrics = useMemo(() => {
    if (!data) return { renew: 0, refer: 0, result: 0, review: 0, reports: 0, clients: 0, scans: 0, label: "Nutrition Team" };
    let scoped = data.logs.filter((log) => torontoMonth(log.follow_date) === reportMonth);
    let scans = data.nutritionSessions.filter((session) => session.created_at && torontoMonth(session.created_at) === reportMonth);
    let label = "Nutrition Team";
    const effectiveCoachFilter = coachChoice || "all";

    if (effectiveCoachFilter === "unassigned") {
      scoped = [];
      scans = [];
      label = "Unassigned";
    } else if (effectiveCoachFilter !== "all") {
      scoped = scoped.filter((log) => log.nutrition_coach_id === effectiveCoachFilter);
      scans = scans.filter((session) => session.trainer_id === effectiveCoachFilter);
      const coach = profilesById.get(effectiveCoachFilter);
      label = effectiveCoachFilter === data.viewer.id ? `${data.viewer.fullName} · Khách của tôi` : coach?.full_name || coach?.email || "Selected Coach";
    }

    const sets = { renew: new Set<string>(), refer: new Set<string>(), result: new Set<string>(), review: new Set<string>(), any: new Set<string>() };
    scoped.forEach((log) => {
      if (log.renew_4r) { sets.renew.add(log.client_id); sets.any.add(log.client_id); }
      if (log.refer_4r) { sets.refer.add(log.client_id); sets.any.add(log.client_id); }
      if (log.result_4r) { sets.result.add(log.client_id); sets.any.add(log.client_id); }
      if (log.review_4r) { sets.review.add(log.client_id); sets.any.add(log.client_id); }
    });
    return {
      renew: sets.renew.size,
      refer: sets.refer.size,
      result: sets.result.size,
      review: sets.review.size,
      reports: scoped.length,
      clients: sets.any.size,
      scans: scans.length,
      label,
    };
  }, [data, reportMonth, coachChoice, profilesById]);

  const selected = data?.clients.find((client) => client.id === selectedClientId) || null;
  const selectedStatus = selected ? statusesByClient.get(selected.id) : undefined;
  const selectedAllLogs = selected ? logsByClient.get(selected.id) || [] : [];
  const selectedAllSessions = selected ? sessionsByClient.get(selected.id) || [] : [];
  const selectedLogs = selectedAllLogs.filter((log) => torontoMonth(log.follow_date) === reportMonth);
  const selectedSessions = selectedAllSessions.filter((session) => session.created_at && torontoMonth(session.created_at) === reportMonth);
  const selectedCoachId = selected
    ? selected.assigned_nutrition_coach_id || ""
    : "";
  const selectedFourR = fourRFlags(selectedAllLogs, reportMonth);

  async function patchClient(clientId: string, patch: Record<string, unknown>) {
    setSaving(true);
    setError("");
    try {
      await staffFetch("/api/nutrition", { method: "PATCH", body: JSON.stringify({ clientId, ...patch }) });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Update failed.");
    } finally {
      setSaving(false);
    }
  }

  function read4RForm(formData: FormData) {
    return {
      renew4r: formData.get("renew4r") === "on",
      renew4rDetail: formData.get("renew4rDetail"),
      refer4r: formData.get("refer4r") === "on",
      refer4rDetail: formData.get("refer4rDetail"),
      result4r: formData.get("result4r") === "on",
      result4rDetail: formData.get("result4rDetail"),
      review4r: formData.get("review4r") === "on",
      review4rDetail: formData.get("review4rDetail"),
    };
  }

  async function submitFollow(formData: FormData) {
    if (!selected) return;
    setSaving(true);
    setError("");
    try {
      await staffFetch("/api/nutrition", {
        method: "POST",
        body: JSON.stringify({
          clientId: selected.id,
          nutritionCoachId: formData.get("nutritionCoachId") || null,
          method: formData.get("method"),
          clientResponded: formData.get("clientResponded") === "yes",
          nutritionSummary: formData.get("nutritionSummary"),
          bodyComp: formData.get("bodyComp"),
          activity: formData.get("activity"),
          currentIssue: formData.get("currentIssue"),
          actionTaken: formData.get("actionTaken"),
          followResult: formData.get("followResult"),
          nextAction: formData.get("nextAction"),
          nextFollowAt: formData.get("nextFollowAt"),
          outcome: formData.get("outcome"),
          ...read4RForm(formData),
        }),
      });
      setShowFollowForm(false);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save follow report.");
    } finally {
      setSaving(false);
    }
  }

  async function save4R(logId: string, formData: FormData) {
    setSaving(true);
    setError("");
    try {
      await staffFetch("/api/nutrition", {
        method: "PUT",
        body: JSON.stringify({ logId, ...read4RForm(formData) }),
      });
      setEditing4RLogId(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update 4R.");
    } finally {
      setSaving(false);
    }
  }

  const adminSide = data?.viewer.role === "admin" || data?.viewer.role === "manager";
  const small = "inline-flex min-h-11 items-center rounded-xl border border-white/20 px-3 text-sm font-semibold hover:border-yellow-400";
  return (
    <main className="min-h-screen bg-black text-white">
      <div className="mx-auto max-w-5xl px-3 pb-28 pt-5 md:p-6">
        <Link href={adminSide ? "/admin" : "/staff"} className="mb-3 inline-flex min-h-11 items-center text-sm font-semibold text-yellow-300">← {adminSide ? "Admin" : t("nav.staffTools")}</Link>
        <PageTitle title={t("nut.title")} subtitle={t("nut.subtitle")} />
        {data ? <NutritionTabs active="clients" role={data.viewer.role} /> : null}
        {error ? <p role="alert" className="mb-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
        {partial ? <p role="status" className="mb-4 rounded-2xl border border-amber-300/30 bg-amber-300/10 p-3 text-sm text-amber-100">{partial}</p> : null}

        {!data ? (loading ? <PageSkeleton /> : null) : (
          <>
            <div className="grid gap-2 sm:grid-cols-[1fr_260px]">
              <input type="search" aria-label={t("nut.search")} placeholder={t("nut.search")} value={search} onChange={(e) => setSearch(e.target.value)} className="min-h-12 rounded-xl border border-white/15 bg-black px-3 text-base outline-none focus:border-yellow-400" />
              <select aria-label={t("nut.coach")} value={coachChoice} onChange={(e) => setCoachFilter(e.target.value)} className="min-h-12 rounded-xl border border-white/15 bg-black px-3 text-base outline-none focus:border-yellow-400">
                <option value="">{t("nut.allCoaches")}</option>
                {data.viewer.role === "nutrition_coach" ? <option value={data.viewer.id}>{t("nut.mine")}</option> : null}
                {nutritionCoaches.filter((coach) => coach.id !== data.viewer.id).map((coach) => <option key={coach.id} value={coach.id}>{coach.full_name || coach.email}</option>)}
                <option value="unassigned">{t("nut.noCoach")}</option>
              </select>
            </div>
            <div role="group" aria-label={t("nut.work")} className="-mx-3 mt-3 flex gap-2 overflow-x-auto px-3 pb-1">
              {NUTRITION_FILTERS.map((key) => (
                <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)} className={`min-h-11 shrink-0 rounded-full px-4 text-sm font-semibold ${filter === key ? "bg-white text-black" : "border border-white/20 text-zinc-200"}`}>
                  {t(`nut.${key}` as MessageKey)} <span className="tabular-nums opacity-70">{scoped.filter((row) => matchesFilter(row, key)).length}</span>
                </button>
              ))}
            </div>

            {rows.length ? (
              <ul className="mt-4 divide-y divide-white/10 rounded-3xl border border-white/10 bg-[#121212] px-4">
                {rows.map((row) => (
                  <li key={row.client.id} className="py-4 md:grid md:grid-cols-[1.3fr_2fr] md:gap-4">
                    <div>
                      <h2 className="text-base font-semibold">{row.client.full_name}</h2>
                      <ClientEmail id={row.client.id} />
                      {data.permissions.canManageAssignments && !row.coachId ? (
                        <label className="mt-1 block text-sm text-amber-200">{row.oldCoach ? t("nut.oldCoach", { name: row.oldCoach }) : t("nut.noCoach")}
                          <select value="" disabled={saving} onChange={(e) => e.target.value && void patchClient(row.client.id, { nutritionCoachId: e.target.value })} className="mt-1 min-h-11 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white">
                            <option value="">{t("nut.coach")}…</option>
                            {nutritionCoaches.map((coach) => <option key={coach.id} value={coach.id}>{coach.full_name || coach.email}</option>)}
                          </select>
                        </label>
                      ) : <p className={`text-sm ${row.coachName ? "text-zinc-400" : "text-amber-200"}`}>{row.coachName || t("nut.noCoach")}</p>}
                    </div>
                    <div>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4 md:mt-0">
                        <div><dt className="text-zinc-400">{t("nut.goal")}</dt><dd className="font-semibold">{row.kcal !== null ? t("nut.perDay", { kcal: row.kcal.toLocaleString() }) : goals ? t("nut.never") : "–"}</dd></div>
                        <div><dt className="text-zinc-400">{t("nut.logged")}</dt><dd className="font-semibold">{meals ? row.week : "–"}{row.waiting ? <span className="text-yellow-300"> · {t("nut.waiting", { count: row.waiting })}</span> : null}</dd></div>
                        <div><dt className="text-zinc-400">{t("nut.lastFollow")}</dt><dd className="font-semibold">{row.lastFollow ? date(row.lastFollow, { day: "numeric", month: "short" }) : t("nut.never")}</dd></div>
                        <div><dt className="text-zinc-400">{t("nut.nextFollow")}</dt><dd className={`font-semibold ${row.followDue ? "text-rose-300" : ""}`}>{row.saved?.next_follow_at ? date(row.saved.next_follow_at.slice(0, 10), { day: "numeric", month: "short" }) : "–"}</dd></div>
                      </dl>
                      <div className="mt-3 flex flex-wrap gap-2">
                        <Link href={`/coaching/meals?client=${row.client.id}`} className={small}>{t("nut.openMeals")}</Link>
                        <Link href={`/coaching/clients/${row.client.id}/meal-plan`} className={small}>{t("mealPlan.title")}</Link>
                        <Link href={`/coaching/clients/${row.client.id}/goals`} className={small}>{t("nut.goals")}</Link>
                        <Link href={`/coaching/clients/${row.client.id}/progress`} className={small}>{t("nut.progress")}</Link>
                        <button type="button" onClick={() => { setSelectedClientId(row.client.id); setShowFollowForm(false); setEditing4RLogId(null); }} className={small}>{t("nut.followPanel")}</button>
                      </div>
                    </div>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-4 rounded-3xl border border-white/10 p-8 text-center text-sm text-zinc-300">{t("nut.none")}</p>}

            <details className="mt-6 rounded-3xl border border-white/10 bg-[#121212] p-4">
              <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold">{t("nut.monthly")}</summary>
              <select aria-label={t("report.month")} value={reportMonth} onChange={(e) => setReportMonth(e.target.value)} className="mt-2 min-h-11 rounded-xl border border-white/15 bg-black px-3 text-base">
                {availableMonths.map((month) => <option key={month} value={month}>{date(`${month}-15`, { month: "long", year: "numeric" })}</option>)}
              </select>
              <p className="mt-2 text-sm text-zinc-400">{fourRMetrics.label} · {fourRMetrics.reports} follow reports · {fourRMetrics.scans} scans</p>
              <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
                {FOUR_R.map((item) => <div key={item.key} className="flex flex-col-reverse"><dt className="text-sm text-zinc-300">{item.label}</dt><dd className="text-2xl font-semibold tabular-nums">{fourRMetrics[item.key]}</dd></div>)}
              </dl>
            </details>
          </>
        )}
      </div>
      {data?.viewer.role === "nutrition_coach" ? <StaffBottomNav /> : null}

      {selected ? <div className="fixed inset-0 z-50 flex justify-end bg-black/70" onMouseDown={() => setSelectedClientId(null)}>
        <aside className="h-full w-full max-w-3xl overflow-y-auto border-l border-yellow-400/20 bg-[#0b0b0b] p-5 shadow-2xl" onMouseDown={(e) => e.stopPropagation()}>
          <div className="mb-5 flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-widest text-yellow-400">Nutrition Client</p><h2 className="mt-1 text-3xl font-black">{selected.full_name}</h2><ClientEmail id={selected.id} /><p className="text-sm text-zinc-500">{selected.client_code || "No client code"} · Report {formatMonthLabel(reportMonth)}</p></div><button onClick={() => setSelectedClientId(null)} className="rounded-xl border border-white/10 px-3 py-2 text-sm text-zinc-400">Close</button></div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-xs text-zinc-400">Follow Requirement<select disabled={!data?.permissions.canEditRequirement || saving} value={selectedStatus?.follow_requirement || "unreviewed"} onChange={(e) => void patchClient(selected.id, { followRequirement: e.target.value })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white disabled:opacity-50">{Object.entries(FOLLOW_REQUIREMENT_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Workflow Status<select disabled={!data?.permissions.canRecordFollow || saving} value={selectedStatus?.workflow_status || "not_started"} onChange={(e) => void patchClient(selected.id, { workflowStatus: e.target.value })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white disabled:opacity-50">{Object.entries(WORKFLOW_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Priority<select disabled={!data?.permissions.canManageAssignments || saving} value={selectedStatus?.priority || ""} onChange={(e) => void patchClient(selected.id, { priority: e.target.value || null })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white disabled:opacity-50"><option value="">No priority</option><option value="p1">P1</option><option value="p2">P2</option><option value="p3">P3</option></select></label>
            <label className="text-xs text-zinc-400">Nutrition Coach<select disabled={!data?.permissions.canManageAssignments || saving} value={selectedCoachId} onChange={(e) => void patchClient(selected.id, { nutritionCoachId: e.target.value || null })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white disabled:opacity-50"><option value="">Chưa phân công</option>{nutritionCoaches.map((coach) => <option key={coach.id} value={coach.id}>{coach.full_name || coach.email}</option>)}</select></label>
            <label className="text-xs text-zinc-400 sm:col-span-2">Reason<select disabled={!data?.permissions.canEditRequirement || saving} value={selectedStatus?.follow_reason || ""} onChange={(e) => void patchClient(selected.id, { followReason: e.target.value || null })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white disabled:opacity-50"><option value="">No reason</option>{FOLLOW_REASON_OPTIONS.map((reason) => <option key={reason}>{reason}</option>)}</select></label>
            <label className="text-xs text-zinc-400">Next Follow<input type="date" disabled={saving} value={selectedStatus?.next_follow_at || ""} onChange={(e) => void patchClient(selected.id, { nextFollowAt: e.target.value || null })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm text-white" /></label>
          </div>

          <section className="mt-5 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4">
            <div className="flex items-center justify-between"><div><p className="text-[10px] font-black uppercase tracking-widest text-yellow-400">Client 4R</p><h3 className="mt-1 font-black">{formatMonthLabel(reportMonth)}</h3></div><p className="text-xs text-zinc-500">{FOUR_R.filter((item) => selectedFourR[item.key]).length}/4 achieved</p></div>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">{FOUR_R.map((item) => { const achieved = selectedFourR[item.key]; return <div key={item.key} className={`rounded-xl border px-3 py-2 text-center text-xs font-black ${achieved ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : "border-white/[0.08] bg-black/30 text-zinc-600"}`}>{achieved ? "✓ " : ""}{item.label}</div>; })}</div>
          </section>

          <section className="mt-5 rounded-3xl border border-cyan-400/20 bg-cyan-400/[0.035] p-4">
            <div className="mb-3 flex items-end justify-between gap-3"><div><p className="text-[10px] font-black uppercase tracking-widest text-cyan-300">Scanner Data · {formatMonthLabel(reportMonth)}</p><h3 className="mt-1 text-lg font-black">Scanned Nutrition Follow-ups</h3><p className="mt-1 text-xs text-zinc-500">Dữ liệu lấy trực tiếp từ QR nutrition scan, không nhập lại.</p></div><span className="text-xs font-bold text-cyan-300">{selectedSessions.length} scans</span></div>
            <div className="space-y-3">
              {selectedSessions.map((session) => <article key={session.id} className="rounded-2xl border border-white/[0.08] bg-black/30 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold">{formatDateTime(session.created_at)}</p><p className="text-xs text-zinc-500">{session.trainer_id ? profilesById.get(session.trainer_id)?.full_name || profilesById.get(session.trainer_id)?.email || "Coach" : "Coach"}</p></div><span className="rounded-full border border-cyan-400/20 bg-cyan-400/10 px-2 py-1 text-[10px] font-black text-cyan-300">{session.status || "success"}</span></div>
                <div className="mt-3 space-y-2 text-sm"><p><span className="font-bold text-zinc-500">Topic:</span> {session.session_topic || "—"}</p><p className="whitespace-pre-wrap"><span className="font-bold text-zinc-500">Content:</span> {session.session_content || "—"}</p>{session.trainer_note && session.trainer_note !== session.session_content ? <p className="whitespace-pre-wrap"><span className="font-bold text-zinc-500">Note:</span> {session.trainer_note}</p> : null}</div>
              </article>)}
              {!selectedSessions.length ? <p className="rounded-2xl border border-white/[0.08] p-5 text-center text-sm text-zinc-500">Không có nutrition scan trong {formatMonthLabel(reportMonth)}.</p> : null}
            </div>
          </section>

          {data?.permissions.canRecordFollow ? <button onClick={() => setShowFollowForm((value) => !value)} className="mt-5 w-full rounded-2xl bg-yellow-400 px-4 py-3 text-sm font-black text-black">+ Record Follow Report</button> : null}

          {showFollowForm ? <form action={submitFollow} className="mt-4 space-y-3 rounded-3xl border border-yellow-400/20 bg-yellow-400/[0.04] p-4">
            <h3 className="font-black">New Follow Report</h3>
            {(data?.viewer.role === "admin" || data?.viewer.role === "manager") ? <select name="nutritionCoachId" defaultValue={selectedCoachId} className="w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm"><option value="">Current assignment</option>{nutritionCoaches.map((coach) => <option key={coach.id} value={coach.id}>{coach.full_name || coach.email}</option>)}</select> : null}
            <div className="grid gap-3 sm:grid-cols-2"><select name="method" defaultValue="chat" className="rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm">{Object.entries(FOLLOW_METHOD_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><select name="clientResponded" defaultValue="yes" className="rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm"><option value="yes">Khách có phản hồi</option><option value="no">Không phản hồi</option></select></div>
            {[["nutritionSummary","Ăn uống / compliance"],["bodyComp","Weight / body comp"],["activity","Training / activity"],["currentIssue","Vấn đề hiện tại"],["actionTaken","Action đã làm"],["followResult","Kết quả follow"],["nextAction","Next action"]].map(([name, placeholder]) => <textarea key={name} name={name} placeholder={placeholder} rows={2} className="w-full rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm outline-none focus:border-yellow-400" />)}
            <div className="grid gap-3 sm:grid-cols-2"><input name="nextFollowAt" type="date" className="rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm" /><select name="outcome" defaultValue="complete" className="rounded-xl border border-white/10 bg-black px-3 py-2.5 text-sm">{Object.entries(FOLLOW_OUTCOME_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div>
            <div className="rounded-2xl border border-white/[0.08] bg-black/30 p-3"><p className="text-xs font-black uppercase tracking-widest text-yellow-400">4R đạt được</p><p className="mt-1 text-[11px] text-zinc-500">Tick R nào thì bắt buộc ghi nội dung R đó.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{FOUR_R.map((item) => <div key={item.key} className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3"><label className="flex items-center gap-2 text-sm font-black"><input type="checkbox" name={item.formFlag} /><span className={item.color}>{item.label}</span></label><p className="mt-1 text-[11px] leading-4 text-zinc-500">{item.help}</p><textarea name={item.formDetail} rows={2} placeholder={`Nội dung ${item.label}...`} className="mt-2 w-full rounded-lg border border-white/10 bg-black px-2.5 py-2 text-xs outline-none focus:border-yellow-400" /></div>)}</div></div>
            <button disabled={saving} className="w-full rounded-xl bg-emerald-400 px-4 py-3 text-sm font-black text-black disabled:opacity-50">{saving ? "Saving..." : "Submit Follow"}</button>
          </form> : null}

          <section className="mt-6">
            <div className="mb-3 flex items-center justify-between"><div><h3 className="text-lg font-black">Follow Report History</h3><p className="text-xs text-zinc-500">{formatMonthLabel(reportMonth)}</p></div><span className="text-xs text-zinc-500">{selectedLogs.length} records</span></div>
            <div className="space-y-3">
              {selectedLogs.map((log) => {
                const canEdit4R = data?.viewer.role === "admin" || data?.viewer.role === "manager" || (data?.viewer.role === "nutrition_coach" && log.nutrition_coach_id === data.viewer.id);
                return <article key={log.id} className="rounded-2xl border border-white/[0.08] bg-white/[0.035] p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-bold">{formatDateTime(log.follow_date)}</p><p className="text-xs text-zinc-500">{profilesById.get(log.nutrition_coach_id)?.full_name || "Nutrition Coach"} · {FOLLOW_METHOD_LABELS[log.method]}</p></div><div className="flex items-center gap-2"><span className="rounded-full border border-white/10 px-2 py-1 text-[10px] font-bold text-zinc-300">{FOLLOW_OUTCOME_LABELS[log.outcome]}</span>{canEdit4R ? <button type="button" onClick={() => setEditing4RLogId(editing4RLogId === log.id ? null : log.id)} className="rounded-lg border border-yellow-400/20 px-2 py-1 text-[10px] font-black text-yellow-300">{editing4RLogId === log.id ? "Cancel" : "Edit 4R"}</button> : null}</div></div>
                  {log.current_issue ? <p className="mt-3 text-sm"><span className="text-zinc-500">Issue:</span> {log.current_issue}</p> : null}
                  {log.nutrition_summary ? <p className="mt-1 whitespace-pre-wrap text-sm"><span className="text-zinc-500">Nutrition:</span> {log.nutrition_summary}</p> : null}
                  {log.action_taken ? <p className="mt-1 text-sm"><span className="text-zinc-500">Action:</span> {log.action_taken}</p> : null}
                  {log.follow_result ? <p className="mt-1 text-sm"><span className="text-zinc-500">Result:</span> {log.follow_result}</p> : null}
                  {log.next_action ? <p className="mt-1 text-sm"><span className="text-zinc-500">Next:</span> {log.next_action}</p> : null}

                  <div className="mt-3 grid gap-2 sm:grid-cols-2">{FOUR_R.filter((item) => log[item.flag]).map((item) => <div key={item.key} className="rounded-xl border border-white/[0.08] bg-black/30 p-3"><p className={`text-xs font-black ${item.color}`}>{item.label}</p><p className="mt-1 whitespace-pre-wrap text-xs text-zinc-300">{log[item.detail] || "Legacy record — chưa có nội dung chi tiết. Hãy dùng Edit 4R để bổ sung."}</p></div>)}</div>

                  {editing4RLogId === log.id ? <form action={(formData) => save4R(log.id, formData)} className="mt-4 rounded-2xl border border-yellow-400/20 bg-yellow-400/[0.035] p-3"><p className="text-xs font-black uppercase tracking-widest text-yellow-400">Edit 4R</p><p className="mt-1 text-[11px] text-zinc-500">Nếu bật một R, nội dung tương ứng là bắt buộc.</p><div className="mt-3 grid gap-3 sm:grid-cols-2">{FOUR_R.map((item) => <div key={item.key} className="rounded-xl border border-white/[0.08] bg-black/30 p-3"><label className="flex items-center gap-2 text-sm font-black"><input type="checkbox" name={item.formFlag} defaultChecked={Boolean(log[item.flag])} /><span className={item.color}>{item.label}</span></label><textarea name={item.formDetail} defaultValue={log[item.detail] || ""} rows={2} placeholder={`Ghi rõ ${item.label}...`} className="mt-2 w-full rounded-lg border border-white/10 bg-black px-2.5 py-2 text-xs outline-none focus:border-yellow-400" /></div>)}</div><button disabled={saving} className="mt-3 w-full rounded-xl bg-yellow-400 px-3 py-2.5 text-xs font-black text-black disabled:opacity-50">{saving ? "Saving..." : "Save 4R Changes"}</button></form> : null}
                </article>;
              })}
              {!selectedLogs.length ? <p className="rounded-2xl border border-white/[0.08] p-5 text-center text-sm text-zinc-500">Không có follow report trong {formatMonthLabel(reportMonth)}.</p> : null}
            </div>
          </section>
        </aside>
      </div> : null}
    </main>
  );
}
