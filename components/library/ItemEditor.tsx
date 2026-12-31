"use client";

import { useState } from "react";
import IconButton from "@/components/workouts/IconButton";
import { ExerciseField } from "@/components/workouts/ExercisePicker";
import { PLAN_INPUT } from "@/components/workouts/setInputs";
import { BlockHeader } from "@/components/workouts/WorkoutPlan";
import { useI18n, type MessageKey } from "@/lib/i18n";
import { liftNumber, typedToKg, unitName, useLiftUnit } from "@/lib/liftUnit";
import { addToGroup, blockAt, joinAbove, moved, patchBlock, patchPlan, splitOut, synced } from "@/lib/planEdit";
import { MEASURES, type Measure } from "@/lib/setRows";
import { BLOCK_ROLES, forOtherExercise, isGroup, isTimedBlock, METHODS, TIMED_BLOCKS, type BlockRole, type BlockType, type ItemPlan, type Method } from "@/lib/workoutPlan";
import { libraryName, type Exercise, type TemplateItem } from "@/lib/workouts";

const box = "mt-1 min-h-11 w-full rounded-xl border border-white/20 bg-black px-2 text-base text-white outline-none focus:border-yellow-400";
const small = "text-xs font-semibold text-zinc-300";

/** One exercise of a library workout. Sets, reps and rest are always there; everything else opens when it is needed. */
export default function ItemEditor({ items, index, exercises, onItems, onExercise }: { items: TemplateItem[]; index: number; exercises: Map<string, Exercise>; onItems: (items: TemplateItem[]) => void; onExercise: (exercise: Exercise) => void }) {
  const { t, lang } = useI18n();
  const unit = useLiftUnit();
  const [open, setOpen] = useState(false);
  const item = items[index], plan = item.plan, block = plan?.block, rx = plan?.prescription, method = plan?.method;
  const members = blockAt(items, index), first = members[0] === index;
  const grouped = Boolean(block && members.length > 1 && (isGroup(block) || isTimedBlock(block)));
  const exercise = exercises.get(item.exercise_id);
  const update = (patch: Partial<TemplateItem>) => onItems(items.map((x, i) => (i === index ? synced({ ...x, ...patch }) : x)));
  const detail = (patch: Partial<ItemPlan>) => onItems(patchPlan(items, index, (p) => ({ ...p, ...patch })));
  const prescribe = (patch: Partial<ItemPlan["prescription"]>) => onItems(patchPlan(items, index, (p) => ({ ...p, prescription: { ...p.prescription, ...patch } })));
  const how = (patch: Partial<Method>) => detail({ method: { ...method!, ...patch } });
  const whole = (patch: Parameters<typeof patchBlock>[2]) => onItems(patchBlock(items, index, patch));
  const number = (label: string, value: number | undefined, change: (n: number | undefined) => void, max = 9999) => (
    <label className={small}>{label}<input inputMode="numeric" value={value ?? ""} onChange={(e) => { const n = e.target.value.replace(/\D/g, ""); change(n ? Math.min(max, Number(n)) : undefined); }} className={box} /></label>
  );
  const kind: BlockType = block?.block_type || "straight_set";

  return (
    <li className={`rounded-2xl border bg-black/40 p-3 ${grouped ? `border-yellow-400/60 ${first ? "" : "!mt-0 rounded-t-none border-t-0"} ${members[members.length - 1] === index ? "" : "!mb-0 rounded-b-none"}` : "border-white/[0.08]"}`}>
      {block && first && (block.block_name || kind !== "straight_set") ? <div className="mb-2"><BlockHeader block={block} coach /></div> : null}
      {block && first && grouped && isGroup(block) ? (
        <div className="mb-3 grid grid-cols-2 items-end gap-2">
          {number(t("build.between"), block.rest_between_exercises_seconds_range?.max, (n) => whole({ rest_between_exercises_seconds_range: n === undefined ? undefined : { min: n, max: n } }), 600)}
          {number(t("build.afterRound"), block.rest_after_round_seconds_range?.max, (n) => whole({ rest_after_round_seconds_range: n === undefined ? undefined : { min: n, max: n } }), 900)}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <span className="w-5 text-sm text-zinc-400">{index + 1}</span>
        <ExerciseField name={exercise ? libraryName(exercise, lang) : ""} onPick={(x) => { onExercise(x); update({ exercise_id: x.id, plan: forOtherExercise(plan) }); }} />
      </div>
      <div className="mt-2 grid grid-cols-3 items-end gap-2">
        <label className="text-xs font-semibold text-yellow-300">{t("workout.sets")}<input inputMode="numeric" value={item.sets || ""} onChange={(e) => update({ sets: Math.min(20, Number(e.target.value.replace(/\D/g, ""))) || 0 })} className={PLAN_INPUT} /></label>
        <label className="text-xs font-semibold text-yellow-300">{t(`measure.${rx?.quantity_unit || "reps"}` as MessageKey)}<input value={item.reps} onChange={(e) => update({ reps: e.target.value.slice(0, 20) })} className={PLAN_INPUT} /></label>
        <label className="text-xs text-zinc-300">{t("workout.rest")}<input inputMode="numeric" value={item.rest_seconds ?? ""} onChange={(e) => update({ rest_seconds: e.target.value === "" ? null : Number(e.target.value.replace(/\D/g, "")) })} className={box} /></label>
      </div>
      <input aria-label={t("workout.notes")} placeholder={t("workout.notes")} value={item.notes || ""} onChange={(e) => update({ notes: e.target.value.slice(0, 500) })} className={`${box} mt-2`} />

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <IconButton icon="up" label={t("workout.moveUp")} disabled={index === 0} onClick={() => onItems(moved(items, index, index - 1))} />
        <IconButton icon="down" label={t("workout.moveDown")} disabled={index === items.length - 1} onClick={() => onItems(moved(items, index, index + 1))} />
        <IconButton icon="copy" label={t("build.copyExercise")} onClick={() => onItems([...items.slice(0, index + 1), { ...item, id: undefined }, ...items.slice(index + 1)])} />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={`min-h-12 min-w-14 flex-1 rounded-xl border px-2 text-sm font-semibold ${open ? "border-yellow-400 bg-yellow-400 text-black" : "border-white/20 text-zinc-200"}`}>{t("build.more")}</button>
        <IconButton icon="remove" label={t("workout.remove")} onClick={() => onItems(items.filter((_, i) => i !== index))} />
      </div>
      {index > 0 ? grouped && !first
        ? <button type="button" onClick={() => onItems(splitOut(items, index))} className="mt-1 min-h-11 text-sm font-semibold text-zinc-300 underline">{t("build.split")}</button>
        : <button type="button" onClick={() => onItems(joinAbove(items, index))} className="mt-1 min-h-11 text-sm font-semibold text-yellow-300 underline">{t(isTimedBlock(items[index - 1].plan?.block) ? "build.joinBlock" : "build.join")}</button> : null}
      {grouped && members[members.length - 1] === index ? <button type="button" onClick={() => onItems(addToGroup(items, index, { exercise_id: "", sets: item.sets, reps: item.reps, rest_seconds: item.rest_seconds, notes: null }))} className="mt-1 min-h-12 w-full rounded-xl border border-dashed border-yellow-400/60 text-sm font-semibold text-yellow-200">+ {t("superset.addTo")}</button> : null}

      {open ? (
        <div className="mt-2 space-y-4 rounded-2xl border border-white/15 p-3">
          <div className="grid grid-cols-2 gap-2">
            <label className={small}>{t("build.method")}<select value={method?.type || ""} onChange={(e) => { const type = e.target.value as Method["type"] | ""; detail({ method: type ? { type, ...(type === "drop" ? { count: 1, percent: 20 } : type === "top_backoff" ? { percent: 10 } : ["rest_pause", "cluster", "myo"].includes(type) ? { count: 3, reps: 3, rest_seconds: 15 } : {}) } : undefined }); }} className={box}><option value="">{t("build.straight")}</option>{METHODS.map((m) => <option key={m} value={m}>{t(`method.${m}` as MessageKey)}</option>)}</select></label>
            <label className={small}>{t("count.title")}<select value={rx?.quantity_unit || "reps"} onChange={(e) => prescribe({ quantity_unit: e.target.value as Measure })} className={box}>{MEASURES.map((m) => <option key={m} value={m}>{t(`measure.${m}` as MessageKey)}</option>)}</select></label>
            {method?.type === "drop" ? <>{number(t("build.drops"), method.count, (n) => how({ count: n }), 6)}{number(t("build.lighter"), method.percent, (n) => how({ percent: n }), 80)}</> : null}
            {method?.type === "top_backoff" ? number(t("build.lighter"), method.percent, (n) => how({ percent: n }), 80) : null}
            {method && ["rest_pause", "cluster", "myo"].includes(method.type) ? <>{number(t("build.minis"), method.count, (n) => how({ count: n }), 10)}{number(t("build.miniReps"), method.reps, (n) => how({ reps: n }), 30)}{number(t("build.miniRest"), method.rest_seconds, (n) => how({ rest_seconds: n }), 120)}</> : null}
            {method && ["pyramid", "reverse_pyramid"].includes(method.type) ? <p className="col-span-2 text-sm leading-5 text-zinc-300">{t("build.pyramidHint")}</p> : null}
          </div>
          <div className="grid grid-cols-3 items-end gap-2">
            {number("RPE", rx?.rpe, (n) => prescribe({ rpe: n }), 10)}
            {number("RIR", rx?.rir_range?.min, (n) => prescribe({ rir_range: n === undefined ? undefined : { min: n, max: n } }), 10)}
            <label className={small}>{t("lift.weight", { unit: unitName(unit) })}<input key={`${unit}-${index}`} inputMode="decimal" defaultValue={rx?.load_kg ? liftNumber(rx.load_kg, unit) : ""} onBlur={(e) => { const kg = Number(typedToKg(e.target.value.replace(",", "."), unit)); prescribe({ load_kg: kg > 0 && kg <= 1000 ? kg : undefined }); }} className={box} /></label>
            {number(t("build.warmups"), plan?.warmup_sets, (n) => detail({ warmup_sets: n }), 5)}
            <label className={small}>Tempo<input value={plan?.tempo || ""} placeholder="3-1-1-0" onChange={(e) => detail({ tempo: e.target.value.replace(/[^\dxX-]/g, "").slice(0, 9) || undefined })} className={box} /></label>
            {number(t("build.pause"), plan?.pause_seconds, (n) => detail({ pause_seconds: n }), 30)}
          </div>
          <label className="flex min-h-11 items-center gap-3 text-sm text-zinc-200"><input type="checkbox" checked={Boolean(rx?.per_side)} onChange={(e) => prescribe({ per_side: e.target.checked })} className="h-6 w-6 accent-yellow-400" />{t("load.perSide")}</label>
          <div>
            <p className={small}>{t("swap.suggested")}</p>
            <div className="mt-1 flex flex-wrap gap-2">{(plan?.substitution_candidates_en || []).map((name) => <button key={name} type="button" aria-label={`${t("workout.remove")} ${name}`} onClick={() => detail({ substitution_candidates_en: plan!.substitution_candidates_en!.filter((x) => x !== name) })} className="min-h-11 rounded-xl border border-white/25 px-3 text-sm text-white">{name} ✕</button>)}</div>
            {(plan?.substitution_candidates_en?.length || 0) < 4 ? <div className="mt-2 flex"><ExerciseField name="" onPick={(x) => { onExercise(x); if (x.name_en) detail({ substitution_candidates_en: [...new Set([...(plan?.substitution_candidates_en || []), x.name_en])] }); }} /></div> : null}
          </div>
          <fieldset className="border-t border-white/10 pt-3">
            <legend className="text-sm font-semibold text-yellow-200">{t("build.block")}{members.length > 1 ? ` · ${t("prog.exercises", { count: members.length })}` : ""}</legend>
            <div className="mt-1 grid grid-cols-2 gap-2">
              <label className={small}>{t("build.blockType")}<select value={["superset", "triset", "giant_set"].includes(kind) ? "superset" : kind} onChange={(e) => whole({ block_type: e.target.value as BlockType, timer: (TIMED_BLOCKS as readonly string[]).includes(e.target.value) ? { ...(e.target.value === "tabata" ? { rounds: 8, work_seconds: 20, rest_seconds: 10 } : e.target.value === "emom" ? { rounds: 10, work_seconds: 60 } : e.target.value === "interval" ? { rounds: 8, work_seconds: 40, rest_seconds: 20 } : e.target.value === "amrap" ? { total_seconds: 600 } : { rounds: 3, total_seconds: 900 }) } : undefined })} className={box}>
                <option value="straight_set">{t("build.straight")}</option>{members.length > 1 ? <><option value="superset">{t("build.group")}</option><option value="circuit">{t("plan.circuit")}</option></> : null}{TIMED_BLOCKS.map((b) => <option key={b} value={b}>{t(`plan.${b}` as MessageKey)}</option>)}
              </select></label>
              <label className={small}>{t("build.role")}<select value={block?.role || "main"} onChange={(e) => whole({ role: e.target.value === "main" ? undefined : (e.target.value as BlockRole) })} className={box}>{BLOCK_ROLES.map((r) => <option key={r} value={r}>{t(`role.${r}` as MessageKey)}</option>)}</select></label>
              <label className={`${small} col-span-2`}>{t("build.blockName")}<input value={block?.block_name || ""} maxLength={60} onChange={(e) => whole({ block_name: e.target.value })} className={box} /></label>
              {isTimedBlock(block) ? (
                <>
                  {kind === "amrap" ? null : number(t("build.rounds"), block!.timer?.rounds, (n) => whole({ timer: { ...block!.timer, rounds: n } }), 100)}
                  {["emom", "tabata", "interval"].includes(kind) ? number(t("build.work"), block!.timer?.work_seconds, (n) => whole({ timer: { ...block!.timer, work_seconds: n } }), 3600) : null}
                  {["tabata", "interval"].includes(kind) ? number(t("build.off"), block!.timer?.rest_seconds, (n) => whole({ timer: { ...block!.timer, rest_seconds: n } }), 3600) : null}
                  {["amrap", "for_time"].includes(kind) ? number(t(kind === "amrap" ? "build.minutes" : "build.cap"), block!.timer?.total_seconds ? Math.round(block!.timer.total_seconds / 60) : undefined, (n) => whole({ timer: { ...block!.timer, total_seconds: n ? n * 60 : undefined } }), 180) : null}
                </>
              ) : null}
            </div>
            {block?.role === "gpp" && !isTimedBlock(block) ? <div className="mt-2">{number(t("build.choose", { total: members.length }), block.choose, (n) => whole({ choose: n && n <= members.length ? n : undefined }), members.length)}</div> : null}
          </fieldset>
        </div>
      ) : null}
    </li>
  );
}
