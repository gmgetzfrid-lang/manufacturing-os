import { describe, it, expect } from "vitest";
import { buildAssetIndex, bareTag, typedAssets } from "@/lib/find/assetMatch";

const reg = [
  { id: "v101", tag: "V-101", code: "1020.101", unit_code: "10" },
  { id: "p101a", tag: "P-101A", unit_code: "10" },
  { id: "p101b", tag: "P-101B", unit_code: "10" },
  { id: "x35", tag: "10-X-35", unit_code: "10" },
  { id: "e22", tag: "E-22", unit_code: "20" },
];
const idx = buildAssetIndex(reg, ["10", "20"]);

describe("asset matcher", () => {
  it("exact spelling, any punctuation", () => {
    expect(idx.best("v101")?.asset.id).toBe("v101");
    expect(idx.best("V 101")?.tier).toBe("exact");
  });
  it("unit prefix dropped by the person", () => {
    const m = idx.best("X-35");
    expect(m?.asset.id).toBe("x35");
    expect(m?.tier).toBe("prefix");
  });
  it("unit prefix added by the person", () => {
    const m = idx.best("10-V-101");
    expect(m?.asset.id).toBe("v101");
    expect(m?.via).toContain("10");
  });
  it("site code", () => {
    expect(idx.best("1020.101")?.tier).toBe("code");
  });
  it("train letter left off names both trains", () => {
    const l = idx.find("P-101");
    expect(l.map((m) => m.asset.id).sort()).toEqual(["p101a", "p101b"]);
    expect(l[0].tier).toBe("suffix");
  });
  it("one character off on a long enough tag", () => {
    expect(idx.best("P-10IA")?.asset.id).toBe("p101a");
    expect(idx.best("P-10IA")?.tier).toBe("close");
  });
  it("nothing for a different thing", () => {
    expect(idx.best("FE-9")).toBeNull();
    expect(idx.find("")).toEqual([]);
  });
  it("a vessel or reactor tag typed in a line is asked of the registry, any way it's typed", () => {
    const reg2 = [...reg, { id: "v4", tag: "V-4", unit_code: "20" }, { id: "r101", tag: "R-101", unit_code: "20" }, { id: "v41", tag: "V-41", unit_code: "20" }, { id: "t07", tag: "T-07", unit_code: "20" }];
    const idx2 = buildAssetIndex(reg2, ["10", "20"]);
    const ids = (q: string) => typedAssets(idx2, reg2, q).map((m) => m.asset.id);
    for (const q of ["v4", "V-4", "v 4", "V-04", "v4 datasheet"]) expect(ids(q), q).toEqual(["v4"]);
    expect(ids("r101")).toEqual(["r101"]);
    expect(ids("v41 and r-101")).toEqual(["v41", "r101"]);
    // A tag typed with a space, and one the registry keeps with its zeros.
    expect(ids("p 101")).toEqual(["p101a", "p101b"]);
    expect(ids("t7")).toEqual(["t07"]);
    // Never a near miss, a revision, or a line with no tag in it.
    expect(ids("v5")).toEqual([]);
    expect(ids("rev 4")).toEqual([]);
    expect(ids("datasheet for the tower")).toEqual([]);
  });
  it("bareTag reads a known unit before a generic digit run", () => {
    expect(bareTag("20E22", ["20"])).toEqual({ bare: "E22", unit: "20" });
    expect(bareTag("7E22", [])).toEqual({ bare: "E22", unit: "7" });
    expect(bareTag("E22", ["20"])).toEqual({ bare: "E22", unit: null });
  });
});
