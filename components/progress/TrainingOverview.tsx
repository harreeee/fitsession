"use client";

import { useMemo, useState, type ReactNode } from "react";
import { UnitSwitch } from "@/components/workouts/WeightInput";
import { fromCm, readLengthUnit } from "@/components/progress/BodyPanels";
import { bodyChange, bodyChanges, change, movePeriod, periodAt, review, reviewMonth, totals, trend, type BlockResult, type Measured, type PeriodKind, type Standing, type Weighed } from "@/lib/analytics";
import ShareProgress from "@/components/progress/ShareProgress";
import type { Span } from "@/components/progress/NutritionSummary";
import { addDays, businessDate } from "@/lib/businessTime";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { liftNumber, showLift, unitName, useLiftUnit } from "@/lib/liftUnit";
import { clockText } from "@/lib/workoutClock";
import { inLanguage, type WorkoutSession } from "@/lib/workouts";

const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";
const at = (day: string) => `${day}T12:00:00Z`;
const STANDINGS: Standing[] = ["improved", "maintained", "mixed", "decreased", "insufficient"];
const TONE: Record<Standing, string> = { improved: "text-emerald-300", maintained: "text-white", mixed: "text-yellow-200", decreased: "text-amber-200", insufficient: "text-zinc-400" };

/** A block result in words: "7 + 5 reps", "12:30". */
export const blockText = (r: BlockResult) => (r.measure === "seconds" ? clockText(r.amount) : `${r.amount}${r.extra_reps ? ` + ${r.extra_reps}` : ""}`);

