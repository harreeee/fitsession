"use client";

import ClientEmail from "@/components/ClientEmail";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PageSkeleton } from "@/components/ui/PageTitle";
import StaffLibraryTabs from "@/components/library/StaffLibraryTabs";
import TrainerNav from "@/components/TrainerNav";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { FOOD_CATEGORIES, foodName, loadFoodRequests, loadFoods, plain, type Food, type FoodRequest, type FoodStatus } from "@/lib/foods";
import { fetchClientNames } from "@/lib/staffNames";
import { supabase } from "@/lib/supabaseClient";
import { useCoachingAccess } from "@/lib/useCoachingAccess";

type PortionText = { vi: string; en: string; amount: string };
type Draft = Pick<Food, "name_vi" | "name_en" | "category" | "food_state" | "base_unit"> & {
  id: string | null;
  kcal: string;
  protein_g: string;
  carbs_g: string;
  fat_g: string;
  portions: PortionText[];
  guidance: Food["guidance"];
  noteVi: string;
  noteEn: string;
  /** The client request this food answers. */
  request: FoodRequest | null;
};

const TABS: FoodStatus[] = ["active", "review", "hidden"];
const GUIDANCE = [null, "prefer", "limit"] as const;
const LIMITS = { kcal: 950, protein_g: 100, carbs_g: 100, fat_g: 100 } as const;
const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
const PAGE = 40;

const blank = (): Draft => ({ id: null, name_vi: "", name_en: "", category: "meals", food_state: "cooked", base_unit: "g", kcal: "", protein_g: "", carbs_g: "", fat_g: "", portions: [{ vi: "", en: "", amount: "" }], guidance: null, noteVi: "", noteEn: "", request: null });
const toDraft = (food: Food): Draft => ({
  ...food,
  kcal: String(food.kcal),
  protein_g: String(food.protein_g),
  carbs_g: String(food.carbs_g),
  fat_g: String(food.fat_g),
  portions: food.portions.map((p) => ({ vi: p.vi, en: p.en, amount: String(p.amount) })),
  noteVi: food.guidance_note_vi || "",
  noteEn: food.guidance_note_en || "",
  request: null,
});
const number = (text: string) => (text.trim() === "" ? NaN : Number(text.trim().replace(",", ".")));

