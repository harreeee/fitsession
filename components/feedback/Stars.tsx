"use client";

import { useI18n } from "@/lib/i18n";

const STAR = "M12 3.5l2.6 5.3 5.9.9-4.25 4.1 1 5.8L12 16.9l-5.25 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5z";

/** Five stars to tap. */
export default function Stars({ value, onChange, label }: { value: number | null; onChange: (value: number) => void; label: string }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-5 gap-2">
      {[1, 2, 3, 4, 5].map((n) => {
        const on = value !== null && n <= value;
        return (
          <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={t("fb.stars", { count: n })} onClick={() => onChange(n)}
            className={`flex min-h-14 items-center justify-center rounded-2xl border ${on ? "border-yellow-400 bg-yellow-400/15 text-yellow-400" : "border-white/15 text-zinc-500"}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="h-7 w-7" fill={on ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round"><path d={STAR} /></svg>
          </button>
        );
      })}
    </div>
  );
}
