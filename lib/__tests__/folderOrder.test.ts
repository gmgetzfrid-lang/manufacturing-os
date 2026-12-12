// Folders in counting order (owner, Dec 8: the library listed 1, 10, 11,
// 2), with a folder's hand-set place first.

import { describe, it, expect } from "vitest";
import { FOLDER_SORT_CHOICES, compareFolders, naturalCompare, nextFolderSort, sortFolders } from "@/lib/folderOrder";

describe("folder order", () => {
  it("counts numbers as numbers", () => {
    const names = ["10 Piping", "2 Vessels", "1 General", "11 Tanks", "Data Sheets", "data sheets b"];
    expect([...names].sort(naturalCompare)).toEqual(["1 General", "2 Vessels", "10 Piping", "11 Tanks", "Data Sheets", "data sheets b"]);
    expect(["EP-10-10", "EP-10-2", "EP-5"].sort(naturalCompare)).toEqual(["EP-5", "EP-10-2", "EP-10-10"]);
  });
  it("puts hand-set places first, in their order, then the rest by name", () => {
    const f = [
      { name: "2 B", sortOrder: null }, { name: "10 C", sortOrder: 1 }, { name: "1 A" }, { name: "Z", sortOrder: 0 },
    ];
    expect([...f].sort(compareFolders).map((x) => x.name)).toEqual(["Z", "10 C", "1 A", "2 B"]);
  });
  it("is stable for names that differ only in case", () => {
    expect(naturalCompare("abc", "ABC")).not.toBe(0);
    expect(naturalCompare("abc", "abc")).toBe(0);
  });
});

describe("the library's folder table sort", () => {
  const rows = [
    { name: "10 - Material", files: 5, changed: 300 },
    { name: "2 - Documentation", files: 40, changed: null },
    { name: "1 - Index", files: 5, changed: 100 },
  ];
  const val = (f: (typeof rows)[number], k: string) => (k === "files" ? f.files : k === "changed" ? f.changed : null);
  it("as filed is counting order", () => {
    expect(sortFolders(rows, null, val).map((r) => r.name)).toEqual(["1 - Index", "2 - Documentation", "10 - Material"]);
  });
  it("by name either way, in counting order", () => {
    expect(sortFolders(rows, { key: "name", dir: "desc" }, val).map((r) => r.name)).toEqual(["10 - Material", "2 - Documentation", "1 - Index"]);
  });
  it("by count, ties in filed order", () => {
    expect(sortFolders(rows, { key: "files", dir: "desc" }, val).map((r) => r.name)).toEqual(["2 - Documentation", "1 - Index", "10 - Material"]);
  });
  it("a folder with no date goes last both ways", () => {
    expect(sortFolders(rows, { key: "changed", dir: "desc" }, val).map((r) => r.name)).toEqual(["10 - Material", "1 - Index", "2 - Documentation"]);
    expect(sortFolders(rows, { key: "changed", dir: "asc" }, val).map((r) => r.name)).toEqual(["1 - Index", "10 - Material", "2 - Documentation"]);
  });
  it("a column click goes first way, other way, then back to as filed", () => {
    const a = nextFolderSort(null, "changed");
    expect(a).toEqual({ key: "changed", dir: "desc" });
    const b = nextFolderSort(a, "changed");
    expect(b).toEqual({ key: "changed", dir: "asc" });
    expect(nextFolderSort(b, "changed")).toBeNull();
    expect(nextFolderSort(b, "name")).toEqual({ key: "name", dir: "asc" });
  });
  it("the Sort picker can name every order a column header sets", () => {
    const choice = (s: { key: string; dir: string }) => FOLDER_SORT_CHOICES.find((c) => c.v === `${s.key}-${s.dir}`);
    expect(FOLDER_SORT_CHOICES.find((c) => c.v === "")?.sort).toBeNull();
    for (const key of ["name", "files", "subfolders", "changed", "created"] as const) {
      // A header's clicks: its first way, the other way, then as filed.
      const first = nextFolderSort(null, key)!;
      const second = nextFolderSort(first, key)!;
      expect(nextFolderSort(second, key)).toBeNull();
      for (const s of [first, second]) expect(choice(s)?.sort, `${s.key} ${s.dir}`).toEqual(s);
    }
    // No two choices share a value or their words.
    expect(new Set(FOLDER_SORT_CHOICES.map((c) => c.v)).size).toBe(FOLDER_SORT_CHOICES.length);
    expect(new Set(FOLDER_SORT_CHOICES.map((c) => c.label)).size).toBe(FOLDER_SORT_CHOICES.length);
  });
});
