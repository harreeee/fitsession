import {
  SESSION_STATUS_OPTIONS,
  hasActiveFilters,
  type SessionHistoryFilters,
} from "../lib/sessionHistoryQuery";

type StaffOption = { id: string; name: string };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const fieldClass =
  "w-full rounded-xl border border-white/15 bg-black/60 px-3 py-2 text-sm font-normal text-white outline-none focus:border-yellow-400 disabled:opacity-50";
const labelClass = "mb-1 block text-[11px] font-semibold uppercase tracking-widest text-gray-400";

function statusLabel(status: string) {
  return status.replace(/_/g, " ");
}

export function SessionHistoryFilterBar({
  filters,
  onChange,
  onClear,
  staffOptions,
}: {
  filters: SessionHistoryFilters;
  onChange: (patch: Partial<SessionHistoryFilters>) => void;
  onClear: () => void;
  staffOptions: StaffOption[];
}) {
  const thisYear = new Date().getFullYear();
  const years = Array.from({ length: thisYear - 2024 }, (_, index) => String(thisYear - index));
  const customRange = Boolean(filters.startDate || filters.endDate);

  return (
    <div className="mt-5 rounded-2xl border border-white/10 bg-black/30 p-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        <label>
          <span className={labelClass}>Year</span>
          <select
            className={fieldClass}
            value={filters.year}
            disabled={customRange}
            onChange={(event) => onChange({ year: event.target.value, month: event.target.value ? filters.month : "" })}
          >
            <option value="">All years</option>
            {years.map((year) => (
              <option key={year} value={year}>{year}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelClass}>Month</span>
          <select
            className={fieldClass}
            value={filters.month}
            disabled={customRange || !filters.year}
            onChange={(event) => onChange({ month: event.target.value })}
          >
            <option value="">All months</option>
            {MONTHS.map((name, index) => (
              <option key={name} value={String(index + 1)}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelClass}>From (Toronto)</span>
          <input type="date" className={fieldClass} value={filters.startDate} onChange={(event) => onChange({ startDate: event.target.value })} />
        </label>
        <label>
          <span className={labelClass}>To (Toronto)</span>
          <input type="date" className={fieldClass} value={filters.endDate} onChange={(event) => onChange({ endDate: event.target.value })} />
        </label>
        <label>
          <span className={labelClass}>Type</span>
          <select className={fieldClass} value={filters.sessionType} onChange={(event) => onChange({ sessionType: event.target.value as SessionHistoryFilters["sessionType"] })}>
            <option value="all">All</option>
            <option value="training">Training (all)</option>
            <option value="training_offline">Training – offline</option>
            <option value="training_online">Training – online</option>
            <option value="nutrition">Nutrition</option>
          </select>
        </label>
        <label>
          <span className={labelClass}>Staff</span>
          <select className={fieldClass} value={filters.staffId} onChange={(event) => onChange({ staffId: event.target.value })}>
            <option value="">All staff</option>
            <option value="none">Admin / Manual</option>
            {staffOptions.map((staff) => (
              <option key={staff.id} value={staff.id}>{staff.name}</option>
            ))}
          </select>
        </label>
        <label>
          <span className={labelClass}>Status</span>
          <select className={fieldClass} value={filters.status} onChange={(event) => onChange({ status: event.target.value })}>
            <option value="">All statuses</option>
            {SESSION_STATUS_OPTIONS.map((status) => (
              <option key={status} value={status}>{statusLabel(status)}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end">
          <button
            type="button"
            onClick={onClear}
            disabled={!hasActiveFilters(filters)}
            className="w-full rounded-xl border border-white/20 px-3 py-2 text-sm font-semibold text-gray-200 transition hover:border-yellow-400 hover:text-yellow-300 disabled:opacity-40"
          >
            Clear filters
          </button>
        </div>
      </div>
      <p className="mt-3 text-xs text-gray-500">
        Dates use Toronto time (America/Toronto) for everyone. Filters apply to the full history, not only the loaded rows.
      </p>
    </div>
  );
}

export function SessionHistorySummary({ loaded, total, loading }: { loaded: number; total: number; loading: boolean }) {
  return (
    <p className="mt-4 text-sm font-semibold text-gray-300" aria-live="polite">
      {loading && loaded === 0 ? "Loading session history..." : `Showing ${loaded} of ${total} record${total === 1 ? "" : "s"}`}
    </p>
  );
}

export function SessionHistoryFooter({
  loaded,
  total,
  loadingMore,
  error,
  onLoadMore,
  onLoadAll,
  onRetry,
}: {
  loaded: number;
  total: number;
  loadingMore: boolean;
  error: string;
  onLoadMore: () => void;
  onLoadAll: () => void;
  onRetry: () => void;
}) {
  const remaining = Math.max(total - loaded, 0);

  return (
    <div className="mt-4 space-y-3">
      {error ? (
        <div className="flex flex-col gap-3 rounded-2xl border border-red-400/40 bg-red-500/10 p-4 text-sm text-red-200 sm:flex-row sm:items-center sm:justify-between">
          <span>{error}</span>
          <button type="button" onClick={onRetry} className="rounded-xl border border-red-300/50 px-4 py-2 font-semibold hover:bg-red-400/20">
            Retry
          </button>
        </div>
      ) : null}
      {remaining > 0 ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <button
            type="button"
            onClick={onLoadMore}
            disabled={loadingMore}
            className="rounded-2xl bg-yellow-400 px-5 py-3 text-sm font-semibold text-black transition hover:bg-yellow-300 disabled:opacity-60"
          >
            {loadingMore ? "Loading..." : `Load more (${Math.min(20, remaining)} of ${remaining} remaining)`}
          </button>
          <button
            type="button"
            onClick={onLoadAll}
            disabled={loadingMore}
            className="rounded-2xl border border-yellow-400/50 px-5 py-3 text-sm font-semibold text-yellow-300 transition hover:bg-yellow-400/10 disabled:opacity-60"
          >
            View all history ({total})
          </button>
        </div>
      ) : null}
    </div>
  );
}
