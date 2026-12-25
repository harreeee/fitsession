"use client";

import { useEffect, useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { FOOD_CATEGORIES, foodName, loadFoodRequests, loadFoods, searchFoods, type Food, type FoodRequest } from "@/lib/foods";

function FoodRow({ food }: { food: Food }) {
  const { t, lang } = useI18n();
  const portion = food.portions[0] ?? { vi: `100 ${food.base_unit}`, en: `100 ${food.base_unit}`, amount: 100 };
  const label = lang === "en" ? portion.en : portion.vi;
  const size = `${portion.amount} ${food.base_unit}`;
  const of = (value: number) => Math.round((value * portion.amount) / 100);
  const note = lang === "en" ? food.guidance_note_en || food.guidance_note_vi : food.guidance_note_vi || food.guidance_note_en;
  return (
    <li className="flex items-start justify-between gap-3 border-t border-white/[0.07] py-3 first:border-t-0">
      <span className="min-w-0">
        <span className="block font-bold text-white">{foodName(food, lang)}</span>
        <span className="block text-xs text-zinc-500">{label === size ? size : `${label} (${size})`}{food.source === "estimate" ? ` · ${t("food.estimate")}` : ""}</span>
        {note ? <span className="mt-1 block text-sm text-zinc-300">{note}</span> : null}
      </span>
      <span className="shrink-0 text-right text-sm font-bold text-zinc-200">
        {of(food.kcal)} kcal
        <span className="block text-xs font-normal text-zinc-400">{t("food.proteinShort", { grams: of(food.protein_g) })}</span>
      </span>
    </li>
  );
}

/** For clients: what to eat more or less often, and the numbers of every food. */
export default function FoodGuide({ clientId }: { clientId: string }) {
  const { t } = useI18n();
  const [foods, setFoods] = useState<Food[] | null>(null);
  const [requests, setRequests] = useState<FoodRequest[]>([]);
  const [query, setQuery] = useState("");

  useEffect(() => {
    let alive = true;
    void Promise.all([loadFoods("active"), loadFoodRequests({ clientId })]).then(([list, asked]) => {
      if (!alive) return;
      setFoods(list.data);
      setRequests(asked.data.slice(0, 5));
    });
    return () => {
      alive = false;
    };
  }, [clientId]);

  if (!foods) return <div className="h-64 animate-pulse rounded-3xl bg-white/[0.05]" aria-hidden="true" />;
  const prefer = foods.filter((food) => food.guidance === "prefer");
  const limit = foods.filter((food) => food.guidance === "limit");
  const found = searchFoods(foods, query, 30);

  return (
    <div className="space-y-5">
      <input type="search" aria-label={t("food.search")} placeholder={t("food.searchPlaceholder")} value={query} onChange={(e) => setQuery(e.target.value)} className="min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
      {query.trim() ? (
        found.length ? <ul className="rounded-3xl border border-white/10 px-4">{found.map((food) => <FoodRow key={food.id} food={food} />)}</ul> : <p className="text-sm text-zinc-400">{t("food.notFoundHint")}</p>
      ) : (
        <>
          {requests.length ? (
            <section>
              <h2 className="text-lg font-black">{t("food.yourRequests")}</h2>
              <ul className="mt-2 space-y-1 text-sm">
                {requests.map((request) => (
                  <li key={request.id} className="text-zinc-300"><b className="text-white">{request.name}</b> · {t(`food.request.${request.status}` as MessageKey)}{request.reply ? ` · ${request.reply}` : ""}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {prefer.length ? (
            <section>
              <h2 className="text-2xl font-black text-yellow-300">{t("food.prefer")}</h2>
              <p className="mt-1 text-sm text-zinc-400">{t("food.guidanceHint")}</p>
              {FOOD_CATEGORIES.map((category) => {
                const list = prefer.filter((food) => food.category === category);
                return list.length ? (
                  <div key={category} className="mt-3 rounded-3xl border border-white/10 px-4 pt-3">
                    <h3 className="text-sm font-bold text-zinc-400">{t(`food.cat.${category}` as MessageKey)}</h3>
                    <ul>{list.map((food) => <FoodRow key={food.id} food={food} />)}</ul>
                  </div>
                ) : null;
              })}
            </section>
          ) : null}
          {limit.length ? (
            <section>
              <h2 className="text-2xl font-black">{t("food.limit")}</h2>
              <ul className="mt-3 rounded-3xl border border-white/10 px-4">{limit.map((food) => <FoodRow key={food.id} food={food} />)}</ul>
            </section>
          ) : null}
          {!prefer.length && !limit.length ? <p className="text-sm text-zinc-400">{t("food.guidanceEmpty")}</p> : null}
        </>
      )}
    </div>
  );
}
