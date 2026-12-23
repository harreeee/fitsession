"use client";

import { useEffect } from "react";
import { useI18n, type Language } from "@/lib/i18n";

export default function LanguageToggle() {
  const { lang, setLang, t } = useI18n();

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const option = (code: Language, label: string, aria: string) => (
    <button
      type="button"
      onClick={() => setLang(code)}
      className={`min-h-9 rounded-full px-3 py-2 transition ${
        lang === code ? "bg-yellow-400 text-black" : "text-zinc-300 hover:text-yellow-300"
      }`}
      aria-pressed={lang === code}
      aria-label={aria}
    >
      {label}
    </button>
  );

  return (
    <div className="fixed bottom-24 right-4 z-[90] flex rounded-full border border-yellow-400/25 bg-black/85 p-1 text-[11px] font-black uppercase tracking-[0.12em] shadow-2xl shadow-black/50 backdrop-blur md:bottom-4">
      {option("en", "EN", t("lang.useEn"))}
      {option("vi", "VI", t("lang.useVi"))}
    </div>
  );
}
