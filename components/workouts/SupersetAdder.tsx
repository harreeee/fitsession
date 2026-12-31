"use client";

import type { ReactNode } from "react";
import { useI18n } from "@/lib/i18n";

/** Exercises picked one after another for one superset; two make it, more can follow. */
export default function SupersetAdder({ names, onDone, children }: { names: string[]; onDone: () => void; children: ReactNode }) {
  const { t } = useI18n();
  return (
    <div role="group" aria-label={t("superset.title")} className="mt-3 rounded-2xl border border-yellow-400/60 p-3">
      <p className="text-base font-bold text-yellow-200">{t("superset.title")}</p>
      <p className="text-sm leading-6 text-zinc-300">{t("superset.hint")}</p>
      {names.length ? <ol className="mt-2 space-y-1">{names.map((name, i) => <li key={i} className="text-base font-semibold text-white"><span className="mr-2 rounded-md bg-yellow-400 px-1.5 py-0.5 text-sm font-bold text-black">{i + 1}</span>{name}</li>)}</ol> : null}
      <p role="status" className="mt-3 text-sm font-semibold text-white">{t(names.length < 2 ? "superset.pick" : "superset.more", { n: names.length + 1 })}</p>
      {children}
      <button type="button" onClick={onDone} className={`mt-3 min-h-12 w-full rounded-2xl text-base font-bold ${names.length < 2 ? "border border-white/20 text-zinc-200" : "bg-yellow-400 text-black"}`}>{t(names.length < 2 ? "common.cancel" : "superset.done")}</button>
    </div>
  );
}

/** Under an exercise: make it a superset with the one above, or take it out again. */
export function GroupButton({ grouped, first, name, onJoin, onSplit }: { /** In a group now. */ grouped: boolean; /** Nothing above it to join. */ first: boolean; name: string; onJoin: () => void; onSplit: () => void }) {
  const { t } = useI18n();
  if (grouped) return <button type="button" aria-label={`${t("build.split")}: ${name}`} onClick={onSplit} className="mt-1 min-h-11 text-left text-sm font-semibold text-zinc-300 underline">{t("build.split")}</button>;
  if (first) return null;
  return <button type="button" aria-label={`${t("build.join")}: ${name}`} onClick={onJoin} className="mt-1 min-h-11 text-left text-sm font-semibold text-yellow-300 underline">{t("build.join")}</button>;
}
