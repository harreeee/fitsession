"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";
import { MESSAGES, type Language, type MessageKey } from "./messages";

export type { Language, MessageKey } from "./messages";

const STORAGE_KEY = "fxa-language";
const CHANGE_EVENT = "fxa-language-change";
const BUSINESS_TIME_ZONE = "America/Toronto";

function readStoredLanguage(): Language {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "vi" ? "vi" : "en";
  } catch {
    return "en";
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/** Saves the language for this browser and tells every open screen to switch. */
export function setLanguage(next: Language) {
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    /* Private mode: the choice lasts until reload. */
  }
  document.documentElement.lang = next;
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function translate(language: Language, key: MessageKey, values?: Record<string, string | number>) {
  const template = MESSAGES[language][key] ?? MESSAGES.en[key] ?? key;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    values[name] === undefined ? match : String(values[name]),
  );
}

type I18n = {
  lang: Language;
  locale: string;
  setLang: (next: Language) => void;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  /** Date in Toronto time, formatted for the current language. */
  date: (value: string | Date | null | undefined, options?: Intl.DateTimeFormatOptions) => string;
  /** Clock time in Toronto time, formatted for the current language. */
  time: (value: string | Date | null | undefined) => string;
  /** CAD amount. */
  money: (value: number | null | undefined) => string;
};

const I18nContext = createContext<I18n | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  // English is the default. Server render and first client render use English;
  // a stored choice of Vietnamese applies right after hydration without a mismatch.
  const lang = useSyncExternalStore(subscribe, readStoredLanguage, () => "en" as Language);
  const locale = lang === "vi" ? "vi-VN" : "en-CA";

  const t = useCallback<I18n["t"]>((key, values) => translate(lang, key, values), [lang]);

  const value = useMemo<I18n>(() => {
    const toDate = (input: string | Date | null | undefined) => {
      if (!input) return null;
      const parsed = input instanceof Date ? input : new Date(input);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    };
    return {
      lang,
      locale,
      setLang: setLanguage,
      t,
      date: (input, options) => {
        const parsed = toDate(input);
        if (!parsed) return "-";
        return parsed.toLocaleDateString(locale, {
          timeZone: BUSINESS_TIME_ZONE,
          ...(options || { weekday: "short", day: "numeric", month: "short" }),
        });
      },
      time: (input) => {
        const parsed = toDate(input);
        if (!parsed) return "-";
        return parsed.toLocaleTimeString(locale, { timeZone: BUSINESS_TIME_ZONE, hour: "numeric", minute: "2-digit" });
      },
      money: (amount) =>
        new Intl.NumberFormat(locale, { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(Number(amount || 0)),
    };
  }, [lang, locale, t]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const context = useContext(I18nContext);
  if (!context) throw new Error("useI18n must be used inside <LanguageProvider>.");
  return context;
}
