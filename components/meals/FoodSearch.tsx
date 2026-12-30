"use client";

import { useId, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { pickFromFood, searchFoods, type Food, type FoodPick } from "@/lib/foods";

/**
 * Food name field with suggestions: the client's recent foods while it is empty, then
 * matches from the library. Typing a name that is not listed still works.
 */
export default function FoodSearch({ value, foods, recent, className, onType, onPick, onRequest }: {
  value: string;
  foods: Food[];
  recent: FoodPick[];
  className: string;
  onType: (value: string) => void;
  onPick: (pick: FoodPick) => void;
  /** Asks the coach to add the typed food; resolves to the text to show. */
  onRequest?: (name: string) => Promise<string>;
}) {
  const { t, lang } = useI18n();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [asked, setAsked] = useState<{ name: string; text: string } | null>(null);
  const options = value.trim() ? searchFoods(foods, value).map((food) => pickFromFood(food, lang)) : recent;
  const shown = open && options.length > 0;
  const typed = value.trim();
  // Offered when nothing in the library starts to match what was typed.
  const canAsk = Boolean(onRequest) && foods.length > 0 && typed.length >= 3 && options.length === 0;

  function choose(pick: FoodPick) {
    setOpen(false);
    setActive(-1);
    onPick(pick);
  }

  return (
    <div className="relative scroll-mt-28">
      <input
        role="combobox"
        aria-label={t("meal.food")}
        aria-expanded={shown}
        aria-controls={`${id}-list`}
        aria-activedescendant={shown && active >= 0 ? `${id}-${active}` : undefined}
        aria-autocomplete="list"
        autoComplete="off"
        placeholder={t(foods.length ? "food.searchPlaceholder" : "meal.foodPlaceholder")}
        value={value}
        onFocus={(e) => {
          setOpen(true);
          // Leave room below for the list, above the keyboard and the bottom navigation.
          e.currentTarget.parentElement?.scrollIntoView({ block: "start", behavior: "smooth" });
        }}
        // Closing at once would move the button that is being pressed below the list, and the press would miss it.
        onBlur={() => window.setTimeout(() => setOpen(false), 200)}
        onChange={(e) => { setOpen(true); setActive(-1); onType(e.target.value.slice(0, 120)); }}
        onKeyDown={(e) => {
          if (e.key === "Escape") return setOpen(false);
          if (!shown) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => (i + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length);
          } else if (e.key === "Enter" && active >= 0) {
            e.preventDefault();
            choose(options[active]);
          }
        }}
        className={className}
      />
      {shown ? (
        <div className="mt-1 overflow-hidden rounded-2xl border border-yellow-400/30 bg-zinc-950">
          {!value.trim() ? <p className="px-3 pt-2 text-[11px] font-bold uppercase tracking-widest text-zinc-500">{t("food.recent")}</p> : null}
          <ul id={`${id}-list`} role="listbox" aria-label={t("food.suggestions")} className="max-h-72 overflow-y-auto">
            {options.map((pick, i) => (
              <li
                key={pick.key}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(pick)}
                className={`flex min-h-12 cursor-pointer items-center justify-between gap-3 border-t border-white/[0.06] px-3 py-2 first:border-t-0 ${i === active ? "bg-white/10" : ""}`}
              >
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-white">{pick.name}</span>
                  <span className="block truncate text-[11px] text-zinc-500">
                    {pick.other}
                    {pick.estimate ? `${pick.other ? " · " : ""}${t("food.estimate")}` : ""}
                  </span>
                </span>
                <span className="shrink-0 text-right text-[11px] text-zinc-400">
                  {pick.per.kcal === null ? "? kcal" : `${Math.round(pick.per.kcal * pick.amount)} kcal`}
                  <span className="block text-zinc-500">{pick.portions[0]?.label ?? `${pick.amount} ${t(`meal.unit.${pick.unit}`)}`}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {asked && asked.name === typed ? (
        <p role="status" className="mt-2 text-sm text-yellow-200">{asked.text}</p>
      ) : open && canAsk ? (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => void onRequest?.(typed).then((text) => setAsked({ name: typed, text }))} className="mt-1 min-h-12 w-full rounded-2xl border border-yellow-400/30 px-3 text-left text-sm font-bold text-yellow-200">
          {t("food.ask", { name: typed })}
        </button>
      ) : null}
    </div>
  );
}
