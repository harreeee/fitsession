"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import MealCard from "@/components/meals/MealCard";
import DayGoal from "@/components/goals/DayGoal";
import MealForm from "@/components/meals/MealForm";
import LoadFailed from "@/components/ui/LoadFailed";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { addDays } from "@/lib/businessTime";
import { nowLocalInput } from "@/lib/progress";
import { loggedNutrient } from "@/lib/nutritionDisplay";
import type { DayTarget } from "@/lib/nutritionStats";
import type { AnyMeal, MealStore } from "@/lib/mealStore";
import { useI18n } from "@/lib/i18n";
import { useReturn } from "@/lib/useReturn";
import { dayStatus, isMissingNutritionSchema, localInput, mealDay, mealTypeAt, signedPhotoUrls, sortedItems, today, totals, weekStartOf, type MealDraft } from "@/lib/meals";

export type Editor = { draft: MealDraft; photoUrl: string | null; copiedFrom: string | null };

export function emptyMeal(day: string, mode: MealDraft["mode"] = "detailed"): Editor {
  const eatenAt = day === today() ? nowLocalInput() : `${day}T12:00`;
  return { draft: { id: null, version: null, eatenAt, mealType: mealTypeAt(eatenAt), mode, photoPath: null, notes: "", items: [] }, photoUrl: null, copiedFrom: null };
}

const fmt = (n: number) => Math.round(n).toLocaleString();

export type DiaryDay = { day: string; meals: AnyMeal[]; open: (editor: Editor) => void; reload: () => Promise<void>; say: (text: string) => void };

const Extra = ({ render, at }: { render: (at: DiaryDay) => ReactNode; at: DiaryDay }) => <>{render(at)}</>;

