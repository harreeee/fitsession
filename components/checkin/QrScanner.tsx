"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { createQrReader, startQrReader } from "@/lib/qrCamera";

/** Camera view that reports the first code starting with `prefix`; other codes only show a hint. */
export default function QrScanner({ prefix, accept, onCode }: { prefix: string; /** A closer look at codes that start right. */ accept?: (text: string) => boolean; onCode: (code: string) => void }) {
  const { t } = useI18n();
  const [problem, setProblem] = useState<"" | "blocked" | "none" | "other">("");
  const [hint, setHint] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const report = useRef(onCode);
  const accepts = useRef(accept);
  useEffect(() => {
    report.current = onCode;
    accepts.current = accept;
  });

  useEffect(() => {
    let alive = true;
    let done = false;
    let stop = async () => {};
    void (async () => {
      try {
        const scanner = await createQrReader("fxa-code-reader");
        if (!alive) return;
        stop = async () => {
          try {
            if (scanner.isScanning) await scanner.stop();
            scanner.clear();
          } catch {
            /* The page is already gone. */
          }
        };
        await startQrReader(
          scanner,
          (w, h) => ({ width: Math.floor(Math.min(w, h) * 0.8), height: Math.floor(Math.min(w, h) * 0.8) }),
          (text) => {
            if (done || !alive) return;
            if (!text.trim().startsWith(prefix) || accepts.current?.(text) === false) return setHint(true);
            done = true;
            void stop().then(() => report.current(text.trim()));
          },
        );
        if (!alive) await stop();
      } catch (error) {
        if (!alive) return;
        const text = String((error as { name?: string })?.name || "") + String(error);
        setProblem(/notallowed|permission|denied/i.test(text) ? "blocked" : /notfound|no camera|not found/i.test(text) ? "none" : "other");
      }
    })();
    return () => {
      alive = false;
      void stop();
    };
  }, [prefix, attempt]);

  if (problem) {
    return (
      <div className="rounded-3xl border border-white/10 bg-[#141414] p-5 text-center">
        <p className="text-base font-semibold text-white">{t(problem === "blocked" ? "checkin.cameraBlocked" : problem === "none" ? "checkin.cameraNone" : "checkin.cameraOther")}</p>
        <button type="button" onClick={() => { setProblem(""); setAttempt((n) => n + 1); }} className="mt-4 min-h-12 w-full rounded-2xl bg-yellow-400 text-sm font-black text-black">{t("common.retry")}</button>
      </div>
    );
  }
  return (
    <div>
      <div id="fxa-code-reader" className="qr-camera min-h-[280px] w-full overflow-hidden rounded-3xl bg-[#141414]" />
      {hint ? <p role="status" className="mt-3 text-center text-sm font-semibold text-yellow-300">{t("checkin.otherCode")}</p> : null}
    </div>
  );
}
