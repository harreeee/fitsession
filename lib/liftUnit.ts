"use client";

import { useSyncExternalStore } from "react";
import { fromKg, toKg, type WeightUnit } from "@/lib/progress";

// The unit someone lifts in, kept on this device. Weights are always stored in kg, so people who
// use different units read the same records.
const KEY = "fxa-lift-unit";
const listeners = new Set<() => void>();
let choice: WeightUnit | null = null;

export function liftUnit(): WeightUnit {
  if (choice) return choice;
  try {
    choice = window.localStorage.getItem(KEY) === "lb" ? "lb" : "kg";
  } catch {
    return "kg";
  }
  return choice;
}
export function setLiftUnit(unit: WeightUnit) {
  choice = unit;
  try {
    window.localStorage.setItem(KEY, unit);
  } catch {
    /* Storage blocked: the choice lasts for this visit. */
  }
  listeners.forEach((tell) => tell());
}
export function useLiftUnit() {
  return useSyncExternalStore((tell) => { listeners.add(tell); return () => listeners.delete(tell); }, liftUnit, () => "kg" as WeightUnit);
}

export const unitName = (unit: WeightUnit) => (unit === "lb" ? "lbs" : "kg");
/** A stored weight as a number to read: 45 lbs is stored as 20.41 kg and reads 45 again. */
export function liftNumber(kg: number, unit: WeightUnit = liftUnit()) {
  return unit === "kg" ? Number(kg) : Math.round(fromKg(Number(kg), "lb") * 10) / 10;
}
export const showLift = (kg: number, unit: WeightUnit = liftUnit()) => `${liftNumber(kg, unit)} ${unitName(unit)}`;
/** What was typed, in the unit on screen, as the kg text that is kept. Not a number yet: kept as it is. */
export function typedToKg(text: string, unit: WeightUnit) {
  const value = Number(text);
  return unit === "kg" || !text.trim() || !Number.isFinite(value) ? text : String(Math.round(toKg(value, "lb") * 100) / 100);
}
