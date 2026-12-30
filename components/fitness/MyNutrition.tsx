"use client";

import { useEffect, useMemo, useState } from "react";
import MyGoalForm from "@/components/fitness/MyGoalForm";
import PlanEditor from "@/components/mealplan/PlanEditor";
import PlanView, { mealTitle } from "@/components/mealplan/PlanView";
import MealDiary, { type DiaryDay } from "@/components/meals/MealDiary";
import { addDays } from "@/lib/businessTime";
import { loadFoods, type Food } from "@/lib/foods";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { dayTotals, fromContent, newDays, type EditDay } from "@/lib/mealPlans";
import type { MealStore } from "@/lib/mealStore";
import { today } from "@/lib/meals";
import { draftFromPlan, planDay, planKcal, type MyFood, type MyPlan } from "@/lib/myNutrition";
import { dayType, myGoalFor, myTargetOn } from "@/lib/nutritionStats";
import { supabase } from "@/lib/supabaseClient";

const card = "rounded-3xl border border-white/10 bg-fxa-surface p-4";
const link = "min-h-11 text-sm font-bold text-yellow-300";
type Open = { view: "diary" | "goal" | "plans" } | { view: "edit"; plan: MyPlan | null; request: string };

/** A trainer's own nutrition: the day's meals against their target and plan. Seen by nobody else, reviewed by nobody. */
export default function MyNutrition({ store, food, onChanged }: { store: MealStore; food: MyFood; onChanged: () => Promise<unknown> }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState<Open>({ view: "diary" });
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [copyFrom, setCopyFrom] = useState("");
  const [copyId, setCopyId] = useState("");
  const { goals, days, plans } = food;
  const using = plans.find((p) => p.in_use) || null;
  const goal = [...goals].sort((a, b) => b.starts_on.localeCompare(a.starts_on)).find((g) => !g.ended_on) || myGoalFor(goals, today());
  const editing = open.view === "edit";
  useEffect(() => {
    if (!editing || foods) return;
    let alive = true;
    void loadFoods().then(({ data, error }) => { if (!alive) return; if (error) { setMessage(error.message); setOpen({ view: "plans" }); } else setFoods(data); });
    return () => { alive = false; };
  }, [editing, foods]);
  const initial = useMemo((): EditDay[] | null => (open.view === "edit" && foods ? (open.plan ? fromContent(open.plan.content, foods) : newDays()) : null), [open, foods]);

  function show(next: Open) { setMessage(""); setOpen(next); window.scrollTo({ top: 0 }); }
  async function run(call: PromiseLike<{ error: { message: string } | null }>, done: string) {
    setBusy(true);
    const { error } = await call;
    setBusy(false);
    setMessage(error ? error.message : done);
    await onChanged();
  }
  const said = message ? <p role="status" className="rounded-2xl border border-yellow-400/40 bg-yellow-400/10 p-3 text-base text-yellow-50">{message}</p> : null;

  if (open.view === "goal") return <MyGoalForm goal={goal} onClose={() => show({ view: "diary" })} onSaved={() => { show({ view: "diary" }); setMessage(t("common.saved")); void onChanged(); }} />;
  if (open.view === "edit") {
    if (!initial || !foods) return <p role="status" className="py-8 text-center text-base text-zinc-300">{t("common.loading")}</p>;
    const plan = open.plan;
    return (
      <PlanEditor
        key={open.request}
        own={{ title: plan?.title || t("myFood.planName", { n: plans.length + 1 }), save: async (p) => (await supabase.rpc("save_my_meal_plan", { p_plan_id: plan?.id ?? null, p_request_id: open.request, p_expected: plan ? p.expected : null, p_title: p.title, p_content: p.content, p_note: p.note })).error }}
        foods={foods}
        goalKcal={goal && !goal.rest_kcal ? goal.kcal : null}
        initial={{ days: initial, note: plan?.note || "", startsOn: today(), version: plan?.updated_at ?? null }}
        onClose={() => show({ view: "plans" })}
        onSent={() => { show({ view: "plans" }); setMessage(t("common.saved")); void onChanged(); }}
      />
    );
  }
  if (open.view === "plans") return (
    <div className="space-y-4">
      <button type="button" onClick={() => show({ view: "diary" })} className="min-h-11 text-sm font-bold text-zinc-200">← {t("meal.pageTitle")}</button>
      {said}
      <button type="button" onClick={() => show({ view: "edit", plan: null, request: crypto.randomUUID() })} className="min-h-14 w-full rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black">+ {t("myFood.newPlan")}</button>
      {plans.length ? plans.map((plan) => (
        <section key={plan.id} className={`${card} ${plan.in_use ? "!border-yellow-400/60" : ""}`}>
          <div className="flex items-start justify-between gap-3"><h2 className="min-w-0 break-words text-lg font-semibold">{plan.title}</h2>{plan.in_use ? <span className="shrink-0 rounded-full bg-yellow-400/15 px-3 py-1 text-sm font-semibold text-yellow-200">{t("myFood.inUse")}</span> : null}</div>
          <p className="mt-1 text-sm text-zinc-300">{plan.content.days.map((d) => { const sum = planKcal(d); return `${t(`mealPlan.kind.${d.kind}` as MessageKey)}: ${sum.partial ? "≥ " : ""}${sum.kcal.toLocaleString()} kcal`; }).join(" · ")}</p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button type="button" disabled={busy} onClick={() => void run(supabase.rpc("use_my_meal_plan", { p_plan_id: plan.in_use ? null : plan.id }), t("common.saved"))} className="min-h-12 rounded-xl border border-white/25 px-2 text-sm font-semibold">{t(plan.in_use ? "myFood.stopUsing" : "myFood.use")}</button>
            <button type="button" onClick={() => show({ view: "edit", plan, request: crypto.randomUUID() })} className="min-h-12 rounded-xl border border-white/25 px-2 text-sm font-semibold">{t("meal.editShort")}</button>
          </div>
          <details className="mt-1"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-yellow-300">{t("myFood.see")}</summary>
            <PlanView own content={plan.content} note={plan.note} />
            <div className="mt-2 flex flex-wrap gap-x-6">
              <button type="button" disabled={busy} onClick={() => void run(supabase.rpc("copy_my_meal_plan", { p_plan_id: plan.id, p_request_id: crypto.randomUUID(), p_title: t("myFood.copyName", { name: plan.title }).slice(0, 120) }), t("common.saved"))} className={link}>{t("myFood.duplicate")}</button>
              <button type="button" disabled={busy} onClick={() => { if (window.confirm(t("own.confirmDelete", { name: plan.title }))) void run(supabase.rpc("delete_my_meal_plan", { p_plan_id: plan.id }), t("my.removed")); }} className="min-h-11 text-sm font-semibold text-rose-200">{t("meal.delete")}</button>
            </div>
          </details>
        </section>
      )) : <p className="text-base text-zinc-300">{t("myFood.noPlans")}</p>}
    </div>
  );

  function day({ day: on, meals, open: openForm, reload, say }: DiaryDay) {
    const kind = dayType(goals, days, on);
    const twoKinds = Boolean(myGoalFor(goals, on)?.rest_kcal || (using && using.content.days.length > 1));
    const plan = using ? planDay(using.content, kind) : null;
    const sum = plan ? planKcal(plan) : null;
    async function copyDay() {
      if (!copyFrom || copyFrom === on || !window.confirm(t("myFood.copyAsk"))) return;
      const request = copyId || crypto.randomUUID();
      setCopyId(request);
      setBusy(true);
      const { data, error } = await supabase.rpc("copy_my_meal_day", { p_request_id: request, p_from: copyFrom, p_to: on });
      setBusy(false);
      if (error) return say(error.message);
      const { copied, later } = data as { copied: number; later: number };
      setCopyId("");
      setCopyFrom("");
      await reload();
      say([t("myFood.copied", { count: copied }), later ? t("myFood.copyLater", { count: later }) : ""].filter(Boolean).join(" "));
    }
    return (
      <>
        {twoKinds ? (
          <section className={card} aria-label={t("mealPlan.dayType")}>
            <p className="text-base font-semibold">{t(kind ? "myFood.dayIs" : "myFood.dayAsk")}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">{(["training", "rest"] as const).map((k) => <button key={k} type="button" disabled={busy} aria-pressed={kind === k} onClick={async () => { setBusy(true); const { error } = await supabase.rpc("set_my_day_kind", { p_day: on, p_kind: k }); setBusy(false); if (error) say(error.message); else await onChanged(); }} className={`min-h-12 rounded-xl text-base font-semibold ${kind === k ? "bg-white text-black" : "border border-white/25 text-zinc-200"}`}>{t(`mealPlan.kind.${k}` as MessageKey)}</button>)}</div>
          </section>
        ) : null}
        {using && plan && sum ? (
          <section className={card} aria-labelledby="planned-meals">
            <h2 id="planned-meals" className="text-lg font-semibold">{t("myFood.plannedTitle")}</h2>
            <p className="text-sm text-zinc-300">{using.title} · {sum.partial ? "≥ " : ""}{sum.kcal.toLocaleString()} kcal. {t("myFood.plannedHint")}</p>
            <ul className="mt-1 divide-y divide-white/10">{plan.meals.map((meal, index) => {
              const eaten = meals.find((m) => m.planned && m.planned.plan_id === using.id && m.planned.kind === plan.kind && m.planned.index === index);
              return <li key={index} className="flex items-center justify-between gap-3 py-2"><div className="min-w-0"><p className="text-base font-semibold">{meal.time ? <span className="mr-2 tabular-nums text-yellow-300">{meal.time}</span> : null}{mealTitle(meal, index, t)}</p><p className="text-sm text-zinc-300">{Math.round(dayTotals([meal]).kcal)} kcal</p></div>{eaten ? <span className="shrink-0 text-sm font-semibold text-emerald-300">✓ {t("myFood.logged")}</span> : <button type="button" onClick={() => openForm({ draft: draftFromPlan(using, plan, index, on, lang), photoUrl: null, copiedFrom: null })} className="min-h-12 shrink-0 rounded-xl bg-yellow-400 px-4 text-sm font-bold text-black">{t("myFood.logThis")}</button>}</li>;
            })}</ul>
          </section>
        ) : null}
        <details className={card}>
          <summary className="flex min-h-11 cursor-pointer items-center text-base font-semibold">{t("myFood.copyDay")}</summary>
          <div className="mt-1 grid grid-cols-[minmax(0,1fr)_auto] gap-2"><input type="date" aria-label={t("myFood.copyFrom")} max={addDays(today(), 0)} value={copyFrom} onChange={(e) => { setCopyFrom(e.target.value); setCopyId(""); }} className="min-h-12 min-w-0 rounded-xl border border-white/20 bg-black px-3 text-base text-white [color-scheme:dark]" /><button type="button" disabled={busy || !copyFrom || copyFrom === on} onClick={() => void copyDay()} className="min-h-12 rounded-xl bg-white px-4 text-base font-bold text-black disabled:opacity-40">{t("myFood.copy")}</button></div>
        </details>
      </>
    );
  }

  return (
    <div className="space-y-4">
      {said}
      <MealDiary
        store={store}
        targetOn={(d) => myTargetOn(goals, days, d).target}
        targetLink={<button type="button" onClick={() => show({ view: "goal" })} className={`mt-1 ${link}`}>{t(goal ? "myFood.changeGoal" : "myFood.setGoal")} →</button>}
        links={<button type="button" onClick={() => show({ view: "plans" })} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl border border-yellow-400/40 px-4 text-left text-base font-semibold text-yellow-200"><span className="min-w-0 truncate">{using ? using.title : t("myFood.plans")}</span><span aria-hidden="true">→</span></button>}
        extra={day}
      />
    </div>
  );
}
