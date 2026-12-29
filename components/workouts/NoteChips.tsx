"use client";

import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";

const CHIPS: MessageKey[] = ["chip.good", "chip.lighter", "chip.heavier", "chip.sore", "chip.partial"];

/** Common words for a session note: one tap adds them, a second tap takes them out. */
export default function NoteChips({ value, onChange }: { value: string; onChange: (text: string) => void }) {
  const { t } = useI18n();
  const parts = value.split(", ");
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {CHIPS.map((key) => {
        const word = t(key);
        const on = parts.includes(word);
        return (
          <button key={key} type="button" aria-pressed={on} onClick={() => onChange(on ? parts.filter((part) => part !== word).join(", ") : [value.trim(), word].filter(Boolean).join(", "))}
            className={`min-h-11 rounded-full border px-4 text-sm font-semibold ${on ? "border-yellow-400 bg-yellow-400/20 text-yellow-100" : "border-white/20 text-zinc-200"}`}>{word}</button>
        );
      })}
    </div>
  );
}
