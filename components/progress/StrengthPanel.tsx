"use client";

import { useMemo, useState } from "react";
import LineChart from "@/components/progress/LineChart";
import { useI18n } from "@/lib/i18n";
import { liftNumber, showLift, unitName, useLiftUnit } from "@/lib/liftUnit";
import { strengthHistory, type ExerciseHistory, type StrengthPoint } from "@/lib/analytics";
import { inLanguage, type WorkoutSession } from "@/lib/workouts";

/** One exercise at a time: best set per workout, the record, and the last times. For a client or a trainer's own training. */
export default function StrengthPanel({ sessions }: { sessions: WorkoutSession[] }) {
  const { t, lang, date } = useI18n();
  const unit = useLiftUnit();
  const history = useMemo(() => strengthHistory(sessions), [sessions]);
  const [chosen, setChosen] = useState("");
  const shown = history.find((h) => h.key === chosen) || history[0];
  const suffix = shown?.measure === "seconds" ? "s" : shown?.measure === "meters" ? " m" : shown?.measure === "rounds" ? ` ${t("measure.rounds").toLowerCase()}` : ` ${t("workout.reps").toLowerCase()}`;
  const set = (p: StrengthPoint) => (p.kg === null ? `${p.reps}${suffix}` : `${showLift(p.kg, unit)} × ${p.reps}${shown?.measure === "reps" ? "" : suffix}`);
  const label = (h: ExerciseHistory) => [inLanguage(lang, h.name, h.name_en), h.measure === "reps" ? "" : t(h.measure === "unclassified" ? "measure.unclassified" : `measure.${h.measure}`), h.each ? t("load.eachShort") : "", h.perSide ? t("load.sideShort") : ""].filter(Boolean).join(" · ");
  const day = (value: string) => date(value, { day: "numeric", month: "short" });
  return (
    <section aria-labelledby="strength">
      <div className="flex items-center justify-between gap-3"><h2 id="strength" className="text-lg font-semibold text-white">{t("strength.title")}</h2></div>
      {!shown ? <p className="mt-1 text-sm leading-6 text-zinc-300">{t("strength.empty")}</p> : (
        <>
          <label className="mt-2 block text-sm text-zinc-300">{t("workout.exercise")}
            <select value={shown.key} onChange={(e) => setChosen(e.target.value)} className="mt-1 min-h-12 w-full rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400">
              {history.map((h) => <option key={h.key} value={h.key}>{label(h)}</option>)}
            </select>
          </label>
          <dl className="mt-3 grid grid-cols-2 gap-3">
            <div><dt className="text-sm text-zinc-300">{t("strength.best")}</dt><dd className="text-2xl font-semibold tabular-nums text-yellow-300">{set(shown.best)}</dd><dd className="text-xs text-zinc-400">{day(shown.best.at)}</dd></div>
            <div><dt className="text-sm text-zinc-300">{t("strength.latest")}</dt><dd className="text-2xl font-semibold tabular-nums text-white">{set(shown.points[shown.points.length - 1])}</dd><dd className="text-xs text-zinc-400">{day(shown.points[shown.points.length - 1].at)}</dd></div>
          </dl>
          {shown.points.length > 1 ? (
            <div className="mt-3"><LineChart unit={shown.byWeight ? unitName(unit) : t("workout.reps")} ariaLabel={`${inLanguage(lang, shown.name, shown.name_en)}: ${t("strength.chart")}`} points={shown.points.map((p) => ({ x: Date.parse(p.at), y: shown.byWeight ? liftNumber(p.kg!, unit) : p.reps, label: day(p.at) }))} /><p className="text-xs text-zinc-400">{t("strength.chart")}</p></div>
          ) : <p className="mt-3 text-sm text-zinc-300">{t("strength.one")}</p>}
          <details className="mt-2">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-yellow-300">{t("strength.before")}</summary>
            <ul className="divide-y divide-white/[0.07]">
              {[...shown.points].reverse().slice(0, 12).map((p) => <li key={p.at} className="flex justify-between gap-3 py-2 text-sm"><span className="text-zinc-300">{date(p.at, { weekday: "short", day: "numeric", month: "short" })}</span><span className="font-semibold tabular-nums text-white">{set(p)}</span></li>)}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}
