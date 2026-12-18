import { describe, expect, it } from "vitest";
import { ownedPaths } from "@/lib/packageItemFiles";
import { workingPaths, type PkgItem, type WoPackage } from "@/lib/woPackagesCore";

const copy = (path: string) => ({ path, pages: 1, at: "2026-12-01T00:00:00Z", by: "A. Planner", via: "app" as const });

describe("the stored files a page owns", () => {
  it("its own file, the copy in its place and the earlier copies kept under it", () => {
    const sketch: PkgItem = { id: "b", kind: "file", title: "Sketch", path: "p/b.pdf", signed: copy("p/b-2.pdf"), history: [copy("p/b-1.pdf")] };
    expect(ownedPaths(sketch).sort()).toEqual(["p/b-1.pdf", "p/b-2.pdf", "p/b.pdf"]);
  });
  it("a form's blank is the kit's, a drawing is the library's, a borrowed photo is the registry's", () => {
    expect(ownedPaths({ id: "a", kind: "form", title: "Checklist", formId: "f1", signed: copy("p/a-signed.pdf") })).toEqual(["p/a-signed.pdf"]);
    expect(ownedPaths({ id: "c", kind: "drawing", title: "D-1004", documentId: "d1" })).toEqual([]);
    expect(ownedPaths({ id: "d", kind: "photo", title: "E-22 nameplate", path: "assets/e22/1.jpg", shared: true })).toEqual([]);
  });
  it("names each file once (a copy put back into place is in the history too)", () => {
    const again: PkgItem = { id: "b", kind: "file", title: "Sketch", path: "p/b.pdf", signed: copy("p/b-1.pdf"), history: [copy("p/b-1.pdf"), copy("p/b-2.pdf")] };
    expect(ownedPaths(again).sort()).toEqual(["p/b-1.pdf", "p/b-2.pdf", "p/b.pdf"]);
    const pkg = { key: "wo-1001", wos: ["1001"], equipment: "E-22", description: "", status: "filed", items: [again] } as WoPackage;
    expect(workingPaths(pkg).sort()).toEqual(["p/b-1.pdf", "p/b-2.pdf", "p/b.pdf"]);
  });
});