/** One person's meals, week by week: log with foods or a photo, edit, copy, delete, and the day against its target. */
export default function MealDiary({ store, targetOn, first, links, targetLink, extra }: {
  store: MealStore; targetOn: (day: string) => DayTarget | null;
  /** The day and form to open with. */ first?: { day?: string; form?: boolean };
  /** Under the log buttons. */ links?: ReactNode; targetLink: ReactNode;
  /** Under the day's total: for a trainer the kind of day and what was planned. */ extra?: (at: DiaryDay) => ReactNode;
}) {
  const { t, date } = useI18n();
  const [day, setDay] = useState(first?.day || today());
  const [meals, setMeals] = useState<AnyMeal[]>([]);
  const [photos, setPhotos] = useState<Map<string, string>>(new Map());
  const [editor, setEditor] = useState<Editor | null>(() => (first?.form ? emptyMeal(today()) : null));
  const [loading, setLoading] = useState(true);
  const [loadedWeek, setLoadedWeek] = useState<string | null>(null);
  const request = useRef(0);
  const editorRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  // The strip shows the calendar week (Monday to Sunday) and stays put while a day is picked.
  const weekStart = weekStartOf(day);
  const weekEnd = addDays(weekStart, 6);
  const load = useCallback(async (quiet = false) => {
    const id = ++request.current;
    if (!quiet) setLoading(true);
    setError("");
    try {
      const { data, error: loadError } = await store.load(weekStart, weekEnd);
      if (id !== request.current) return;
      if (loadError) {
        setError(isMissingNutritionSchema(loadError) ? t("meal.migrationMissing") : loadError.message);
        return;
      }
      const rows = data || [];
      setMeals(rows);
      setLoadedWeek(weekStart);
      setPhotos(new Map());
      setLoading(false);
      // A missing or expired photo URL must not hide the saved meal details.
      const urls = await signedPhotoUrls(rows.flatMap((m) => (m.photo_path ? [m.photo_path] : [])), store.bucket).catch(() => new Map<string, string>());
      if (id === request.current) setPhotos(urls);
    } catch (failure) {
      if (id === request.current) setError(failure instanceof Error ? failure.message : t("common.unavailable"));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [store, weekStart, weekEnd, t]);

  useEffect(() => {
    void Promise.resolve().then(() => load());
    return () => { request.current += 1; };
  }, [load]);

  useEffect(() => {
    if (editor && !loading && loadedWeek === weekStart) editorRef.current?.scrollIntoView({ block: "start" });
  }, [editor, loading, loadedWeek, weekStart]);

  const dayMeals = useMemo(() => meals.filter((m) => mealDay(m) === day), [meals, day]);
  const week = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(weekStart, i)), [weekStart]);
  const dayTotal = totals(dayMeals);
  const goal = targetOn(day);
  const over = Boolean(goal && dayTotal.complete.kcal && dayTotal.known.kcal && Math.round(dayTotal.sum.kcal) > goal.kcal);

  function newMeal(mode: MealDraft["mode"] = "detailed") {
    setMessage("");
    setEditor(emptyMeal(day, mode));
  }

  function editMeal(meal: AnyMeal) {
    setMessage("");
    setEditor({
      draft: { id: meal.id, version: meal.version, eatenAt: localInput(meal.eaten_at), mealType: meal.meal_type, mode: meal.mode, photoPath: meal.photo_path, notes: meal.notes || "", items: sortedItems(meal.meal_items) },
      photoUrl: meal.photo_path ? photos.get(meal.photo_path) || null : null,
      copiedFrom: null,
    });
  }

  // A copy is a new meal: same foods, no photo, no review status carried over.
  function copyMeal(meal: AnyMeal) {
    setMessage("");
    setDay(today());
    setEditor({
      draft: { id: null, version: null, eatenAt: nowLocalInput(), mealType: mealTypeAt(nowLocalInput()), mode: "detailed", photoPath: null, notes: meal.notes || "", items: sortedItems(meal.meal_items).map((item) => ({ ...item, id: undefined })) },
      photoUrl: null,
      copiedFrom: meal.id,
    });
  }

  async function removeMeal(meal: AnyMeal) {
    if (!window.confirm(t("meal.confirmDelete"))) return;
    try {
      await store.remove(meal);
      setMessage(t("meal.deleted"));
      void load();
    } catch (e) {
      setMessage((e as Error).message);
    }
  }

  // Not while a meal is being typed.
  useReturn(() => load(true), loadedWeek === weekStart && !editor);

  if (error) return <LoadFailed detail={error} onRetry={() => load()} />;
  if (loading || loadedWeek !== weekStart) return <PageSkeleton />;

  return (
    <div className="space-y-4">
      {!editor ? (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => newMeal("detailed")} className="min-h-14 rounded-2xl bg-yellow-400 px-2 text-sm font-semibold text-black">+ {t("meal.log")}</button>
          <button type="button" onClick={() => newMeal("photo_only")} className="min-h-14 rounded-2xl border border-white/20 px-2 text-sm font-semibold text-white">{t("meal.takePhoto")}</button>
        </div>
      ) : null}
      {links}

      <div className="grid grid-cols-7 gap-1" role="group" aria-label={t("meal.pickDay")}>
        {week.map((d) => {
          const status = dayStatus(meals.filter((m) => mealDay(m) === d));
          const active = d === day;
          return (
            <button
              key={d}
              type="button"
              aria-pressed={active}
              disabled={d > today()}
              onClick={() => { setEditor(null); setDay(d); }}
              className={`flex min-h-14 flex-col disabled:opacity-30 items-center justify-center rounded-2xl text-xs font-bold ${active ? "bg-yellow-400 text-black" : "border border-white/10 text-zinc-300"}`}
            >
              <span>{date(d + "T12:00:00", { weekday: "narrow" })}</span>
              <span>{Number(d.slice(8))}</span>
              <span aria-hidden="true" className={`mt-0.5 h-1.5 w-1.5 rounded-full ${status === "missing" ? "bg-transparent" : status === "complete" ? "bg-emerald-400" : "bg-amber-300"}`} />
            </button>
          );
        })}
      </div>
      <div className="flex justify-between text-xs">
        <button type="button" onClick={() => { setEditor(null); setDay(addDays(day, -7)); }} className="min-h-11 px-1 font-bold text-zinc-400">← {t("meal.prevWeek")}</button>
        {day !== today() ? <button type="button" onClick={() => setDay(today())} className="min-h-11 px-1 font-bold text-yellow-300">{t("meal.backToday")}</button> : null}
        <button type="button" disabled={weekEnd >= today()} onClick={() => { setEditor(null); setDay(addDays(day, 7) > today() ? today() : addDays(day, 7)); }} className="min-h-11 px-1 font-bold text-zinc-400 disabled:opacity-30">{t("meal.nextWeek")} →</button>
      </div>

      <section className={`rounded-3xl border bg-[linear-gradient(140deg,#171719,#0C0C0D)] p-4 ${over ? "border-rose-400/60" : "border-yellow-400/40"}`} aria-labelledby="day-total">
        <p id="day-total" className="text-[11px] uppercase tracking-widest text-zinc-500">{date(day + "T12:00:00")} · {t("meal.dayTotal")}</p>
        {goal ? (
          <DayGoal goal={goal} total={dayTotal} />
        ) : dayMeals.length === 0 ? (
          <p className="mt-2 text-sm text-zinc-400">{t("meal.noMealsDay")}</p>
        ) : dayTotal.hasAny ? (
          <>
            <p className="mt-1 text-4xl font-black text-white">{loggedNutrient(dayTotal.sum.kcal, dayTotal.known.kcal, dayTotal.complete.kcal).text} <span className="text-base font-bold text-zinc-400">kcal</span></p>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center text-xs">
              {(["protein_g", "carbs_g", "fat_g"] as const).map((key) => (
                <div key={key} className="rounded-2xl bg-black/40 p-2">
                  <p className="text-zinc-500">{t(`meal.${key}`)}</p>
                  <p className="text-base font-black text-white">{`${loggedNutrient(dayTotal.sum[key], dayTotal.known[key], dayTotal.complete[key]).text} g`}</p>
                </div>
              ))}
            </div>
            {!dayTotal.allComplete ? <p className="mt-2 text-xs text-amber-200">{dayTotal.photoOnly ? t("meal.partialDay", { count: dayTotal.photoOnly }) : t("meal.partialDayFoods")}</p> : null}
          </>
        ) : (
          <p className="mt-2 text-sm text-zinc-300">{dayTotal.photoOnly === dayMeals.length ? t("meal.photoOnlyDay", { count: dayTotal.photoOnly }) : t("meal.unknownDay", { count: dayMeals.length })}</p>
        )}
        {goal && dayMeals.length === 0 ? <p className="mt-2 text-sm text-zinc-400">{t("meal.noMealsDay")}</p> : null}
        {goal && dayMeals.length > 0 && !dayTotal.allComplete ? <p className="mt-3 text-sm text-amber-200">{dayTotal.photoOnly ? t("meal.partialDay", { count: dayTotal.photoOnly }) : t("meal.partialDayFoods")}</p> : null}
        {targetLink}
      </section>

      {goal && over ? (
        <p role="status" className="rounded-2xl bg-rose-400/15 p-3 text-sm text-rose-100">
          {t(store.personal ? "myFood.over" : "goal.overClient", { count: Math.round(dayTotal.sum.kcal - goal.kcal).toLocaleString() })}
        </p>
      ) : null}

      {editor || !extra ? null : <Extra render={extra} at={{ day, meals: dayMeals, open: (next) => { setMessage(""); setEditor(next); }, reload: () => load(true), say: setMessage }} />}

      {message ? <p role="status" className="rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}

      {editor ? (
        <div ref={editorRef} className="scroll-mt-24">
        <MealForm
          key={editor.draft.id ?? `new-${editor.copiedFrom ?? ""}-${editor.draft.planned ? `${editor.draft.planned.kind}${editor.draft.planned.index}` : ""}`}
          store={store}
          initial={editor.draft}
          photoUrl={editor.photoUrl}
          copiedFrom={editor.copiedFrom}
          onCancel={() => setEditor(null)}
          onReload={() => {
            setEditor(null);
            void load();
          }}
          onSaved={(eatenAt) => {
            const savedDay = eatenAt.slice(0, 10);
            setEditor(null);
            setMessage(t("meal.saved"));
            setDay(savedDay);
            if (weekStartOf(savedDay) === weekStart) void load();
          }}
        />
        </div>
      ) : null}

      <div className="space-y-3">
        {dayMeals.map((meal) => (
          <MealCard
            key={meal.id}
            meal={meal}
            personal={store.personal}
            photoUrl={meal.photo_path ? photos.get(meal.photo_path) : null}
            actions={
              <>
                <button type="button" onClick={() => editMeal(meal)} className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-white">{t("meal.editShort")}</button>
                {meal.meal_items.length ? <button type="button" onClick={() => copyMeal(meal)} className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-white">{t("meal.copy")}</button> : null}
                <button type="button" onClick={() => removeMeal(meal)} className="ml-auto min-h-11 rounded-xl px-3 text-sm font-bold text-rose-300">{t("meal.delete")}</button>
              </>
            }
          />
        ))}
      </div>
    </div>
  );
}
