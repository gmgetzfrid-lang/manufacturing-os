// The package's PDF put together from stand-in files (lib/packageBuild): a
// part that can't be read is said on the copy, and never stops it.
import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { buildPackageCore, type BuildDeps, type BuildInput } from "@/lib/packageBuild";
import { EMPTY_KIT, type PackageKit, type WoPackage } from "@/lib/woPackagesCore";

const RESTRICTED = "it's restricted in the library, so it isn't on this copy. Use the printed one.";
const BLANK = "orgs/o/kit/k1.pdf";

async function sheet(words: string): Promise<Uint8Array> {
  const d = await PDFDocument.create();
  d.addPage([612, 792]).drawText(words, { x: 72, y: 700 });
  return d.save();
}

const pkg: WoPackage = {
  key: "1001", wos: ["1001"], equipment: "E-101", description: "Clean the exchanger", status: "issued", updatedAt: "2026-12-10T14:00:00Z",
  items: [
    { id: "it_form1", kind: "form", title: "Closure check", formId: "k1" },
    { id: "it_draw1", kind: "drawing", title: "P-101", documentId: "doc-1" },
  ],
};
const kitWith = (more: Partial<PackageKit> = {}): PackageKit => ({
  ...EMPTY_KIT,
  forms: [{ id: "k1", title: "Closure check", for: [], path: BLANK, name: "k1.pdf", pages: 1 }],
  ...more,
});
const input = (kit: PackageKit): BuildInput => ({
  orgId: "o", projectId: "p", projectName: "Unit 100", workspace: "Workspace", pkg, kit, tz: "UTC", who: { email: null }, withQr: false, signed: false, copy: "view",
});
/** Stand-ins for the place it runs: the files it can read, and a drawing the library holds back. */
function deps(files: Record<string, Uint8Array>): BuildDeps {
  return {
    fetchStored: async (path) => {
      const f = files[path];
      if (!f) throw new Error("the file is gone");
      return f;
    },
    drawing: async () => { throw new Error(RESTRICTED); },
    materials: async () => [],
    letterhead: async () => null,
    qrStyle: async () => null,
    codes: async () => { throw new Error("no QR on a view copy"); },
    logo: async () => null,
    bakeMarks: null,
  };
}

describe("a package's PDF", () => {
  it("is built with its form, and says which drawing was left out and why", async () => {
    const built = await buildPackageCore(input(kitWith()), deps({ [BLANK]: await sheet("Closure check") }));
    expect(Buffer.from(built.pdf).subarray(0, 5).toString()).toBe("%PDF-");
    expect(built.pages).toBeGreaterThan(2);
    expect(built.problems).toContain(`P-101: ${RESTRICTED}`);
    expect(built.problems.join(" ")).not.toMatch(/kit cover|contents page/);
  });

  it("a kit cover that can't be read doesn't stop it: the copy says it was built without it", async () => {
    const kit = kitWith({ cover: { path: "orgs/o/kit/cover.pdf", name: "cover.pdf", pages: 1 } });
    const built = await buildPackageCore(input(kit), deps({ [BLANK]: await sheet("Closure check") }));
    expect(built.pages).toBeGreaterThan(2);
    expect(built.problems).toContain("The kit cover could not be read. The package was built without it.");
  });

  it("a kit contents page that can't be read doesn't stop it either", async () => {
    const kit = kitWith({ toc: { path: "orgs/o/kit/contents.pdf", name: "contents.pdf", pages: 1 } });
    const built = await buildPackageCore(input(kit), deps({ [BLANK]: await sheet("Closure check") }));
    expect(built.pages).toBeGreaterThan(2);
    expect(built.problems).toContain("The kit contents page could not be read. The package was built without it.");
  });

  it("a blank no longer in the kit, or one whose file is gone, is said and the rest is built", async () => {
    const noForm = await buildPackageCore(input({ ...EMPTY_KIT }), deps({}));
    expect(noForm.problems).toContain("Closure check: the blank is no longer in the kit");
    const gone = await buildPackageCore(input(kitWith()), deps({}));
    expect(gone.problems).toContain("Closure check: the file is gone");
    expect(gone.pages).toBeGreaterThan(0);
  });
});
