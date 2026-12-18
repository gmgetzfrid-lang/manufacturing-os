import { describe, expect, it } from "vitest";
import { alsoOn, materialsFor, matsSummary, scheduleLine, woFacts, woName } from "@/lib/lookUp";
import type { ScopeWO, WoOnSchedule } from "@/lib/woIntake";
import type { WoPackage } from "@/lib/woPackagesCore";
import type { Material } from "@/lib/materials";

const wo = (over: Partial<ScopeWO>): ScopeWO => ({
  wo: "1001", what: "Pull and clean the bundle", equipment: "100.01", tag: "E-101", equipmentName: "Feed Cooler", category: "Exchanger",
  notes: "", conditional: false, drafted: false, approved: false, ...over,
});
const on = (over: Partial<WoOnSchedule>): WoOnSchedule => ({ name: "Clean E-101", steps: 9, done: 4, started: 5, cancelled: false, owners: [], ...over });
const pkg = (key: string, wos: string[], status: WoPackage["status"]) => ({ key, wos, status, items: [], equipment: "E-101" }) as unknown as WoPackage;
const mat = (over: Partial<Material>): Material => ({
  id: "m1", kind: "material", item: "Gasket", spec: "Spiral wound, CL300", size: "", lineNo: null, corrections: [], specMissing: "", qty: "4",
  workOrder: "1001", owner: "", crewOwner: "", vendor: "", status: "ordered", needBy: null, verifyBy: null, eta: null, etaNote: "",
  question: "", questionAt: null, questionBy: null, createdAt: 1, ...over,
} as unknown as Material);

describe("the work orders as the list has them", () => {
  it("keeps every other column that has something in it", () => {
    const [f] = woFacts([wo({ notes: "Check the baffles", extra: { Priority: "2", " Planner ": " A. Planner ", Blank: "  " } })]);
    expect(f.name).toBe("WO 1001");
    expect(f.notes).toBe("Check the baffles");
    expect(f.pairs).toEqual([["Priority", "2"], ["Planner", "A. Planner"]]);
  });
  it("names a job typed in with no number by its words", () => {
    expect(woName({ wo: "t-abc", what: "Paint the handrail" })).toBe("Paint the handrail");
    expect(woName({ wo: "1002", what: "Anything" })).toBe("WO 1002");
  });
  it("says where each stands on the schedule, and nothing while the schedule isn't read", () => {
    expect(woFacts([wo({})])[0].schedule).toBeNull();
    expect(woFacts([wo({})], {})[0].schedule).toBe("Not on the schedule yet");
    expect(woFacts([wo({})], { "1001": on({}) })[0].schedule).toBe("On the schedule: 4 of 9 steps done");
    expect(scheduleLine(on({ steps: 1, done: 0 }), true)).toBe("On the schedule: 0 of 1 step done");
    expect(scheduleLine(on({ cancelled: true }), true)).toBe("Cancelled on the schedule");
    expect(scheduleLine(on({ steps: 0, done: 0 }), true)).toBe("On the schedule");
  });
});

describe("other work on the same equipment", () => {
  const items = [wo({}), wo({ wo: "1002", what: "Replace the anodes" }), wo({ wo: "1003", what: "Pressure test", equipment: " 100.01 " }), wo({ wo: "1004", what: "Other vessel", equipment: "100.02" }), wo({ wo: "1005", what: "Unit walk", equipment: "" })];
  it("lists the others on it, with where each package stands", () => {
    const got = alsoOn(items, [items[0]], { a: pkg("a", ["1002"], "approved") });
    expect(got).toEqual([
      { wo: "1002", name: "WO 1002", what: "Replace the anodes", status: "Approved" },
      { wo: "1003", name: "WO 1003", what: "Pressure test", status: "No package yet" },
    ]);
  });
  it("leaves out the package's own work orders", () => {
    expect(alsoOn(items, [items[0], items[1]], {}).map((x) => x.wo)).toEqual(["1003"]);
  });
  it("matches nothing for work with no equipment number", () => {
    expect(alsoOn(items, [items[4]], {})).toEqual([]);
    expect(alsoOn(null, [items[0]], null)).toEqual([]);
  });
});

describe("the materials listed for the work", () => {
  const now = Date.parse("2026-06-10T12:00:00Z");
  const register = [
    mat({ id: "a", lineNo: 1, item: "Gasket", spec: "Spiral wound, CL300", qty: "4", size: "2 in" }),
    mat({ id: "b", lineNo: 2, item: "Stud bolts", spec: "", qty: "16", needBy: "2026-06-01" }),
    mat({ id: "c", lineNo: 3, item: "Anode", spec: "", status: "cancelled" }),
    mat({ id: "d", lineNo: 1, item: "Blind", spec: "", workOrder: "1002", status: "received" }),
    mat({ id: "e", item: "Bundle repair", spec: "", kind: "offsite" as Material["kind"] }),
  ];
  it("puts the late lines first and says why", () => {
    const [a, b] = materialsFor(register, ["1001", "1002"], now);
    expect(a.lines.map((l) => l.id)).toEqual(["b", "a"]);
    expect(a.late).toBe(1);
    expect(a.lines[0]).toMatchObject({ qty: "16", what: "Stud bolts", need: "needed 6/1" });
    expect(a.lines[0].late).toMatch(/not in hand/);
    expect(a.lines[1]).toMatchObject({ qty: "4 · 2 in", what: "Gasket, Spiral wound, CL300", status: "Ordered", late: null, need: null });
    expect(b.lines.map((l) => l.id)).toEqual(["d"]);
    expect(matsSummary(a)).toBe("2 items, 1 late");
    expect(matsSummary(b)).toBe("1 item");
  });
  it("says a work order with nothing listed has nothing listed", () => {
    const [x] = materialsFor(register, ["1009"], now);
    expect(x.lines).toEqual([]);
    expect(matsSummary(x)).toBe("Nothing listed");
  });
});
