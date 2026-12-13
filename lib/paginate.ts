/**
 * Supabase/PostgREST silently truncates results at the project's max-rows setting (1000 by default).
 * Use this helper to read a complete result set page by page. The query MUST have a deterministic
 * order (e.g. created_at then id) so pages never overlap or skip rows.
 */
export async function fetchAllPages<T extends { id?: string }>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
  maxPages = 200,
): Promise<T[]> {
  const rows: T[] = [];
  const seen = new Set<string>();
  for (let page = 0; page < maxPages; page += 1) {
    const from = page * pageSize;
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const batch = data || [];
    for (const row of batch) {
      if (row.id) {
        if (seen.has(row.id)) continue;
        seen.add(row.id);
      }
      rows.push(row);
    }
    if (batch.length < pageSize) return rows;
  }
  throw new Error('Result set too large to load completely.');
}
