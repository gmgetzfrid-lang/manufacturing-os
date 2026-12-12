import { describe, it, expect } from "vitest";
import { blankMaterial, type Material } from "@/lib/materials";
import { allInHandOn, byWorkOrder, delinquent, findAskedLine, missingInfo, woKey } from "@/lib/materialsByWo";

const line = (id: string, extra: Partial<Material>): Material => ({
  ...blankMaterial(null), id, orgId: "o", projectId: "p", createdByName: null, createdAt: Number(id.replace(/\D/g, "")) || 1, updatedByName: null, updatedAt: 1,
  item: "Gasket", spec: "Spiral wound", owner: "Sam", crewOwner: "Lee", status: "ordered", ...extra,
} as Material);
// Dec 1, 2026, noon.
const now = Date.parse("2026-12-01T12:00:00Z");

describe("delinquent material", () => {
  it("not in hand past its need-by date", () => {
    expect(delinquent(line("1", { needBy: "2026-11-30" }), now)).toBe("Needed 11/30, not in hand");
    // In hand: no longer late for need-by, but still to be checked.
    expect(delinquent(line("1", { needBy: "2026-11-30", status: "received" }), now)).toBe("Received, not checked by 11/16");
    expect(delinquent(line("1", { needBy: "2026-11-30", status: "checked" }), now)).toBeNull();
  });
  it("coming after its need-by date", () => {
    expect(delinquent(line("1", { needBy: "2026-12-20", eta: "2026-12-22", verifyBy: "2026-12-18" }), now)).toBe("Comes 12/22, needed 12/20");
  });
  it("not in hand and checked by its verify-by date (need-by less 14 days when none is set)", () => {
    expect(delinquent(line("1", { needBy: "2026-12-10" }), now)).toBe("Not in hand by 11/26");
    expect(delinquent(line("1", { needBy: "2026-12-10", status: "received" }), now)).toBe("Received, not checked by 11/26");
    expect(delinquent(line("1", { needBy: "2026-12-10", status: "checked" }), now)).toBeNull();
  });
  it("short or wrong; used and cancelled lines never are", () => {
    expect(delinquent(line("1", { status: "short" }), now)).toBe("Short or wrong");
    expect(delinquent(line("1", { needBy: "2026-11-01", status: "used" }), now)).toBeNull();
    expect(delinquent(line("1", { needBy: "2026-11-01", status: "cancelled" }), now)).toBeNull();
  });
  it("missing information is its own list, not delinquent", () => {
    const l = line("1", { spec: "", owner: "", needBy: null });
    expect(delinquent(l, now)).toBeNull();
    expect(missingInfo(l, now)).toEqual(["No spec", "No need-by date", "No warehouse owner"]);
  });
});

describe("the register by work order", () => {
  it("a line goes under its work order's number, however it's written", () => {
    expect(woKey("WO 301470")).toBe("301470");
    expect(woKey("301470 - X-2 service")).toBe("301470");
    expect(woKey("Shutdown blinds")).toBe("t:shutdown blinds");
    expect(woKey("  ")).toBe("");
  });
  it("delinquent work orders first, then material still coming, then everything in hand; no work order last", () => {
    const rows = [
      line("1", { workOrder: "300100", status: "received", needBy: "2026-12-20" }),
      line("2", { workOrder: "301470", needBy: "2026-12-30", lineNo: 2 }),
      line("3", { workOrder: "WO 301470", needBy: "2026-11-28", lineNo: 1 }),
      line("4", { workOrder: "301471", needBy: "2026-12-29" }),
      line("5", { workOrder: "", needBy: "2026-11-01" }),
      line("6", { workOrder: "301470", status: "cancelled", lineNo: 0 }),
    ];
    const g = byWorkOrder(rows, now);
    expect(g.map((x) => x.key)).toEqual(["301470", "301471", "300100", ""]);
    const w = g[0];
    // Bill of materials order, cancelled last.
    expect(w.lines.map((l) => l.id)).toEqual(["3", "2", "6"]);
    expect(w).toMatchObject({ live: 2, inHand: 0, needBy: "2026-11-28", allInHand: false });
    expect(w.late.map((l) => l.id)).toEqual(["3"]);
    expect(g[2].allInHand).toBe(true);
    // Lines on no work order are last even when one is late.
    expect(g[3].late.length).toBe(1);
  });
});

describe("the line a notice asks for", () => {
  const rows = [
    line("1", { workOrder: "WO-1001", status: "received" }),
    line("2", { workOrder: "WO-1001", status: "checked" }),
    line("3", { workOrder: "WO-1002", status: "ordered" }),
    line("4", { workOrder: "WO-1002", status: "cancelled" }),
  ];
  it("finds the line, its work order's group, and whether that group is folded as all in hand", () => {
    expect(findAskedLine(rows, "2")).toMatchObject({ line: { id: "2" }, key: woKey("WO-1001"), inHand: true });
    expect(findAskedLine(rows, "3")).toMatchObject({ line: { id: "3" }, key: woKey("WO-1002"), inHand: false });
  });
  it("says so when the line is gone; a group of only cancelled lines isn't in hand", () => {
    expect(findAskedLine(rows, "9")).toBeNull();
    expect(allInHandOn(rows, woKey("WO-1001"))).toBe(true);
    expect(allInHandOn([rows[3]], woKey("WO-1002"))).toBe(false);
  });
});
