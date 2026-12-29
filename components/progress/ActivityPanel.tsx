"use client";

import { useState } from "react";
import { playBadge } from "@/lib/celebrate";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { averageLogged, cardioMinutes, lastNDays, stepsByDay, torontoDay, type ActivityEntry, type ClientGoals } from "@/lib/progress";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

type Draft = { kind: "steps" | "cardio"; day: string; steps: string; duration: string; distance: string; type: string; notes: string };

/** Activity card: today's steps vs goal, last 7 days, weekly cardio, and a quick log form. */
export default function ActivityPanel({
  clientId,
  entries,
  goals,
  viewer,
  userId,
  canWrite,
  onChanged,
  openNew,
}: {
  clientId: string;
  entries: ActivityEntry[];
  goals: ClientGoals | null;
  viewer: "client" | "staff";
  userId: string | null;
  canWrite: boolean;
  onChanged: () => void;
  openNew?: boolean;
}) {
  const { t, date: formatDay } = useI18n();
  const editableSource = viewer === "client" ? "client" : "coach";
  // Steps are one total per date: open the form on today's saved total so saving replaces it.
  const newDraft = (kind: "steps" | "cardio"): Draft => {
    const own = entries.find((e) => e.kind === "steps" && e.activity_date === torontoDay() && e.source === editableSource);
    return { kind, day: torontoDay(), steps: kind === "steps" && own ? String(own.steps ?? "") : "", duration: "", distance: "", type: "", notes: "" };
  };
  const [draft, setDraft] = useState<Draft | null>(() => (openNew ? newDraft("steps") : null));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const today = torontoDay();
  const week = lastNDays(7, today);
  const byDay = stepsByDay(entries, week);
  const todaySteps = byDay[byDay.length - 1].steps;
  const avg = averageLogged(byDay.map((d) => d.steps));
  const cardio = cardioMinutes(entries, week);
  const maxSteps = Math.max(goals?.daily_steps || 0, ...byDay.map((d) => d.steps || 0), 1);
  const recent = entries.slice(0, 8);

  async function save() {
    if (!draft) return;
    const row: Record<string, unknown> = { client_id: clientId, activity_date: draft.day, kind: draft.kind, notes: draft.notes.trim() || null, source: editableSource, recorded_by: userId };
    if (draft.kind === "steps") {
      const steps = Number(draft.steps.replace(/\D/g, ""));
      if (!draft.steps.trim() || !Number.isInteger(steps) || steps > 200000) return setMessage(t("progress.invalidSteps"));
      row.steps = steps;
    } else {
      const duration = draft.duration.trim() ? Number(draft.duration) : null;
      const distance = draft.distance.trim() ? Number(draft.distance.replace(",", ".")) : null;
      if ((duration === null && distance === null) || (duration !== null && !Number.isInteger(duration)) || (distance !== null && !Number.isFinite(distance))) {
        return setMessage(t("progress.invalidCardio"));
      }
      row.duration_min = duration;
      row.distance_km = distance;
      row.cardio_type = draft.type.trim() || null;
    }
    setBusy(true);
    const { error } =
      draft.kind === "steps"
        ? await supabase.rpc("set_daily_steps", { p_client_id: clientId, p_date: draft.day, p_steps: row.steps, p_notes: row.notes })
        : await supabase.from("activity_entries").insert(row);
    setBusy(false);
    if (error) return setMessage(error.message);
    if (viewer === "client") {
      const stepGoal = goals?.daily_steps;
      const cardioGoal = goals?.weekly_cardio_min;
      if (draft.kind === "steps") {
        const steps = Number(row.steps);
        if (stepGoal && draft.day === today && (todaySteps ?? 0) < stepGoal && steps >= stepGoal) {
          playBadge({ value: t("celebrate.steps", { count: steps.toLocaleString() }), label: t("celebrate.daily") });
        }
      } else if (cardioGoal && week.includes(draft.day) && cardio < cardioGoal && cardio + Number(row.duration_min || 0) >= cardioGoal) {
        playBadge({ value: t("celebrate.cardio", { count: cardio + Number(row.duration_min || 0) }), label: t("celebrate.weekly") });
      }
    }
    setDraft(null);
    setMessage("");
    onChanged();
  }

  async function remove(entry: ActivityEntry) {
    if (!window.confirm(t("progress.deleteAsk"))) return;
    const { error } = await supabase.from("activity_entries").delete().eq("id", entry.id);
    if (error) return setMessage(error.message);
    onChanged();
  }

  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
      <h2 className="text-base font-semibold">{t("progress.activity")}</h2>

      <div className="mt-3 flex items-end justify-between gap-3">
        <div>
          <p className="text-[11px] uppercase tracking-widest text-zinc-500">{t("progress.today")} · {t("progress.steps")}</p>
          <p className="text-3xl font-semibold tabular-nums">{todaySteps === null ? t("progress.noEntry") : todaySteps.toLocaleString()}</p>
          {goals?.daily_steps ? <p className="text-xs text-zinc-500">{t("progress.stepsGoal", { count: goals.daily_steps.toLocaleString() })}</p> : null}
        </div>
        <div className="text-right text-xs text-zinc-400">
          {avg !== null ? <p>{t("progress.weekAvg", { count: avg.toLocaleString() })}</p> : null}
          <p>{t("progress.weekCardio", { count: cardio })}</p>
          {goals?.weekly_cardio_min ? <p className="text-zinc-500">{t("progress.cardioGoal", { count: goals.weekly_cardio_min })}</p> : null}
        </div>
      </div>

      <p className="mt-4 text-[11px] uppercase tracking-widest text-zinc-500">{t("progress.last7")}</p>
      <div className="mt-2 grid grid-cols-7 items-end gap-1.5" style={{ height: 96 }}>
        {byDay.map((d) => {
          const reached = goals?.daily_steps && d.steps !== null && d.steps >= goals.daily_steps;
          return (
            <div key={d.day} className="flex h-full flex-col items-center justify-end gap-1" title={d.steps === null ? t("progress.noEntry") : `${d.steps}`}>
              {d.steps === null ? (
                <div className="h-1 w-full rounded-full border border-dashed border-white/15" aria-hidden="true" />
              ) : (
                <div className={`w-full rounded-md ${reached ? "bg-emerald-400" : "bg-yellow-400"}`} style={{ height: `${Math.max(4, (d.steps / maxSteps) * 72)}px` }} />
              )}
              <span className="text-[10px] text-zinc-500">{formatDay(`${d.day}T12:00:00Z`, { weekday: "narrow" })}</span>
            </div>
          );
        })}
      </div>

      {canWrite ? (
        draft ? (
          <div className="mt-4 space-y-2 rounded-2xl border border-yellow-400/30 bg-black/40 p-3">
            <label className="block text-xs text-zinc-400">
              {t("progress.activityDate")}
              <input type="date" max={today} value={draft.day} onChange={(e) => setDraft({ ...draft, day: e.target.value })} className={`${input} [color-scheme:dark]`} />
            </label>
            {draft.kind === "steps" ? (
              <label className="block text-xs text-zinc-400">
                {t("progress.steps")}
                <input inputMode="numeric" autoFocus value={draft.steps} onChange={(e) => setDraft({ ...draft, steps: e.target.value })} className={input} />
              </label>
            ) : null}
            {draft.kind === "steps" ? (
              <p className="text-[11px] text-zinc-500">{t("progress.stepsTotalHint")}</p>
            ) : (
              <>
                <input aria-label={t("progress.cardioType")} placeholder={t("progress.cardioType")} value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value.slice(0, 60) })} className={input} />
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-zinc-400">{t("progress.duration")}<input inputMode="numeric" value={draft.duration} onChange={(e) => setDraft({ ...draft, duration: e.target.value.replace(/\D/g, "") })} className={input} /></label>
                  <label className="text-xs text-zinc-400">{t("progress.distance")}<input inputMode="decimal" value={draft.distance} onChange={(e) => setDraft({ ...draft, distance: e.target.value })} className={input} /></label>
                </div>
              </>
            )}
            <input aria-label={t("progress.notes")} placeholder={t("progress.notes")} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value.slice(0, 500) })} className={input} />
            {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
            <div className="flex gap-2">
              <button type="button" onClick={save} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{busy ? t("progress.saving") : t("progress.save")}</button>
              <button type="button" onClick={() => { setDraft(null); setMessage(""); }} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-2 gap-2">
            {(["steps", "cardio"] as const).map((kind) => (
              <button
                key={kind}
                type="button"
                onClick={() => setDraft(newDraft(kind))}
                className={`min-h-12 rounded-2xl text-sm font-bold ${kind === "steps" ? "bg-yellow-400 text-black" : "border border-white/15 text-white"}`}
              >
                {t(kind === "steps" ? "progress.addSteps" : "progress.addCardio")}
              </button>
            ))}
          </div>
        )
      ) : null}

      {recent.length ? (
        <ul className="mt-4 divide-y divide-white/[0.06]">
          {recent.map((entry) => (
            <li key={entry.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <div className="min-w-0">
                <p className="font-semibold">
                  {entry.kind === "steps"
                    ? `${Number(entry.steps).toLocaleString()} ${t("progress.steps").toLowerCase()}`
                    : [entry.cardio_type || t("progress.cardio"), entry.duration_min ? `${entry.duration_min} ${t("progress.minutes")}` : null, entry.distance_km ? `${entry.distance_km} ${t("progress.km")}` : null].filter(Boolean).join(" · ")}
                </p>
                <p className="truncate text-[11px] text-zinc-500">
                  {formatDay(`${entry.activity_date}T12:00:00Z`, { weekday: "short", day: "numeric", month: "short" })} · {t(`progress.source.${entry.source}` as MessageKey)}
                  {entry.notes ? ` · ${entry.notes}` : ""}
                </p>
              </div>
              {canWrite && entry.source === editableSource ? (
                <button type="button" onClick={() => remove(entry)} className="shrink-0 text-xs font-semibold text-rose-300">{t("progress.delete")}</button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : !canWrite ? (
        <p className="mt-3 text-sm text-zinc-500">{t("progress.noActivity")}</p>
      ) : null}
    </section>
  );
}
