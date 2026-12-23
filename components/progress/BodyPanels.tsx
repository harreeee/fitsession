"use client";

import { useCallback, useEffect, useState } from "react";
import LineChart from "@/components/progress/LineChart";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { nowLocalInput, torontoDay, torontoLocalToIso } from "@/lib/progress";

const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";

export const METRICS = ["waist", "hips", "chest", "neck", "left_arm", "right_arm", "left_thigh", "right_thigh", "left_calf", "right_calf"] as const;
export type Metric = (typeof METRICS)[number];
type LengthUnit = "cm" | "in";
const CM_PER_IN = 2.54;
const UNIT_KEY = "fxa-length-unit";

type Measurement = { id: string; measured_at: string; metric: Metric; value_cm: number; entered_unit: LengthUnit; source: string; notes: string | null };

export const toCm = (value: number, unit: LengthUnit) => (unit === "in" ? value * CM_PER_IN : value);
export const fromCm = (cm: number, unit: LengthUnit) => (unit === "in" ? cm / CM_PER_IN : cm);

function readLengthUnit(): LengthUnit {
  try {
    return localStorage.getItem(UNIT_KEY) === "in" ? "in" : "cm";
  } catch {
    return "cm";
  }
}

/** Tape measurements: stored in cm, shown in cm or in. Clients edit/delete only their own manual rows. */
export function MeasurementsPanel({ clientId, viewer, userId, canWrite }: { clientId: string; viewer: "client" | "staff"; userId: string | null; canWrite: boolean }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Measurement[]>([]);
  const [unit, setUnit] = useState<LengthUnit>("cm");
  const [metric, setMetric] = useState<Metric>("waist");
  const [form, setForm] = useState<{ at: string; values: Partial<Record<Metric, string>> } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const ownSource = viewer === "client" ? "client" : "coach";

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("body_measurements")
      .select("id, measured_at, metric, value_cm, entered_unit, source, notes")
      .eq("client_id", clientId)
      .order("measured_at", { ascending: false })
      .limit(1000);
    if (error) return setMessage(error.message);
    setRows((data || []) as Measurement[]);
  }, [clientId]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setUnit(readLengthUnit());
      return load();
    });
  }, [load]);

  function changeUnit(next: LengthUnit) {
    setUnit(next);
    try {
      localStorage.setItem(UNIT_KEY, next);
    } catch {
      /* storage unavailable: keep the choice for this visit only */
    }
  }

  async function save() {
    if (!form || !userId) return;
    const entries = METRICS.flatMap((m) => {
      const raw = form.values[m]?.trim().replace(",", ".");
      return raw ? [{ metric: m, value: Number(raw) }] : [];
    });
    if (!entries.length) return setMessage(t("measure.nothingEntered"));
    const bad = entries.find((e) => !Number.isFinite(e.value) || toCm(e.value, unit) < 5 || toCm(e.value, unit) > 300);
    if (bad) return setMessage(t("measure.invalid", { metric: t(`measure.${bad.metric}` as MessageKey) }));
    const measuredAt = torontoLocalToIso(form.at);
    setBusy(true);
    const { error } = await supabase.from("body_measurements").insert(
      entries.map((e) => ({
        client_id: clientId,
        measured_at: measuredAt,
        metric: e.metric,
        value_cm: Math.round(toCm(e.value, unit) * 10) / 10,
        entered_unit: unit,
        source: ownSource,
        recorded_by: userId,
      })),
    );
    setBusy(false);
    if (error) return setMessage(error.message);
    setForm(null);
    setMessage(t("measure.saved"));
    void load();
  }

  async function remove(row: Measurement) {
    if (!window.confirm(t("measure.confirmDelete"))) return;
    const { error } = await supabase.from("body_measurements").delete().eq("id", row.id);
    if (error) return setMessage(error.message);
    void load();
  }

  const series = rows.filter((r) => r.metric === metric).slice().reverse();
  const latest = series[series.length - 1];
  const first = series[0];
  const fmt = (cm: number) => `${fromCm(cm, unit).toFixed(1)} ${unit}`;
  const recorded = METRICS.filter((m) => rows.some((r) => r.metric === m));

  return (
    <section className={card} aria-labelledby="measure-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 id="measure-title" className="text-lg font-black text-white">{t("measure.title")}</h2>
          <p className="text-xs text-zinc-500">{t("measure.subtitle")}</p>
        </div>
        <div className="grid grid-cols-2 overflow-hidden rounded-xl border border-white/10 text-xs font-bold" role="group" aria-label={t("measure.unit")}>
          {(["cm", "in"] as const).map((u) => (
            <button key={u} type="button" aria-pressed={unit === u} onClick={() => changeUnit(u)} className={`min-h-11 px-3 ${unit === u ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
              {u}
            </button>
          ))}
        </div>
      </div>

      {recorded.length ? (
        <div className="mt-4">
          <label className="block text-xs text-zinc-400">
            {t("measure.metric")}
            <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)} className={`${input} mt-1`}>
              {METRICS.map((m) => (
                <option key={m} value={m}>{t(`measure.${m}` as MessageKey)}</option>
              ))}
            </select>
          </label>
          {latest ? (
            <div className="mt-3">
              <p className="text-3xl font-black text-white">{fmt(Number(latest.value_cm))}</p>
              {first && first !== latest ? (
                <p className="text-xs text-zinc-500">
                  {t("measure.sinceFirst", { change: `${Number(latest.value_cm) - Number(first.value_cm) > 0 ? "+" : ""}${fromCm(Number(latest.value_cm) - Number(first.value_cm), unit).toFixed(1)} ${unit}`, date: date(first.measured_at) })}
                </p>
              ) : null}
              {series.length >= 2 ? (
                <div className="mt-2">
                  <LineChart
                    unit={unit}
                    ariaLabel={t(`measure.${metric}` as MessageKey)}
                    points={series.map((r) => ({ x: Date.parse(r.measured_at), y: fromCm(Number(r.value_cm), unit), label: date(r.measured_at) }))}
                  />
                </div>
              ) : (
                <p className="mt-2 text-xs text-zinc-500">{t("measure.needTwo")}</p>
              )}
            </div>
          ) : (
            <p className="mt-3 text-sm text-zinc-500">{t("measure.noneForMetric")}</p>
          )}
        </div>
      ) : (
        <p className="mt-4 text-sm text-zinc-500">{t("measure.empty")}</p>
      )}

      {canWrite ? (
        form ? (
          <div className="mt-4 space-y-2 rounded-2xl border border-yellow-400/30 bg-black/40 p-3">
            <label className="block text-xs text-zinc-400">
              {t("measure.recordedAt")}
              <input type="datetime-local" value={form.at} onChange={(e) => setForm({ ...form, at: e.target.value })} className={`${input} mt-1 [color-scheme:dark]`} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              {METRICS.map((m) => (
                <label key={m} className="text-xs text-zinc-400">
                  {t(`measure.${m}` as MessageKey)} ({unit})
                  <input inputMode="decimal" value={form.values[m] ?? ""} onChange={(e) => setForm({ ...form, values: { ...form.values, [m]: e.target.value } })} className={`${input} mt-1`} />
                </label>
              ))}
            </div>
            <p className="text-[11px] text-zinc-500">{t("measure.hint")}</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" onClick={() => setForm(null)} className="min-h-12 rounded-2xl border border-white/15 text-sm font-bold text-white">{t("common.cancel")}</button>
              <button type="button" disabled={busy} onClick={save} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{busy ? t("progress.saving") : t("measure.save")}</button>
            </div>
          </div>
        ) : (
          <button type="button" onClick={() => { setMessage(""); setForm({ at: nowLocalInput(), values: {} }); }} className="mt-4 min-h-12 w-full rounded-2xl border border-white/15 text-sm font-bold text-white">
            {t("measure.add")}
          </button>
        )
      ) : null}
      {message ? <p role="status" className="mt-2 text-xs text-yellow-200">{message}</p> : null}

      {rows.length ? (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm font-bold text-zinc-300">{t("measure.history")}</summary>
          <ul className="mt-2 divide-y divide-white/5">
            {rows.slice(0, 40).map((r) => (
              <li key={r.id} className="flex min-h-11 items-center justify-between gap-2 py-2 text-sm">
                <span className="text-zinc-300">
                  {date(r.measured_at)} · {t(`measure.${r.metric}` as MessageKey)} · <b className="text-white">{fmt(Number(r.value_cm))}</b>
                  <span className="text-zinc-500"> · {t(`progress.source.${r.source}` as MessageKey)}</span>
                </span>
                {canWrite && r.source === ownSource ? (
                  <button type="button" onClick={() => remove(r)} className="min-h-11 px-2 text-xs font-bold text-rose-300">{t("progress.delete")}</button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

type Recovery = { id: string; log_date: string; sleep_min: number | null; energy: number | null; soreness: number | null; stress: number | null; notes: string | null };

/** Optional daily recovery check-in. Only the client writes; coaching staff read. */
export function RecoveryPanel({ clientId, viewer }: { clientId: string; viewer: "client" | "staff" }) {
  const { t, date } = useI18n();
  const [rows, setRows] = useState<Recovery[]>([]);
  const [form, setForm] = useState({ day: "", hours: "", minutes: "", energy: "", soreness: "", stress: "", notes: "" });
  const [userId, setUserId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await supabase.from("recovery_logs").select("id, log_date, sleep_min, energy, soreness, stress, notes").eq("client_id", clientId).order("log_date", { ascending: false }).limit(30);
    if (error) return setMessage(error.message);
    const list = (data || []) as Recovery[];
    setRows(list);
    const today = torontoDay(new Date());
    const existing = list.find((r) => r.log_date === today);
    setForm({
      day: today,
      hours: existing?.sleep_min != null ? String(Math.floor(existing.sleep_min / 60)) : "",
      minutes: existing?.sleep_min != null ? String(existing.sleep_min % 60) : "",
      energy: existing?.energy ? String(existing.energy) : "",
      soreness: existing?.soreness ? String(existing.soreness) : "",
      stress: existing?.stress ? String(existing.stress) : "",
      notes: existing?.notes || "",
    });
  }, [clientId]);

  useEffect(() => {
    void Promise.resolve().then(async () => {
      const { data } = await supabase.auth.getSession();
      setUserId(data.session?.user.id ?? null);
      return load();
    });
  }, [load]);

  async function save() {
    if (!userId) return;
    const hasSleep = form.hours.trim() !== "" || form.minutes.trim() !== "";
    const sleep = hasSleep ? Number(form.hours || 0) * 60 + Number(form.minutes || 0) : null;
    const scale = (v: string) => (v ? Number(v) : null);
    const row = { energy: scale(form.energy), soreness: scale(form.soreness), stress: scale(form.stress), sleep_min: sleep, notes: form.notes.trim() || null };
    if (sleep !== null && (!Number.isFinite(sleep) || sleep < 0 || sleep > 1440)) return setMessage(t("recovery.invalidSleep"));
    if (Object.values(row).every((v) => v === null)) return setMessage(t("measure.nothingEntered"));
    setBusy(true);
    const { error } = await supabase
      .from("recovery_logs")
      .upsert({ client_id: clientId, log_date: form.day, recorded_by: userId, source: "client", ...row }, { onConflict: "client_id,log_date" });
    setBusy(false);
    if (error) return setMessage(error.message);
    setMessage(t("recovery.saved"));
    void load();
  }

  const scaleField = (key: "energy" | "soreness" | "stress") => (
    <label className="block text-xs text-zinc-400">
      {t(`recovery.${key}` as MessageKey)}
      <select value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} className={`${input} mt-1`}>
        <option value="">{t("recovery.skip")}</option>
        {[1, 2, 3, 4, 5].map((n) => (
          <option key={n} value={n}>{n} / 5</option>
        ))}
      </select>
    </label>
  );

  return (
    <section className={card} aria-labelledby="recovery-title">
      <h2 id="recovery-title" className="text-lg font-black text-white">{t("recovery.title")}</h2>
      <p className="text-xs text-zinc-500">{t("recovery.subtitle")}</p>

      {viewer === "client" ? (
        <div className="mt-4 space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-400">{t("recovery.sleepHours")}<input inputMode="numeric" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value.replace(/\D/g, "").slice(0, 2) })} className={`${input} mt-1`} /></label>
            <label className="text-xs text-zinc-400">{t("recovery.sleepMinutes")}<input inputMode="numeric" value={form.minutes} onChange={(e) => setForm({ ...form, minutes: e.target.value.replace(/\D/g, "").slice(0, 2) })} className={`${input} mt-1`} /></label>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {scaleField("energy")}
            {scaleField("soreness")}
            {scaleField("stress")}
          </div>
          <label className="block text-xs text-zinc-400">
            {t("recovery.notes")}
            <input value={form.notes} maxLength={500} onChange={(e) => setForm({ ...form, notes: e.target.value })} className={`${input} mt-1`} />
          </label>
          <button type="button" disabled={busy} onClick={save} className="min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{busy ? t("progress.saving") : t("recovery.save")}</button>
          <p className="text-[11px] text-zinc-500">{t("recovery.disclaimer")}</p>
        </div>
      ) : null}
      {message ? <p role="status" className="mt-2 text-xs text-yellow-200">{message}</p> : null}

      {rows.length ? (
        <ul className="mt-4 divide-y divide-white/5 text-sm">
          {rows.slice(0, 7).map((r) => (
            <li key={r.id} className="py-2 text-zinc-300">
              <b className="text-white">{date(r.log_date + "T12:00:00")}</b>
              {r.sleep_min != null ? ` · ${t("recovery.sleepShort", { h: Math.floor(r.sleep_min / 60), m: r.sleep_min % 60 })}` : ""}
              {r.energy ? ` · ${t("recovery.energy")} ${r.energy}/5` : ""}
              {r.soreness ? ` · ${t("recovery.soreness")} ${r.soreness}/5` : ""}
              {r.stress ? ` · ${t("recovery.stress")} ${r.stress}/5` : ""}
              {r.notes ? <span className="block text-xs text-zinc-500">{r.notes}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-zinc-500">{t("recovery.empty")}</p>
      )}
    </section>
  );
}
