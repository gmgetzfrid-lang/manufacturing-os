import { describe, it, expect } from "vitest";
import { rollupFolderCounts, rollupFolderLatest } from "@/lib/folderCounts";

describe("rollupFolderCounts", () => {
  const folders = [
    { id: "piping", parentId: null },
    { id: "stp", parentId: "piping" },
    { id: "ds", parentId: "piping" },
    { id: "valves", parentId: "stp" },
    { id: "civil", parentId: null },
  ];
  it("each folder totals itself plus everything beneath it", () => {
    const direct = new Map<string | null, number>([[null, 2], ["piping", 1], ["stp", 10], ["valves", 5], ["ds", 4], ["civil", 3]]);
    const { totals, libraryTotal } = rollupFolderCounts(folders, direct);
    expect(totals.get("valves")).toBe(5);
    expect(totals.get("stp")).toBe(15);
    expect(totals.get("piping")).toBe(20);
    expect(totals.get("civil")).toBe(3);
    expect(libraryTotal).toBe(25);
  });
  it("empty folders read 0, and a broken parent loop can't hang", () => {
    const loop = [{ id: "a", parentId: "b" }, { id: "b", parentId: "a" }];
    const { totals } = rollupFolderCounts(loop, new Map([["a", 1]]));
    expect(totals.get("a")).toBe(1);
    expect(totals.get("b")).toBe(1);
    expect(rollupFolderCounts([{ id: "x", parentId: null }], new Map()).totals.get("x")).toBe(0);
  });
});

describe("rollupFolderLatest", () => {
  it("a folder's last change counts everything beneath it", () => {
    const folders = [
      { id: "eng", parentId: null },
      { id: "piping", parentId: "eng" },
      { id: "sheets", parentId: "piping" },
      { id: "civil", parentId: "eng" },
      { id: "empty", parentId: null },
    ];
    const latest = rollupFolderLatest(folders, new Map<string | null, number>([["sheets", 300], ["piping", 100], ["civil", 200], [null, 999]]));
    expect(latest.get("sheets")).toBe(300);
    expect(latest.get("piping")).toBe(300);
    expect(latest.get("eng")).toBe(300);
    expect(latest.get("civil")).toBe(200);
    expect(latest.has("empty")).toBe(false);
  });
  it("a broken parent loop can't hang", () => {
    const latest = rollupFolderLatest([{ id: "a", parentId: "b" }, { id: "b", parentId: "a" }], new Map([["a", 5]]));
    expect(latest.get("a")).toBe(5);
    expect(latest.get("b")).toBe(5);
  });
});
