"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabaseClient";
import {
  DEFAULT_SESSION_HISTORY_FILTERS,
  SESSION_HISTORY_ALL_PAGE_SIZE,
  SESSION_HISTORY_PAGE_SIZE,
  applySessionHistoryFilters,
  resolveHistoryRange,
  type SessionHistoryFilters,
} from "./sessionHistoryQuery";

type Options<Raw, Row> = {
  clientId: string | null | undefined;
  columns: string;
  /** Adds display fields (e.g. trainer names) to freshly loaded rows. */
  enrich?: (rows: Raw[]) => Promise<Row[]>;
};

/**
 * Server-side paginated Session History for one client.
 * Ordering is created_at DESC, id DESC so pages are stable and never overlap.
 */
export function useSessionHistory<Raw extends { id: string }, Row extends { id: string } = Raw & { id: string }>({
  clientId,
  columns,
  enrich,
}: Options<Raw, Row>) {
  const [filters, setFiltersState] = useState<SessionHistoryFilters>(DEFAULT_SESSION_HISTORY_FILTERS);
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");

  const requestId = useRef(0);
  const enrichRef = useRef(enrich);
  enrichRef.current = enrich;
  const rowsRef = useRef<Row[]>([]);
  rowsRef.current = rows;

  const fetchPage = useCallback(
    async (from: number, size: number) => {
      const query = applySessionHistoryFilters(
        supabase.from("session_history").select(columns, { count: "exact" }).eq("client_id", clientId as string),
        filters,
      )
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, from + size - 1);
      const { data, error: queryError, count } = await query;
      if (queryError) throw new Error(queryError.message);
      const raw = (data || []) as unknown as Raw[];
      const enriched = enrichRef.current ? await enrichRef.current(raw) : (raw as unknown as Row[]);
      return { rows: enriched, count: count ?? 0, fetched: raw.length };
    },
    [clientId, columns, filters],
  );

  /** Reloads the first page (also used after editing a record). Keeps already-loaded depth when `keepDepth`. */
  const reload = useCallback(
    async (keepDepth = false) => {
      if (!clientId) return;
      const id = ++requestId.current;
      const range = resolveHistoryRange(filters);
      if (range.error) {
        setRows([]);
        setTotal(0);
        setError(range.error);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const depth = keepDepth ? Math.max(rowsRef.current.length, SESSION_HISTORY_PAGE_SIZE) : SESSION_HISTORY_PAGE_SIZE;
        const result = await fetchPage(0, depth);
        if (id !== requestId.current) return;
        setRows(result.rows);
        setTotal(result.count);
      } catch (e) {
        if (id !== requestId.current) return;
        setRows([]);
        setTotal(0);
        setError(e instanceof Error ? e.message : "Could not load session history.");
      } finally {
        if (id === requestId.current) setLoading(false);
      }
    },
    [clientId, fetchPage, filters],
  );

  useEffect(() => {
    void reload(false);
  }, [reload]);

  const appendFrom = useCallback(
    async (size: number, untilEnd: boolean) => {
      if (!clientId) return;
      const id = requestId.current;
      setLoadingMore(true);
      setError("");
      try {
        let merged = rowsRef.current;
        let count = total;
        do {
          const result = await fetchPage(merged.length, size);
          if (id !== requestId.current) return;
          const known = new Set(merged.map((row) => row.id));
          merged = [...merged, ...result.rows.filter((row) => !known.has(row.id))];
          count = result.count;
          if (result.fetched < size) break;
        } while (untilEnd && merged.length < count);
        setRows(merged);
        setTotal(count);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load more history.");
      } finally {
        if (id === requestId.current) setLoadingMore(false);
      }
    },
    [clientId, fetchPage, total],
  );

  const loadMore = useCallback(() => appendFrom(SESSION_HISTORY_PAGE_SIZE, false), [appendFrom]);
  const loadAll = useCallback(() => appendFrom(SESSION_HISTORY_ALL_PAGE_SIZE, true), [appendFrom]);

  const setFilters = useCallback((patch: Partial<SessionHistoryFilters>) => {
    setFiltersState((current) => ({ ...current, ...patch }));
  }, []);
  const clearFilters = useCallback(() => setFiltersState(DEFAULT_SESSION_HISTORY_FILTERS), []);

  return { filters, setFilters, clearFilters, rows, total, loading, loadingMore, error, reload, loadMore, loadAll };
}
