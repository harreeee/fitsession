"use client";

import { useI18n } from "@/lib/i18n";
import { useLiftUnit } from "@/lib/liftUnit";
import { nextText } from "@/lib/nextWeight";
import { describeSets, type SetLog } from "@/lib/workouts";

/** What was lifted last time, and the weight for now. */
export default function LastAndNext({ last, next }: { last?: SetLog[]; next: { kg: number[]; up: boolean } }) {
  const { t } = useI18n();
  const unit = useLiftUnit();
  if (!last?.length) return null;
  return (
    <>
      <p className="mt-0.5 text-sm text-sky-300">{t("workout.last", { value: describeSets(last) })}</p>
      {next.kg.length ? <p className="mt-0.5 text-base font-semibold text-yellow-300">{t("next.weight", { value: nextText(next, unit) })}</p> : null}
    </>
  );
}
