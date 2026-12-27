/** The boxes where sets, weight and reps are typed look the same wherever a workout is recorded. */
export const SET_GRID = "mt-3 grid grid-cols-[2.75rem_1fr_1fr] items-center gap-2 rounded-2xl border border-yellow-400/50 bg-yellow-400/[0.08] p-3 text-center text-sm font-bold text-yellow-300";
export const setBadge = (filled: boolean) => `flex h-9 w-9 items-center justify-center justify-self-center rounded-full text-base ${filled ? "bg-yellow-400 text-black" : "border border-yellow-400/60 text-yellow-200"}`;
export const setInput = (filled: boolean) =>
  `min-h-14 w-full rounded-xl border-2 px-2 text-center text-2xl font-bold tabular-nums text-white outline-none placeholder:font-semibold placeholder:text-zinc-500 focus:border-yellow-300 focus:ring-2 focus:ring-yellow-400/40 ${filled ? "border-yellow-400 bg-black" : "border-white/30 bg-zinc-900"}`;
/** Sets, reps and target weight while a plan is edited. */
export const PLAN_INPUT = "mt-1 min-h-12 w-full rounded-xl border-2 border-yellow-400/60 bg-black px-1 text-center text-base font-bold text-white outline-none focus:border-yellow-300";
