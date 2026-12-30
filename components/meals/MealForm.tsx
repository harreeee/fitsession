"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { supabase } from "@/lib/supabaseClient";
import { PhotoError, preparePhoto } from "@/lib/photoUpload";
import FoodSearch from "@/components/meals/FoodSearch";
import { loadFoods, NUTRIENT_KEYS, nutrientsFor, recentPicks, type Food, type FoodPick } from "@/lib/foods";
import type { MealStore } from "@/lib/mealStore";
import { emptyItem, isMealChanged, MEAL_TYPES, UNITS, uploadMealPhoto, type FoodUnit, type MealDraft, type MealItem, type MealType } from "@/lib/meals";

const input = "min-h-11 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

const num = (value: string, max: number) => {
  const cleaned = value.replace(",", ".").trim();
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 && n <= max ? n : NaN;
};

/**
 * Log or edit one meal: with food details or as a photo only. Picking a food from the
 * library fills the nutrients and keeps them in step with the amount until the client types
 * their own number. Blank nutrients are saved as unknown, not zero.
 */
export default function MealForm({
  store,
  initial,
  photoUrl,
  copiedFrom,
  onSaved,
  onReload,
  onCancel,
}: {
  store: MealStore;
  initial: MealDraft;
  photoUrl?: string | null;
  copiedFrom?: string | null;
  onSaved: (eatenAt: string) => void;
  onReload: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [draft, setDraft] = useState<MealDraft>({ ...initial, items: initial.items.length ? initial.items : [emptyItem()] });
  const [text, setText] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    initial.items.forEach((item, i) => {
      for (const key of ["amount", "kcal", "protein_g", "carbs_g", "fat_g"] as const) map[`${i}.${key}`] = item[key] === null ? "" : String(item[key]);
    });
    return map;
  });
  // The picked library food per row; null once the client takes over the numbers.
  const [picks, setPicks] = useState<(FoodPick | null)[]>(() => (initial.planned ? initial.items.map((item) => recentPicks([item])[0] ?? null) : []));
  const [foods, setFoods] = useState<Food[]>([]);
  const [recentItems, setRecentItems] = useState<MealItem[]>([]);
  const recent = useMemo(() => recentPicks(recentItems), [recentItems]);

  useEffect(() => {
    let alive = true;
    // Without the library the form still works with typed numbers.
    void loadFoods("active").then(({ data }) => { if (alive) setFoods(data); });
    void store.recent().then((items) => { if (alive) setRecentItems(items); });
    return () => {
      alive = false;
    };
  }, [store]);

  const [preview, setPreview] = useState<string | null>(photoUrl || null);
  const [photo, setPhoto] = useState<Blob | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [changed, setChanged] = useState(false);
  // One id per form: a retry after a lost connection updates the same meal.
  const requestId = useRef("");
  const uploaded = useRef<{ blob: Blob; path: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const editing = Boolean(draft.id);

  function patchItem(index: number, patch: Partial<MealItem>) {
    setDraft((d) => ({ ...d, items: d.items.map((item, i) => (i === index ? { ...item, ...patch } : item)) }));
  }

  function setNumber(index: number, key: "amount" | "kcal" | "protein_g" | "carbs_g" | "fat_g", value: string) {
    const pick = picks[index];
    if (pick && key !== "amount") setPick(index, null);
    const filled = pick && key === "amount" ? nutrientsFor(pick, num(value, 10000) ?? NaN, draft.items[index].unit ?? "g") : null;
    setText((m) => ({ ...m, [`${index}.${key}`]: value, ...(filled ? nutrientText(index, filled) : {}) }));
  }

  const nutrientText = (index: number, values: Record<(typeof NUTRIENT_KEYS)[number], number | null>) =>
    Object.fromEntries(NUTRIENT_KEYS.map((key) => [`${index}.${key}`, values[key] === null ? "" : String(values[key])]));

  function setPick(index: number, pick: FoodPick | null) {
    setPicks((list) => {
      const next = [...list];
      next[index] = pick;
      return next;
    });
  }

  function chooseFood(index: number, pick: FoodPick) {
    setPick(index, pick);
    patchItem(index, { name: pick.name, unit: pick.unit, food_state: pick.food_state });
    const filled = nutrientsFor(pick, pick.amount, pick.unit);
    setText((m) => ({ ...m, [`${index}.amount`]: String(pick.amount), ...(filled ? nutrientText(index, filled) : {}) }));
  }

  function typeName(index: number, name: string) {
    patchItem(index, { name });
    if (!picks[index]) return;
    // The filled numbers belong to the food picked before, not to the name typed now.
    setPick(index, null);
    setText((m) => ({ ...m, ...nutrientText(index, { kcal: null, protein_g: null, carbs_g: null, fat_g: null }) }));
  }

  function changeUnit(index: number, unit: FoodUnit) {
    patchItem(index, { unit });
    const pick = picks[index];
    if (!pick) return;
    const amount = num(text[`${index}.amount`] ?? "", 10000);
    const filled = nutrientsFor(pick, amount ?? NaN, unit);
    if (filled) setText((m) => ({ ...m, ...nutrientText(index, filled) }));
    else setPick(index, null);
  }

  async function choosePhoto(f: File | null) {
    if (!f) return;
    setMessage("");
    setPreparing(true);
    try {
      const prepared = await preparePhoto(f);
      setPhoto(prepared.blob);
      setPreview(prepared.previewUrl);
    } catch (error) {
      setMessage(t(error instanceof PhotoError && error.reason === "type" ? "meal.photoType" : "meal.photoUnreadable"));
    } finally {
      setPreparing(false);
    }
  }

  function removeItem(index: number) {
    setDraft((d) => ({ ...d, items: d.items.filter((_, i) => i !== index) }));
    setPicks((list) => Array.from({ length: Math.max(list.length, index + 1) }, (_, i) => list[i] ?? null).filter((_, i) => i !== index));
    setText((m) => {
      const next: Record<string, string> = {};
      for (const [key, value] of Object.entries(m)) {
        const [i, field] = key.split(".");
        const n = Number(i);
        if (n < index) next[key] = value;
        else if (n > index) next[`${n - 1}.${field}`] = value;
      }
      return next;
    });
  }

  async function save() {
    setMessage("");
    const items: MealItem[] = [];
    if (draft.mode === "detailed") {
      for (const [index, item] of draft.items.entries()) {
        if (!item.name.trim()) continue;
        const parsed = {
          amount: num(text[`${index}.amount`] ?? "", 10000),
          kcal: num(text[`${index}.kcal`] ?? "", 10000),
          protein_g: num(text[`${index}.protein_g`] ?? "", 1000),
          carbs_g: num(text[`${index}.carbs_g`] ?? "", 1000),
          fat_g: num(text[`${index}.fat_g`] ?? "", 1000),
        };
        if (Object.values(parsed).some((v) => Number.isNaN(v))) return setMessage(t("meal.invalidNumber", { name: item.name.trim() }));
        items.push({ ...item, ...parsed });
      }
      if (!items.length) return setMessage(t("meal.needFood"));
    } else if (!photo && !draft.photoPath) {
      return setMessage(t("meal.needPhoto"));
    }

    setBusy(true);
    let photoPath = draft.photoPath;
    try {
      if (photo) {
        if (uploaded.current?.blob !== photo) uploaded.current = { blob: photo, path: await uploadMealPhoto(store.owner, photo, store.bucket) };
        photoPath = uploaded.current.path;
      }
    } catch {
      setBusy(false);
      // Food entries stay in the form; the client may retry or save without a photo.
      return setMessage(draft.mode === "photo_only" ? t("meal.uploadFailedPhotoOnly") : t("meal.uploadFailed"));
    }
    try {
      requestId.current ||= crypto.randomUUID();
      await store.save({ ...draft, photoPath, items }, requestId.current, copiedFrom ?? null);
    } catch (error) {
      setBusy(false);
      if (isMealChanged(error as Error)) {
        setChanged(true);
        return setMessage(t("meal.changedElsewhere"));
      }
      const reason = (error as Error).message;
      return setMessage(reason === "invalid-time" ? t("meal.invalidTime") : reason === "future-time" ? t("meal.futureTime") : `${t("meal.notSaved")} ${reason}`);
    }
    // The old photo is no longer referenced once the meal points at a new one (or none).
    if (initial.photoPath && initial.photoPath !== photoPath) await supabase.storage.from(store.bucket).remove([initial.photoPath]);
    setBusy(false);
    onSaved(draft.eatenAt);
  }

  return (
    <section className="rounded-3xl border border-yellow-400/30 bg-zinc-950 p-4" aria-labelledby="meal-form-title">
      <h2 id="meal-form-title" className="text-lg font-black text-white">{editing ? t("meal.edit") : initial.planned ? t("myFood.fromPlan") : copiedFrom ? t("meal.copyTitle") : t("meal.log")}</h2>

      {initial.planned ? <p className="mt-1 text-sm leading-5 text-zinc-200">{t("myFood.confirm")}</p> : null}
      <div role="group" aria-label={t("meal.mode")} className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.05] p-1">
        {(["detailed", "photo_only"] as const).map((mode) => (
          <button key={mode} type="button" aria-pressed={draft.mode === mode} onClick={() => setDraft({ ...draft, mode })} className={`min-h-11 rounded-xl text-sm font-bold ${draft.mode === mode ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
            {t(mode === "detailed" ? "meal.modeDetailed" : "meal.modePhoto")}
          </button>
        ))}
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-xs text-zinc-400">
          {t("meal.when")}
          <input type="datetime-local" value={draft.eatenAt} onChange={(e) => setDraft({ ...draft, eatenAt: e.target.value })} className={`${input} mt-1 [color-scheme:dark]`} />
        </label>
        <label className="text-xs text-zinc-400">
          {t("meal.type")}
          <select value={draft.mealType} onChange={(e) => setDraft({ ...draft, mealType: e.target.value as MealType })} className={`${input} mt-1`}>
            {MEAL_TYPES.map((type) => (
              <option key={type} value={type}>{t(`meal.type.${type}` as MessageKey)}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="mt-3">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt={t("meal.photoAlt")} className="max-h-60 w-full rounded-2xl object-cover" />
        ) : null}
        <div className="mt-2 grid grid-cols-2 gap-2">
          <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-2xl bg-yellow-400 text-sm font-black text-black">
            {t("meal.takePhoto")}
            <input type="file" accept="image/*,.heic,.heif" capture="environment" className="sr-only" onChange={(e) => void choosePhoto(e.target.files?.[0] ?? null)} />
          </label>
          <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-2xl border border-white/15 text-sm font-bold text-white">
            {t("meal.choosePhoto")}
            <input type="file" accept="image/*,.heic,.heif" className="sr-only" onChange={(e) => void choosePhoto(e.target.files?.[0] ?? null)} />
          </label>
        </div>
        {preparing ? <p role="status" className="mt-2 text-xs text-yellow-200">{t("meal.photoPreparing")}</p> : null}
        {(preview || draft.photoPath) && draft.mode === "detailed" ? (
          <button type="button" onClick={() => { setPhoto(null); setPreview(null); setDraft({ ...draft, photoPath: null }); }} className="mt-2 min-h-11 text-xs font-bold text-rose-300">
            {t("meal.removePhoto")}
          </button>
        ) : null}
      </div>

      {draft.mode === "detailed" ? (
        <ol className="mt-4 space-y-3">
          {draft.items.map((item, index) => (
            <li key={index} className="rounded-2xl border border-white/[0.08] bg-black/40 p-3">
              <FoodSearch
                value={item.name}
                foods={foods}
                recent={recent}
                className={input}
                onType={(name) => typeName(index, name)}
                onPick={(pick) => chooseFood(index, pick)}
                onRequest={store.ask ? async (name) => {
                  const result = await store.ask!(name);
                  return t(result === "sent" ? "food.askSent" : result === "limit" ? "food.askLimit" : "food.askFailed");
                } : undefined}
              />
              {picks[index]?.portions.length ? (
                <div role="group" aria-label={t("food.portions")} className="mt-2 flex flex-wrap gap-2">
                  {picks[index]!.portions.map((portion) => {
                    const on = item.unit === picks[index]!.unit && Number(text[`${index}.amount`]) === portion.amount;
                    return (
                      <button key={portion.label} type="button" aria-pressed={on} onClick={() => chooseFood(index, { ...picks[index]!, amount: portion.amount })} className={`min-h-11 rounded-full px-3 text-xs font-bold ${on ? "bg-yellow-400 text-black" : "border border-white/15 text-zinc-200"}`}>
                        {portion.label}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              <div className="mt-2 grid grid-cols-3 gap-2">
                <label className="text-[11px] text-zinc-400">{t("meal.amount")}<input inputMode="decimal" value={text[`${index}.amount`] ?? ""} onChange={(e) => setNumber(index, "amount", e.target.value)} className={input} /></label>
                <label className="text-[11px] text-zinc-400">{t("meal.unit")}
                  <select value={item.unit ?? "g"} onChange={(e) => changeUnit(index, e.target.value as FoodUnit)} className={input}>
                    {UNITS.map((unit) => <option key={unit} value={unit}>{t(`meal.unit.${unit}` as MessageKey)}</option>)}
                  </select>
                </label>
                <label className="text-[11px] text-zinc-400">{t("meal.state")}
                  <select value={item.food_state ?? ""} onChange={(e) => patchItem(index, { food_state: (e.target.value || null) as MealItem["food_state"] })} className={input}>
                    <option value="">—</option>
                    <option value="raw">{t("meal.raw")}</option>
                    <option value="cooked">{t("meal.cooked")}</option>
                  </select>
                </label>
              </div>
              <div className="mt-2 grid grid-cols-4 gap-2">
                {(["kcal", "protein_g", "carbs_g", "fat_g"] as const).map((key) => (
                  <label key={key} className="text-[11px] text-zinc-400">{t(`meal.${key}` as MessageKey)}
                    <input inputMode="decimal" placeholder="?" value={text[`${index}.${key}`] ?? ""} onChange={(e) => setNumber(index, key, e.target.value)} className={input} />
                  </label>
                ))}
              </div>
              {picks[index] ? <p className="mt-2 text-[11px] text-zinc-500">{t(picks[index]!.estimate ? "food.autoEstimate" : "food.auto")}</p> : null}
              {draft.items.length > 1 ? (
                <button type="button" onClick={() => removeItem(index)} className="mt-2 min-h-11 text-xs font-bold text-rose-300">{t("meal.removeFood")}</button>
              ) : null}
            </li>
          ))}
          <li>
            <button type="button" onClick={() => setDraft({ ...draft, items: [...draft.items, emptyItem()] })} className="min-h-11 w-full rounded-xl border border-dashed border-yellow-400/40 text-sm font-bold text-yellow-300">
              {t("meal.addFood")}
            </button>
          </li>
        </ol>
      ) : (
        <p className="mt-3 rounded-2xl bg-yellow-400/[0.06] p-3 text-xs text-yellow-100">{t(store.personal ? "myFood.photoHint" : "meal.photoOnlyHint")}</p>
      )}

      <label className="mt-3 block text-xs text-zinc-400">
        {t(store.personal ? "myFood.notes" : "meal.notes")}
        <textarea value={draft.notes} maxLength={1000} rows={2} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} className="mt-1 w-full rounded-xl border border-white/10 bg-black px-3 py-2 text-base text-white outline-none focus:border-yellow-400" />
      </label>
      {draft.mode === "detailed" ? <p className="mt-2 text-[11px] text-zinc-500">{t("meal.unknownHint")}</p> : null}
      {editing && !store.personal ? <p className="mt-1 text-[11px] text-zinc-500">{t("meal.editReopens")}</p> : null}

      {message ? <p role="alert" className="mt-3 rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-100">{message}</p> : null}
      {changed ? <button type="button" onClick={onReload} className="mt-2 min-h-11 w-full rounded-2xl border border-yellow-400/40 text-sm font-bold text-yellow-300">{t("meal.loadLatest")}</button> : null}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button type="button" onClick={onCancel} className="min-h-12 rounded-2xl border border-white/15 text-sm font-bold text-white">{t("meal.cancel")}</button>
        <button type="button" disabled={busy || preparing || changed} onClick={save} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{busy ? t("meal.saving") : t("meal.save")}</button>
      </div>
    </section>
  );
}
