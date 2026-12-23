"use client";

import { useCallback, useEffect, useState } from "react";
import WeightPanel from "@/components/progress/WeightPanel";
import ActivityPanel from "@/components/progress/ActivityPanel";
import { MeasurementsPanel, RecoveryPanel } from "@/components/progress/BodyPanels";
import { PageSkeleton } from "@/components/ui/PageTitle";
import { supabase } from "@/lib/supabaseClient";
import { useI18n, type MessageKey } from "@/lib/i18n";
import {
  formatWeight,
  fromKg,
  isMissingProgressSchema,
  loadProgress,
  readUnit,
  toKg,
  type ActivityEntry,
  type ClientGoals,
  type WeightDirection,
  type WeightEntry,
  type WeightUnit,
} from "@/lib/progress";

const input = "min-h-12 w-full rounded-xl border border-white/10 bg-black px-3 text-base text-white outline-none focus:border-yellow-400";

/**
 * Weight, activity and goals for one client. Used by the client (own data) and by
 * coaching staff (the client's data; staff can log on the client's behalf and set goals).
 */
export default function ProgressView({ clientId, viewer, userId, canWrite, canSetGoals }: { clientId: string; viewer: "client" | "staff"; userId: string | null; canWrite: boolean; canSetGoals: boolean }) {
  const { t } = useI18n();
  const [weights, setWeights] = useState<WeightEntry[]>([]);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [goals, setGoals] = useState<ClientGoals | null>(null);
  const [unit, setUnit] = useState<WeightUnit>("kg");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const [weightRes, activityRes, goalRes] = await loadProgress(clientId);
    const failure = weightRes.error || activityRes.error || goalRes.error;
    if (failure) {
      setError(isMissingProgressSchema(failure) ? t("progress.migrationMissing") : failure.message);
      setLoading(false);
      return;
    }
    setWeights((weightRes.data || []) as WeightEntry[]);
    setActivity((activityRes.data || []) as ActivityEntry[]);
    setGoals((goalRes.data as ClientGoals | null) || null);
    setLoading(false);
  }, [clientId, t]);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setUnit(readUnit());
      return load();
    });
  }, [load]);

  if (loading) return <PageSkeleton />;
  if (error) return <p className="rounded-2xl border border-rose-400/30 bg-rose-400/10 p-4 text-sm text-rose-200">{error}</p>;

  return (
    <div className="space-y-4">
      <GoalsCard goals={goals} unit={unit} clientId={clientId} userId={userId} canEdit={canSetGoals} onSaved={load} />
      <WeightPanel clientId={clientId} entries={weights} direction={goals?.weight_direction ?? null} unit={unit} onUnit={setUnit} viewer={viewer} userId={userId} canWrite={canWrite} onChanged={load} />
      <ActivityPanel clientId={clientId} entries={activity} goals={goals} viewer={viewer} userId={userId} canWrite={canWrite} onChanged={load} />
      <MeasurementsPanel clientId={clientId} viewer={viewer} userId={userId} canWrite={canWrite} />
      <RecoveryPanel clientId={clientId} viewer={viewer} />
    </div>
  );
}

function GoalsCard({ goals, unit, clientId, userId, canEdit, onSaved }: { goals: ClientGoals | null; unit: WeightUnit; clientId: string; userId: string | null; canEdit: boolean; onSaved: () => void }) {
  const { t } = useI18n();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ direction: "", target: "", steps: "", cardio: "" });
  const [message, setMessage] = useState("");

  function open() {
    setMessage("");
    setForm({
      direction: goals?.weight_direction || "",
      target: goals?.target_weight_kg ? fromKg(Number(goals.target_weight_kg), unit).toFixed(1) : "",
      steps: goals?.daily_steps ? String(goals.daily_steps) : "",
      cardio: goals?.weekly_cardio_min ? String(goals.weekly_cardio_min) : "",
    });
    setEditing(true);
  }

  async function save() {
    const target = form.target.trim() ? toKg(Number(form.target.replace(",", ".")), unit) : null;
    if (target !== null && (!Number.isFinite(target) || target < 20 || target > 400)) return setMessage(t("progress.invalidWeight"));
    const { error } = await supabase.from("client_goals").upsert({
      client_id: clientId,
      weight_direction: (form.direction || null) as WeightDirection | null,
      target_weight_kg: target === null ? null : Math.round(target * 100) / 100,
      daily_steps: form.steps.trim() ? Number(form.steps.replace(/\D/g, "")) : null,
      weekly_cardio_min: form.cardio.trim() ? Number(form.cardio.replace(/\D/g, "")) : null,
      updated_by: userId,
      updated_at: new Date().toISOString(),
    });
    if (error) return setMessage(error.message);
    setEditing(false);
    onSaved();
  }

  const hasGoals = goals && (goals.weight_direction || goals.target_weight_kg || goals.daily_steps || goals.weekly_cardio_min);
  if (!hasGoals && !canEdit) return null;

  return (
    <section className="rounded-3xl border border-yellow-400/20 bg-yellow-400/[0.05] p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold">{canEdit ? t("progress.goals") : t("progress.goal")}</h2>
        {canEdit && !editing ? (
          <button type="button" onClick={open} className="text-sm font-semibold text-yellow-300">{t("progress.edit")}</button>
        ) : null}
      </div>
      {editing ? (
        <div className="mt-3 space-y-2">
          <p className="text-xs text-zinc-400">{t("progress.goalsHint")}</p>
          <select aria-label={t("progress.goal")} value={form.direction} onChange={(e) => setForm({ ...form, direction: e.target.value })} className={input}>
            <option value="">—</option>
            {(["lose", "gain", "maintain"] as const).map((d) => (
              <option key={d} value={d}>{t(`progress.goal.${d}` as MessageKey)}</option>
            ))}
          </select>
          <label className="block text-xs text-zinc-400">{t("progress.targetWeight")} ({unit})<input inputMode="decimal" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} className={input} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-xs text-zinc-400">{t("progress.dailySteps")}<input inputMode="numeric" value={form.steps} onChange={(e) => setForm({ ...form, steps: e.target.value })} className={input} /></label>
            <label className="text-xs text-zinc-400">{t("progress.weeklyCardio")}<input inputMode="numeric" value={form.cardio} onChange={(e) => setForm({ ...form, cardio: e.target.value })} className={input} /></label>
          </div>
          {message ? <p role="alert" className="text-sm text-rose-300">{message}</p> : null}
          <div className="flex gap-2">
            <button type="button" onClick={save} className="min-h-12 flex-1 rounded-2xl bg-yellow-400 text-sm font-bold text-black">{t("progress.saveGoals")}</button>
            <button type="button" onClick={() => setEditing(false)} className="min-h-12 rounded-2xl border border-white/10 px-4 text-sm text-zinc-300">{t("progress.cancel")}</button>
          </div>
        </div>
      ) : hasGoals ? (
        <ul className="mt-2 space-y-1 text-sm text-zinc-200">
          {goals?.weight_direction ? (
            <li>
              {t(`progress.goal.${goals.weight_direction}` as MessageKey)}
              {goals.target_weight_kg ? ` · ${t("progress.targetWeight")}: ${formatWeight(goals.target_weight_kg, unit)}` : ""}
            </li>
          ) : null}
          {goals?.daily_steps ? <li>{t("progress.stepsGoal", { count: goals.daily_steps.toLocaleString() })}</li> : null}
          {goals?.weekly_cardio_min ? <li>{t("progress.cardioGoal", { count: goals.weekly_cardio_min })}</li> : null}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-zinc-500">{t("progress.goalsNone")}</p>
      )}
    </section>
  );
}
