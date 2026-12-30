"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useI18n, type Language } from "@/lib/i18n";

// The sign-in screens, the client header and screens with their own button bar place the toggle in their own layout, so it never
// covers a button.
const hasOwnToggle = (path: string) => path === "/login" || path === "/feedback" || path.startsWith("/client") || path.startsWith("/coaching/chat/") || path.endsWith("/meal-plan");

export default function LanguageToggle({ inline = false }: { inline?: boolean }) {
  const pathname = usePathname();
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

  if (!inline && hasOwnToggle(pathname)) return null;

  const place = inline
    ? "bg-fxa-surface"
    : "fixed bottom-24 right-4 z-[90] border border-yellow-400/25 bg-black/85 shadow-2xl shadow-black/50 backdrop-blur md:bottom-4";

  return (
    <div data-language-toggle className={`${place} flex rounded-full p-1 text-[11px] font-black uppercase tracking-[0.12em]`}>
      {option("en", "EN", t("lang.useEn"))}
      {option("vi", "VI", t("lang.useVi"))}
    </div>
  );
}
