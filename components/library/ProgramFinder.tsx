"use client";

import { useI18n, type MessageKey } from "@/lib/i18n";
import { NO_FILTER, PROGRAM_GOALS, recommendPrograms, type Program, type ProgramFilter } from "@/lib/programs";
import { inLanguage } from "@/lib/workouts";

const select = "min-h-11 min-w-0 rounded-xl border border-white/15 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/** Level, sessions a week, place and length, as far as they are known. */
export function useProgramFacts() {
  const { t } = useI18n();
  return (p: Program) =>
    [p.level && t(`workout.level.${p.level}` as MessageKey), p.days_per_week && t("lib.daysShort", { count: p.days_per_week }), p.place && t(`lib.place.${p.place}` as MessageKey), p.weeks && t("lib.weeksShort", { count: p.weeks })].filter(Boolean).join(" · ");
}

/** The list of programs, with the client's goal first. `counts` holds the workouts per program; "" is for those without one. */
export default function ProgramFinder({ programs, counts, filter, onFilter, onOpen }: { programs: Program[]; counts: Map<string, number>; filter: ProgramFilter; onFilter: (filter: ProgramFilter) => void; onOpen: (name: string) => void }) {
  const { t, lang } = useI18n();
  const facts = useProgramFacts();
  const known = programs.filter((p) => counts.has(p.name));
  const goals = PROGRAM_GOALS.filter((goal) => known.some((p) => p.goals?.includes(goal)));
  const days = [...new Set(known.map((p) => p.days_per_week).filter((d): d is number => Boolean(d)))].sort();
  const filtering = Boolean(filter.goal || filter.level || filter.days || filter.place);
  const result = recommendPrograms(known, filter);
  // Before the programs table exists only the codes on the workouts are known.
  const unnamed = filtering ? [] : [...counts.keys()].filter((name) => name && !programs.some((p) => p.name === name));
  const card = "flex h-full w-full flex-col rounded-3xl border bg-[#111] p-4 text-left hover:border-yellow-400/60";
  const count = (name: string) => <span className="mt-auto pt-3 text-sm font-semibold text-yellow-300">{t("lib.workoutsCount", { count: counts.get(name) || 0 })} →</span>;

  return (
    <>
      {goals.length ? (
        <section className="mb-4">
          <h2 className="text-lg font-semibold">{t("lib.findTitle")}</h2>
          <div role="group" aria-label={t("lib.findTitle")} className="mt-2 flex flex-wrap gap-2">
            {(["", ...goals] as const).map((goal) => (
              <button key={goal || "all"} type="button" aria-pressed={filter.goal === goal} onClick={() => onFilter({ ...filter, goal })} className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${filter.goal === goal ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20 text-zinc-200"}`}>
                {t((goal ? `lib.goal.${goal}` : "lib.anyGoal") as MessageKey)}
              </button>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            <select aria-label={t("lib.days")} value={filter.days} onChange={(e) => onFilter({ ...filter, days: Number(e.target.value) })} className={`${select} col-span-2 sm:col-span-1`}>
              <option value={0}>{t("lib.anyDays")}</option>
              {days.map((d) => <option key={d} value={d}>{t("lib.daysMax", { count: d })}</option>)}
            </select>
            <select aria-label={t("workout.level")} value={filter.level} onChange={(e) => onFilter({ ...filter, level: e.target.value as ProgramFilter["level"] })} className={select}>
              <option value="">{t("lib.anyLevel")}</option>
              {["beginner", "intermediate", "advanced"].map((level) => <option key={level} value={level}>{t(`workout.level.${level}` as MessageKey)}</option>)}
            </select>
            <select aria-label={t("lib.place")} value={filter.place} onChange={(e) => onFilter({ ...filter, place: e.target.value as ProgramFilter["place"] })} className={select}>
              <option value="">{t("lib.anyPlace")}</option>
              {["gym", "home"].map((place) => <option key={place} value={place}>{t(`lib.place.${place}` as MessageKey)}</option>)}
            </select>
          </div>
          {filtering ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-4">
              <p role="status" className="text-sm text-zinc-300">{result.programs.length === 0 ? t("lib.noMatch") : result.exact ? t("lib.programsFound", { count: result.programs.length }) : t("lib.noExact")}</p>
              <button type="button" onClick={() => onFilter(NO_FILTER)} className="min-h-11 text-sm font-semibold text-yellow-300">{t("lib.clearFilter")}</button>
            </div>
          ) : null}
        </section>
      ) : null}
      {counts.size === 0 ? <p className="text-sm text-zinc-400">{t("workout.noTemplates")}</p> : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {result.programs.map((p, index) => {
          const best = Boolean(filter.goal) && result.exact && index === 0;
          return (
            <li key={p.name}>
              <button type="button" onClick={() => onOpen(p.name)} className={`${card} ${best ? "border-yellow-400" : "border-white/10"}`}>
                {best ? <span className="mb-1 text-sm font-bold text-yellow-300">{t("lib.best")}</span> : null}
                <span className="text-lg font-semibold leading-6">{inLanguage(lang, p.title, p.title_en)}</span>
                <span className="mt-1 text-sm leading-6 text-zinc-200">{inLanguage(lang, p.goal, p.goal_en)}</span>
                {p.best_for ? <span className="mt-1 text-sm leading-6 text-zinc-400">{t("lib.bestFor")}: {inLanguage(lang, p.best_for, p.best_for_en)}</span> : null}
                {facts(p) ? <span className="mt-2 text-sm text-zinc-300">{facts(p)}</span> : null}
                {count(p.name)}
              </button>
            </li>
          );
        })}
        {unnamed.map((name) => <li key={name}><button type="button" onClick={() => onOpen(name)} className={`${card} border-white/10`}><span className="text-lg font-semibold">{name}</span>{count(name)}</button></li>)}
        {!filtering && counts.has("") ? (
          <li>
            <button type="button" onClick={() => onOpen("")} className={`${card} border-white/10`}>
              <span className="text-lg font-semibold">{t("lib.others")}</span>
              <span className="mt-1 text-sm leading-6 text-zinc-300">{t("lib.othersGoal")}</span>
              {count("")}
            </button>
          </li>
        ) : null}
      </ul>
    </>
  );
}
