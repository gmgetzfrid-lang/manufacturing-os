import { describe, expect, it } from "vitest";
import { changeWords, groupsWithPackages, packageChanges, packageCountsLive, packageKeyOf, printedCopyChange, syncPackages } from "@/lib/packageSync";
import { draftPackage, type PackageKit, type ProjectPackages, type WoPackage } from "@/lib/woPackagesCore";
import type { ScopeWO } from "@/lib/woIntake";

const wo = (o: Partial<ScopeWO>): ScopeWO => ({ wo: "400101", what: "Pull and clean bundle", equipment: "2030.01", tag: "E-101", equipmentName: "Overhead Exchanger", category: "Exchanger", notes: "", conditional: false, drafted: false, approved: false, ...o });
const kit: PackageKit = {
  cover: null, toc: null,
  forms: [
    { id: "f1", title: "Flange log", path: "k/1.pdf", name: "1.pdf", pages: 1, for: [] },
    { id: "f2", title: "Exchanger closure", path: "k/2.pdf", name: "2.pdf", pages: 2, for: ["Exchanger"] },
    { id: "f5", title: "Coating record", path: "k/5.pdf", name: "5.pdf", pages: 1, for: ["Coating"] },
  ],
};
const AT = "2027-01-01T00:00:00Z";
const pkgs = (...l: WoPackage[]): ProjectPackages => ({ packages: Object.fromEntries(l.map((p) => [p.key, p])) });

// E-101 has 400101 and 400102 (one package); E-102 has 400201.
const a = wo({});
const b = wo({ wo: "400102", what: "Hydro test" });
const c = wo({ wo: "400201", equipment: "2030.02", tag: "E-102", equipmentName: "Bottoms Exchanger" });
const list = [a, b, c];
const built = pkgs(draftPackage([a, b], kit, AT), draftPackage([c], kit, AT));

describe("packages keep who they are when the list changes", () => {
  it("a re-sorted list keeps each package with its work orders", () => {
    const keys = [...groupsWithPackages([c, b, a], built.packages).keys()];
    expect(keys).toEqual(["400201", "400101"]);
    expect(packageKeyOf([c, b, a], built.packages).get("400102")).toBe("400101");
    // And nothing on the packages changes: their work orders stay in number order.
    expect(syncPackages(built, [c, b, a], AT).changed).toEqual([]);
  });

  it("a work order added ahead of the first, or the first dropped, keeps the package", () => {
    const early = wo({ wo: "400099", what: "Coating repair", category: "Exchanger" });
    expect(packageKeyOf([early, ...list], built.packages).get("400099")).toBe("400101");
    expect(packageKeyOf([b, c], built.packages).get("400102")).toBe("400101");
  });

  it("new equipment has no package and goes by its own first work order", () => {
    const d = wo({ wo: "400301", equipment: "2030.03", tag: "E-103" });
    expect(packageKeyOf([...list, d], built.packages).get("400301")).toBe("400301");
  });
});

describe("drafts take the new list; what changed stays marked", () => {
  it("the same list changes nothing", () => {
    expect(syncPackages(built, list, AT).changed).toEqual([]);
  });

  it("a work order added on the equipment goes on the draft's cover and is marked", () => {
    const d = wo({ wo: "400103", what: "Coating repair" });
    const { next, changed } = syncPackages(built, [a, b, d, c], AT);
    expect(changed).toEqual(["400101"]);
    expect(next.packages["400101"]).toMatchObject({ wos: ["400101", "400102", "400103"], description: "Pull and clean bundle; Hydro test; Coating repair", listChange: { at: AT, was: ["400101", "400102"] } });
    // Synced again with the same list: nothing more.
    expect(syncPackages(next, [a, b, d, c], AT).changed).toEqual([]);
    const [ch] = packageChanges(next, [a, b, d, c], kit);
    expect(ch).toMatchObject({ key: "400101", added: ["400103"], dropped: [], applied: true });
    // The coating work calls for the coating form the package doesn't have.
    expect(ch.addForms.map((f) => f.title)).toEqual(["Coating record"]);
    expect(changeWords(ch)).toBe("+ WO 400103");
  });

  it("dropped and then put back: nothing left to look at", () => {
    const { next } = syncPackages(built, [a, c], AT);
    expect(next.packages["400101"].wos).toEqual(["400101"]);
    expect(packageChanges(next, [a, c], kit).map((x) => changeWords(x))).toEqual(["− WO 400102"]);
    const back = syncPackages(next, list, AT).next;
    expect(back.packages["400101"].wos).toEqual(["400101", "400102"]);
    expect(back.packages["400101"].listChange).toBeUndefined();
    expect(packageChanges(back, list, kit)).toEqual([]);
  });
});

