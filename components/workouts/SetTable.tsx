"use client";

import IconButton from "@/components/workouts/IconButton";
import WeightInput from "@/components/workouts/WeightInput";
import { SET_GRID, setBadge, setInput } from "@/components/workouts/setInputs";
import { useI18n } from "@/lib/i18n";
import { unitName, useLiftUnit } from "@/lib/liftUnit";
import { addDrop, addMain, dropWeight, mainRows, MAX_SETS, removeMain, typed, type SetRow } from "@/lib/setRows";

type Hint = number | string | null | undefined;

/** Weight and reps of every set, and the drop sets after the last one. Used wherever a workout is recorded. */
export default function SetTable({ name, rows, timed, percent = 20, kgHint, repsHint, onRows }: {
  name: string; rows: SetRow[]; timed?: boolean; /** How much lighter each drop is. */ percent?: number;
  kgHint: (set: number) => Hint; repsHint: (set: number) => Hint; onRows: (rows: SetRow[]) => void;
}) {
  const { t } = useI18n();
  const unit = useLiftUnit();
  const main = mainRows(rows);
  const drops = rows.length - main.length;
  const firstKg = main.find((row) => row.kg.trim())?.kg;
  const start = Number(main[main.length - 1].kg || kgHint(main.length - 1)) || 0;
  const change = (index: number, patch: Partial<SetRow>) => onRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  const setsLabel = t(timed ? "plan.seconds" : "workout.reps");
  return (
    <>
      <div className={SET_GRID}>
        <span aria-hidden="true">{t("plan.setNo")}</span><span>{t("lift.weight", { unit: unitName(unit) })}</span><span>{setsLabel}</span>
        {rows.map((row, i) => {
          const nth = i - main.length + 1;
          const label = `${name} · ${row.drop ? `${t("drop.set")} ${nth}` : i + 1}`;
          return (
            <div key={i} className="contents">
              {row.drop && nth === 1 ? <p className="col-span-3 mt-1 border-t border-yellow-400/30 pt-2 text-left text-sm font-semibold text-yellow-200">{t("drop.line", { percent })}</p> : null}
              <span aria-hidden="true" className={setBadge(typed(row))}>{row.drop ? `↓${nth}` : i + 1}</span>
              <WeightInput kg={row.kg} hintKg={row.drop ? (start ? dropWeight(start, nth, percent, unit) : null) : kgHint(i)} label={label} className={setInput(Boolean(row.kg))} onChange={(kg) => change(i, { kg })} />
              <input inputMode="numeric" value={row.reps} aria-label={`${label} · ${setsLabel}`} placeholder={row.drop ? "" : String(repsHint(i) ?? "")} onChange={(e) => change(i, { reps: e.target.value })} className={setInput(Boolean(row.reps))} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex items-center gap-2">
        <IconButton icon="remove" label={t("draft.removeSet")} disabled={main.length < 2 || typed(main[main.length - 1])} onClick={() => onRows(removeMain(rows))} />
        <span className="min-w-12 text-center text-sm font-semibold text-zinc-200">{t("sets.count", { count: main.length })}</span>
        <IconButton icon="add" tone="gold" label={t("draft.addSet")} disabled={rows.length >= MAX_SETS} onClick={() => onRows(addMain(rows))} />
        <span className="ml-auto"><IconButton icon="copyDown" label={t("draft.copyWeight")} disabled={!firstKg} onClick={() => onRows(rows.map((row) => (row.drop || row.kg.trim() ? row : { ...row, kg: firstKg! })))} /></span>
      </div>
      {timed ? null : drops ? (
        <div className="mt-2 flex items-center gap-2">
          <IconButton icon="remove" label={t("drop.remove")} disabled={typed(rows[rows.length - 1])} onClick={() => onRows(rows.slice(0, -1))} />
          <span className="min-w-12 text-center text-sm font-semibold text-yellow-200">{drops} drop</span>
          <IconButton icon="add" tone="gold" label={t("drop.add")} disabled={rows.length >= MAX_SETS} onClick={() => onRows(addDrop(rows))} />
        </div>
      ) : <button type="button" disabled={rows.length >= MAX_SETS} onClick={() => onRows(addDrop(rows))} className="mt-1 min-h-11 text-sm font-semibold text-yellow-300 disabled:opacity-40">+ {t("drop.set")}</button>}
    </>
  );
}
