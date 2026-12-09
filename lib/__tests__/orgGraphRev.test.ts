// The map shows a document's revision the way the library does: a revision
// the old file-name reader cut out of a word ("Response" → Rev "esponse")
// is not shown. Owner, Dec 9: the map card read "Rev esponse".

import { describe, it, expect, vi } from "vitest";

const DOCS = [
  { id: "erp", document_number: null, title: "1-Emergency Planning and Response ERP", name: "1-Emergency Planning and Response ERP.docx", original_name: null, library_id: "pro", unit_id: null, sheet_number: null, sheet_total: null, status: "Issued", rev: "esponse", revision: null, collection_id: null },
  { id: "psv", document_number: "EP-5-3-10", title: "Relief Valve", name: "EP 5-3-10 - Relief Valve R7.pdf", original_name: null, library_id: "pro", unit_id: null, sheet_number: null, sheet_total: null, status: "Issued", rev: "7", revision: null, collection_id: null },
  { id: "kept", document_number: "P-100", title: "Pump", name: "p100.pdf", original_name: "P-100 Response Plan.pdf", library_id: "pro", unit_id: null, sheet_number: null, sheet_total: null, status: "Issued", rev: "esponse", revision: null, collection_id: null },
];
const ROWS: Record<string, unknown[]> = {
  libraries: [{ id: "pro", name: "Procedures" }],
  documents: DOCS,
};

vi.mock("@/lib/codebook", () => ({ loadCodebook: () => Promise.reject(new Error("none")) }));
vi.mock("@/lib/supabase", () => {
  const builder = (table: string) => {
    const q: Record<string, unknown> = {};
    const self = () => q;
    for (const m of ["select", "eq", "neq", "is", "not", "in", "or", "order", "limit", "range", "filter", "match", "gte", "lte", "maybeSingle", "single"]) q[m] = self;
    q.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
      Promise.resolve({ data: ROWS[table] ?? [], error: null, count: (ROWS[table] ?? []).length }).then(res, rej);
    return q;
  };
  return { supabase: { from: (t: string) => builder(t), rpc: () => Promise.resolve({ data: null, error: null }) } };
});

describe("map document revision", () => {
  it("hides a revision guessed from a word in the file name, keeps a real one", async () => {
    const { buildOrgGraph } = await import("@/lib/orgGraph");
    const g = await buildOrgGraph("o1");
    const rev = (id: string) => g.nodes.find((n) => n.id === `doc:${id}`)?.meta?.rev;
    expect(g.nodes.some((n) => n.id === "doc:erp")).toBe(true);
    expect(rev("erp")).toBeUndefined();
    expect(rev("psv")).toBe("7");
    // The original file name is the one read, when it was kept.
    expect(rev("kept")).toBeUndefined();
  });
});
