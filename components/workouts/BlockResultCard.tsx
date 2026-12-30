"use client";

import { useI18n } from "@/lib/i18n";
import type { BlockCard, BlockEntry } from "@/lib/blockResults";
import { setInput } from "@/components/workouts/setInputs";

/** A timed block: what to do, and its one result. */
export default function BlockResultCard({ card, entry, last, onChange }: { card: BlockCard; entry?: BlockEntry; /** The best earlier result of the same protocol. */ last?: string; onChange: (entry: BlockEntry) => void }) {
  const { t } = useI18n();
  const seconds = card.measure === "seconds";
  const value = entry || { amount: "" };
  return (
    <section className="rounded-3xl border border-yellow-400/50 bg-[#121212] p-4">
      <p className="rounded-xl bg-yellow-400 px-3 py-2 text-sm font-bold text-black">{card.line}</p>
      {card.name ? <h3 className="mt-2 text-base font-semibold text-white">{card.name}</h3> : null}
      <ul className="mt-1 space-y-1 text-base text-zinc-100">{card.lines.map((line) => <li key={line}>{line}</li>)}</ul>
      {last ? <p className="mt-2 text-sm text-sky-300">{t("block.best", { value: last })}</p> : null}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <label className="text-sm font-semibold text-yellow-300">{t(seconds ? "block.time" : "block.rounds")}<input inputMode={seconds ? "text" : "numeric"} value={value.amount} placeholder={seconds ? "12:30" : ""} onChange={(e) => onChange({ ...value, amount: e.target.value.slice(0, 8) })} className={`${setInput(Boolean(value.amount))} mt-1`} /></label>
        {card.extra ? <label className="text-sm font-semibold text-yellow-300">{t("block.extra")}<input inputMode="numeric" value={value.extra || ""} onChange={(e) => onChange({ ...value, extra: e.target.value.replace(/\D/g, "").slice(0, 3) })} className={`${setInput(Boolean(value.extra))} mt-1`} /></label> : null}
      </div>
    </section>
  );
}
