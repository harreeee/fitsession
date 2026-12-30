"use client";

import { useI18n } from "@/lib/i18n";

/** One client's session from start to finish, in small print, so a trainer always knows what comes next. */
export default function SessionSteps() {
  const { t } = useI18n();
  return (
    <section aria-label={t("steps.title")} className="mt-4 text-sm leading-6 text-zinc-300">
      <h3 className="font-semibold text-white">{t("steps.title")}</h3>
      <ol className="mt-1 list-decimal space-y-0.5 pl-5 marker:text-yellow-300">
        {(["steps.1", "steps.2", "steps.3", "steps.4"] as const).map((key) => <li key={key}>{t(key)}</li>)}
      </ol>
      <p className="mt-1 text-zinc-400">{t("steps.note")}</p>
    </section>
  );
}
