"use client";

import { useMemo, useState } from "react";
import { UnitSwitch } from "@/components/workouts/WeightInput";
import { businessDate } from "@/lib/businessTime";
import { useI18n } from "@/lib/i18n";
import { liftNumber, showLift, unitName, useLiftUnit } from "@/lib/liftUnit";
import type { StrengthPoint } from "@/lib/strength";
import { monthOf, monthReview, moveMonth, overview, reviewMonth, type Weighed } from "@/lib/trainingStats";
import { inLanguage, type WorkoutSession } from "@/lib/workouts";

const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";
const at = (day: string) => `${day}T12:00:00Z`;

/** All training at a glance, then one month looked back on. For a client or a trainer's own training. */
export default function TrainingOverview({ sessions, weights, month: asked }: { sessions: WorkoutSession[]; weights?: Weighed[]; month?: string | null }) {
  const { t, lang, date } = useI18n();
  const unit = useLiftUnit();
  const [today] = useState(() => businessDate());
  const data = useMemo(() => overview(sessions, today), [sessions, today]);
  const [picked, setPicked] = useState<string | null>(null);
  const month = picked || asked || reviewMonth(today) || monthOf(today);
  const review = useMemo(() => monthReview(sessions, month, today, weights), [sessions, month, today, weights]);
  const oldest = sessions.length ? monthOf(businessDate(sessions.reduce((a, b) => (a.performed_at < b.performed_at ? a : b)).performed_at)) : monthOf(today);
  const total = (kg: number) => Math.round(liftNumber(kg, unit)).toLocaleString();
  const name = unitName(unit);
  const monthName = (value: string) => date(at(`${value}-15`), { month: "long", year: "numeric" });
  const best = (p: StrengthPoint) => (p.kg === null ? t("strength.reps", { count: p.reps }) : `${showLift(p.kg, unit)} × ${p.reps}`);
  const sign = (n: number, text = String(Math.abs(n))) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${text}`;
  const top = Math.max(1, ...data.weeks.map((w) => w.lifted));

  if (!sessions.length) return <section className={card}><h2 className="text-lg font-semibold text-white">{t("stats.title")}</h2><p className="mt-1 text-sm leading-6 text-zinc-300">{t("stats.empty")}</p></section>;

  const rows = [
    { key: "week", label: t("stats.week"), value: data.week, note: t("stats.lastWeek", { count: data.lastWeek.workouts, kg: total(data.lastWeek.lifted), unit: name }) },
    { key: "month", label: t("stats.month"), value: data.month, note: t("stats.lastMonth", { count: data.lastMonth.workouts, kg: total(data.lastMonth.lifted), unit: name }) },
    { key: "all", label: t("stats.all"), value: data.all, note: data.streak > 1 ? t("stats.streak", { count: data.streak }) : "" },
  ];
  const workouts = review.now.workouts - review.before.workouts;
  const verdict = [
    !review.now.workouts ? t("review.none") : !review.before.workouts ? t("review.first", { count: review.now.workouts, days: review.now.days })
      : t(workouts > 0 ? "review.more" : workouts < 0 ? "review.fewer" : "review.equal", { count: review.now.workouts, diff: Math.abs(workouts) }),
    review.compared ? t("review.stronger", { up: review.up.length, total: review.compared }) : "",
    review.records ? t("review.records", { count: review.records }) : "",
  ].filter(Boolean).join(" ");
  const cells = [
    { label: t("stats.workouts"), value: review.now.workouts, diff: workouts },
    { label: t("stats.sets"), value: review.now.sets, diff: review.now.sets - review.before.sets },
    { label: t("stats.reps"), value: review.now.reps.toLocaleString(), diff: review.now.reps - review.before.reps },
    { label: t("stats.lifted", { unit: name }), value: total(review.now.lifted), diff: Math.round(liftNumber(review.now.lifted, unit) - liftNumber(review.before.lifted, unit)) },
  ];

  return (
    <div className="space-y-4">
      <section aria-labelledby="stats" className={card}>
        <div className="flex items-center justify-between gap-3"><h2 id="stats" className="text-lg font-semibold text-white">{t("stats.title")}</h2><UnitSwitch /></div>
        <div className="mt-2 divide-y divide-white/10">
          {rows.map((row) => (
            <div key={row.key} className="py-3">
              <h3 className="text-base font-semibold text-yellow-200">{row.label}</h3>
              <dl className="mt-1 grid grid-cols-[3.75rem_3.75rem_1fr] gap-2">
                {([[t("stats.workouts"), row.value.workouts.toLocaleString()], [t("stats.sets"), row.value.sets.toLocaleString()], [t("stats.lifted", { unit: name }), total(row.value.lifted)]] as const).map(([label, value]) => <div key={label} className="flex min-w-0 flex-col-reverse"><dt className="text-sm text-zinc-300">{label}</dt><dd className="text-2xl font-semibold tabular-nums text-white">{value}</dd></div>)}
              </dl>
              {row.note ? <p className="mt-1 text-sm text-zinc-400">{row.note}</p> : null}
            </div>
          ))}
        </div>
        <h3 className="mt-2 text-sm font-semibold text-zinc-200">{t("stats.weeks", { unit: name })}</h3>
        <ol className="mt-2 grid grid-cols-8 items-end gap-1.5">
          {data.weeks.map((w, i) => (
            <li key={w.from} className="min-w-0 text-center" aria-label={`${date(at(w.from), { day: "numeric", month: "short" })}: ${total(w.lifted)} ${name}, ${w.workouts} ${t("stats.workouts")}`}>
              <span aria-hidden="true" className="block text-xs tabular-nums text-zinc-300">{w.lifted ? `${(liftNumber(w.lifted, unit) / 1000).toFixed(1)}k` : ""}</span>
              <span aria-hidden="true" className={`mt-1 block rounded-t ${i === 7 ? "bg-yellow-400" : "bg-yellow-400/45"}`} style={{ height: w.lifted ? `${Math.max(4, (w.lifted / top) * 88)}px` : "2px" }} />
              <span aria-hidden="true" className="mt-1 block text-[11px] tabular-nums text-zinc-400">{Number(w.from.slice(8))}/{Number(w.from.slice(5, 7))}</span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs leading-5 text-zinc-400">{t("stats.how")}</p>
      </section>

      <section id="month-review" aria-labelledby="review" className="scroll-mt-24 rounded-3xl border border-yellow-400/50 bg-fxa-surface p-4">
        <div className="flex items-center justify-between gap-2">
          <button type="button" aria-label={t("review.earlier")} disabled={month <= oldest} onClick={() => setPicked(moveMonth(month, -1))} className="h-12 w-12 shrink-0 rounded-xl border border-white/20 text-xl text-white disabled:opacity-30">‹</button>
          <div className="min-w-0 text-center"><h2 id="review" className="text-lg font-semibold text-white">{t("recap.title")}</h2><p className="text-base text-yellow-200 first-letter:uppercase">{monthName(month)}</p></div>
          <button type="button" aria-label={t("review.later")} disabled={month >= monthOf(today)} onClick={() => setPicked(moveMonth(month, 1))} className="h-12 w-12 shrink-0 rounded-xl border border-white/20 text-xl text-white disabled:opacity-30">›</button>
        </div>
        <p className="mt-3 text-base leading-6 text-white">{verdict}</p>
        {review.now.workouts ? (
          <>
            <dl className="mt-3 grid grid-cols-2 gap-3">
              {cells.map((c) => <div key={c.label} className="border-t border-white/10 pt-2"><dt className="text-sm text-zinc-300">{c.label}</dt><dd className="text-2xl font-semibold tabular-nums text-white">{c.value}</dd>{review.before.workouts ? <dd className={`text-sm tabular-nums ${c.diff > 0 ? "text-emerald-300" : "text-zinc-300"}`}>{sign(c.diff, Math.abs(c.diff).toLocaleString())}</dd> : null}</div>)}
            </dl>
            {review.before.workouts ? <p className="mt-2 text-sm text-zinc-400">{t(review.running ? "review.sameDays" : "review.whole", { month: monthName(moveMonth(month, -1)) })}</p> : null}
            {review.weight ? <p className="mt-3 border-t border-white/10 pt-3 text-base text-white">{t("progress.weight")}: <strong>{showLift(review.weight.kg, unit)}</strong>{review.weight.change !== null ? ` (${sign(review.weight.change, `${Math.abs(liftNumber(review.weight.kg, unit) - liftNumber(review.weight.kg - review.weight.change, unit)).toFixed(1)} ${name}`)})` : ""}</p> : null}
            {review.compared ? <>
              <h3 className="mt-3 border-t border-white/10 pt-3 text-base font-semibold text-white">{t("review.progress")}</h3>
              <p className="text-sm text-zinc-300">{t("review.count", { up: review.up.length, same: review.same, down: review.down })}</p>
              <ul className="mt-1 divide-y divide-white/[0.07]">
                {review.up.slice(0, 6).map((c) => <li key={c.name} className="py-2"><p className="text-base font-semibold text-white">{inLanguage(lang, c.name, c.name_en)}{c.record ? <span className="ml-2 rounded-md bg-yellow-400 px-1.5 py-0.5 text-xs font-bold text-black">{t("review.record")}</span> : null}</p><p className="text-sm tabular-nums text-zinc-300">{best(c.from)} → <span className="font-semibold text-emerald-300">{best(c.to)}</span></p></li>)}
              </ul>
            </> : <p className="mt-3 border-t border-white/10 pt-3 text-sm text-zinc-300">{t("review.notYet")}</p>}
          </>
        ) : null}
      </section>
    </div>
  );
}