/** Food library: nutrition coaches and admins add, correct, approve and hide foods. */
export default function FoodsPage() {
  const { t, lang, date } = useI18n();
  const access = useCoachingAccess();
  const [foods, setFoods] = useState<Food[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<FoodStatus | "requests">("active");
  const [requests, setRequests] = useState<FoodRequest[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [onlyGuided, setOnlyGuided] = useState(false);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [{ data, error: loadError }, asked] = await Promise.all([loadFoods(), loadFoodRequests({ open: true })]);
    setLoaded(true);
    if (loadError) return setError(loadError.message);
    setError("");
    setFoods(data);
    setRequests(asked.data);
    setNames(await fetchClientNames(asked.data.map((request) => request.client_id)));
  }, []);

  useEffect(() => {
    if (!access.ready) return;
    void Promise.resolve().then(load);
  }, [access.ready, load]);

  const words = plain(query).split(/\s+/).filter(Boolean);
  const counts = useMemo(() => Object.fromEntries(TABS.map((s) => [s, foods.filter((f) => f.status === s).length])) as Record<FoodStatus, number>, [foods]);
  const list = foods.filter((f) => f.status === tab && (!onlyGuided || f.guidance) && words.every((w) => plain(`${f.name_vi} ${f.name_en}`).includes(w)));

  async function setStatus(food: Food, status: FoodStatus) {
    setBusy(true);
    const { data, error: saveError } = await supabase.from("foods").update({ status }).eq("id", food.id).eq("updated_at", food.updated_at).select("id");
    setBusy(false);
    if (saveError) return setMessage(saveError.message);
    setMessage(data?.length ? t(status === "active" ? "food.nowActive" : "food.nowHidden", { name: foodName(food, lang) }) : t("food.changedElsewhere"));
    void load();
  }

  async function save() {
    if (!draft) return;
    const name_vi = draft.name_vi.trim() || draft.name_en.trim();
    const name_en = draft.name_en.trim() || name_vi;
    if (!name_vi) return setMessage(t("food.nameRequired"));
    const values = { kcal: number(draft.kcal), protein_g: number(draft.protein_g), carbs_g: number(draft.carbs_g), fat_g: number(draft.fat_g) };
    for (const [key, max] of Object.entries(LIMITS)) {
      const value = values[key as keyof typeof values];
      if (!(value >= 0 && value <= max)) return setMessage(t("food.numbersRequired"));
    }
    if (values.protein_g + values.carbs_g + values.fat_g > 105) return setMessage(t("food.macrosTooHigh"));
    const portions = draft.portions
      .map((p) => ({ vi: p.vi.trim() || p.en.trim(), en: p.en.trim() || p.vi.trim(), amount: number(p.amount) }))
      .filter((p) => p.vi || !Number.isNaN(p.amount));
    if (portions.some((p) => !p.vi || !(p.amount > 0 && p.amount <= 5000))) return setMessage(t("food.portionInvalid"));
    const row = { name_vi, name_en, category: draft.category, food_state: draft.food_state, base_unit: draft.base_unit, ...values, portions, guidance: draft.guidance, guidance_note_vi: (draft.guidance && draft.noteVi.trim()) || null, guidance_note_en: (draft.guidance && draft.noteEn.trim()) || null };
    setBusy(true);
    const original = foods.find((f) => f.id === draft.id);
    const result = original
      ? await supabase.from("foods").update(row).eq("id", original.id).eq("updated_at", original.updated_at).select("id")
      : await supabase.from("foods").insert(row).select("id");
    setBusy(false);
    if (result.error) return setMessage(result.error.code === "23505" ? t("food.duplicate") : result.error.message);
    if (!result.data?.length) {
      setMessage(t("food.changedElsewhere"));
      return void load();
    }
    if (draft.request) {
      // The same food asked for by several clients is answered once.
      const wanted = plain(draft.request.name);
      const same = requests.filter((request) => plain(request.name) === wanted).map((request) => request.id);
      await supabase.from("food_requests").update({ status: "added", food_id: result.data[0].id }).in("id", same).eq("status", "open");
    }
    setDraft(null);
    setMessage(t("food.saved", { name: lang === "en" ? name_en : name_vi }));
    void load();
  }

  async function decline(request: FoodRequest) {
    const reply = (replies[request.id] || "").trim();
    if (!reply) return setMessage(t("food.replyRequired"));
    setBusy(true);
    const { error: answerError } = await supabase.from("food_requests").update({ status: "declined", reply }).eq("id", request.id).eq("status", "open");
    setBusy(false);
    setMessage(answerError ? answerError.message : t("food.answered", { name: request.name }));
    void load();
  }

  if (!access.ready) return <PageSkeleton />;
  const canEdit = access.role === "admin" || access.role === "nutrition_coach";
  const adminSide = access.role === "admin" || access.role === "manager";

  return (
    <main className="min-h-screen bg-black p-3 pb-28 text-white md:p-5">
      <div className="mx-auto max-w-3xl">
        {adminSide ? <Link href="/admin" className="mb-4 inline-block text-sm font-semibold text-yellow-300">← Admin</Link> : <TrainerNav active="Library" />}
        <StaffLibraryTabs active="foods" />
        <h1 className="text-3xl font-black">{t("food.title")}</h1>
        <p className="mt-1 text-sm text-zinc-400">{t(canEdit ? "food.hint" : "food.readOnlyHint")}</p>
        {canEdit && !draft ? (
          <button type="button" onClick={() => { setMessage(""); setDraft(blank()); }} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 font-black text-black">{t("food.add")}</button>
        ) : null}

        {draft ? (
          <section aria-label={t(draft.id ? "food.edit" : "food.add")} className="mt-4 rounded-3xl border border-yellow-400/40 bg-white/[0.05] p-4">
            <h2 className="text-xl font-black">{t(draft.id ? "food.edit" : "food.add")}</h2>
            {draft.request ? <p className="mt-1 text-sm text-yellow-200">{t("food.requestedBy", { name: names.get(draft.request.client_id) || "—" })}<ClientEmail id={draft.request.client_id} /></p> : null}
            <div className="mt-3 grid gap-3 md:grid-cols-2">
              <label className="text-xs text-zinc-400">{t("food.nameVi")}<input maxLength={120} value={draft.name_vi} onChange={(e) => setDraft({ ...draft, name_vi: e.target.value })} className={`mt-1 ${input}`} /></label>
              <label className="text-xs text-zinc-400">{t("food.nameEn")}<input maxLength={120} value={draft.name_en} onChange={(e) => setDraft({ ...draft, name_en: e.target.value })} className={`mt-1 ${input}`} /></label>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
              <label className="text-xs text-zinc-400">{t("food.category")}
                <select value={draft.category} onChange={(e) => setDraft({ ...draft, category: e.target.value as Food["category"] })} className={`mt-1 ${input}`}>
                  {FOOD_CATEGORIES.map((c) => <option key={c} value={c}>{t(`food.cat.${c}` as MessageKey)}</option>)}
                </select>
              </label>
              <label className="text-xs text-zinc-400">{t("meal.state")}
                <select value={draft.food_state ?? ""} onChange={(e) => setDraft({ ...draft, food_state: (e.target.value || null) as Food["food_state"] })} className={`mt-1 ${input}`}>
                  <option value="">—</option>
                  <option value="cooked">{t("meal.cooked")}</option>
                  <option value="raw">{t("meal.raw")}</option>
                </select>
              </label>
              <label className="text-xs text-zinc-400">{t("food.measuredIn")}
                <select value={draft.base_unit} onChange={(e) => setDraft({ ...draft, base_unit: e.target.value as "g" | "ml" })} className={`mt-1 ${input}`}>
                  <option value="g">g</option>
                  <option value="ml">ml</option>
                </select>
              </label>
            </div>
            <p className="mt-4 text-sm font-bold">{t("food.per100", { unit: draft.base_unit })}</p>
            <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
              {(["kcal", "protein_g", "carbs_g", "fat_g"] as const).map((key) => (
                <label key={key} className="text-xs text-zinc-400">{t(`meal.${key}` as MessageKey)}
                  <input inputMode="decimal" value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} className={`mt-1 ${input}`} />
                </label>
              ))}
            </div>
            <p className="mt-4 text-sm font-bold">{t("food.portions")}</p>
            <p className="text-xs text-zinc-500">{t("food.portionsHint", { unit: draft.base_unit })}</p>
            {draft.portions.map((portion, i) => {
              const patch = (value: Partial<PortionText>) => setDraft({ ...draft, portions: draft.portions.map((p, j) => (j === i ? { ...p, ...value } : p)) });
              return (
                <div key={i} className="mt-2 grid grid-cols-[1fr_1fr_5.5rem] gap-2">
                  <input aria-label={`${t("food.portionVi")} ${i + 1}`} placeholder="1 tô" maxLength={40} value={portion.vi} onChange={(e) => patch({ vi: e.target.value })} className={input} />
                  <input aria-label={`${t("food.portionEn")} ${i + 1}`} placeholder="1 bowl" maxLength={40} value={portion.en} onChange={(e) => patch({ en: e.target.value })} className={input} />
                  <input aria-label={`${t("food.portionAmount", { unit: draft.base_unit })} ${i + 1}`} placeholder={draft.base_unit} inputMode="decimal" value={portion.amount} onChange={(e) => patch({ amount: e.target.value })} className={input} />
                </div>
              );
            })}
            {draft.portions.length < 6 ? <button type="button" onClick={() => setDraft({ ...draft, portions: [...draft.portions, { vi: "", en: "", amount: "" }] })} className="mt-2 min-h-11 text-sm font-bold text-yellow-300">+ {t("food.addPortion")}</button> : null}
            <fieldset className="mt-4">
              <legend className="text-sm font-bold">{t("food.guidance")}</legend>
              <div className="mt-2 grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.05] p-1">
                {GUIDANCE.map((g) => (
                  <button key={g || "none"} type="button" aria-pressed={draft.guidance === g} onClick={() => setDraft({ ...draft, guidance: g })} className={`min-h-11 rounded-xl px-1 text-sm font-bold ${draft.guidance === g ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>{t(g ? (`food.${g}` as MessageKey) : "food.neutral")}</button>
                ))}
              </div>
              {draft.guidance ? (
                <div className="mt-2 grid gap-2 md:grid-cols-2">
                  <input aria-label={t("food.noteVi")} placeholder={t("food.noteVi")} maxLength={200} value={draft.noteVi} onChange={(e) => setDraft({ ...draft, noteVi: e.target.value })} className={input} />
                  <input aria-label={t("food.noteEn")} placeholder={t("food.noteEn")} maxLength={200} value={draft.noteEn} onChange={(e) => setDraft({ ...draft, noteEn: e.target.value })} className={input} />
                </div>
              ) : null}
            </fieldset>
            {message ? <p role="status" className="mt-3 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
            <div className="mt-4 grid grid-cols-2 gap-2">
              <button type="button" onClick={() => { setDraft(null); setMessage(""); }} className="min-h-12 rounded-2xl border border-white/15 text-sm font-bold text-zinc-200">{t("common.cancel")}</button>
              <button type="button" disabled={busy} onClick={save} className="min-h-12 rounded-2xl bg-yellow-400 text-sm font-black text-black disabled:opacity-50">{t("common.save")}</button>
            </div>
          </section>
        ) : null}

        {!draft ? (
          <>
            <input type="search" aria-label={t("food.search")} placeholder={t("food.search")} value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} className={`mt-4 ${input}`} />
            <div role="tablist" className="mt-3 grid grid-cols-2 gap-1 rounded-2xl bg-white/[0.05] p-1 md:grid-cols-4">
              {TABS.map((s) => (
                <button key={s} type="button" role="tab" aria-selected={tab === s} onClick={() => { setTab(s); setShown(PAGE); }} className={`min-h-11 rounded-xl px-1 text-sm font-bold ${tab === s ? "bg-yellow-400 text-black" : "text-zinc-300"}`}>
                  {t(`food.status.${s}` as MessageKey)} ({counts[s]})
                </button>
              ))}
              <button type="button" role="tab" aria-selected={tab === "requests"} onClick={() => setTab("requests")} className={`min-h-11 rounded-xl px-1 text-sm font-bold ${tab === "requests" ? "bg-yellow-400 text-black" : requests.length ? "text-yellow-300" : "text-zinc-300"}`}>
                {t("food.requests")} ({requests.length})
              </button>
            </div>
            {tab === "review" && counts.review ? <p className="mt-3 text-sm text-amber-200">{t("food.reviewHint")}</p> : null}
            {error ? <p className="mt-4 rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p> : null}
            {message ? <p role="status" className="mt-4 rounded-2xl border border-yellow-400/30 bg-yellow-400/10 p-3 text-sm text-yellow-100">{message}</p> : null}
            {tab === "active" ? (
              <label className="mt-3 flex min-h-11 items-center gap-3 text-sm text-zinc-200"><input type="checkbox" checked={onlyGuided} onChange={(e) => setOnlyGuided(e.target.checked)} className="h-5 w-5 accent-yellow-400" />{t("food.onlyGuided")}</label>
            ) : null}
            {tab === "requests" ? (
              requests.length ? (
                <ul className="mt-4 space-y-2">
                  {requests.map((request) => (
                    <li key={request.id} className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                      <p className="font-bold">{request.name}</p>
                      <p className="text-xs text-zinc-400">{names.get(request.client_id) || "—"} · {date(request.created_at)}</p>
                      <ClientEmail id={request.client_id} />
                      {canEdit ? (
                        <>
                          <button type="button" onClick={() => { setMessage(""); setDraft({ ...blank(), name_vi: request.name, name_en: "", request }); window.scrollTo({ top: 0 }); }} className="mt-2 min-h-11 w-full rounded-xl bg-yellow-400 px-4 text-sm font-black text-black">{t("food.addRequested")}</button>
                          <div className="mt-2 flex gap-2">
                            <input aria-label={`${t("food.reply")} ${request.name}`} placeholder={t("food.reply")} maxLength={300} value={replies[request.id] || ""} onChange={(e) => setReplies({ ...replies, [request.id]: e.target.value })} className={input} />
                            <button type="button" disabled={busy} onClick={() => decline(request)} className="min-h-12 shrink-0 rounded-xl border border-white/15 px-4 text-sm font-bold text-zinc-200 disabled:opacity-50">{t("food.sendReply")}</button>
                          </div>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-6 text-sm text-zinc-400">{t("food.noRequests")}</p>
            ) : null}
            {loaded && !error && tab !== "requests" && !list.length ? <p className="mt-6 text-sm text-zinc-400">{t("food.none")}</p> : null}
            <ul className="mt-4 space-y-2">
              {list.slice(0, shown).map((food) => {
                const portion = food.portions[0];
                return (
                  <li key={food.id} className="rounded-2xl border border-white/10 bg-white/[0.04] p-3">
                    <p className="font-bold">{foodName(food, lang)}{food.guidance ? <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${food.guidance === "prefer" ? "bg-yellow-400 text-black" : "bg-white/15 text-zinc-200"}`}>{t(`food.${food.guidance}` as MessageKey)}</span> : null}</p>
                    <p className="text-xs text-zinc-500">{foodName(food, lang === "en" ? "vi" : "en")} · {t(`food.cat.${food.category}` as MessageKey)} · {t(`food.source.${food.source}` as MessageKey)}</p>
                    <p className="mt-1 text-sm text-zinc-300">100 {food.base_unit}: {Number(food.kcal)} kcal · P {Number(food.protein_g)} · C {Number(food.carbs_g)} · F {Number(food.fat_g)}</p>
                    {portion ? <p className="text-sm text-yellow-200">{lang === "en" ? portion.en : portion.vi} ({portion.amount} {food.base_unit}): {Math.round((food.kcal * portion.amount) / 100)} kcal · P {Math.round((food.protein_g * portion.amount) / 100)} · C {Math.round((food.carbs_g * portion.amount) / 100)} · F {Math.round((food.fat_g * portion.amount) / 100)}</p> : null}
                    {canEdit ? (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {food.status !== "active" ? <button type="button" disabled={busy} onClick={() => setStatus(food, "active")} className="min-h-11 rounded-xl bg-yellow-400 px-4 text-sm font-black text-black disabled:opacity-50">{t(food.status === "review" ? "food.approve" : "food.restore")}</button> : null}
                        <button type="button" onClick={() => { setMessage(""); setDraft(toDraft(food)); window.scrollTo({ top: 0 }); }} className="min-h-11 rounded-xl border border-white/15 px-4 text-sm font-bold text-zinc-200">{t("food.editShort")}</button>
                        {food.status !== "hidden" ? <button type="button" disabled={busy} onClick={() => setStatus(food, "hidden")} className="min-h-11 rounded-xl px-3 text-sm font-bold text-zinc-400 disabled:opacity-50">{t("food.hide")}</button> : null}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {list.length > shown ? <button type="button" onClick={() => setShown((n) => n + PAGE)} className="mt-3 min-h-12 w-full rounded-2xl border border-white/15 text-sm font-bold">{t("food.showMore", { count: list.length - shown })}</button> : null}
          </>
        ) : null}
      </div>
    </main>
  );
}
