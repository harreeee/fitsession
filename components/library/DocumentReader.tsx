"use client";

import { useEffect, useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { fileSize, pdfUrl, type LibraryDocument } from "@/lib/documents";

/** Paragraphs are separated by a blank line; a short first line above more text is its heading. */
function Body({ text }: { text: string }) {
  return (
    <div className="mt-5 space-y-5 text-base leading-relaxed text-zinc-200">
      {text.trim().split(/\n\s*\n/).map((block, i) => {
        const [first, ...rest] = block.split("\n");
        const heading = rest.length > 0 && first.length <= 70 && !/^[•\-*]|[.!?;]$/.test(first.trim());
        return (
          <div key={i}>
            {heading ? <h2 className="text-lg font-black text-white">{first}</h2> : null}
            <p className="whitespace-pre-line">{heading ? rest.join("\n") : block}</p>
          </div>
        );
      })}
    </div>
  );
}

/** One document: the message it came with, the text, what worked at FxA, and the PDF. */
export default function DocumentReader({ document, message, from, onClose }: { document: LibraryDocument; message?: string | null; from?: string; onClose: () => void }) {
  const { t, date } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    if (document.file_path) {
      void pdfUrl(document.file_path).then((signed) => {
        if (!alive) return;
        setUrl(signed);
        setFailed(!signed);
      });
    }
    return () => {
      alive = false;
    };
  }, [document.file_path]);

  return (
    <article>
      <button type="button" onClick={onClose} className="mb-2 inline-flex min-h-11 items-center text-sm font-bold text-zinc-400">← {t("library.back")}</button>
      <p className="text-xs text-zinc-400">{t(`library.topic.${document.topic}` as MessageKey)} · {document.language.toUpperCase()} · {date(document.updated_at)}</p>
      <h1 className="mt-1 text-2xl font-black leading-tight text-white">{document.title}</h1>
      {message ? (
        <blockquote className="mt-4 rounded-2xl bg-yellow-400 p-4 text-black">
          <p className="whitespace-pre-line">{message}</p>
          {from ? <footer className="mt-1 text-sm font-bold">{from}</footer> : null}
        </blockquote>
      ) : null}
      {document.summary ? <p className="mt-4 text-base text-zinc-200">{document.summary}</p> : null}
      {document.file_path ? (
        url ? (
          <a href={url} target="_blank" rel="noreferrer" className="mt-4 flex min-h-14 items-center justify-center rounded-2xl bg-yellow-400 px-4 text-base font-black text-black">
            {t("library.openPdf")} <span className="ml-2 text-sm font-bold">{fileSize(document.file_size)}</span>
          </a>
        ) : (
          <p className="mt-4 flex min-h-14 items-center justify-center rounded-2xl border border-white/10 px-4 text-sm text-zinc-400">{t(failed ? "library.pdfFailed" : "common.loading")}</p>
        )
      ) : null}
      {document.body ? <Body text={document.body} /> : null}
      {document.experience ? (
        <section className="mt-6 rounded-3xl border border-yellow-400/40 p-4">
          <h2 className="font-black text-yellow-300">{t("library.experience")}</h2>
          <p className="mt-2 whitespace-pre-line text-zinc-200">{document.experience}</p>
        </section>
      ) : null}
      {document.source ? <p className="mt-5 text-xs text-zinc-500">{t("library.source")}: {document.source}</p> : null}
    </article>
  );
}
