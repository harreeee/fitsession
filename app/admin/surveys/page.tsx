"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "../../../lib/supabaseClient";
import { getCurrentUserRole } from "../../../lib/checkUserRole";
import { RED_FLAG_LABELS, optionLabel } from "@/lib/clientSurvey";

type Tab = "flags" | "trainers" | "feedback";

type SurveyRow = {
  id: string;
  client_id: string;
  trainer_id: string | null;
  nutrition_coach_id: string | null;
  q1q3_anonymous: boolean;
  q1_rating: number | null;
  q1_options: string[];
  q2_rating: number;
  q2_options: string[];
  q3_rating: number | null;
  q3_options: string[];
  q4_score: number;
  q4_options: string[];
  q5_text: string | null;
  wants_contact: boolean;
  safety_concern: boolean;
  trainer_visible: boolean;
  submitted_at: string;
  clients: { full_name: string | null; client_code: string | null } | { full_name: string | null; client_code: string | null }[] | null;
};

type AnonymousRow = {
  id: string;
  trainer_id: string | null;
  week_start: string;
  q1_rating: number;
  q1_options: string[];
  q3_rating: number;
  q3_options: string[];
};

type FlagRow = {
  id: string;
  survey_id: string | null;
  client_id: string | null;
  trainer_id: string | null;
  is_anonymous: boolean;
  reasons: string[];
  status: FlagStatus;
  assigned_to: string | null;
  assigned_at: string | null;
  started_at: string | null;
  resolution_note: string | null;
  resolved_at: string | null;
  notified_at: string | null;
  created_at: string;
  clients: SurveyRow["clients"];
};

type FlagStatus = "new" | "assigned" | "in_progress" | "resolved";

const FLAG_STATUS_LABELS: Record<FlagStatus, string> = {
  new: "Mới",
  assigned: "Đã giao",
  in_progress: "Đang xử lý",
  resolved: "Đã xử lý",
};

type Person = { id: string; full_name: string | null; email: string | null; role: string | null };

const MIN_RESPONSES = 5;
const WINDOW_DAYS = 28;

function clientOf(value: SurveyRow["clients"]) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function formatDateTime(value: string | null) {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
}

