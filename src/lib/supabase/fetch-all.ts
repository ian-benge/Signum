/** PostgREST/Supabase clients cap a single select at 1,000 rows by default. */
export const SUPABASE_PAGE_SIZE = 1000;
const MAX_ROWS = 100_000;

/** Callers must order by a unique key (or add one as a tiebreaker). */
export async function fetchAllRows<T>(
  loadPage: (from: number, to: number) => Promise<T[]>,
  pageSize = SUPABASE_PAGE_SIZE,
): Promise<T[]> {
  if (!Number.isFinite(pageSize)) throw new RangeError("Invalid page size.");
  const size = Math.min(SUPABASE_PAGE_SIZE, Math.max(1, Math.trunc(pageSize)));
  const rows: T[] = [];
  for (let from = 0; ; from += size) {
    // Probe one extra row at the ceiling: partial reads are unsafe for sync.
    const page = await loadPage(from, Math.min(from + size - 1, MAX_ROWS));
    if (rows.length + page.length > MAX_ROWS) {
      throw new Error(`Supabase result exceeds the ${MAX_ROWS} row safety limit.`);
    }
    rows.push(...page);
    if (page.length < size) return rows;
  }
}
