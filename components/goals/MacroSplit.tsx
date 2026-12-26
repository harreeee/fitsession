"use client";

import { useI18n } from "@/lib/i18n";
import { MACROS, macroGrams, type NutritionGoal } from "@/lib/goals";

type Split = Pick<NutritionGoal, "kcal" | "protein_pct" | "carbs_pct" | "fat_pct">;

export function MacroBar({ goal }: { goal: Split }) {
  return (
    <div aria-hidden="true" className="flex h-3.5 gap-[3px] overflow-hidden rounded-full">
      {MACROS.map((m) => <div key={m.key} style={{ flex: goal[m.pct], background: m.color }} />)}
    </div>
  );
}

/** Share of protein, carbs and fat with the grams they come to. */
export default function MacroSplit({ goal }: { goal: Split }) {
  const { t } = useI18n();
  const grams = macroGrams(goal);
  return (
    <div className="space-y-3">
      <MacroBar goal={goal} />
      <dl className="grid grid-cols-3 gap-2 text-sm">
        {MACROS.map((m) => (
          <div key={m.key}>
            <dt className="font-semibold" style={{ color: m.color }}>{t(`meal.${m.key}`)}</dt>
            <dd className="text-zinc-200">{grams[m.key]} g ({goal[m.pct]}%)</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
