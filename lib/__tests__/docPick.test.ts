// "Type to pick a document": what the typed text becomes, how many rows
// are read, and which of them the list shows.
import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { bestDocs, pickDocuments, pickLabel, pickRead, pickTerm } from "@/lib/docPick";

describe("docPick", () => {
  it("a row says its number, else its title, else its file name", () => {
    expect(pickLabel({ document_number: "D-1004", title: "V-4 general arrangement", name: "a.pdf" })).toBe("D-1004");
    expect(pickLabel({ document_number: "", title: "V-4 general arrangement" })).toBe("V-4 general arrangement");
    expect(pickLabel({ name: "a.pdf" })).toBe("a.pdf");
    expect(pickLabel({})).toBe("Document");
  });
  it("wildcards can't come from typing; dots and commas stay", () => {
    expect(pickTerm("  v-4%  ")).toBe("v-4");
    expect(pickTerm("a*b\\c")).toBe("a b c");
    expect(pickTerm("2010.04, rev 2")).toBe("2010.04, rev 2");
    expect(pickTerm("%%")).toBe("");
  });
  it("reads more rows than it shows", () => {
    expect(pickRead(8)).toBe(40);
    expect(pickRead(20)).toBe(100);
  });
  it("shows the rows that hold the tag as a tag first, then as typed; others dropped", () => {
    const rows = [
      { id: "1", document_number: "D-1041", title: "V-41 general arrangement" },
      { id: "2", document_number: "D-1004", title: "V-4 general arrangement" },
      { id: "3", document_number: "D-2001", title: "Valve list rev 4" },
      { id: "4", document_number: "D-1005", title: "V-04 nozzle schedule" },
    ];
    expect(bestDocs(rows, "v4", 8).map((r) => r.id)).toEqual(["2", "4"]);
    expect(bestDocs(rows, "v-4", 8).map((r) => r.id).slice(0, 2)).toEqual(["2", "4"]);
    expect(bestDocs(rows, "v-4", 8).map((r) => r.id)).toContain("1");       // holds "v-4" as typed
    expect(bestDocs(rows, "v-4", 8).map((r) => r.id)).not.toContain("3");
    expect(bestDocs(rows, "v4", 1).map((r) => r.id)).toEqual(["2"]);
  });
  it("under two characters asks nothing; a failed read is no rows", async () => {
    expect(await pickDocuments("org", "v")).toEqual([]);
    expect(await pickDocuments("org", " % ")).toEqual([]);
    expect(await pickDocuments("org", "v4")).toEqual([]);                     // the mocked client can't read
  });
});
