"use client";

import { useState } from "react";
import { plainText } from "@/lib/clientCards";
import { useI18n } from "@/lib/i18n";
import { inTrainingOrder } from "@/lib/programs";
import { byProgram, inLanguage, type Template } from "@/lib/workouts";

type Row = Pick<Template, "id" | "title" | "title_en" | "program" | "program_day" | "program_extra">;

/** Every library workout by program, with search; one tap starts it. */
export default function TemplatePicker({ templates, programs, disabled, onPick }: { templates: Row[]; programs: { name: string; title: string; title_en: string | null }[]; disabled?: boolean; onPick: (id: string) => void }) {
  const { t, lang } = useI18n();
  const [search, setSearch] = useState("");
  const query = plainText(search.trim());
  const named = (code: string | null) => { const info = programs.find((p) => p.name === code); return inLanguage(lang, info?.title, info?.title_en) || code || t("live.otherWorkouts"); };
  const groups = byProgram(templates).map(([code, rows]) => {
    const name = named(code);
    return { code, name, rows: inTrainingOrder(rows).filter((row) => !query || plainText(`${name} ${row.title} ${row.title_en || ""}`).includes(query)) };
  }).filter((group) => group.rows.length);
  return (
    <div>
      <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} aria-label={t("live.searchWorkout")} placeholder={t("live.searchWorkout")} className="min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400" />
      <div className="mt-2 space-y-2">
        {groups.map((group) => (
          <details key={`${group.code}-${query ? "found" : "all"}`} open={Boolean(query)} className="rounded-xl border border-white/10 bg-black/40">
            <summary className="flex min-h-12 cursor-pointer items-center justify-between gap-3 px-3 text-base font-semibold text-white"><span>{group.name}</span><span className="shrink-0 text-sm font-normal text-zinc-300">{group.rows.length}</span></summary>
            <ul className="border-t border-white/10">
              {group.rows.map((row) => <li key={row.id}><button type="button" disabled={disabled} onClick={() => onPick(row.id)} className="flex min-h-12 w-full items-center justify-between gap-3 px-3 py-2 text-left text-base text-zinc-100 hover:bg-white/10 disabled:opacity-50"><span>{inLanguage(lang, row.title, row.title_en)}</span><span aria-hidden="true" className="text-yellow-300">→</span></button></li>)}
            </ul>
          </details>
        ))}
        {!groups.length ? <p className="py-3 text-sm text-zinc-300">{t("live.noWorkout")}</p> : null}
      </div>
    </div>
  );
}
