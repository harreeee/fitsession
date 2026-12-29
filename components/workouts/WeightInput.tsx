"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";
import { liftNumber, setLiftUnit, typedToKg, unitName, useLiftUnit } from "@/lib/liftUnit";

/** kg or lbs, for every weight on the screen. */
export function UnitSwitch() {
  const { t } = useI18n();
  const unit = useLiftUnit();
  return (
    <div role="radiogroup" aria-label={t("lift.unit")} className="grid h-12 w-28 shrink-0 grid-cols-2 gap-1 rounded-xl bg-white/[0.08] p-1">
      {(["kg", "lb"] as const).map((key) => <button key={key} type="button" role="radio" aria-checked={unit === key} onClick={() => setLiftUnit(key)} className={`rounded-lg text-sm font-bold ${unit === key ? "bg-yellow-400 text-black" : "text-zinc-200"}`}>{unitName(key)}</button>)}
    </div>
  );
}

/** Types in the chosen unit and hands on kg. While someone types, their own digits stay on the screen. */
export default function WeightInput({ kg, hintKg, label, className, onChange }: { kg: string; hintKg?: number | string | null; label: string; className: string; onChange: (kg: string) => void }) {
  const unit = useLiftUnit();
  const [typed, setTyped] = useState<{ text: string; kg: string; unit: string } | null>(null);
  const number = Number(kg);
  const shown = typed && typed.kg === kg && typed.unit === unit ? typed.text : kg.trim() && Number.isFinite(number) ? String(liftNumber(number, unit)) : kg;
  return (
    <input
      inputMode="decimal"
      aria-label={`${label} · ${unitName(unit)}`}
      value={shown}
      placeholder={hintKg === null || hintKg === undefined || hintKg === "" ? "" : String(liftNumber(Number(hintKg), unit))}
      onChange={(event) => { const text = event.target.value.replace(",", "."); const next = typedToKg(text, unit); setTyped({ text, kg: next, unit }); onChange(next); }}
      className={className}
    />
  );
}
