"use client";

import { useState } from "react";
import { useI18n, type MessageKey } from "@/lib/i18n";
import type { Program } from "@/lib/programs";
import { trackName } from "@/lib/workoutPlan";
import { inLanguage, type Template } from "@/lib/workouts";

type Row = Pick<Template, "id" | "program" | "track_key" | "program_extra">;

/** Programs a trainer can follow. Only those with workouts that are ready; a program with tracks asks which one. */
export default function ProgramPicker({ programs, templates, busy, onPick }: { programs: Program[]; templates: Row[]; busy: boolean; onPick: (program: Program, track: string | null) => void }) {
  const { t, lang } = useI18n();
  const [open, setOpen] = useState("");
  const list = programs.map((program) => {
    const rows = templates.filter((x) => x.program === program.name);
    return { program, days: rows.filter((x) => !x.program_extra).length, tracks: [...new Set(rows.map((x) => x.track_key).filter((x): x is string => Boolean(x)))].sort() };
  }).filter((x) => x.days);
  return (
    <ul className="mt-3 space-y-2">
      {list.map(({ program, days, tracks }) => {
        const shown = open === program.name;
        const name = inLanguage(lang, program.title, program.title_en) || program.name;
        return (
          <li key={program.name} className={`rounded-2xl border bg-black/40 ${shown ? "border-yellow-400/60" : "border-white/10"}`}>
            <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? "" : program.name)} className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-2 text-left">
              <span className="min-w-0"><span className="block font-semibold text-white">{name}</span><span className="block text-sm text-zinc-300">{[tracks.length ? "" : t("my.days", { count: days }), program.level ? t(`workout.level.${program.level}` as MessageKey) : ""].filter(Boolean).join(" · ")}</span></span>
              <span aria-hidden="true" className="text-yellow-300">{shown ? "−" : "+"}</span>
            </button>
            {shown ? (
              <div className="px-4 pb-4">
                {program.goal ? <p className="whitespace-pre-line text-sm leading-6 text-zinc-200">{inLanguage(lang, program.goal, program.goal_en)}</p> : null}
                <div className="mt-3 grid gap-2">
                  {(tracks.length ? tracks : [null]).map((track) => (
                    <button key={track || "all"} type="button" disabled={busy} onClick={() => onPick(program, track)} className="min-h-12 rounded-2xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-50">{t("my.follow")}{track ? ` · ${trackName(track)}` : ""}</button>
                  ))}
                </div>
              </div>
            ) : null}
          </li>
        );
      })}
      {!list.length ? <li className="text-sm text-zinc-300">{t("live.noWorkout")}</li> : null}
    </ul>
  );
}
