"use client";

import { useEffect, useMemo, useState } from "react";
import LineChart from "@/components/progress/LineChart";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { playGoalReached, prepareCelebrations } from "@/lib/celebrate";
import {
  averageKg,
  changeTone,
  formatWeight,
  fromKg,
  inRange,
  latestPair,
  nowLocalInput,
  reachedWeightGoal,
  saveUnit,
  toKg,
  torontoLocalToIso,
  type ClientGoals,
  type Range,
  type WeightEntry,
  type WeightUnit,
} from "@/lib/progress";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const RANGES: Range[] = ["7", "30", "90", "all"];

type Draft = { id: string | null; value: string; when: string; notes: string };

/** Weight card: latest value, change, chart with ranges, averages, history and log form. */
export default function WeightPanel({
  clientId,
  entries,
  goals,
  unit,
  onUnit,
  viewer,
  userId,
  canWrite,
  onChanged,
  openNew,
}: {
  clientId: string;
  entries: WeightEntry[];
  goals: ClientGoals | null;
  unit: WeightUnit;
  onUnit: (unit: WeightUnit) => void;
  viewer: "client" | "staff";
  userId: string | null;
  canWrite: boolean;
  onChanged: () => void;
  /** Opened from "Quick log": the form is ready to type in. */
  openNew?: boolean;
}) {
  const { t, date: formatDay, time: formatClock } = useI18n();
  const [range, setRange] = useState<Range>("30");
  const [draft, setDraft] = useState<Draft | null>(() => (openNew ? { id: null, value: "", when: nowLocalInput(), notes: "" } : null));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [showAll, setShowAll] = useState(false);
  const direction = goals?.weight_direction ?? null;

  useEffect(() => {
    if (viewer === "client") void prepareCelebrations();
  }, [viewer]);

  const { latest, previous } = latestPair(entries);
  const delta = latest && previous ? Number(latest.weight_kg) - Number(previous.weight_kg) : null;
  const tone = delta === null ? "neutral" : changeTone(delta, direction);
  const chartEntries = useMemo(() => inRange(entries, range), [entries, range]);
  const avg7 = averageKg(entries, 7);
  const avg30 = averageKg(entries, 30);
  const editableSource = viewer === "client" ? "client" : "coach";

  function startNew() {
    setMessage("");
    setDraft({ id: null, value: "", when: nowLocalInput(), notes: "" });
  }

  function startEdit(entry: WeightEntry) {
    setMessage("");
    const local = new Date(entry.measured_at).toLocaleString("sv-SE", { timeZone: "America/Toronto" }).slice(0, 16).replace(" ", "T");
    setDraft({ id: entry.id, value: fromKg(Number(entry.weight_kg), unit).toFixed(1), when: local, notes: entry.notes || "" });
  }

  async function save() {
    if (!draft) return;
    const value = Number(draft.value.replace(",", "."));
    const kg = toKg(value, unit);
    if (!Number.isFinite(value) || kg < 20 || kg > 400) {
      setMessage(t("progress.invalidWeight"));
      return;
    }
    const measuredAt = torontoLocalToIso(draft.when);
    if (!measuredAt) {
      setMessage(t("progress.invalidWeight"));
      return;
    }
    setBusy(true);
    const fields = { weight_kg: Math.round(kg * 100) / 100, entered_unit: unit, measured_at: measuredAt, notes: draft.notes.trim() || null };
    const result = draft.id
      ? await supabase.from("body_weight_entries").update(fields).eq("id", draft.id)
      : await supabase.from("body_weight_entries").insert({ ...fields, client_id: clientId, source: editableSource, recorded_by: userId });
    setBusy(false);
    if (result.error) {
      setMessage(result.error.message);
      return;
    }
    if (viewer === "client" && !draft.id) celebrate(fields);
    setDraft(null);
    onChanged();
  }

  /** Once per target: weight moves up and down a little around it. */
  function celebrate(saved: { weight_kg: number; measured_at: string }) {
    const reached = reachedWeightGoal(entries, saved, goals);
    if (!reached) return;
    const key = `fxa-goal-met:${clientId}`;
    const mark = `${goals?.weight_direction}:${goals?.target_weight_kg}`;
    try {
      if (window.localStorage.getItem(key) === mark) return;
      window.localStorage.setItem(key, mark);
    } catch {
      /* Storage blocked: it may play again. */
    }
    const amount = `${fromKg(reached.changeKg, unit).toFixed(1)} ${unit}`;
    playGoalReached({
      title: t("celebrate.goal"),
      from: fromKg(reached.from, unit),
      to: fromKg(reached.to, unit),
      unit,
      detail: t(goals?.weight_direction === "gain" ? "celebrate.gained" : "celebrate.lost", { amount, date: formatDay(reached.since, { day: "numeric", month: "long" }) }),
      action: t("celebrate.continue"),
    });
  }

  async function remove(entry: WeightEntry) {
    if (!window.confirm(t("progress.deleteAsk"))) return;
    const { error } = await supabase.from("body_weight_entries").delete().eq("id", entry.id);
    if (error) return setMessage(error.message);
    onChanged();
  }

  const history = [...entries].sort((a, b) => Date.parse(b.measured_at) - Date.parse(a.measured_at));
  const shownHistory = showAll ? history : history.slice(0, 5);
  const toneClass = tone === "good" ? "text-emerald-300" : tone === "bad" ? "text-rose-300" : "text-zinc-300";

  return (
    <section className="rounded-3xl border border-white/[0.08] bg-[#0e0e0e] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{t("progress.weight")}</h2>
        <div role="radiogroup" aria-label={t("progress.unit")} className="flex rounded-xl bg-white/[0.06] p-0.5 text-xs font-semibold">
          {(["kg", "lb"] as const).map((u) => (
            <button
              key={u}
              type="button"
              role="radio"
              aria-checked={unit === u}
              onClick={() => {
                saveUnit(u);
                onUnit(u);
              }}
              className={`min-h-8 rounded-lg px-3 ${unit === u ? "bg-yellow-400 text-black" : "text-zinc-300"}`}
            >
              {u}
            </button>
          ))}
        </div>
      </div>

      {latest ? (
        <div className="mt-3 flex items-end justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-widest text-zinc-500">{t("progress.latest")}</p>
            <p className="text-3xl font-semibold tabular-nums">{formatWeight(latest.weight_kg, unit)}</p>
            <p className="text-xs text-zinc-500">{formatDay(latest.measured_at, { day: "numeric", month: "short", year: "numeric" })}</p>
          </div>
          {delta !== null ? (
            <p className={`text-right text-sm font-semibold tabular-nums ${toneClass}`}>
              {delta > 0 ? "+" : ""}
              {fromKg(delta, unit).toFixed(1)} {unit}
              <span className="block text-[11px] font-normal text-zinc-500">{t("progress.change")}</span>
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-sm text-zinc-500">{t("progress.noWeight")}</p>
      )}

      {entries.length > 1 ? (
        <>
          <div role="tablist" className="mt-4 grid grid-cols-4 gap-1 rounded-xl bg-white/[0.05] p-1">
            {RANGES.map((r) => (
              <button key={r} type="button" role="tab" aria-selected={range === r} onClick={() => setRange(r)} className={`min-h-9 rounded-lg text-xs font-semibold ${range === r ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
                {t(`progress.range.${r}` as MessageKey)}
              </button>
            ))}
          </div>
          <div className="mt-3">
            {chartEntries.length ? (
              <LineChart
                ariaLabel={t("progress.chartLabel")}
                unit={unit}
                points={chartEntries.map((e) => ({ x: Date.parse(e.measured_at), y: fromKg(Number(e.weight_kg), unit), label: formatDay(e.measured_at, { day: "numeric", month: "short" }) }))}
              />
            ) : (
              <p className="py-6 text-center text-sm text-zinc-500">{t("progress.notEnough")}</p>
            )}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2 text-center">
            <div className="rounded-2xl bg-black/40 p-2">
              <p className="text-[11px] text-zinc-500">{t("progress.avg7")}</p>
              <p className="text-sm font-semibold">{avg7 === null ? t("progress.notEnough") : formatWeight(avg7, unit)}</p>
            </div>
            <div className="rounded-2xl bg-black/40 p-2">
              <p className="text-[11px] text-zinc-500">{t("progress.avg30")}</p>
              <p className="text-sm font-semibold">{avg30 === null ? t("progress.notEnough") : formatWeight(avg30, unit)}</p>
            </div>
          </div>
        </>
      ) : null}

      {canWrite ? (
        draft ? (
          <div className="mt-4 space-y-2 rounded-2xl border border-yellow-400/30 bg-black/40 p-3">
            <label className="block text-xs text-zinc-400">
              {t("progress.weight")} ({unit})
              <input inputMode="decimal" autoFocus value={draft.value} onChange={(e) => setDraft({ ...draft, value: e.target.value })} className={input} />
            </label>
            <label className="block text-xs text-zinc-400">
              {t("progress.date")}
              <input type="datetime-local" value={draft.when} onChange={(e) => setDraft({ ...draft, when: e.target.value })} className={`${input} [color-scheme:dark]`} />
            </label>
            <input aria-label={t("progress.notes")} placeholder={t("progress.notes")} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value.slice(0, 500) })} className={input} />
            {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
            <div className="flex gap-2">
              <button type="button" onClick={save} disabled={busy} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black disabled:opacity-50">{busy ? t("progress.saving") : t("progress.save")}</button>
              <button type="button" onClick={() => setDraft(null)} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={startNew} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-bold text-black">
            {t("progress.addWeight")}
          </button>
        )
      ) : null}

      {history.length ? (
        <div className="mt-4">
          <h3 className="text-sm font-semibold text-zinc-300">{t("progress.history")}</h3>
          <ul className="mt-2 divide-y divide-white/[0.06]">
            {shownHistory.map((entry) => (
              <li key={entry.id} className="flex items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold tabular-nums">{formatWeight(entry.weight_kg, unit)}</p>
                  <p className="truncate text-[11px] text-zinc-500">
                    {formatDay(entry.measured_at, { day: "numeric", month: "short", year: "numeric" })} · {formatClock(entry.measured_at)} · {t(`progress.source.${entry.source}` as MessageKey)}
                    {entry.notes ? ` · ${entry.notes}` : ""}
                  </p>
                </div>
                {canWrite && entry.source === editableSource ? (
                  <div className="flex shrink-0 gap-3 text-xs font-semibold">
                    <button type="button" onClick={() => startEdit(entry)} className="text-zinc-300">{t("progress.edit")}</button>
                    <button type="button" onClick={() => remove(entry)} className="text-rose-300">{t("progress.delete")}</button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {history.length > 5 ? (
            <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 text-xs font-semibold text-yellow-300">
              {showAll ? "−" : `+${history.length - 5}`}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