function average(values: number[]) {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function formatAverage(value: number | null, digits = 1) {
  return value === null ? "–" : value.toFixed(digits);
}

function countOptions(lists: string[][]) {
  const counts = new Map<string, number>();
  for (const list of lists) for (const key of list) counts.set(key, (counts.get(key) || 0) + 1);
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
}

export default function AdminSurveysPage() {
  const router = useRouter();
  const [checking, setChecking] = useState(true);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [tab, setTab] = useState<Tab>("flags");
  const [surveys, setSurveys] = useState<SurveyRow[]>([]);
  const [anonymous, setAnonymous] = useState<AnonymousRow[]>([]);
  const [flags, setFlags] = useState<FlagRow[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingFlag, setSavingFlag] = useState("");
  const [assignees, setAssignees] = useState<Record<string, string>>({});

  const fetchData = useCallback(async () => {
    setLoading(true);
    setMessage("");
    const since = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    const sinceDate = since.slice(0, 10);
    const [surveyResult, anonymousResult, flagResult, peopleResult] = await Promise.all([
      supabase
        .from("client_surveys")
        .select("id, client_id, trainer_id, nutrition_coach_id, q1q3_anonymous, q1_rating, q1_options, q2_rating, q2_options, q3_rating, q3_options, q4_score, q4_options, q5_text, wants_contact, safety_concern, trainer_visible, submitted_at, clients(full_name, client_code)")
        .gte("submitted_at", since)
        .order("submitted_at", { ascending: false })
        .limit(1000),
      supabase
        .from("client_survey_anonymous")
        .select("id, trainer_id, week_start, q1_rating, q1_options, q3_rating, q3_options")
        .gte("week_start", sinceDate)
        .limit(1000),
      supabase
        .from("survey_red_flags")
        .select("id, survey_id, client_id, trainer_id, is_anonymous, reasons, status, assigned_to, assigned_at, started_at, resolution_note, resolved_at, notified_at, created_at, clients(full_name, client_code)")
        .order("status", { ascending: true })
        .order("created_at", { ascending: false })
        .limit(200),
      supabase
        .from("profiles")
        .select("id, full_name, email, role")
        .in("role", ["trainer", "nutrition_coach", "admin", "manager", "deactivated"]),
    ]);

    const firstError = [surveyResult.error, anonymousResult.error, flagResult.error, peopleResult.error].find(Boolean);
    if (firstError) {
      setMessage(`${firstError.message}. Hãy chạy migration 20261222130000_survey_checkin_cycle.sql trước.`);
      setLoading(false);
      return;
    }

    setSurveys((surveyResult.data || []) as SurveyRow[]);
    setAnonymous((anonymousResult.data || []) as AnonymousRow[]);
    setFlags((flagResult.data || []) as FlagRow[]);
    setPeople((peopleResult.data || []) as Person[]);
    setLoading(false);
  }, []);

  useEffect(() => {
    async function protect() {
      const { user, role } = await getCurrentUserRole();
      if (!user) {
        router.push("/login");
        return;
      }
      if (role !== "admin" && role !== "manager") {
        router.push("/");
        return;
      }
      setChecking(false);
      await fetchData();
    }
    void protect();
  }, [fetchData, router]);

  const nameOf = useCallback(
    (id: string | null) => people.find((person) => person.id === id)?.full_name || people.find((person) => person.id === id)?.email || "Không rõ",
    [people],
  );

  // Trainer scores over the last 4 weeks; Q1/Q3 combine named and anonymous answers.
  const trainerScores = useMemo(() => {
    const cutoff = Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const cutoffDate = new Date(cutoff).toISOString().slice(0, 10);
    const byTrainer = new Map<string, { q1: number[]; q3: number[]; q3Options: string[][]; q4: number[]; responses: number }>();
    const entry = (trainerId: string) => {
      const current = byTrainer.get(trainerId) || { q1: [], q3: [], q3Options: [], q4: [], responses: 0 };
      byTrainer.set(trainerId, current);
      return current;
    };
    for (const row of surveys) {
      if (!row.trainer_id || new Date(row.submitted_at).getTime() < cutoff) continue;
      const current = entry(row.trainer_id);
      current.responses += 1;
      current.q4.push(row.q4_score);
      if (!row.q1q3_anonymous) {
        if (row.q1_rating !== null) current.q1.push(row.q1_rating);
        if (row.q3_rating !== null) current.q3.push(row.q3_rating);
        current.q3Options.push(row.q3_options);
      }
    }
    for (const row of anonymous) {
      if (!row.trainer_id || row.week_start < cutoffDate) continue;
      const current = entry(row.trainer_id);
      current.q1.push(row.q1_rating);
      current.q3.push(row.q3_rating);
      current.q3Options.push(row.q3_options);
    }
    return Array.from(byTrainer.entries())
      .map(([trainerId, data]) => ({
        trainerId,
        responses: data.responses,
        q1: average(data.q1),
        q3: average(data.q3),
        q4: average(data.q4),
        q3Issues: countOptions(data.q3Options),
      }))
      .sort((a, b) => b.responses - a.responses);
  }, [anonymous, surveys]);

  const coachScores = useMemo(() => {
    const cutoff = Date.now() - WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const byCoach = new Map<string, { q2: number[]; options: string[][] }>();
    for (const row of surveys) {
      if (!row.nutrition_coach_id || new Date(row.submitted_at).getTime() < cutoff) continue;
      const current = byCoach.get(row.nutrition_coach_id) || { q2: [], options: [] };
      current.q2.push(row.q2_rating);
      current.options.push(row.q2_options);
      byCoach.set(row.nutrition_coach_id, current);
    }
    return Array.from(byCoach.entries()).map(([coachId, data]) => ({
      coachId,
      responses: data.q2.length,
      q2: average(data.q2),
      issues: countOptions(data.options),
    }));
  }, [surveys]);

  const openFlags = flags.filter((flag) => flag.status !== "resolved");
  const staffPeople = people.filter((person) => person.role !== "client" && person.role !== "deactivated");
  const feedback = surveys.filter((row) => row.q5_text);

  async function runFlagAction(flag: FlagRow, action: "assign" | "start") {
    setSavingFlag(flag.id);
    const { error } =
      action === "assign"
        ? await supabase.rpc("assign_survey_red_flag", { p_flag_id: flag.id, p_assignee: assignees[flag.id] || flag.assigned_to || "" })
        : await supabase.rpc("start_survey_red_flag", { p_flag_id: flag.id });
    setSavingFlag("");
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage(action === "assign" ? "Đã giao người xử lý." : "Đã chuyển sang Đang xử lý.");
    await fetchData();
  }

  async function toggleTrainerVisible(row: SurveyRow) {
    const { error } = await supabase.rpc("set_survey_trainer_visibility", { p_survey_id: row.id, p_visible: !row.trainer_visible });
    if (error) {
      setMessage(error.message);
      return;
    }
    await fetchData();
  }

  async function resolveFlag(flag: FlagRow) {
    const note = (notes[flag.id] || "").trim();
    if (!note) {
      setMessage("Ghi chú cách đã xử lý (đã gọi / nhắn khách...) trước khi đóng cờ.");
      return;
    }
    setSavingFlag(flag.id);
    const { error } = await supabase.rpc("resolve_survey_red_flag", { p_flag_id: flag.id, p_note: note });
    setSavingFlag("");
    if (error) {
      setMessage(error.message);
      return;
    }
    setMessage("Đã đánh dấu đã xử lý.");
    await fetchData();
  }

  if (checking) {
    return <main className="flex min-h-screen items-center justify-center bg-black text-yellow-400">Đang kiểm tra quyền...</main>;
  }

  return (
    <main className="min-h-screen bg-[#070707] p-3 text-white md:p-6">
      <div className="mx-auto max-w-[1400px] space-y-4">
        <header className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <Link href="/admin" className="text-sm text-zinc-500 hover:text-yellow-300">← Dashboard</Link>
            <h1 className="mt-2 text-3xl font-semibold">Khảo sát khách hàng</h1>
            <p className="mt-1 text-sm text-zinc-400">
              Điểm HLV là trung bình 4 tuần gần nhất; dưới {MIN_RESPONSES} phiếu chỉ để tham khảo. Câu 1 và 3 gồm cả phiếu ẩn danh.
            </p>
          </div>
          <button type="button" onClick={() => void fetchData()} className="h-11 rounded-xl border border-white/15 px-4 text-sm text-zinc-300 hover:border-yellow-400 hover:text-yellow-300">Làm mới</button>
        </header>

        <nav aria-label="Khảo sát" className="flex flex-wrap gap-2">
          {([
            ["flags", `Cờ đỏ (${openFlags.length})`],
            ["trainers", "Điểm HLV & dinh dưỡng"],
            ["feedback", `Góp ý câu 5 (${feedback.length})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-current={tab === key ? "page" : undefined}
              className={`min-h-11 rounded-xl px-4 text-sm font-semibold ${tab === key ? "bg-yellow-400 text-black" : "border border-white/10 text-zinc-300 hover:border-yellow-400"}`}
            >
              {label}
            </button>
          ))}
        </nav>

        {message ? <div className="rounded-2xl border border-yellow-400/25 bg-yellow-400/[0.08] p-4 text-sm text-yellow-100">{message}</div> : null}

        {loading ? (
          <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-16 text-center text-yellow-400">Đang tải...</div>
        ) : null}

        {!loading && tab === "flags" ? (
          <section className="space-y-3">
            {flags.length === 0 ? <p className="rounded-3xl border border-white/10 p-10 text-center text-zinc-500">Chưa có cờ đỏ.</p> : null}
            {flags.map((flag) => {
              const client = clientOf(flag.clients);
              return (
                <div key={flag.id} className={`rounded-3xl border p-5 ${flag.status !== "resolved" ? "border-rose-400/40 bg-rose-400/[0.06]" : "border-white/10 bg-white/[0.03]"}`}>
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className={`rounded-full px-2 py-0.5 font-semibold uppercase ${flag.status === "new" ? "bg-rose-400 text-black" : flag.status === "resolved" ? "bg-zinc-700 text-zinc-200" : "bg-amber-300 text-black"}`}>{FLAG_STATUS_LABELS[flag.status] || flag.status}</span>
                        {flag.assigned_to ? <span className="text-zinc-400">· phụ trách: {nameOf(flag.assigned_to)}</span> : null}
                        <span className="text-zinc-500">{formatDateTime(flag.created_at)}</span>
                        <span className="text-zinc-500">{flag.notified_at ? "· đã gửi email" : "· chưa gửi email"}</span>
                      </div>
                      <p className="mt-2 text-lg font-semibold">
                        {flag.is_anonymous ? "Khách ẩn danh" : client?.full_name || "Khách hàng"}
                        {!flag.is_anonymous && client?.client_code ? <span className="ml-2 text-sm text-zinc-500">{client.client_code}</span> : null}
                      </p>
                      <p className="text-sm text-zinc-400">HLV: {nameOf(flag.trainer_id)}</p>
                      <ul className="mt-3 list-disc space-y-1 pl-5 text-sm text-zinc-200">
                        {flag.reasons.map((reason) => <li key={reason}>{RED_FLAG_LABELS[reason] || reason}</li>)}
                      </ul>
                      {flag.resolution_note ? <p className="mt-3 text-sm text-emerald-300">Đã xử lý: {flag.resolution_note}</p> : null}
                    </div>
                    {flag.status !== "resolved" ? (
                      <div className="grid w-full gap-2 md:w-80">
                        <div className="flex gap-2">
                          <label className="sr-only" htmlFor={`assignee-${flag.id}`}>Người xử lý</label>
                          <select id={`assignee-${flag.id}`} value={assignees[flag.id] || flag.assigned_to || ""} onChange={(event) => setAssignees((current) => ({ ...current, [flag.id]: event.target.value }))} className="min-h-11 flex-1 rounded-xl border border-white/15 bg-black px-3 text-sm">
                            <option value="">Chọn người xử lý</option>
                            {staffPeople.map((person) => <option key={person.id} value={person.id}>{person.full_name || person.email}</option>)}
                          </select>
                          <button type="button" disabled={savingFlag === flag.id || !(assignees[flag.id] || flag.assigned_to)} onClick={() => void runFlagAction(flag, "assign")} className="min-h-11 rounded-xl border border-white/15 px-3 text-sm text-zinc-200 hover:border-yellow-400 disabled:opacity-50">Giao</button>
                        </div>
                        {flag.status === "new" || flag.status === "assigned" ? (
                          <button type="button" disabled={savingFlag === flag.id} onClick={() => void runFlagAction(flag, "start")} className="min-h-11 rounded-xl border border-amber-300/50 text-sm text-amber-200 hover:bg-amber-300/10 disabled:opacity-50">Bắt đầu xử lý</button>
                        ) : null}
                        <label className="sr-only" htmlFor={`note-${flag.id}`}>Ghi chú xử lý</label>
                        <textarea id={`note-${flag.id}`} value={notes[flag.id] || ""} onChange={(event) => setNotes((current) => ({ ...current, [flag.id]: event.target.value }))} placeholder="Đã gọi khách lúc..., kết quả..." className="min-h-20 rounded-xl border border-white/15 bg-black px-3 py-2 text-sm outline-none focus:border-yellow-400" />
                        <button type="button" disabled={savingFlag === flag.id} onClick={() => void resolveFlag(flag)} className="min-h-11 rounded-xl bg-yellow-400 text-sm font-semibold text-black disabled:opacity-50">Đánh dấu đã xử lý</button>
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </section>
        ) : null}

        {!loading && tab === "trainers" ? (
          <div className="space-y-4">
            <section className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04]">
              <h2 className="border-b border-white/10 px-5 py-4 text-lg font-semibold">HLV · 4 tuần gần nhất</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-left text-sm">
                  <thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th className="px-5 py-3 font-medium">HLV</th><th className="px-3 py-3 text-right font-medium">Phiếu</th><th className="px-3 py-3 text-right font-medium">Câu 1 (sao)</th><th className="px-3 py-3 text-right font-medium">Câu 3 (sao)</th><th className="px-3 py-3 text-right font-medium">Câu 4 (0–10)</th><th className="px-5 py-3 font-medium">Hành vi bị chọn ở câu 3</th></tr></thead>
                  <tbody>
                    {trainerScores.map((row) => (
                      <tr key={row.trainerId} className="border-b border-white/[0.06]">
                        <td className="px-5 py-3 font-medium">{nameOf(row.trainerId)}{row.responses < MIN_RESPONSES ? <span className="ml-2 rounded-full border border-white/15 px-2 py-0.5 text-[10px] text-zinc-400">chưa đủ {MIN_RESPONSES} phiếu</span> : null}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{row.responses}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatAverage(row.q1)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatAverage(row.q3)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatAverage(row.q4)}</td>
                        <td className="px-5 py-3 text-zinc-300">{row.q3Issues.length ? row.q3Issues.map(([key, count]) => `${optionLabel(key)} (${count})`).join(" · ") : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {trainerScores.length === 0 ? <p className="py-10 text-center text-zinc-500">Chưa có phiếu trong 4 tuần qua.</p> : null}
              </div>
            </section>

            <section className="overflow-hidden rounded-3xl border border-white/10 bg-white/[0.04]">
              <h2 className="border-b border-white/10 px-5 py-4 text-lg font-semibold">Dinh dưỡng (câu 2) · 4 tuần gần nhất</h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead><tr className="border-b border-white/10 text-xs text-zinc-500"><th className="px-5 py-3 font-medium">Coach dinh dưỡng</th><th className="px-3 py-3 text-right font-medium">Phiếu</th><th className="px-3 py-3 text-right font-medium">Câu 2 (sao)</th><th className="px-5 py-3 font-medium">Lựa chọn</th></tr></thead>
                  <tbody>
                    {coachScores.map((row) => (
                      <tr key={row.coachId} className="border-b border-white/[0.06]">
                        <td className="px-5 py-3 font-medium">{nameOf(row.coachId)}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{row.responses}</td>
                        <td className="px-3 py-3 text-right tabular-nums">{formatAverage(row.q2)}</td>
                        <td className="px-5 py-3 text-zinc-300">{row.issues.length ? row.issues.map(([key, count]) => `${optionLabel(key)} (${count})`).join(" · ") : "–"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {coachScores.length === 0 ? <p className="py-10 text-center text-zinc-500">Chưa có phiếu.</p> : null}
              </div>
            </section>
          </div>
        ) : null}

        {!loading && tab === "feedback" ? (
          <section className="space-y-3">
            {feedback.length === 0 ? <p className="rounded-3xl border border-white/10 p-10 text-center text-zinc-500">Chưa có góp ý.</p> : null}
            {feedback.map((row) => {
              const client = clientOf(row.clients);
              return (
                <div key={row.id} className="rounded-3xl border border-white/10 bg-white/[0.04] p-5">
                  <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                  <p className="text-base leading-7">“{row.q5_text}”</p>
                  <button type="button" onClick={() => void toggleTrainerVisible(row)} aria-pressed={row.trainer_visible} className={`min-h-10 shrink-0 rounded-xl px-3 text-xs font-semibold ${row.trainer_visible ? "bg-emerald-400 text-black" : "border border-white/15 text-zinc-300 hover:border-yellow-400"}`}>{row.trainer_visible ? "HLV đang xem được" : "Cho HLV xem"}</button>
                  </div>
                  {row.wants_contact || row.safety_concern ? (
                    <p className="mt-2 flex gap-2 text-xs">
                      {row.wants_contact ? <span className="rounded-full bg-sky-400/15 px-2 py-0.5 text-sky-200">Muốn quản lý liên hệ</span> : null}
                      {row.safety_concern ? <span className="rounded-full bg-rose-400/15 px-2 py-0.5 text-rose-200">Vấn đề an toàn</span> : null}
                    </p>
                  ) : null}
                  <p className="mt-2 text-xs text-zinc-500">
                    {client?.full_name || "Khách hàng"} · HLV {nameOf(row.trainer_id)} · câu 4: {row.q4_score}/10 · {formatDateTime(row.submitted_at)}
                  </p>
                </div>
              );
            })}
          </section>
        ) : null}
      </div>
    </main>
  );
}
