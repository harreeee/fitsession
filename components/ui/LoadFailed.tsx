"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n";

/** Data that could not be read. It is never shown as empty or as zero. */
export default function LoadFailed({ detail, onRetry }: { detail?: string; onRetry?: () => unknown }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  return (
    <section role="alert" className="rounded-2xl border border-rose-400/40 bg-rose-400/10 p-4 text-rose-50">
      <p className="text-base font-semibold">{t("load.failed")}</p>
      <p className="mt-1 text-sm leading-6">{t("load.failedHint")}{detail ? <span className="mt-1 block text-xs text-rose-200">{detail}</span> : null}</p>
      {onRetry ? <button type="button" disabled={busy} onClick={async () => { setBusy(true); await onRetry(); setBusy(false); }} className="mt-3 min-h-12 w-full rounded-xl border border-white/30 text-base font-semibold text-white disabled:opacity-50">{t(busy ? "common.loading" : "common.retry")}</button> : null}
    </section>
  );
}
