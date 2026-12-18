import { describe, expect, it } from "vitest";
import { packageNext, packageStrip, type PackageStands } from "@/lib/packageNext";

const base: PackageStands = { status: "draft", waiting: 0, stepOut: true, items: 4, forms: 3, formsOut: 3 };
const strip = (x: PackageStands) => packageStrip({ ...x, coverDone: false, coverWord: "No photo", stepOutWord: x.stepOut ? "5 steps" : "Not written", printedWord: "Printed Dec 1" }, packageNext(x));

describe("the one main button on a package", () => {
  it("a draft with no step-out: write it (never Approve first)", () => {
    expect(packageNext({ ...base, stepOut: false })?.label).toBe("Write the step-out");
  });
  it("a draft with a step-out and nothing in it: add pages", () => {
    expect(packageNext({ ...base, items: 0 })?.kind).toBe("add");
  });
  it("a draft that's built: approve", () => {
    expect(packageNext(base)?.label).toBe("Approve");
  });
  it("approved: print", () => {
    expect(packageNext({ ...base, status: "approved" })?.label).toBe("Print for the field");
  });
  it("printed with forms still out: getting them in is the job, not filing", () => {
    const n = packageNext({ ...base, status: "issued", formsOut: 2 });
    expect(n?.kind).toBe("signed");
    expect(n?.why).toContain("1 of 3 forms signed back");
  });
  it("printed with every form back: file it", () => {
    expect(packageNext({ ...base, status: "issued", formsOut: 0 })?.kind).toBe("file");
  });
  it("printed with no forms that come back: file it", () => {
    expect(packageNext({ ...base, status: "issued", forms: 0, formsOut: 0 })?.kind).toBe("file");
  });
  it("printed, then changed: print again comes before the forms and the filing", () => {
    expect(packageNext({ ...base, status: "issued", changed: true })?.label).toBe("Print again");
    expect(packageNext({ ...base, status: "issued", formsOut: 0, changed: true })?.kind).toBe("reprint");
    // Only a printed package can be out of date in the field.
    expect(packageNext({ ...base, status: "approved", changed: true })?.kind).toBe("print");
    const parts = strip({ ...base, status: "issued", changed: true });
    expect(parts.find((p) => p.id === "print")).toMatchObject({ done: false, here: true });
  });
  it("a scan waiting comes first, whatever the state", () => {
    expect(packageNext({ ...base, waiting: 1 })?.label).toBe("Review the scan");
    expect(packageNext({ ...base, status: "issued", formsOut: 0, waiting: 3 })?.label).toBe("Review 3 scans");
  });
  it("filed: nothing left", () => {
    expect(packageNext({ ...base, status: "filed", waiting: 2 })).toBeNull();
  });
});

describe("the steps strip agrees with the button", () => {
  it("marks one part at most as where you are, and it's the button's part", () => {
    const cases: PackageStands[] = [
      { ...base, stepOut: false }, { ...base, items: 0 }, base, { ...base, status: "approved" },
      { ...base, status: "issued", formsOut: 2 }, { ...base, status: "issued", formsOut: 0 }, { ...base, status: "filed", formsOut: 0 },
    ];
    for (const c of cases) expect(strip(c).filter((p) => p.here).length).toBeLessThanOrEqual(1);
    expect(strip({ ...base, stepOut: false }).find((p) => p.here)?.id).toBe("stepout");
    expect(strip(base).find((p) => p.here)?.id).toBe("print");
    expect(strip({ ...base, status: "issued", formsOut: 2 }).find((p) => p.here)?.id).toBe("back");
  });
  it("a cover with no photo is never where you are: the photo is a choice", () => {
    expect(strip({ ...base, stepOut: false })[0]).toMatchObject({ id: "cover", done: false, here: false });
  });
  it("shows the signed forms only once it's printed and has forms that come back", () => {
    expect(strip(base).some((p) => p.id === "back")).toBe(false);
    expect(strip({ ...base, status: "issued" }).find((p) => p.id === "back")?.meta).toBe("0 of 3 forms");
    expect(strip({ ...base, status: "issued", forms: 0, formsOut: 0 }).some((p) => p.id === "back")).toBe(false);
  });
  it("every title fits a narrow phone (two words at most)", () => {
    for (const p of strip({ ...base, status: "issued" })) expect(p.title.split(" ").length).toBeLessThanOrEqual(2);
  });
});
