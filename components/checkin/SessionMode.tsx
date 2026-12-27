"use client";

import { useI18n } from "@/lib/i18n";
import { sessionTypeKey, type ClientMode, type FollowType, type SessionMode } from "@/lib/sessionMode";

const ACTIVE: Record<FollowType, string> = { offline: "bg-yellow-400 text-black", online: "bg-sky-400 text-black", nutrition: "bg-emerald-400 text-black" };

function Choices<V extends FollowType>({ label, options, value, disabled, onChange }: { label: string; options: readonly V[]; value: V; disabled?: boolean; onChange: (value: V) => void }) {
  const { t } = useI18n();
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 rounded-2xl border border-white/10 bg-white/[0.04] p-1">
      {options.map((option) => (
        <button key={option} type="button" role="radio" aria-checked={value === option} disabled={disabled} onClick={() => onChange(option)}
          className={`min-h-12 flex-1 rounded-xl px-1 text-sm font-black leading-tight transition disabled:opacity-50 ${value === option ? ACTIVE[option] : "text-zinc-300"}`}>
          {t(`mode.${option}`)}
        </button>
      ))}
    </div>
  );
}

/** Before the scan: offline, online or nutrition follow. */
export function FollowTypePicker({ value, auto, onChange }: { value: FollowType; auto: boolean; onChange: (value: FollowType) => void }) {
  const { t } = useI18n();
  return (
    <div className="mt-6">
      <p className="mb-2 text-xs font-black uppercase tracking-[0.13em] text-zinc-400">{t("scan.typeLabel")}</p>
      <Choices label={t("scan.typeLabel")} options={["offline", "online", "nutrition"] as const} value={value} onChange={onChange} />
      {auto ? <p className="mt-2 text-sm leading-6 text-zinc-400">{t("mode.auto")}</p> : null}
    </div>
  );
}

/** In the session record: the last chance to correct it before saving. */
export function SessionModePicker({ value, clientMode, disabled, onChange }: { value: SessionMode; clientMode: ClientMode | null; disabled: boolean; onChange: (value: SessionMode) => void }) {
  const { t } = useI18n();
  return (
    <div className="mb-4">
      <p className="mb-2 text-[11px] font-black uppercase tracking-[0.1em] text-yellow-400">{t("mode.recordLabel")}</p>
      <Choices label={t("mode.recordLabel")} options={["offline", "online"] as const} value={value} disabled={disabled} onChange={onChange} />
      {clientMode === "mix" ? <p className="mt-2 text-sm leading-6 text-amber-200">{t("mode.mixCheck")}</p> : clientMode ? (
        <p className={`mt-2 text-sm leading-6 ${clientMode === value ? "text-zinc-400" : "text-amber-200"}`}>
          {t("mode.clientSet", { mode: t(`mode.${clientMode}`) })}
          {clientMode === value ? "" : ` ${t("mode.differs", { mode: t(`mode.${value}`) })}`}
        </p>
      ) : null}
    </div>
  );
}

export function SessionTypeBadge({ type, mode }: { type: string | null | undefined; mode?: string | null }) {
  const { t } = useI18n();
  const color = type === "nutrition_follow_up" ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-300" : mode === "online" ? "border-sky-400/30 bg-sky-400/10 text-sky-300" : "border-yellow-400/30 bg-yellow-400/10 text-yellow-300";
  return <span className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${color}`}>{t(sessionTypeKey(type, mode))}</span>;
}
