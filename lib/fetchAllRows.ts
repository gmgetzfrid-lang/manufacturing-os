// lib/fetchAllRows.ts — read EVERY row of a query, not the first 1,000.
//
// The database API returns at most 1,000 rows per request unless asked for
// a range, and says nothing when it stops. A sync that read "the library's
// documents" in one request quietly saw only the first 1,000 — and, worse,
// compared two such samples to decide what to remove. This pages through a
// query in a stable order (callers must .order() on a unique column, e.g.
// id) until a short page says it's done.

export const PAGE_ROWS = 1000;

/** `page(from, to)` runs the query for that inclusive row range.
 *
 *  The first two pages go one at a time: most lists fit in one, and a
 *  list a little over a page ends on the second, so neither asks for a
 *  page that isn't there. Once two pages have come back full the list is
 *  a long one, and the next pages are asked for a few at a time, 2 then 4
 *  then 8 at once, instead of one after another: a 7,000-row read is four
 *  waits, not eight. The ranges are fixed and the order is stable, so the
 *  rows are the same; reading stops at the first short page. */
export async function fetchAllRows<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
  cap = 200_000,
): Promise<{ rows: T[]; error: string | null }> {
  const rows: T[] = [];
  let from = 0;
  // 1, 1, 2, 4, 8, 8, ... pages at once.
  for (let n = 0; from < cap; n++) {
    const wave = n < 2 ? 1 : Math.min(8, 2 ** (n - 1));
    const starts: number[] = [];
    for (let i = 0; i < wave && from < cap; i++, from += PAGE_ROWS) starts.push(from);
    const got = await Promise.all(starts.map((s) => page(s, s + PAGE_ROWS - 1)));
    for (const { data, error } of got) {
      if (error) return { rows, error: error.message };
      const part = (data ?? []) as T[];
      rows.push(...part);
      if (part.length < PAGE_ROWS) return { rows, error: null };
    }
  }
  return { rows, error: null };
}
