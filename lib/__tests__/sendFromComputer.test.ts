import { describe, it, expect, beforeAll } from "vitest";
import { PDFDocument, PDFDict, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";
import { formCodeIn, groupPages, matchByName, pageWords } from "@/lib/returnSort";
import { formPdf, type PackMeta } from "@/lib/packagePdf";

const forms = [
  { id: "it_a1b2c3d", title: "Exchanger closure" },
  { id: "it_e4f5g6h", title: "Closure checklist" },
  { id: "it_k7m8n9p", title: "Hydro test record" },
];

/** Every content stream a page draws, its XObjects' too, as text. */
function drawnText(doc: PDFDocument, pageIndex: number): string {
  const page = doc.getPage(pageIndex);
  const out: string[] = [];
  const decode = (s: unknown) => { if (s instanceof PDFRawStream) out.push(Buffer.from(decodePDFRawStream(s).decode()).toString("latin1")); };
  const c = page.node.Contents();
  if (c && "size" in c) for (let i = 0; i < c.size(); i++) decode(c.lookup(i)); else decode(c);
  const xo = page.node.Resources()?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  for (const k of xo?.keys() ?? []) decode(xo!.lookup(k));
  return out.join("\n");
}

describe("the short code for a computer", () => {
  beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key"; process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "dummy"; });
  const link = "0f8fad5b-d9cb-469f-a165-70867728950e";

  it("is the work order and 6 letters and numbers, new with each stopped QR", async () => {
    const { deskCode } = await import("@/lib/packageReturnsServer");
    const v1 = deskCode(link, "301470");
    expect(v1).toMatch(/^301470-[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(deskCode(link, "301470")).toBe(v1);
    expect(deskCode(link, "301470", 2)).not.toBe(v1);
    expect(deskCode(link, "301471")).not.toBe(v1);
    // A key no one could type gets none.
    expect(deskCode(link, "X 2 / VGO")).toBeNull();
  });

  it("reads back however it's typed: spaces, no dash, small letters, O for 0, I or L for 1", async () => {
    const { deskCode, readDeskCode } = await import("@/lib/packageReturnsServer");
    const code = deskCode(link, "301470")!;
    const check = code.slice(-6);
    expect(readDeskCode(code)).toEqual({ key: "301470", check });
    expect(readDeskCode(` 301470 ${check.toLowerCase()} `)).toEqual({ key: "301470", check });
    expect(readDeskCode(`301470${check}`)).toEqual({ key: "301470", check });
    expect(readDeskCode("301470-K0Q1MD")).toEqual(readDeskCode("301470-kOqLmd"));
    expect(readDeskCode("301470-K0Q1MU")).toBeNull(); // no U in the alphabet
    expect(readDeskCode("K7Q4MD")).toBeNull(); // no work order
  });
});

describe("sorting files filled in on a computer", () => {
  it("finds the form code in a page's text, even run together with what follows", () => {
    expect(formCodeIn("Page 1 of 2\npkgform:301470:it_a1b2c3d\nSignature")).toEqual({ key: "301470", itemId: "it_a1b2c3d" });
    expect(formCodeIn("Page 1 of 2pkgform:301470:it_a1b2c3dsignature", forms.map((f) => f.id))).toEqual({ key: "301470", itemId: "it_a1b2c3d" });
    expect(formCodeIn("p k g f o r m : 3 0 1 4 7 0 : i t _ a 1 b 2 c 3 d", forms.map((f) => f.id))).toEqual({ key: "301470", itemId: "it_a1b2c3d" });
    expect(formCodeIn("no code here")).toBeNull();
    expect(formCodeIn(null)).toBeNull();
  });

  it("matches a file's name to a form's title only when it's clear", () => {
    expect(matchByName("301470 Hydro test record - signed.pdf", forms)?.id).toBe("it_k7m8n9p");
    // Both "closure" titles are in the name: the one with more of its words.
    expect(matchByName("Closure checklist final.pdf", forms)?.id).toBe("it_e4f5g6h");
    expect(matchByName("closure.pdf", forms)).toBeNull();
    expect(matchByName("scan0042.pdf", forms)).toBeNull();
  });

  it("splits a PDF by form, with the pages that have no code as one more piece", () => {
    expect(groupPages(["k:a", "k:a", null])).toEqual([{ code: "k:a", pages: [0, 1, 2] }]);
    expect(groupPages([null, null])).toEqual([{ code: null, pages: [0, 1] }]);
    expect(groupPages(["k:a", "k:b", "k:a", null, "k:b"])).toEqual([
      { code: "k:a", pages: [0, 2] }, { code: "k:b", pages: [1, 4] }, { code: null, pages: [3] },
    ]);
    expect(pageWords([0, 1, 2, 4, 6, 7])).toBe("1-3, 5, 7-8");
  });
});

describe("a blank form on its own", () => {
  it("carries its code as hidden text and in the file's keywords, on every page", async () => {
    const blank = await PDFDocument.create();
    for (const n of [1, 2]) blank.addPage([612, 792]).drawText(`Closure sheet ${n}`, { x: 72, y: 700 });
    const meta: PackMeta = { workspace: "Kern Energy", project: "Crude Unit TA", wos: ["301470"], equipment: "X-2 VGO Cooler", description: "", printedAt: new Date("2026-12-04T18:00:00Z"), timeZone: "America/Los_Angeles" };
    const code = "pkgform:301470:it_a1b2c3d";
    const out = await PDFDocument.load(await formPdf(meta, { id: "it_a1b2c3d", title: "Exchanger closure", kind: "form", bytes: await blank.save(), mime: "application/pdf", qr: code }));
    expect(out.getPageCount()).toBe(2);
    expect(out.getKeywords()).toContain(code);
    expect(out.getTitle()).toMatch(/Exchanger closure/);
    const hex = Buffer.from(code, "latin1").toString("hex").toUpperCase();
    for (const i of [0, 1]) expect(drawnText(out, i).toUpperCase()).toContain(hex);
  });
});

describe("what someone typed on a PDF survives the clean-up", () => {
  beforeAll(() => { process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key"; process.env.NEXT_PUBLIC_SUPABASE_URL ??= "https://x.supabase.co"; process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= "dummy"; });

  it("a filled-in field is printed onto the page before the fields go", async () => {
    const { cleanToPdf } = await import("@/lib/returnsGuard");
    const doc = await PDFDocument.create();
    const page = doc.addPage([612, 792]);
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const tf = doc.getForm().createTextField("torque");
    tf.setText("Torqued 450 ft-lb");
    tf.addToPage(page, { x: 72, y: 600, width: 300, height: 24, font });
    const out = await cleanToPdf(await doc.save());
    expect("pdf" in out).toBe(true);
    if (!("pdf" in out)) return;
    const back = await PDFDocument.load(out.pdf);
    expect(back.getPage(0).node.get(PDFName.of("Annots"))).toBeUndefined();
    const hex = Buffer.from("Torqued 450 ft-lb", "latin1").toString("hex").toUpperCase();
    const drawn = drawnText(back, 0);
    expect(drawn.includes("Torqued 450 ft-lb") || drawn.toUpperCase().includes(hex)).toBe(true);
    expect(drawn).toMatch(/\/Typed[-\w]* Do/);
  });
});
