"use client";

import { useState } from "react";
import IconButton from "@/components/workouts/IconButton";
import { useI18n } from "@/lib/i18n";
import { arranged, dayName, weeksOf } from "@/lib/planEdit";
import { inTrainingOrder, type Program } from "@/lib/programs";
import { supabase } from "@/lib/supabaseClient";
import { inLanguage, type Template } from "@/lib/workouts";

/** The weeks and days of a program: move, repeat or take away a day, and repeat a whole week. Every step is saved at once. */
export default function ProgramBuilder({ program, templates, onEdit, onNew, onHide, onChanged }: { program: Program; templates: Template[]; onEdit: (template: Template) => void; onNew: (day: number) => void; onHide: (template: Template) => Promise<unknown>; onChanged: () => Promise<unknown> }) {
  const { t, lang } = useI18n();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const days = inTrainingOrder(templates.filter((x) => !x.program_extra));
  const perWeek = program.days_per_week || Math.min(7, Math.max(1, days.length));
  const weeks = weeksOf(days, perWeek);

  async function run(call: () => PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setError("");
    const { error: failure } = await call();
    if (failure) setError(failure.message);
    await onChanged();
    setBusy(false);
  }
  const arrange = (list: Template[]) => supabase.rpc("arrange_library_program", { p_program: program.name, p_days: arranged(list, perWeek) });
  const move = (from: number, to: number) => { const list = [...days]; list.splice(to, 0, ...list.splice(from, 1)); void run(() => arrange(list)); };
  const repeatDay = (at: number) => void run(async () => {
    const copy = await supabase.rpc("copy_library_days", { p_program: program.name, p_days: [{ id: days[at].id, day: at + 2 }] });
    if (copy.error) return copy;
    const made = { ...days[at], id: (copy.data as string[])[0] };
    return arrange([...days.slice(0, at + 1), made, ...days.slice(at + 1)]);
  });
  const repeatWeek = (week: Template[]) => void run(async () => {
    const copy = await supabase.rpc("copy_library_days", { p_program: program.name, p_days: week.map((d, i) => ({ id: d.id, day: days.length + i + 1, ...dayName(days.length + i + 1, perWeek) })) });
    return copy.error ? copy : supabase.from("workout_programs").update({ weeks: Math.min(52, Math.ceil((days.length + week.length) / perWeek)), updated_at: new Date().toISOString() }).eq("name", program.name);
  });
  const hide = (template: Template) => { if (window.confirm(t("build.hideAsk", { name: inLanguage(lang, template.title, template.title_en) }))) void run(async () => { await onHide(template); return arrange(days.filter((d) => d.id !== template.id)); }); };

  return (
    <section aria-label={t("build.title")} className="mt-3 rounded-3xl border border-yellow-400/40 bg-[#111] p-3">
      <p className="text-sm leading-5 text-zinc-300">{t("build.hint")}</p>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
      {weeks.map((week, w) => (
        <div key={w} className="mt-3 border-t border-white/10 pt-2">
          <h3 className="text-base font-semibold text-yellow-200">{t("build.week", { n: w + 1 })}</h3>
          <ol className="divide-y divide-white/[0.07]">
            {week.map((day, d) => {
              const at = w * perWeek + d;
              return (
                <li key={day.id} className="py-2">
                  <button type="button" onClick={() => onEdit(day)} className="flex min-h-11 w-full items-center justify-between gap-3 text-left text-base font-semibold text-white"><span className="min-w-0">{inLanguage(lang, day.title, day.title_en)}</span><span className="shrink-0 text-sm font-normal text-zinc-400">{t("prog.exercises", { count: day.workout_template_items.length })} ›</span></button>
                  <div className="flex gap-2">
                    <IconButton icon="up" label={t("workout.moveUp")} disabled={busy || at === 0} onClick={() => move(at, at - 1)} />
                    <IconButton icon="down" label={t("workout.moveDown")} disabled={busy || at === days.length - 1} onClick={() => move(at, at + 1)} />
                    <IconButton icon="copy" label={t("build.copyDay")} disabled={busy} onClick={() => repeatDay(at)} />
                    <span className="ml-auto"><IconButton icon="remove" label={t("workout.hide")} disabled={busy} onClick={() => hide(day)} /></span>
                  </div>
                </li>
              );
            })}
          </ol>
          {week.length === perWeek ? <button type="button" disabled={busy} onClick={() => repeatWeek(week)} className="min-h-12 text-sm font-semibold text-yellow-300 disabled:opacity-40">+ {t("build.copyWeek", { n: w + 1, next: weeks.length + 1 })}</button> : null}
        </div>
      ))}
      <button type="button" disabled={busy} onClick={() => onNew(days.length + 1)} className="mt-2 min-h-12 w-full rounded-xl border border-dashed border-yellow-400/60 text-base font-semibold text-yellow-200 disabled:opacity-40">+ {t("build.newDay", { name: inLanguage(lang, dayName(days.length + 1, perWeek).title, dayName(days.length + 1, perWeek).title_en) })}</button>
    </section>
  );
}

/** Name and size of a new program; the workouts come after. */
export function NewProgram({ from, onMade, onCancel }: { from?: Program; onMade: (name: string) => void; onCancel: () => void }) {
  const { t, lang } = useI18n();
  const [request] = useState(() => crypto.randomUUID());
  const [title, setTitle] = useState(from ? `${inLanguage(lang, from.title, from.title_en)} (${t("workout.copySuffix")})` : "");
  const [weeks, setWeeks] = useState("4");
  const [days, setDays] = useState("3");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const box = "mt-1 min-h-12 w-full rounded-xl border border-white/20 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";
  async function make() {
    setBusy(true);
    setError("");
    const { data, error: failure } = await supabase.rpc("create_library_program", { p_request_id: request, p_title: title.trim(), p_title_en: null, p_weeks: from ? null : Number(weeks) || null, p_days: from ? null : Number(days) || null, p_from: from?.name || null });
    setBusy(false);
    if (failure) return setError(failure.message);
    onMade(data as string);
  }
  return (
    <section className="mt-3 rounded-3xl border border-yellow-400/40 bg-[#111] p-4">
      <label className="text-sm text-zinc-300">{t("lib.programTitle")}<input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} className={box} /></label>
      {from ? null : <div className="mt-3 grid grid-cols-2 gap-3">
        <label className="text-sm text-zinc-300">{t("lib.weeks")}<input inputMode="numeric" value={weeks} onChange={(e) => setWeeks(e.target.value.replace(/\D/g, "").slice(0, 2))} className={box} /></label>
        <label className="text-sm text-zinc-300">{t("lib.days")}<input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^1-7]/g, "").slice(-1))} className={box} /></label>
      </div>}
      <p className="mt-2 text-sm leading-5 text-zinc-300">{t("build.draftHint")}</p>
      {error ? <p role="alert" className="mt-2 text-sm text-rose-200">{error}</p> : null}
      <div className="mt-3 flex gap-2"><button type="button" disabled={busy || !title.trim()} onClick={() => void make()} className="min-h-12 flex-1 rounded-xl bg-yellow-400 px-4 text-base font-bold text-black disabled:opacity-40">{t(busy ? "common.saving" : "build.make")}</button><button type="button" onClick={onCancel} className="min-h-12 rounded-xl border border-white/20 px-4 text-sm">{t("common.cancel")}</button></div>
    </section>
  );
}
