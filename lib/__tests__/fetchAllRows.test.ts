import { describe, it, expect } from "vitest";
import { fetchAllRows, PAGE_ROWS } from "@/lib/fetchAllRows";

/** A table of n numbered rows that answers a range like the database does. */
function table(n: number, failAt?: number) {
  const calls: number[] = [];
  let open = 0, most = 0;
  const page = async (from: number, to: number) => {
    calls.push(from);
    open++; most = Math.max(most, open);
    await new Promise((r) => setTimeout(r, 1));
    open--;
    if (failAt !== undefined && from === failAt) return { data: null, error: { message: "read failed" } };
    const data = Array.from({ length: Math.max(0, Math.min(n, to + 1) - from) }, (_, i) => ({ id: from + i }));
    return { data, error: null };
  };
  return { page, calls, most: () => most };
}

describe("fetchAllRows", () => {
  it("asks once when the list fits in a page", async () => {
    const t = table(420);
    const { rows, error } = await fetchAllRows<{ id: number }>(t.page);
    expect(error).toBeNull();
    expect(rows).toHaveLength(420);
    expect(t.calls).toEqual([0]);
  });

  it("reads every row, in order, past the first page", async () => {
    const t = table(5 * PAGE_ROWS + 37);
    const { rows, error } = await fetchAllRows<{ id: number }>(t.page);
    expect(error).toBeNull();
    expect(rows.map((r) => r.id)).toEqual(Array.from({ length: 5 * PAGE_ROWS + 37 }, (_, i) => i));
    // Later pages go a few at once, not one after another.
    expect(t.most()).toBeGreaterThan(1);
  });

  it("asks for no page past the end of a list a little over one page", async () => {
    const t = table(PAGE_ROWS + 1);
    const { rows } = await fetchAllRows<{ id: number }>(t.page);
    expect(rows).toHaveLength(PAGE_ROWS + 1);
    expect(t.calls).toEqual([0, PAGE_ROWS]);
    expect(t.most()).toBe(1);
  });

  it("goes 1, 1, 2, then 4 pages at once on a long list", async () => {
    const t = table(7 * PAGE_ROWS + 5);
    const { rows } = await fetchAllRows<{ id: number }>(t.page);
    expect(rows).toHaveLength(7 * PAGE_ROWS + 5);
    expect(t.calls).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map((i) => i * PAGE_ROWS));
    expect(t.most()).toBe(4);
  });

  it("stops at the cap", async () => {
    const t = table(20 * PAGE_ROWS);
    const { rows } = await fetchAllRows<{ id: number }>(t.page, 6 * PAGE_ROWS);
    expect(rows).toHaveLength(6 * PAGE_ROWS);
    expect(Math.max(...t.calls)).toBe(5 * PAGE_ROWS);
  });

  it("handles a list that ends exactly on a page", async () => {
    const t = table(2 * PAGE_ROWS);
    const { rows, error } = await fetchAllRows<{ id: number }>(t.page);
    expect(error).toBeNull();
    expect(rows).toHaveLength(2 * PAGE_ROWS);
  });

  it("says so when a page fails, and keeps only the rows before it", async () => {
    const t = table(5 * PAGE_ROWS, 2 * PAGE_ROWS);
    const { rows, error } = await fetchAllRows<{ id: number }>(t.page);
    expect(error).toBe("read failed");
    expect(rows).toHaveLength(2 * PAGE_ROWS);
  });
});
