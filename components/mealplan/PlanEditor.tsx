"use client";

import { useEffect, useState } from "react";
import FoodSearch from "@/components/meals/FoodSearch";
import PlanView from "@/components/mealplan/PlanView";
import { addDays, businessDate } from "@/lib/businessTime";
import { foodName, type Food } from "@/lib/foods";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { copyMeals, dayTotals, inTimeOrder, isFood, itemOf, newItem, newMeal, toContent, wrongAmounts, type DayKind, type EditDay, type EditItem, type EditMeal, type EditSwap, type PlanContent } from "@/lib/mealPlans";
import { supabase } from "@/lib/supabaseClient";

const input = "min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const chip = "min-h-11 rounded-full px-3 text-sm font-bold";
const quiet = "min-h-11 text-sm font-bold";
/** Below this a day is unusual enough to ask again; the goals start at the same number. */
const LOW_KCAL = 1000;

function Row({ item, foods, swap, onChange, onRemove }: { item: EditSwap; foods: Food[]; swap?: boolean; onChange: (patch: Partial<EditSwap>) => void; onRemove: () => void }) {
  const { t, lang } = useI18n();
  const food = foods.find((row) => row.id === item.foodId);
  const value = itemOf(item, foods);
  return (
    <div className="space-y-2">
      <div className="flex items-start gap-1">
        <div className="min-w-0 flex-1">
          <FoodSearch value={food ? foodName(food, lang) : item.name} foods={foods.filter((row) => row.status === "active")} recent={[]} className={input} onType={(name) => onChange({ name, foodId: null })} onPick={(pick) => onChange({ foodId: pick.key, name: pick.name, amount: String(pick.amount), quantity: "" })} />
        </div>
        <button type="button" onClick={onRemove} aria-label={t("mealPlan.removeFood", { name: item.name || t("meal.food") })} className="h-12 w-11 shrink-0 text-2xl text-zinc-300">×</button>
      </div>
      {food ? (
        <div className="flex flex-wrap items-center gap-2">
          {food.portions.map((portion) => <button key={portion.vi} type="button" aria-pressed={Number(item.amount) === Number(portion.amount)} onClick={() => onChange({ amount: String(portion.amount) })} className={`${chip} ${Number(item.amount) === Number(portion.amount) ? "bg-yellow-400 text-black" : "border border-white/25 text-zinc-100"}`}>{lang === "en" ? portion.en : portion.vi}</button>)}
          <label className="flex items-center gap-2 text-base text-zinc-200"><input inputMode="decimal" aria-label={t("meal.amount")} value={item.amount} onChange={(e) => onChange({ amount: e.target.value.slice(0, 7) })} className={`${input} !w-24 text-center ${value === null ? "!border-rose-400" : ""}`} />{food.base_unit}{food.food_state ? ` ${t(food.food_state === "raw" ? "mealPlan.raw" : "mealPlan.cooked")}` : ""}</label>
          {value && isFood(value) ? <span className="ml-auto text-sm tabular-nums text-zinc-300">{value.kcal} kcal · {Math.round(value.protein_g)} g {t("meal.protein_g").toLowerCase()}</span> : null}
        </div>
      ) : item.name.trim() ? (
        <label className="block text-sm text-zinc-300">{t(swap ? "mealPlan.quantity" : "mealPlan.quantityUncounted")}<input value={item.quantity} maxLength={60} onChange={(e) => onChange({ quantity: e.target.value })} placeholder={t("mealPlan.quantityHint")} className={`mt-1 ${input}`} /></label>
      ) : null}
    </div>
  );
}

