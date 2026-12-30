"use client";

import { useState } from "react";
import IconButton from "@/components/workouts/IconButton";
import WeightInput from "@/components/workouts/WeightInput";
import { SET_GRID, setInput } from "@/components/workouts/setInputs";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { unitName, useLiftUnit } from "@/lib/liftUnit";
import { startRest } from "@/lib/restTimer";
import { addRow, dropRow, lighter, mainRows, MAX_SETS, MEASURES, segmentsOf, typed, type SetFacts, type SetKind, type SetRow } from "@/lib/setRows";
import type { Method } from "@/lib/workoutPlan";

type Hint = number | string | null | undefined;
const chip = (on: boolean) => `min-h-11 rounded-xl border px-3 text-sm font-semibold ${on ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/25 text-zinc-100"}`;

/**
 * Weight and count of every set, with warm-ups before and drops or short sets after. Used wherever a workout is recorded.
 * Tapping a set's number marks it done: what is empty takes the grey numbers, and the rest begins.
 */
export default function SetTable({ name, rows, facts, method, rest, kgHint, repsHint, onRows, onFacts }: {
  name: string; rows: SetRow[]; facts: SetFacts; method?: Method | null;
  /** Seconds to rest after a set; false when another exercise follows at once. */ rest?: number | null | false;
  kgHint: (set: number) => Hint; repsHint: (set: number) => Hint; onRows: (rows: SetRow[]) => void; onFacts?: (facts: Partial<SetFacts>) => void;
}) {
  const { t } = useI18n();
  const unit = useLiftUnit();
  const [more, setMore] = useState(false);
  const main = mainRows(rows);
  const warm = rows.filter((r) => r.kind === "warmup").length;
  const after = rows.length - main.length - warm;
  const segment: SetKind = segmentsOf(method)?.kind || "drop";
  const percent = method?.type === "drop" ? method.percent || 20 : 20;
  const firstKg = main.find((row) => row.kg.trim())?.kg;
  const start = Number(main[main.length - 1]?.kg || kgHint(main.length - 1)) || 0;
  const change = (index: number, patch: Partial<SetRow>) => onRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const countLabel = t(`measure.${facts.unclassified ? "unclassified" : facts.measure}` as MessageKey);

  const place = (row: SetRow, i: number) => (row.kind === "warmup" ? i : row.kind ? i - warm - main.length : i - warm);
  function hints(row: SetRow, i: number): { kg: Hint; count: Hint } {
    const at = place(row, i);
    if (row.kind === "warmup") return { kg: null, count: null };
    if (row.kind === "drop") return { kg: start ? lighter(start, at + 1, percent, unit) : null, count: null };
    if (row.kind === "mini") return { kg: start || null, count: method?.reps };
    // Back-off sets are lighter than the first one.
    const base = method?.type === "top_backoff" && at > 0 ? Number(main[0].kg || kgHint(0)) || 0 : 0;
    return { kg: base ? lighter(base, 1, method!.percent || 10, unit) : kgHint(at), count: repsHint(at) };
  }
  function tick(row: SetRow, i: number) {
    if (row.done) return change(i, { done: false });
    const h = hints(row, i);
    const next = { ...row, done: true, kg: row.kg.trim() || (h.kg ? String(h.kg) : ""), reps: row.reps.trim() || (/^\d+(\.\d+)?$/.test(String(h.count ?? "")) ? String(h.count) : "") };
    if (!next.reps) return; // Nothing says what was done: the number has to be typed.
    onRows(rows.map((r, n) => (n === i ? next : r)));
    // No rest between a set and its drops.
    if (rest !== false && rows[i + 1]?.kind !== "drop") startRest(rows[i + 1]?.kind === "mini" ? method?.rest_seconds || 15 : rest);
  }
  const badge = (row: SetRow, i: number) => (row.done ? "✓" : row.kind === "warmup" ? "W" : row.kind === "drop" ? `↓${place(row, i) + 1}` : row.kind === "mini" ? `+${place(row, i) + 1}` : place(row, i) + 1);

  return (
    <>
      <div className={SET_GRID}>
        <span>✓</span><span>{t("lift.weight", { unit: unitName(unit) })}{facts.loadPer === "each" ? ` · ${t("load.eachShort")}` : ""}</span><span>{countLabel}{facts.perSide ? ` · ${t("load.sideShort")}` : ""}</span>
        {rows.map((row, i) => {
          const h = hints(row, i);
          const label = `${name} · ${row.kind ? `${t(`set.${row.kind}` as MessageKey)} ${place(row, i) + 1}` : place(row, i) + 1}`;
          return (
            <div key={i} className="contents">
              {row.kind && row.kind !== "warmup" && place(row, i) === 0 ? <p className="col-span-3 mt-1 border-t border-yellow-400/30 pt-2 text-left text-sm font-semibold text-yellow-200">{row.kind === "drop" ? t("drop.line", { percent }) : t("mini.line", { seconds: method?.rest_seconds || 15 })}</p> : null}
              <button type="button" aria-pressed={Boolean(row.done)} aria-label={`${t("set.done")}: ${label}`} onClick={() => tick(row, i)} className={`flex h-11 w-11 items-center justify-center justify-self-center rounded-full text-base font-bold ${row.done ? "bg-emerald-400 text-black" : typed(row) ? "bg-yellow-400 text-black" : "border border-yellow-400/60 text-yellow-200"}`}>{badge(row, i)}</button>
              <WeightInput kg={row.kg} hintKg={h.kg} label={label} className={setInput(Boolean(row.kg))} onChange={(kg) => change(i, { kg })} />
              <input inputMode={facts.measure === "meters" ? "decimal" : "numeric"} value={row.reps} aria-label={`${label} · ${countLabel}`} placeholder={String(h.count ?? "")} onChange={(e) => change(i, { reps: e.target.value.replace(",", ".") })} className={setInput(Boolean(row.reps))} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <IconButton icon="remove" label={t("draft.removeSet")} disabled={main.length < 2 || typed(main[main.length - 1])} onClick={() => onRows(dropRow(rows))} />
        <span className="min-w-12 text-center text-sm font-semibold text-zinc-200">{t("sets.count", { count: main.length })}</span>
        <IconButton icon="add" tone="gold" label={t("draft.addSet")} disabled={rows.length >= MAX_SETS} onClick={() => onRows(addRow(rows))} />
        <span className="ml-auto flex gap-2">
          <IconButton icon="copyDown" label={t("draft.copyWeight")} disabled={!firstKg} onClick={() => onRows(rows.map((row) => (row.kind || row.kg.trim() ? row : { ...row, kg: firstKg! })))} />
          <IconButton icon="more" label={t("set.more")} active={more} onClick={() => setMore(!more)} />
        </span>
      </div>
      {after ? (
        <div className="mt-2 flex items-center gap-2">
          <IconButton icon="remove" label={t("drop.remove")} disabled={typed(rows[rows.length - 1])} onClick={() => onRows(dropRow(rows, segment))} />
          <span className="min-w-12 text-center text-sm font-semibold text-yellow-200">{after} {segment === "drop" ? "drop" : "mini"}</span>
          <IconButton icon="add" tone="gold" label={t("drop.add")} disabled={rows.length >= MAX_SETS} onClick={() => onRows(addRow(rows, segment))} />
        </div>
      ) : null}
      {more ? (
        <div className="mt-2 space-y-3 rounded-2xl border border-white/15 p-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={rows.length >= MAX_SETS} onClick={() => onRows(addRow(rows, "warmup"))} className={chip(false)}>+ {t("set.warmup")}</button>
            {warm ? <button type="button" onClick={() => onRows(dropRow(rows, "warmup"))} className={chip(false)}>− {t("set.warmup")}</button> : null}
            {after || facts.measure !== "reps" ? null : <button type="button" disabled={rows.length >= MAX_SETS} onClick={() => onRows(addRow(rows, segment))} className={chip(false)}>+ {segment === "drop" ? t("set.drop") : t("set.mini")}</button>}
          </div>
          {onFacts ? (
            <>
              <fieldset><legend className="text-sm text-zinc-300">{t("count.title")}</legend><div className="mt-1 flex flex-wrap gap-2">{MEASURES.map((m) => <button key={m} type="button" aria-pressed={!facts.unclassified && facts.measure === m} onClick={() => onFacts({ measure: m })} className={chip(!facts.unclassified && facts.measure === m)}>{t(`measure.${m}` as MessageKey)}</button>)}</div></fieldset>
              <fieldset><legend className="text-sm text-zinc-300">{t("load.title")}</legend><div className="mt-1 flex flex-wrap gap-2">{(["total", "each"] as const).map((l) => <button key={l} type="button" aria-pressed={facts.loadPer === l} onClick={() => onFacts({ loadPer: facts.loadPer === l ? null : l })} className={chip(facts.loadPer === l)}>{t(`load.${l}` as MessageKey)}</button>)}</div></fieldset>
              <label className="flex min-h-11 items-center gap-3 text-sm text-zinc-200"><input type="checkbox" checked={Boolean(facts.perSide)} onChange={(e) => onFacts({ perSide: e.target.checked })} className="h-6 w-6 accent-yellow-400" />{t("load.perSide")}</label>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
