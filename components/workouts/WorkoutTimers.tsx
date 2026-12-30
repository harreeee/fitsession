"use client";

import { useEffect, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { addRest, stopRest, useRest } from "@/lib/restTimer";
import { clockSeconds, clockText, LONGEST, pauseClock, resumeClock, type Clock } from "@/lib/workoutClock";

function useNow(running: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}

/** Time trained so far; tap to pause. Null: this workout keeps no time. */
export function WorkoutClock({ clock, onChange }: { clock: Clock; onChange: (clock: Clock) => void }) {
  const { t } = useI18n();
  const live = useNow(!clock.since);
  const seconds = clockSeconds(clock, Math.max(live, clock.seen));
  const over = seconds > LONGEST;
  return (
    <button type="button" aria-label={t(clock.since ? "clock.resume" : "clock.pause")} onClick={() => onChange(clock.since ? resumeClock(clock, Date.now()) : pauseClock(clock, Date.now()))}
      className={`flex h-12 items-center gap-2 rounded-xl border px-3 text-base font-semibold tabular-nums ${clock.since ? "border-amber-300/60 text-amber-200" : "border-white/20 text-white"}`}>
      <span aria-hidden="true">{clock.since ? "▶" : "❚❚"}</span>{over ? t("clock.off") : clockText(seconds)}
    </button>
  );
}

/** The rest after a finished set, above the navigation. It never blocks the screen. */
export function RestTimer() {
  const { t } = useI18n();
  const rest = useRest();
  const now = useNow(Boolean(rest));
  const left = rest ? Math.ceil((rest.until - now) / 1000) : 0;
  useEffect(() => {
    if (!rest || left > 0) return;
    navigator.vibrate?.([200, 100, 200]);
    const timer = window.setTimeout(stopRest, 2500);
    return () => window.clearTimeout(timer);
  }, [rest, left]);
  useEffect(() => stopRest, []);
  if (!rest) return null;
  const button = "h-12 min-w-12 rounded-xl px-2 text-sm font-bold";
  return (
    <div role="timer" aria-label={t("rest.title")} className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] left-3 z-40 flex items-center gap-1 overflow-hidden rounded-2xl border border-yellow-400 bg-black p-1 shadow-xl">
      <span aria-hidden="true" className="absolute inset-y-0 left-0 bg-yellow-400/25" style={{ width: `${Math.max(0, Math.min(100, (left / rest.total) * 100))}%` }} />
      <span className="relative min-w-20 px-2 text-center text-xl font-bold tabular-nums text-white">{left > 0 ? clockText(left) : t("rest.over")}</span>
      <button type="button" onClick={() => addRest(-15)} className={`relative text-zinc-200 ${button}`}>−15</button>
      <button type="button" onClick={() => addRest(15)} className={`relative text-zinc-200 ${button}`}>+15</button>
      <button type="button" aria-label={t("rest.skip")} onClick={stopRest} className={`relative text-yellow-300 ${button}`}>✕</button>
    </div>
  );
}
