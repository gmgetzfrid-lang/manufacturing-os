import { describe, it, expect } from "vitest";
import { acceptPending, putCopyBack, replaceable, undoAccept, type PendingReturn, type PkgItem, type WoPackage } from "@/lib/woPackagesCore";

// Dec 10: a copy sent from the field could only take a form's place; a
// newer copy of anything else went in as extra pages. Every name here is
// made up.
const sent = (id: string, itemId: string, path: string): PendingReturn => ({
  id, itemId, title: "Sent copy", path, pages: 1, bytes: 1000, at: "2026-12-10T17:32:00Z", from: { name: "Sam Fitter", company: "Example Co", via: "qr" },
});
const items: PkgItem[] = [
  { id: "it_form", kind: "form", title: "Hydro test record", formId: "f1" },
  { id: "it_ref", kind: "form", title: "Torque table", formId: "f2", ref: true },
  { id: "it_dwg", kind: "drawing", title: "P-101 piping plan", documentId: "d1", versionId: "v1", rev: "B" },
  { id: "it_file", kind: "file", title: "Blind list", path: "orig/blinds.pdf", pages: 1 },
  { id: "it_photo", kind: "photo", title: "Nameplate", path: "orig/plate.jpg" },
  { id: "it_cover", kind: "photo", title: "Overview", path: "orig/cover.jpg", cover: true },
];
const pkg = (over: Partial<WoPackage> = {}): WoPackage => ({ key: "WO-1001", wos: ["WO-1001"], equipment: "E-101", description: "", status: "issued", items, ...over } as WoPackage);
const item = (p: WoPackage, id: string) => p.items.find((i) => i.id === id)!;

describe("which pages a copy from the field can take the place of", () => {
  it("forms, drawings, files and page photos; not reference sheets or cover photos", () => {
    expect(items.filter(replaceable).map((i) => i.id)).toEqual(["it_form", "it_dwg", "it_file", "it_photo"]);
  });
});

describe("a copy accepted in a page's place", () => {
  it("a newer copy of a file takes its place, the original stays, and Undo puts it back", () => {
    const x = sent("pr_1", "it_file", "back/blinds-v2.pdf");
    const after = acceptPending(pkg({ pending: [x] }), "pr_1", "lead@example.test");
    expect(after.items).toHaveLength(items.length);
    expect(item(after, "it_file")).toMatchObject({ path: "orig/blinds.pdf", signed: { path: "back/blinds-v2.pdf", pendingId: "pr_1" } });
    expect(after.pending).toEqual([]);
    const undone = undoAccept(after, x);
    expect(item(undone, "it_file").signed).toBeUndefined();
    expect(undone.items).toHaveLength(items.length);
    expect(undone.pending).toEqual([x]);
  });
  it("a marked-up drawing keeps the drawing's place and revision; a second copy keeps the first", () => {
    let p = acceptPending(pkg({ pending: [sent("pr_1", "it_dwg", "back/a.pdf"), sent("pr_2", "it_dwg", "back/b.pdf")] }), "pr_1", "lead");
    p = acceptPending(p, "pr_2", "lead");
    expect(item(p, "it_dwg")).toMatchObject({ documentId: "d1", rev: "B", signed: { path: "back/b.pdf" }, history: [{ path: "back/a.pdf" }] });
    // Copies puts the first one back; nothing is lost.
    const back = putCopyBack(p, "it_dwg", "back/a.pdf");
    expect(item(back, "it_dwg")).toMatchObject({ signed: { path: "back/a.pdf" }, history: [{ path: "back/b.pdf" }] });
  });
  it("pages sent as new still come in as pages of their own, and Undo takes them out", () => {
    const x = sent("pr_1", "add", "back/chart.pdf");
    const after = acceptPending(pkg({ pending: [x] }), "pr_1", "lead");
    expect(after.items).toHaveLength(items.length + 1);
    expect(undoAccept(after, x).items).toHaveLength(items.length);
  });
  it("a page added from the field and later replaced keeps the first copy when the replacement is undone", () => {
    const first = sent("pr_1", "add", "back/chart.pdf");
    let p = acceptPending(pkg({ pending: [first] }), "pr_1", "lead");
    const added = p.items[p.items.length - 1];
    const second = sent("pr_2", added.id, "back/chart-2.pdf");
    p = acceptPending({ ...p, pending: [second] }, "pr_2", "lead");
    const undone = undoAccept(p, second);
    expect(undone.items.find((i) => i.id === added.id)).toMatchObject({ path: "back/chart.pdf", signed: { path: "back/chart.pdf" } });
  });
  it("a reference sheet or a cover photo can't be replaced: the copy comes in as new pages", () => {
    const p = acceptPending(pkg({ pending: [sent("pr_1", "it_ref", "back/x.pdf"), sent("pr_2", "it_cover", "back/y.pdf")] }), "pr_1", "lead");
    expect(item(p, "it_ref").signed).toBeUndefined();
    expect(p.items).toHaveLength(items.length + 1);
    const q = acceptPending(p, "pr_2", "lead");
    expect(item(q, "it_cover").signed).toBeUndefined();
    expect(q.items).toHaveLength(items.length + 2);
  });
});