function MealCard({ meal, index, foods, canRemove, onChange, onRemove }: { meal: EditMeal; index: number; foods: Food[]; canRemove: boolean; onChange: (meal: EditMeal) => void; onRemove: () => void }) {
  const { t } = useI18n();
  const [noting, setNoting] = useState(Boolean(meal.note));
  const setItem = (key: string, patch: Partial<EditItem>) => onChange({ ...meal, items: meal.items.map((item) => (item.key === key ? { ...item, ...patch } : item)) });
  const total = dayTotals(toContent([{ kind: "every", meals: [meal] }], foods).days[0].meals);
  return (
    <li className="rounded-2xl border border-white/15 bg-[#121212] p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-lg font-bold">{t("mealPlan.meal", { n: index + 1 })}</h3>
        <span className="text-sm tabular-nums text-zinc-300">{total.kcal ? `${Math.round(total.kcal)} kcal` : ""}</span>
        {canRemove ? <button type="button" onClick={onRemove} className={`${quiet} text-rose-200`}>{t("mealPlan.removeMeal")}</button> : null}
      </div>
      <div className="mt-2 grid grid-cols-[130px_minmax(0,1fr)] gap-2">
        <label className="text-sm text-zinc-300">{t("mealPlan.time")}<input type="time" value={meal.time} onChange={(e) => onChange({ ...meal, time: e.target.value })} className={`mt-1 ${input} [color-scheme:dark]`} /></label>
        <label className="text-sm text-zinc-300">{t("mealPlan.mealName")}<input value={meal.name} maxLength={60} onChange={(e) => onChange({ ...meal, name: e.target.value })} placeholder={t("mealPlan.mealNameHint")} className={`mt-1 ${input}`} /></label>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {(["pre", "post", "snack"] as const).map((key) => { const name = t(`mealPlan.name.${key}` as MessageKey); return <button key={key} type="button" aria-pressed={meal.name === name} onClick={() => onChange({ ...meal, name: meal.name === name ? "" : name })} className={`${chip} ${meal.name === name ? "bg-white text-black" : "border border-white/25 text-zinc-200"}`}>{name}</button>; })}
      </div>
      <ul className="mt-3 space-y-4">
        {meal.items.map((item) => (
          <li key={item.key} className="border-t border-white/10 pt-3">
            <Row item={item} foods={foods} onChange={(patch) => setItem(item.key, patch)} onRemove={() => onChange({ ...meal, items: meal.items.filter((row) => row.key !== item.key) })} />
            {item.swaps.map((swap) => (
              <div key={swap.key} className="mt-2 border-l-4 border-sky-300/60 pl-3">
                <p className="mb-1 text-sm font-semibold text-sky-200">{t("mealPlan.orSwap")}</p>
                <Row swap item={swap} foods={foods} onChange={(patch) => setItem(item.key, { swaps: item.swaps.map((row) => (row.key === swap.key ? { ...row, ...patch } : row)) })} onRemove={() => setItem(item.key, { swaps: item.swaps.filter((row) => row.key !== swap.key) })} />
              </div>
            ))}
            {item.name.trim() && item.swaps.length < 4 ? <button type="button" onClick={() => { const blank = newItem(); setItem(item.key, { swaps: [...item.swaps, { key: blank.key, foodId: null, name: "", amount: "", quantity: "" }] }); }} className={`${quiet} text-sky-200`}>+ {t("mealPlan.addSwap")}</button> : null}
          </li>
        ))}
      </ul>
      {meal.items.length < 15 ? <button type="button" onClick={() => onChange({ ...meal, items: [...meal.items, newItem()] })} className="mt-3 min-h-12 w-full rounded-xl border border-dashed border-yellow-400/60 text-base font-bold text-yellow-200">+ {t("mealPlan.addFood")}</button> : null}
      {noting ? <label className="mt-3 block text-sm text-zinc-300">{t("mealPlan.mealNote")}<textarea rows={2} maxLength={500} value={meal.note} onChange={(e) => onChange({ ...meal, note: e.target.value })} placeholder={t("mealPlan.mealNoteHint")} className={`mt-1 py-2 ${input}`} /></label>
        : <button type="button" onClick={() => setNoting(true)} className={`${quiet} mt-1 text-yellow-300`}>+ {t("mealPlan.addNote")}</button>}
    </li>
  );
}

/** A trainer's own plan: it has a name and is kept, not sent. */
export type OwnPlan = { title: string; save: (plan: { title: string; content: PlanContent; note: string; expected: string | null }) => Promise<{ message: string } | null> };

