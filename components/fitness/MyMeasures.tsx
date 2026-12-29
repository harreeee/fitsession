"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { METRICS, fromCm, toCm } from "@/components/progress/BodyPanels";
import LineChart from "@/components/progress/LineChart";
import { businessDate } from "@/lib/businessTime";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { Measure } from "@/lib/myFitness";
import { fromKg, readUnit, saveUnit, toKg } from "@/lib/progress";
import { supabase } from "@/lib/supabaseClient";

const input = "min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** A trainer's body weight and tape measurements: one value per day, optional, seen by nobody else. */
export default function MyMeasures({ userId }: { userId: string }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Measure[]>([]);
  const [metric, setMetric] = useState("weight");
  const [metricUnits, setMetricUnits] = useState(() => readUnit() !== "lb");
  const [value, setValue] = useState("");
  const [day, setDay] = useState(businessDate());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const weight = metric === "weight";
  const unit = weight ? (metricUnits ? "kg" : "lb") : metricUnits ? "cm" : "in";
  const show = (stored: number) => (weight ? fromKg(stored, metricUnits ? "kg" : "lb") : fromCm(stored, metricUnits ? "cm" : "in"));
  const name = (key: string) => (key === "weight" ? t("progress.weight") : t(`measure.${key}` as MessageKey));

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("staff_fitness_measures").select("day, metric, value").eq("owner_id", userId).order("day").limit(2000);
    if (error) return setMessage(error.message);
    setRows((data || []) as Measure[]);
  }, [userId]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const shown = useMemo(() => rows.filter((r) => r.metric === metric).map((r) => ({ ...r, value: Number(r.value) })), [rows, metric]);

  async function save() {
    const typed = Number(value.replace(",", "."));
    const stored = Math.round((weight ? toKg(typed, metricUnits ? "kg" : "lb") : toCm(typed, metricUnits ? "cm" : "in")) * 100) / 100;
    if (!value.trim() || !(weight ? stored >= 20 && stored <= 400 : stored >= 5 && stored <= 300) || !day || day > businessDate()) return setMessage(t("my.badValue"));
    setBusy(true);
    const { error } = await supabase.from("staff_fitness_measures").upsert({ owner_id: userId, day, metric, value: stored, updated_at: new Date().toISOString() }, { onConflict: "owner_id,metric,day" });
    setBusy(false);
    if (error) return setMessage(error.message);
    setValue("");
    setMessage(t("common.saved"));
    void load();
  }
  async function remove(row: Measure) {
    if (!window.confirm(t("progress.deleteAsk"))) return;
    const { error } = await supabase.from("staff_fitness_measures").delete().eq("owner_id", userId).eq("metric", row.metric).eq("day", row.day);
    if (error) return setMessage(error.message);
    void load();
  }

  return (
    <section aria-labelledby="my-measures" className="rounded-3xl border border-white/10 bg-fxa-surface p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id="my-measures" className="text-lg font-semibold text-white">{t("my.body")}</h2>
        <button type="button" onClick={() => { saveUnit(metricUnits ? "lb" : "kg"); setMetricUnits(!metricUnits); setValue(""); }} className="min-h-11 px-2 text-sm font-semibold text-yellow-300">{metricUnits ? "kg · cm" : "lb · in"} ⇄</button>
      </div>
      <p className="text-sm text-zinc-300">{t("my.bodyHint")}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="col-span-2 text-sm text-zinc-300">{t("my.measure")}
          <select value={metric} onChange={(e) => { setMetric(e.target.value); setValue(""); setMessage(""); }} className={`${input} mt-1`}>{["weight", ...METRICS].map((key) => <option key={key} value={key}>{name(key)}</option>)}</select>
        </label>
        <label className="text-sm text-zinc-300">{name(metric)} ({unit})<input inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className={`${input} mt-1`} /></label>
        <label className="min-w-0 text-sm text-zinc-300">{t("progress.activityDate")}<input type="date" value={day} max={businessDate()} onChange={(e) => setDay(e.target.value)} className={`${input} mt-1 [color-scheme:dark]`} /></label>
        <button type="button" disabled={busy} onClick={() => void save()} className="col-span-2 min-h-12 rounded-2xl bg-yellow-400 text-base font-bold text-black disabled:opacity-50">{t(busy ? "common.saving" : "common.save")}</button>
      </div>
      {message ? <p role="status" className="mt-2 text-sm text-yellow-200">{message}</p> : null}
      {shown.length > 1 ? <div className="mt-4"><LineChart unit={unit} ariaLabel={name(metric)} points={shown.map((r) => ({ x: Date.parse(`${r.day}T12:00:00Z`), y: show(r.value), label: date(`${r.day}T12:00:00Z`, { day: "numeric", month: "short" }) }))} /></div> : null}
      {shown.length ? (
        <ul className="mt-2 divide-y divide-white/[0.07]">
          {[...shown].reverse().slice(0, 8).map((row) => (
            <li key={row.day} className="flex min-h-12 items-center justify-between gap-3 text-sm">
              <span className="text-zinc-300">{date(`${row.day}T12:00:00Z`, { weekday: "short", day: "numeric", month: "short" })}</span>
              <span className="flex items-center gap-4"><b className="tabular-nums text-white">{show(row.value).toFixed(1)} {unit}</b><button type="button" onClick={() => void remove(row)} className="min-h-11 font-semibold text-rose-200">{t("progress.delete")}</button></span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