describe("approved, printed and gone packages", () => {
  it("an approved package keeps what was approved and says what moved", () => {
    const ok = pkgs({ ...built.packages["400101"], status: "approved" }, built.packages["400201"]);
    const d = wo({ wo: "400103", what: "Coating repair" });
    expect(syncPackages(ok, [a, b, d, c], AT).changed).toEqual([]);
    const [ch] = packageChanges(ok, [a, b, d, c], kit);
    expect(ch).toMatchObject({ key: "400101", added: ["400103"], applied: false });
    expect(ok.packages["400101"].wos).toEqual(["400101", "400102"]);
  });

  it("equipment gone from the list: its package has no work order left", () => {
    const [ch] = packageChanges(syncPackages(built, [a, b], AT).next, [a, b], kit);
    expect(ch).toMatchObject({ key: "400201", group: null, dropped: ["400201"] });
    expect(changeWords(ch)).toBe("No work order left in the list");
  });

  it("filed packages are the record: never listed", () => {
    const filed = pkgs(built.packages["400101"], { ...built.packages["400201"], status: "filed" });
    expect(packageChanges(filed, [a, b], kit)).toEqual([]);
  });
});

describe("a printed copy against the list", () => {
  const d = wo({ wo: "400103", what: "Coating repair" });
  const printed = (p: WoPackage, at = "2027-01-02T00:00:00Z"): WoPackage => ({ ...p, status: "issued", issuedAt: at });

  it("work orders added after it was printed: the copy is behind", () => {
    const all = pkgs(printed(built.packages["400101"]), built.packages["400201"]);
    const ch = packageChanges(all, [a, b, d, c]).find((x) => x.key === "400101");
    expect(printedCopyChange(all.packages["400101"], ch)).toEqual({ added: ["400103"], dropped: [], gone: false });
  });

  it("updated to the new list and printed again: up to date", () => {
    const p = { ...printed(built.packages["400101"], "2027-01-05T00:00:00Z"), wos: ["400101", "400102", "400103"], listChange: { at: "2027-01-03T00:00:00Z", was: ["400101", "400102"] } };
    const ch = packageChanges(pkgs(p, built.packages["400201"]), [a, b, d, c]).find((x) => x.key === "400101");
    expect(ch?.applied).toBe(true);
    expect(printedCopyChange(p, ch)).toBeNull();
    // Updated but not printed again: still behind.
    const notYet = { ...p, issuedAt: "2027-01-02T00:00:00Z" };
    expect(printedCopyChange(notYet, ch)).toEqual({ added: ["400103"], dropped: [], gone: false });
  });

  it("every work order taken off the list: said as gone", () => {
    const all = pkgs(built.packages["400101"], printed(built.packages["400201"]));
    const ch = packageChanges(all, [a, b]).find((x) => x.key === "400201");
    expect(printedCopyChange(all.packages["400201"], ch)).toEqual({ added: [], dropped: ["400201"], gone: true });
  });

  it("not printed: no copy to be behind", () => {
    const ch = packageChanges(built, [a, b, d, c]).find((x) => x.key === "400101");
    expect(printedCopyChange(built.packages["400101"], ch)).toBeNull();
  });
});

describe("packageCountsLive (built and approved, counted from the packages themselves)", () => {
  const file = { documentId: "d1", label: "PACKAGE-0001", href: "/documents/l1?doc=d1", at: AT };
  // E-101's two work orders with a package file attached and marked
  // approved; E-102 with nothing.
  const filed: ScopeWO[] = [{ ...a, pkg: file, drafted: true, approved: true }, { ...b, pkg: file, drafted: true, approved: true }, c];

  it("an empty list counts nothing", () => {
    expect(packageCountsLive([], {})).toEqual({ total: 0, built: 0, approved: 0 });
    expect(packageCountsLive([], null)).toEqual({ total: 0, built: 0, approved: 0 });
    // Packages left from a list that is gone are not counted.
    expect(packageCountsLive([], built.packages)).toEqual({ total: 0, built: 0, approved: 0 });
  });

  it("a package record wins over the marks on the list", () => {
    // The rows say nothing (not drafted, not approved); the packages do.
    const one = pkgs({ ...built.packages["400101"], status: "approved" }, built.packages["400201"]);
    expect(packageCountsLive(list, one.packages)).toEqual({ total: 2, built: 2, approved: 1 });
    const both = pkgs({ ...built.packages["400101"], status: "issued" }, { ...built.packages["400201"], status: "filed" });
    expect(packageCountsLive(list, both.packages)).toEqual({ total: 2, built: 2, approved: 2 });
  });

  it("a file attached with no record is built, and approved by its marks", () => {
    expect(packageCountsLive(filed, {})).toEqual({ total: 2, built: 1, approved: 1 });
    // The same before the packages are read.
    expect(packageCountsLive(filed)).toEqual({ total: 2, built: 1, approved: 1 });
    // One of its work orders not marked approved: not approved yet.
    const half: ScopeWO[] = [filed[0], { ...b, pkg: file, drafted: true }, c];
    expect(packageCountsLive(half, {})).toEqual({ total: 2, built: 1, approved: 0 });
  });

  it("a draft record counts as a draft, even over approved marks", () => {
    const drafts = pkgs(draftPackage([a, b], kit, AT));
    expect(packageCountsLive(filed, drafts.packages)).toEqual({ total: 2, built: 1, approved: 0 });
  });
});
