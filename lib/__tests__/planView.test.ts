import { describe, it, expect } from "vitest";
import { isPlanPart, PLAN_PARTS } from "@/lib/planView";
import { packageStepDo, PACKAGE_STEP_JOBS, type PackageStepFacts, type ScopePart } from "@/lib/planningPath";

describe("the parts of the Plan tab", () => {
  it("knows its four parts", () => {
    expect(PLAN_PARTS).toEqual(["overview", "scope", "tasks", "needs"]);
    for (const p of PLAN_PARTS) expect(isPlanPart(p)).toBe(true);
  });
  it("turns away anything else (a link can say anything)", () => {
    // "packages" is the word in links; the page turns it into "scope" first.
    for (const v of ["packages", "Scope", " scope", "", null, undefined, 1, {}, ["scope"]]) expect(isPlanPart(v)).toBe(false);
  });
});

// Every mix of what can be left to do on the packages.
const FACTS: PackageStepFacts[] = [];
for (const missing of [0, 3]) for (const kitEmpty of [false, true]) for (const drafts of [0, 2]) for (const without of [false, true]) for (const approved of [0, 4])
  FACTS.push({ missing, kitEmpty, drafts, without, approved, n: 4 });
const AWAY: ScopePart[] = ["path", "none"];
const AT_LIST: ScopePart[] = ["list", "all"];
const f = (o: Partial<PackageStepFacts>): PackageStepFacts => ({ missing: 0, kitEmpty: false, drafts: 0, without: false, approved: 0, n: 4, ...o });

describe("the packages' next-step button, by where it is drawn", () => {
  it("away from the Packages list it never does the job itself", () => {
    for (const part of AWAY) for (const x of FACTS) {
      const d = packageStepDo(part, x);
      expect(d === null || !PACKAGE_STEP_JOBS.includes(d)).toBe(true);
    }
  });
  it("away from the list it opens the list where the list would do the job", () => {
    for (const part of AWAY) {
      expect(packageStepDo(part, f({ missing: 3 }))).toBe("open-build");
      expect(packageStepDo(part, f({ drafts: 2 }))).toBe("open-approve");
      expect(packageStepDo(part, f({ without: true }))).toBe("open-attach");
    }
  });
  it("on the Packages list it builds, then checks the drafts, then attaches", () => {
    for (const part of AT_LIST) {
      expect(packageStepDo(part, f({ missing: 3, drafts: 2, without: true }))).toBe("build");
      expect(packageStepDo(part, f({ drafts: 2, without: true }))).toBe("check");
      expect(packageStepDo(part, f({ without: true }))).toBe("attach");
    }
  });
  it("an empty kit comes first on every part", () => {
    for (const part of [...AWAY, ...AT_LIST]) expect(packageStepDo(part, f({ missing: 3, kitEmpty: true, drafts: 2 }))).toBe("kit");
    // An empty kit with nothing to build is not asked for.
    expect(packageStepDo("list", f({ kitEmpty: true, drafts: 2 }))).toBe("check");
  });
  it("nothing to build, check or attach: approve what is left, or nothing", () => {
    for (const part of [...AWAY, ...AT_LIST]) {
      expect(packageStepDo(part, f({ approved: 3 }))).toBe("approve");
      expect(packageStepDo(part, f({ approved: 4 }))).toBeNull();
      expect(packageStepDo(part, f({ n: 0 }))).toBeNull();
    }
  });
});