/** Writing one client's plan: meals, times, foods, swaps and notes. Nothing reaches the client before "send". */
export default function PlanEditor({ clientId = "", clientName = "", hasApp = true, own, foods, goalKcal, initial, onClose, onSent, onChanged }: {
  clientId?: string; clientName?: string; hasApp?: boolean; own?: OwnPlan; foods: Food[]; goalKcal: number | null;
  initial: { days: EditDay[]; note: string; startsOn: string; version: string | null };
  onClose: () => void; onSent: () => void; onChanged?: () => void;
}) {
  const { t } = useI18n();
  const today = businessDate();
  const [days, setDays] = useState(initial.days);
  const [title, setTitle] = useState(own?.title || "");
  const [note, setNote] = useState(initial.note);
  const [startsOn, setStartsOn] = useState(initial.startsOn > today ? initial.startsOn : today);
  const [version, setVersion] = useState(initial.version);
  const [kind, setKind] = useState<DayKind>(initial.days[0].kind);
  const [dirty, setDirty] = useState(!initial.version);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; good?: boolean } | null>(null);
  const day = days.find((d) => d.kind === kind) ?? days[0];
  const total = dayTotals(toContent([day], foods).days[0].meals);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (next: EditDay[]) => { setDays(next); setDirty(true); setMessage(null); };
  const setMeals = (meals: EditMeal[]) => change(days.map((d) => (d.kind === day.kind ? { ...d, meals } : d)));

  function setSplit(split: boolean) {
    if (split === days.length > 1) return;
    if (split) { change([{ kind: "training", meals: day.meals }, { kind: "rest", meals: copyMeals(day.meals) }]); setKind("training"); }
    else if (window.confirm(t("mealPlan.joinAsk"))) { change([{ kind: "every", meals: days[0].meals }]); setKind("every"); }
  }
  function setCount(count: number) {
    if (count < 1 || count > 8) return;
    if (count > day.meals.length) return setMeals([...day.meals, newMeal()]);
    removeMeal(day.meals[day.meals.length - 1]);
  }
  function removeMeal(meal: EditMeal) {
    const used = meal.note.trim() || meal.items.some((item) => item.name.trim());
    if (!used || window.confirm(t("mealPlan.removeMealAsk"))) setMeals(day.meals.filter((row) => row.key !== meal.key));
  }

  /** Stores the draft and returns its version, or null after showing why not. */
  async function store() {
    const wrong = wrongAmounts(days, foods);
    if (wrong.length) { setMessage({ text: t("mealPlan.wrongAmount", { names: wrong.join(", ") }) }); return null; }
    const sorted = inTimeOrder(days);
    const { data, error } = await supabase.rpc("save_meal_plan_draft", { p_client_id: clientId, p_content: toContent(sorted, foods), p_note: note, p_starts_on: startsOn, p_expected: version });
    if (error) {
      setMessage({ text: /PLAN_CHANGED/.test(error.message) ? t("mealPlan.changed") : /START_DATE/.test(error.message) ? t("goal.wrongFutureDate") : `${t("mealPlan.notSaved")} ${error.message}` });
      return null;
    }
    setDays(sorted);
    setVersion(String(data));
    setDirty(false);
    return String(data);
  }
  async function saveDraft() {
    setBusy(true);
    if (await store()) { setMessage({ text: t("mealPlan.draftSaved"), good: true }); onChanged?.(); }
    setBusy(false);
  }
  async function keep() {
    const wrong = wrongAmounts(days, foods);
    if (wrong.length) return setMessage({ text: t("mealPlan.wrongAmount", { names: wrong.join(", ") }) });
    if (!title.trim()) return setMessage({ text: t("myFood.needTitle") });
    const content = toContent(inTimeOrder(days), foods);
    if (content.days.some((d) => d.meals.some((meal) => !meal.items.length))) return setMessage({ text: t("mealPlan.emptyMeal") });
    setBusy(true);
    const failure = await own!.save({ title: title.trim(), content, note, expected: version });
    setBusy(false);
    if (!failure) return onSent();
    setMessage({ text: /PLAN_CHANGED/.test(failure.message) ? t("mealPlan.changed") : `${t("mealPlan.notSaved")} ${failure.message}` });
  }
  async function send() {
    const content = toContent(days, foods);
    if (content.days.some((d) => d.meals.some((meal) => !meal.items.length))) { setPreview(false); return setMessage({ text: t("mealPlan.emptyMeal") }); }
    const low = content.days.map((d) => dayTotals(d.meals)).some((sum) => !sum.uncounted && sum.kcal < LOW_KCAL);
    const ask = [t("mealPlan.sendAsk", { name: clientName }), hasApp ? "" : t("mealPlan.noApp"), low ? t("mealPlan.low", { kcal: LOW_KCAL.toLocaleString() }) : ""].filter(Boolean).join("\n\n");
    if (!window.confirm(ask)) return;
    setBusy(true);
    const saved = dirty || !version ? await store() : version;
    if (saved) {
      const { error } = await supabase.rpc("send_meal_plan", { p_client_id: clientId, p_expected: saved });
      if (!error) { setBusy(false); return onSent(); }
      setMessage({ text: /PLAN_CHANGED/.test(error.message) ? t("mealPlan.changed") : /EMPTY_MEAL/.test(error.message) ? t("mealPlan.emptyMeal") : /CLIENT_PAUSED/.test(error.message) ? t("chat.paused") : `${t("mealPlan.notSaved")} ${error.message}` });
    }
    setPreview(false);
    setBusy(false);
  }
  function close() { if (!dirty || window.confirm(t("mealPlan.leaveAsk"))) onClose(); }

  const actions = (
    <div className="sticky bottom-[calc(84px+env(safe-area-inset-bottom))] z-20 mt-5 rounded-2xl border border-white/20 bg-[#161616] p-2 shadow-2xl md:bottom-4">
      {message ? <p role={message.good ? "status" : "alert"} className={`px-2 pb-2 text-base ${message.good ? "text-emerald-200" : "text-rose-200"}`}>{message.text}</p> : null}
      <div className={`grid gap-2 ${preview || own ? "grid-cols-2" : "grid-cols-3"}`}>
        <button type="button" onClick={() => { setPreview(!preview); window.scrollTo({ top: 0 }); }} className="min-h-12 rounded-xl border border-white/25 px-1 text-sm font-bold leading-tight">{t(preview ? "mealPlan.backToEdit" : "mealPlan.preview")}</button>
        {preview || own ? null : <button type="button" disabled={busy || !dirty} onClick={() => void saveDraft()} className="min-h-12 rounded-xl border border-white/25 px-1 text-sm font-bold leading-tight disabled:opacity-40">{t(dirty ? "mealPlan.saveDraft" : "mealPlan.saved")}</button>}
        <button type="button" disabled={busy} onClick={() => void (own ? keep() : send())} className="min-h-12 rounded-xl bg-yellow-400 px-1 text-sm font-bold leading-tight text-black disabled:opacity-50">{busy ? "…" : t(own ? "myFood.savePlan" : "mealPlan.send")}</button>
      </div>
    </div>
  );

  if (preview) return <div>{own ? null : <p className="mb-3 rounded-xl bg-sky-300/10 p-3 text-base text-sky-100">{t("mealPlan.previewHint", { name: clientName })}</p>}<PlanView own={Boolean(own)} content={toContent(inTimeOrder(days), foods)} note={note.trim() || null} />{actions}</div>;

  const split = days.length > 1;
  return (
    <div>
      <button type="button" onClick={close} className={`${quiet} text-zinc-200`}>← {t("mealPlan.close")}</button>
      {hasApp ? null : <p className="mb-3 rounded-xl border border-amber-300/50 bg-amber-300/10 p-3 text-base text-amber-50">{t("mealPlan.noApp")}</p>}
      {own ? <label className="mb-3 block text-base font-semibold">{t("myFood.planTitle")}<input value={title} maxLength={120} onChange={(e) => { setTitle(e.target.value); setDirty(true); setMessage(null); }} className={`mt-1 font-normal ${input}`} /></label> : null}
      <div role="group" aria-label={t("mealPlan.dayType")} className="grid grid-cols-2 gap-2">
        {[false, true].map((value) => <button key={String(value)} type="button" aria-pressed={split === value} onClick={() => setSplit(value)} className={`min-h-14 rounded-xl px-2 text-base font-bold leading-tight ${split === value ? "bg-white text-black" : "border border-white/25 text-zinc-200"}`}>{t(value ? "mealPlan.twoDays" : "mealPlan.oneDay")}</button>)}
      </div>
      {split ? (
        <div role="tablist" className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.08] p-1">
          {days.map((d) => <button key={d.kind} type="button" role="tab" aria-selected={d.kind === day.kind} onClick={() => setKind(d.kind)} className={`min-h-12 rounded-xl text-base font-bold ${d.kind === day.kind ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{t(`mealPlan.kind.${d.kind}` as MessageKey)}</button>)}
        </div>
      ) : null}

      <div className="mt-4 flex items-center justify-between gap-3">
        <span className="text-base font-semibold">{t("mealPlan.mealsPerDay")}</span>
        <div className="flex items-center gap-3">
          <button type="button" aria-label={t("goal.less", { name: t("mealPlan.mealsPerDay") })} disabled={day.meals.length <= 1} onClick={() => setCount(day.meals.length - 1)} className="h-12 w-12 rounded-xl border border-white/25 text-2xl disabled:opacity-40">−</button>
          <b aria-live="polite" className="w-6 text-center text-2xl tabular-nums">{day.meals.length}</b>
          <button type="button" aria-label={t("goal.more", { name: t("mealPlan.mealsPerDay") })} disabled={day.meals.length >= 8} onClick={() => setCount(day.meals.length + 1)} className="h-12 w-12 rounded-xl border border-white/25 text-2xl disabled:opacity-40">+</button>
        </div>
      </div>

      <section className="mt-4 rounded-2xl border border-white/15 bg-[#121212] p-3">
        <p className="text-base"><b className="text-2xl tabular-nums">{Math.round(total.kcal).toLocaleString()}</b> kcal · {t("mealPlan.mealMacros", { p: Math.round(total.protein_g), c: Math.round(total.carbs_g), f: Math.round(total.fat_g) })}</p>
        {goalKcal && total.kcal ? <p className="mt-1 text-sm text-zinc-300">{t(Math.abs(total.kcal - goalKcal) <= 50 ? "mealPlan.goalMet" : total.kcal > goalKcal ? "mealPlan.goalOver" : "mealPlan.goalUnder", { goal: goalKcal.toLocaleString(), by: Math.abs(Math.round(total.kcal - goalKcal)).toLocaleString() })}</p> : null}
        {total.uncounted ? <p className="mt-1 text-sm text-amber-100">{t("mealPlan.uncounted", { count: total.uncounted })}</p> : null}
      </section>

      <ol className="mt-4 space-y-3">
        {day.meals.map((meal, index) => <MealCard key={meal.key} meal={meal} index={index} foods={foods} canRemove={day.meals.length > 1} onChange={(next) => setMeals(day.meals.map((row) => (row.key === meal.key ? next : row)))} onRemove={() => removeMeal(meal)} />)}
      </ol>
      {split ? <button type="button" onClick={() => { const other = days.find((d) => d.kind !== day.kind)!; if (window.confirm(t("mealPlan.copyDayAsk", { day: t(`mealPlan.kind.${other.kind}` as MessageKey) }))) { change(days.map((d) => (d.kind === other.kind ? { ...d, meals: copyMeals(day.meals) } : d))); setKind(other.kind); window.scrollTo({ top: 0 }); } }} className="mt-3 min-h-12 w-full rounded-xl border border-white/25 text-base font-bold">{t(day.kind === "training" ? "mealPlan.copyToRest" : "mealPlan.copyToTraining")}</button> : null}

      <label className="mt-5 block text-base font-semibold">{t("mealPlan.dayNote")}<textarea rows={4} maxLength={2000} value={note} onChange={(e) => { setNote(e.target.value); setDirty(true); setMessage(null); }} placeholder={own ? undefined : t("mealPlan.dayNoteHint")} className={`mt-1 py-2 font-normal ${input}`} /></label>
      {own ? null : <label className="mt-3 block text-base font-semibold">{t("mealPlan.startsOn")}<input type="date" min={today} max={addDays(today, 90)} value={startsOn} onChange={(e) => { setStartsOn(e.target.value || today); setDirty(true); }} className={`mt-1 font-normal ${input} [color-scheme:dark]`} /></label>}
      {actions}
    </div>
  );
}
