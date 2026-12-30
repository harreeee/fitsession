import { beats, readSet, totals } from "@/lib/analytics";
import { playBadge, playWorkoutDone, prepareCelebrations } from "@/lib/celebrate";
import { loadEarlierSets, recordedName, type SavedSet, type SetLog } from "@/lib/workouts";
import { liftNumber, liftUnit, showLift, unitName } from "@/lib/liftUnit";
import type { useI18n } from "@/lib/i18n";

/** The biggest verified record among these sets, by the same rule as the progress screens. */
export function personalBest(sets: SavedSet[], earlier: SavedSet[]) {
  const read = (rows: SavedSet[]) => rows.map((row) => ({ row, r: readSet(row as SetLog) })).flatMap(({ row, r }) => (r && !r.kind && r.measure === "reps" && r.kg !== null ? [{ row, variant: r.variant, kg: r.kg, reps: r.count, at: "" }] : []));
  const old = read(earlier);
  let best: { set: SavedSet; gain: number } | null = null;
  for (const set of read(sets)) {
    const beaten = beats(set, old.filter((o) => o.variant === set.variant));
    const gain = beaten ? (set.kg / (beaten.kg || 1)) * (set.reps / beaten.reps) : 0;
    if (beaten && (!best || gain > best.gain)) best = { set: set.row, gain };
  }
  return best?.set ?? null;
}

/**
 * After a workout is saved. The client sees the barbell every time. For staff it only fills the
 * screen for a client's new best, which is worth turning the phone around for; otherwise a
 * small badge confirms what was saved.
 */
export async function celebrateWorkout(o: {
  /** Missing for a trainer's own workout, which brings its `earlier` sets along. */
  clientId?: string;
  earlier?: SavedSet[];
  clientName?: string;
  sets: SavedSet[];
  sessionId: string | null;
  staff?: boolean;
  t: ReturnType<typeof useI18n>["t"];
  lang: ReturnType<typeof useI18n>["lang"];
}) {
  const { t, lang } = o;
  const [earlier] = await Promise.all([
    o.earlier || (o.sessionId && o.clientId ? loadEarlierSets(o.clientId, [...new Set(o.sets.map((set) => set.exercise_name))], o.sessionId) : []),
    prepareCelebrations(),
  ]);
  const best = personalBest(o.sets, earlier);
  const done = totals([{ performed_at: new Date().toISOString(), workout_set_logs: o.sets as SetLog[] }]);
  if (!o.sets.length) return;
  const count = done.sets || o.sets.length;
  const setsText = t(count === 1 ? "celebrate.set" : "celebrate.sets", { count });
  const detail = done.volume ? t("celebrate.setsVolume", { sets: setsText, kg: `${Math.round(liftNumber(done.volume)).toLocaleString()} ${unitName(liftUnit())}` }) : setsText;
  if (o.staff && !best) return playBadge({ value: t("celebrate.workoutSaved"), label: detail });
  playWorkoutDone({
    title: o.staff && o.clientName ? o.clientName : t("celebrate.workout"),
    detail,
    best: best ? { label: t("celebrate.best"), detail: `${recordedName(best, lang)} · ${showLift(best.weight_kg!)} × ${best.reps}` } : null,
  });
}
