"use client";

import { useI18n } from "@/lib/i18n";
import { CLIENT_MODES, type ClientMode } from "@/lib/sessionMode";

/** How a client trains: in the studio, online, or both. */
export default function ClientModePicker({ value, disabled, onChange }: { value: ClientMode | ""; disabled?: boolean; onChange: (mode: ClientMode) => void }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={t("mode.clientTitle")} className="grid gap-2 sm:grid-cols-3">
      {CLIENT_MODES.map((mode) => (
        <button key={mode} type="button" role="radio" aria-checked={value === mode} disabled={disabled} onClick={() => onChange(mode)}
          className={`min-h-16 rounded-2xl border-2 px-4 py-2 text-left disabled:opacity-60 ${value === mode ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20 bg-black/60 text-white"}`}>
          <span className="block text-base font-bold">{t(`mode.${mode}`)}</span>
          <span className={`block text-sm ${value === mode ? "text-black/75" : "text-zinc-300"}`}>{t(`mode.${mode}Hint`)}</span>
        </button>
      ))}
    </div>
  );
}
