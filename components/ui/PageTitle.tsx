/** One heading style for every app screen: small yellow eyebrow, title, optional subtitle. */
export default function PageTitle({ eyebrow, title, subtitle, action }: { eyebrow?: string; title: string; subtitle?: string; action?: React.ReactNode }) {
  return (
    <div className="mb-5 flex items-end justify-between gap-3">
      <div className="min-w-0">
        {eyebrow ? <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-yellow-400">{eyebrow}</p> : null}
        <h1 className="mt-1 text-[28px] font-semibold leading-tight tracking-tight text-white">{title}</h1>
        {subtitle ? <p className="mt-1.5 text-sm text-zinc-400">{subtitle}</p> : null}
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="animate-pulse space-y-4" aria-hidden="true">
      <div className="h-3 w-24 rounded bg-white/10" />
      <div className="h-8 w-48 rounded bg-white/10" />
      <div className="h-40 rounded-3xl bg-white/[0.06]" />
      <div className="h-24 rounded-3xl bg-white/[0.06]" />
    </div>
  );
}
