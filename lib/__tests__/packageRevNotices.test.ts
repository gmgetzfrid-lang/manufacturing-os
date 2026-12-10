import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/lib/notify/dispatch", () => ({ emit: vi.fn() }));

import { printedWithOld, staleWords } from "@/lib/packageRevNotices";
import { emailEventFor, emailWanted } from "@/lib/emailPrefs";

const pkg = (key: string, status: string, rev: string | null, doc = "d1") => ({
  key, wos: [key.replace("p", "")], equipment: "E-101", status, issuedBy: "planner@example.com",
  items: [{ id: "i1", kind: "form", title: "Flange log" }, { id: "i2", kind: "drawing", title: "Exchanger GA", documentId: doc, rev }],
});

describe("printedWithOld", () => {
  const all = { packages: {
    p1001: pkg("p1001", "issued", "A"),
    p1002: pkg("p1002", "issued", "B"),
    p1003: pkg("p1003", "approved", "A"),
    p1004: pkg("p1004", "filed", "A"),
    p1005: pkg("p1005", "issued", "A", "other"),
  } } as never;

  it("finds printed packages carrying an older revision of the document", () => {
    const got = printedWithOld("proj", all, "d1", "B");
    expect(got.map((s) => s.key)).toEqual(["p1001"]);
    expect(got[0]).toMatchObject({ projectId: "proj", label: "WO 1001", printedRev: "A", issuedBy: "planner@example.com" });
  });

  it("leaves out approved (prints current anyway), filed (closed) and other documents", () => {
    expect(printedWithOld("proj", all, "d1", "C").map((s) => s.key)).toEqual(["p1001", "p1002"]);
  });

  it("copes with nothing stored", () => {
    expect(printedWithOld("proj", null, "d1", "B")).toEqual([]);
  });
});

describe("staleWords", () => {
  const one = [{ projectId: "p", key: "k", label: "WO 1001", printedRev: "A", issuedBy: null }];
  it("one package: names it and both revisions", () => {
    const w = staleWords("E-101 GA", "B", one);
    expect(w.title).toBe("Print again: WO 1001");
    expect(w.body).toContain("rev B");
    expect(w.body).toContain("rev A");
  });
  it("many: counts them and lists the first few", () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...one[0], key: `k${i}`, label: `WO 100${i}` }));
    const w = staleWords("E-101 GA", "B", many);
    expect(w.title).toBe("Print again: 6 packages have the old E-101 GA");
    expect(w.body).toContain("and 2 more");
    expect(w.body).toContain("(they have rev A)");
  });
});

describe("emailEventFor: email only what needs someone", () => {
  it("named owner and a scan to review go by email", () => {
    expect(emailEventFor("material_assigned")).toBe("material_assigned");
    expect(emailEventFor("package_return")).toBe("package_return");
    expect(emailEventFor("package_return_abuse")).toBe("package_return");
  });
  it("delivered or short goes; ordered and checked stay on the bell", () => {
    expect(emailEventFor("material_status", { status: "received" })).toBe("material_delivered");
    expect(emailEventFor("material_status", { status: "short" })).toBe("material_delivered");
    expect(emailEventFor("material_status", { status: "ordered" })).toBeNull();
    expect(emailEventFor("material_status", { status: "checked" })).toBeNull();
  });
  it("a reminder goes when it's due today or late, not 3 days ahead", () => {
    expect(emailEventFor("material_verify", { stage: "2026-12-10:today" })).toBe("material_reminder");
    expect(emailEventFor("material_verify", { stage: "2026-12-01:late1" })).toBe("material_reminder");
    expect(emailEventFor("material_verify", { stage: "2026-12-13:soon" })).toBeNull();
    expect(emailEventFor("material_verify", { stages: { a: "2026-12-13:soon", b: "2026-12-10:today" } })).toBe("material_reminder");
    expect(emailEventFor("material_verify", { stages: { a: "2026-12-13:soon" } })).toBeNull();
  });
  it("everything else stays on the bell", () => {
    expect(emailEventFor("ticket_comment")).toBeNull();
  });
});

describe("emailWanted: the new kinds follow the person's settings", () => {
  it("each follows its own switch", () => {
    expect(emailWanted({ email_on_assignment: false }, "material_assigned")).toBe(false);
    expect(emailWanted({ email_on_assignment: false }, "package_return")).toBe(false);
    expect(emailWanted({ email_on_status_change: false }, "material_delivered")).toBe(false);
    expect(emailWanted({ email_on_sla_warning: false }, "material_reminder")).toBe(false);
    expect(emailWanted({ email_on_sla_warning: false }, "material_assigned")).toBe(true);
    expect(emailWanted(null, "material_reminder")).toBe(true);
  });
});