/** Training at a glance for a week or a month, now or earlier. For a client or a trainer's own training. */
export default function TrainingOverview({ sessions, weights = [], measured = [], month, program, nutrition, children }: {
  sessions: WorkoutSession[];
  /** Null: could not be read, which is said and not shown as no measurement. */ weights?: Weighed[] | null; measured?: Measured[] | null;
  /** Opens on the review of this month. */ month?: string | null;
  /** Finished and required workouts of the current program cycle. */ program?: { title: string; done: number; total: number } | null;
  /** Nutrition of the period shown. */ nutrition?: (span: Span) => ReactNode;
  /** One exercise in detail, opened on demand. */ children?: ReactNode;
}) {
  const { t, lang, date } = useI18n();
  const unit = useLiftUnit();
  const [today] = useState(() => businessDate());
  const [chosen, setChosen] = useState<{ kind: PeriodKind; day: string } | null>(null);
  // At the end of a month the month is what one looks back on; otherwise the week.
  const due = month || reviewMonth(today);
  const kind = chosen?.kind || (due ? "month" : "week");
  const period = useMemo(() => periodAt(chosen?.kind || (due ? "month" : "week"), chosen?.day || (due ? `${due}-01` : today)), [chosen, due, today]);
  const data = useMemo(() => review(sessions, period, today), [sessions, period, today]);
  const bars = useMemo(() => trend(sessions, period), [sessions, period]);
  const all = useMemo(() => totals(sessions), [sessions]);
  const body = useMemo(() => bodyChange(weights || [], period.from, data.until), [weights, period.from, data.until]);
  const tape = useMemo(() => bodyChanges(measured || [], period.from, data.until), [measured, period.from, data.until]);
  // Meals are read for the period shown only, so with nutrition one can always look back two years.
  const oldest = useMemo(() => [today, ...sessions.map((s) => businessDate(s.performed_at)), ...(weights || []).map((w) => w.day), ...(measured || []).map((m) => m.day), ...(nutrition ? [addDays(today, -730)] : [])].reduce((a, b) => (a < b ? a : b)), [sessions, weights, measured, nutrition, today]);

  const [length] = useState(readLengthUnit);
  const name = unitName(unit);
  const short = (day: string) => date(at(day), { day: "numeric", month: "short" });
  const total = (kg: number) => Math.round(liftNumber(kg, unit)).toLocaleString();
  const move = (by: number) => setChosen({ kind, day: movePeriod(period, by).from });
  if (!nutrition && !sessions.length && !weights?.length && !measured?.length) return <><section id="month-review" className={card}><h2 className="text-lg font-semibold text-white">{t("stats.title")}</h2><p className="mt-1 text-sm leading-6 text-zinc-300">{t("stats.empty")}</p></section>{children}</>;

  const { now, then } = data;
  function delta(value: number, before: number, write: (n: number) => string = (n) => n.toLocaleString()) {
    if (!then.workouts) return null;
    const { diff, percent } = change(value, before);
    const sign = diff > 0 ? "+" : diff < 0 ? "−" : "±";
    return <dd className={`text-sm tabular-nums ${diff > 0 ? "text-emerald-300" : "text-zinc-300"}`}>{sign}{write(Math.abs(diff))}{percent === null ? "" : ` (${sign}${Math.abs(percent).toFixed(0)}%)`}</dd>;
  }
  const cells = [
    { key: "workouts", label: t("stats.workouts"), value: now.workouts.toLocaleString(), delta: delta(now.workouts, then.workouts) },
    { key: "days", label: t("stats.days"), value: now.days.toLocaleString(), delta: delta(now.days, then.days) },
    { key: "sets", label: t("stats.working"), value: now.sets.toLocaleString(), delta: delta(now.sets, then.sets) },
    { key: "volume", label: t("stats.volume", { unit: name }), value: total(now.volume), delta: delta(now.volume, then.volume, total) },
  ];
  const top = Math.max(1, ...bars.map((b) => b.volume));
  const compared = data.performance.length - data.count.insufficient;
  const said = [
    !now.workouts ? t("review.none") : !then.workouts ? t("review.first", { count: now.workouts, days: now.days }) : t(now.workouts > then.workouts ? "review.more" : now.workouts < then.workouts ? "review.fewer" : "review.equal", { count: now.workouts, diff: Math.abs(now.workouts - then.workouts) }),
    compared ? t("review.stronger", { up: data.count.improved, total: compared }) : "", data.records.length ? t("review.records", { count: data.records.length }) : "",
  ].filter(Boolean).join(" ");
  const arrow = "h-12 w-12 shrink-0 rounded-xl border border-white/20 text-xl text-white disabled:opacity-30";
  const line = "mt-4 border-t border-white/10 pt-3";

  return (
    <div className="space-y-4">
      <section id="month-review" aria-labelledby="stats" className={`${card} scroll-mt-24`}>
        <div className="flex items-center justify-between gap-3">
          <h2 id="stats" className="text-lg font-semibold text-white">{t("stats.title")}</h2><UnitSwitch />
        </div>
        <div role="tablist" className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
          {(["week", "month"] as const).map((key) => <button key={key} type="button" role="tab" aria-selected={kind === key} onClick={() => setChosen({ kind: key, day: today })} className={`min-h-11 rounded-xl text-base font-bold ${kind === key ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`period.${key}` as MessageKey)}</button>)}
        </div>
        <div className="mt-3 flex items-center justify-between gap-2">
          <button type="button" aria-label={t("period.earlier")} disabled={period.from <= oldest} onClick={() => move(-1)} className={arrow}>‹</button>
          <div className="min-w-0 text-center"><p className="text-base font-semibold text-yellow-200 first-letter:uppercase">{kind === "month" ? date(at(period.from), { month: "long", year: "numeric" }) : `${short(period.from)} – ${short(period.to)}`}</p><p className="text-sm text-zinc-300">{data.running ? t("period.running", { days: data.days }) : kind === "week" ? t("period.weekDays") : `${short(period.from)} – ${short(period.to)}`}</p></div>
          <button type="button" aria-label={t("period.later")} disabled={period.to >= today} onClick={() => move(1)} className={arrow}>›</button>
        </div>
        <p className="mt-3 text-base leading-6 text-white">{said}</p>
        <ShareProgress sessions={sessions} period={period} data={data} bars={bars} today={today} />

        <dl className="mt-3 grid grid-cols-2 gap-3">
          {cells.map((c) => <div key={c.key} className="min-w-0 border-t border-white/10 pt-2"><dt className="text-sm text-zinc-300">{c.label}</dt><dd className="text-2xl font-semibold tabular-nums text-white">{c.value}</dd>{c.delta}</div>)}
        </dl>
        <p className="mt-2 text-sm leading-5 text-zinc-400">
          {then.workouts ? `${t("period.versus", { from: short(data.before.from), to: short(data.before.to) })}${data.beforeDays !== data.days ? ` ${t("period.unequal", { now: data.days, before: data.beforeDays })}` : ""}` : t("period.noBefore")}
        </p>
        {now.segments || now.timed ? <p className="mt-1 text-sm text-zinc-300">{[now.segments ? t("stats.segments", { count: now.segments }) : "", now.timed ? t("stats.time", { time: clockText(now.seconds), count: now.timed }) : ""].filter(Boolean).join(" · ")}</p> : null}

        <h3 className={`${line} text-sm font-semibold text-zinc-200`}>{t(kind === "week" ? "stats.weeks" : "stats.months", { unit: name })}</h3>
        <ol className="mt-2 grid grid-cols-8 items-end gap-1.5">
          {bars.map((b, i) => (
            <li key={b.from} className="min-w-0 text-center" aria-label={`${short(b.from)} – ${short(b.to)}: ${total(b.volume)} ${name}, ${b.workouts} ${t("stats.workouts")}`}>
              <span aria-hidden="true" className="block text-xs tabular-nums text-zinc-300">{b.volume ? `${(liftNumber(b.volume, unit) / 1000).toFixed(1)}k` : ""}</span>
              <span aria-hidden="true" className={`mt-1 block rounded-t ${i === bars.length - 1 ? "bg-yellow-400" : "bg-yellow-400/45"}`} style={{ height: b.volume ? `${Math.max(4, (b.volume / top) * 80)}px` : "2px" }} />
              <span aria-hidden="true" className="mt-1 block text-[11px] tabular-nums text-zinc-400">{kind === "week" ? `${Number(b.from.slice(8))}/${Number(b.from.slice(5, 7))}` : date(at(b.from), { month: "numeric" })}</span>
            </li>
          ))}
        </ol>

        {program && program.total ? (
          <div className={line}>
            <p className="flex justify-between gap-3 text-base text-white"><span className="min-w-0 truncate font-semibold">{program.title}</span><span className="shrink-0 tabular-nums">{program.done}/{program.total}</span></p>
            <div role="progressbar" aria-label={t("stats.program")} aria-valuenow={program.done} aria-valuemin={0} aria-valuemax={program.total} className="mt-2 h-2 overflow-hidden rounded-full bg-white/15"><span className="block h-full bg-yellow-400" style={{ width: `${Math.min(100, (program.done / program.total) * 100)}%` }} /></div>
            <p className="mt-1 text-sm text-zinc-300">{t("stats.program")}: {Math.round((program.done / program.total) * 100)}%</p>
          </div>
        ) : null}

        {data.records.length ? (
          <div className={line}>
            <h3 className="text-base font-semibold text-white">{t("records.title")} · {data.records.length}</h3>
            <ul className="mt-1 divide-y divide-white/[0.07]">{data.records.slice(0, 6).map((r) => <li key={r.variant} className="py-2"><p className="text-base font-semibold text-white">{inLanguage(lang, r.name, r.name_en)}</p><p className="text-sm tabular-nums text-zinc-300">{showLift(r.from.kg, unit)} × {r.from.reps} → <span className="font-semibold text-emerald-300">{showLift(r.to.kg, unit)} × {r.to.reps}</span></p></li>)}</ul>
          </div>
        ) : null}

        {data.performance.length ? (
          <details className={line} open={compared > 0 && compared <= 4}>
            <summary className="min-h-11 cursor-pointer text-base font-semibold text-white">{t("perf.title")}<span className="mt-1 block text-sm font-normal text-zinc-300">{STANDINGS.filter((s) => data.count[s]).map((s) => `${data.count[s]} ${t(`perf.${s}` as MessageKey)}`).join(" · ")}</span></summary>
            <ul className="mt-1 divide-y divide-white/[0.07]">
              {[...data.performance].sort((a, b) => STANDINGS.indexOf(a.standing) - STANDINGS.indexOf(b.standing)).filter((p) => p.standing !== "insufficient").map((p) => <li key={p.variant} className="py-2"><p className="flex justify-between gap-3 text-base text-white"><span className="min-w-0">{inLanguage(lang, p.name, p.name_en)}</span><span className={`shrink-0 text-sm font-semibold ${TONE[p.standing]}`}>{t(`perf.${p.standing}` as MessageKey)}</span></p>{p.from ? <p className="text-sm tabular-nums text-zinc-300">{showLift(p.from.kg, unit)} × {p.from.reps} → {showLift(p.to.kg, unit)} × {p.to.reps}</p> : null}</li>)}
            </ul>
            {data.count.insufficient ? <p className="text-sm leading-5 text-zinc-400">{t("perf.why")}</p> : null}
          </details>
        ) : null}

        {data.blocks.length ? (
          <div className={line}>
            <h3 className="text-base font-semibold text-white">{t("blocks.title")}</h3>
            <ul className="mt-1 divide-y divide-white/[0.07]">{data.blocks.map((b) => <li key={b.protocol} className="flex justify-between gap-3 py-2 text-base text-white"><span className="min-w-0">{b.name}</span><span className="shrink-0 text-right tabular-nums">{b.before ? <span className="text-zinc-300">{blockText(b.before)} → </span> : null}<b className={b.better ? "text-emerald-300" : ""}>{blockText(b.now)}</b></span></li>)}</ul>
          </div>
        ) : null}

        {nutrition?.({ from: period.from, until: data.until, days: data.days, before: data.before })}

        {weights === null || measured === null ? <p role="alert" className={`${line} text-sm text-rose-200`}>{t("body.failed")}</p> : null}
        {body ? (
          <div className={line}>
            <p className="text-base text-white">{t("progress.weight")}: <strong>{showLift(body.last.kg, unit)}</strong>{body.change === null ? "" : ` (${body.change > 0 ? "+" : body.change < 0 ? "−" : "±"}${Math.abs(liftNumber(body.last.kg, unit) - liftNumber(body.first.kg, unit)).toFixed(1)} ${name})`}</p>
            <p className="text-sm text-zinc-300">{body.change === null ? t("body.one", { day: short(body.last.day) }) : `${short(body.first.day)} → ${short(body.last.day)}`}</p>
          </div>
        ) : null}

        {tape.length ? (
          <div className={line}>
            <h3 className="text-base font-semibold text-white">{t("measure.title")}</h3>
            <ul className="mt-1 divide-y divide-white/[0.07]">{tape.map((m) => <li key={m.metric} className="py-2"><p className="flex justify-between gap-3 text-base text-white"><span>{t(`measure.${m.metric}` as MessageKey)}</span><span className="tabular-nums"><strong>{fromCm(m.last.value, length).toFixed(1)} {length}</strong>{m.change === null ? "" : ` (${m.change > 0 ? "+" : m.change < 0 ? "−" : "±"}${Math.abs(fromCm(m.change, length)).toFixed(1)})`}</span></p><p className="text-sm text-zinc-300">{m.change === null ? short(m.last.day) : `${short(m.first.day)} → ${short(m.last.day)}`}</p></li>)}</ul>
          </div>
        ) : null}

        {now.unclassified ? <p className={`${line} text-sm leading-5 text-amber-100`}>{t("stats.unclassified", { count: now.unclassified })}</p> : null}
        <p className={`${line} text-sm text-zinc-200`}>{t(all.unclassified ? "stats.allTimeMixed" : "stats.allTime", { old: all.unclassified, workouts: all.workouts.toLocaleString(), sets: all.sets.toLocaleString(), volume: total(all.volume), unit: name })}</p>
        <details className="mt-1"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-yellow-300">{t("stats.howTitle")}</summary><p className="text-sm leading-6 text-zinc-300">{t("stats.how")}{now.unweighted ? ` ${t("stats.unweighted", { count: now.unweighted })}` : ""}{""}</p></details>
      </section>
      {children ? <details className={card}><summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-lg font-semibold text-white">{t("stats.oneExercise")}<span aria-hidden="true" className="text-yellow-300">▾</span></summary><div className="mt-2">{children}</div></details> : null}
    </div>
  );
}
