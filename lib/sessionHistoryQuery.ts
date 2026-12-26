import { addDays, businessDayStartIso, businessYearMonthRange } from './businessTime';

/** Filters shared by every Session History view. All filters are applied in the database query. */
export type SessionHistoryFilters = {
  year: string; // "" = all years
  month: string; // "" = all months, "1".."12" (requires year)
  startDate: string; // custom range, Toronto calendar day (inclusive); overrides year/month
  endDate: string;
  sessionType: 'all' | 'training' | 'training_offline' | 'training_online' | 'nutrition';
  staffId: string; // "" = all, "none" = no staff (admin/manual), otherwise profile id
  status: string; // "" = all
  search: string; // free text over message/topic/content/note
};

export const DEFAULT_SESSION_HISTORY_FILTERS: SessionHistoryFilters = {
  year: '',
  month: '',
  startDate: '',
  endDate: '',
  sessionType: 'all',
  staffId: '',
  status: '',
  search: '',
};

export const SESSION_STATUS_OPTIONS = [
  'success',
  'completed',
  'no_show',
  'late_cancel',
  'manual_subtract',
  'manual_adjust',
  'failed',
  'cancelled',
  'reversed',
] as const;

export const SESSION_HISTORY_PAGE_SIZE = 20;
export const SESSION_HISTORY_ALL_PAGE_SIZE = 500;

export function hasActiveFilters(filters: SessionHistoryFilters): boolean {
  return (Object.keys(DEFAULT_SESSION_HISTORY_FILTERS) as (keyof SessionHistoryFilters)[]).some(
    (key) => filters[key] !== DEFAULT_SESSION_HISTORY_FILTERS[key],
  );
}

/** Resolves the Toronto-based period filters to a half-open UTC range [startIso, endIso). */
export function resolveHistoryRange(filters: SessionHistoryFilters): { startIso?: string; endIso?: string; error?: string } {
  try {
    if (filters.startDate || filters.endDate) {
      if (filters.startDate && filters.endDate && filters.startDate > filters.endDate) {
        return { error: 'Start date must be on or before the end date.' };
      }
      return {
        startIso: filters.startDate ? businessDayStartIso(filters.startDate) : undefined,
        endIso: filters.endDate ? businessDayStartIso(addDays(filters.endDate, 1)) : undefined,
      };
    }
    if (filters.year) {
      return businessYearMonthRange(Number(filters.year), filters.month ? Number(filters.month) : null);
    }
    return {};
  } catch {
    return { error: 'Invalid date filter.' };
  }
}

// Minimal structural type so this works with any Supabase filter builder.
type FilterBuilder<Q> = {
  gte: (column: string, value: string) => Q;
  lt: (column: string, value: string) => Q;
  eq: (column: string, value: string) => Q;
  is: (column: string, value: null) => Q;
  or: (filters: string) => Q;
};

/** Applies all history filters to a Supabase query builder (database-level filtering). */
export function applySessionHistoryFilters<Q extends FilterBuilder<Q>>(query: Q, filters: SessionHistoryFilters): Q {
  let next = query;
  const range = resolveHistoryRange(filters);
  if (range.startIso) next = next.gte('created_at', range.startIso);
  if (range.endIso) next = next.lt('created_at', range.endIso);
  if (filters.sessionType === 'nutrition') next = next.eq('session_type', 'nutrition_follow_up');
  // Only training sessions have a mode; those from before it was recorded have none.
  if (filters.sessionType === 'training_offline') next = next.eq('session_mode', 'offline');
  if (filters.sessionType === 'training_online') next = next.eq('session_mode', 'online');
  // Training rows may have a NULL session_type (legacy data). A single .or() call is used so it
  // can be combined with the text search without relying on repeated "or" query parameters.
  const typeInner = filters.sessionType === 'training' ? 'session_type.is.null,session_type.eq.training' : '';
  const term = filters.search.trim().replace(/[%_,()*\\"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  const searchInner = term
    ? ['message', 'session_topic', 'session_content', 'trainer_note'].map((column) => `${column}.ilike.%${term}%`).join(',')
    : '';
  if (typeInner && searchInner) next = next.or(`and(or(${typeInner}),or(${searchInner}))`);
  else if (typeInner) next = next.or(typeInner);
  else if (searchInner) next = next.or(searchInner);
  if (filters.staffId === 'none') next = next.is('trainer_id', null);
  else if (filters.staffId) next = next.eq('trainer_id', filters.staffId);
  if (filters.status) next = next.eq('status', filters.status);
  return next;
}
