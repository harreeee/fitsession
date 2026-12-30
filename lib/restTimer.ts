"use client";

import { useSyncExternalStore } from "react";

// One rest at a time, shared by every exercise on the screen.
export type Rest = { until: number; total: number };
let rest: Rest | null = null;
const listeners = new Set<() => void>();
const tell = () => listeners.forEach((l) => l());
const KEY = "fxa-rest-seconds";

/** What the program asks for, otherwise what this person used last. */
export function startRest(seconds: number | null | undefined) {
  let usual = 90;
  try { usual = Number(window.localStorage.getItem(KEY)) || 90; } catch { /* Private mode. */ }
  const total = seconds || usual;
  rest = { until: Date.now() + total * 1000, total };
  tell();
}
export function addRest(seconds: number) {
  if (!rest) return;
  rest = { until: Math.max(Date.now() + 1000, rest.until + seconds * 1000), total: Math.max(15, rest.total + seconds) };
  try { window.localStorage.setItem(KEY, String(rest.total)); } catch { /* Private mode. */ }
  tell();
}
export function stopRest() { rest = null; tell(); }
export const useRest = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => rest, () => null);
