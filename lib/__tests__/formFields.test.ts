import { describe, it, expect } from "vitest";
import { PDFDocument, PDFName, PDFRawStream, PDFString, decodePDFRawStream } from "pdf-lib";
import { drawFields, drawFieldsOnDoc, formBoxesOf, readFormBoxes, isSignature, sameValue, SIGNATURE_AIM, type FormBox } from "@/lib/formFields";
import { assemblePackage, formPdfWithFields, type PackMeta, type PackPart } from "@/lib/packagePdf";
import { FILL_MAX, pagesToMarks, setFills, type WoPackage } from "@/lib/woPackagesCore";

// A 1 by 1 PNG, standing in for a drawn signature.
const SIG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const meta: PackMeta = { workspace: "Acme", project: "Unit 100 Turnaround", wos: ["WO-1001"], equipment: "E-101", description: "Clean the exchanger", printedAt: new Date("2026-12-10T15:00:00Z"), timeZone: "UTC" };

/** A made-up inspection form with one of every kind of box. */
async function makeForm(): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const form = doc.getForm();
  const who = form.createTextField("Inspector");
  who.addToPage(page, { x: 100, y: 600, width: 200, height: 20 });
  who.acroField.dict.set(PDFName.of("TU"), PDFString.of("Inspected by"));
  form.createTextField("Date tested").addToPage(page, { x: 350, y: 600, width: 100, height: 20 });
  const notes = form.createTextField("Remarks");
  notes.enableMultiline();
  notes.addToPage(page, { x: 100, y: 450, width: 300, height: 80 });
  form.createCheckBox("Passed").addToPage(page, { x: 100, y: 400, width: 14, height: 14 });
  const result = form.createRadioGroup("Result");
  result.addOptionToPage("Pass", page, { x: 100, y: 350, width: 14, height: 14 });
  result.addOptionToPage("Fail", page, { x: 160, y: 350, width: 14, height: 14 });
  const shift = form.createDropdown("Shift");
  shift.addOptions(["Day", "Night"]);
  shift.addToPage(page, { x: 100, y: 300, width: 120, height: 20 });
  form.createTextField("InspectorSignature").addToPage(page, { x: 100, y: 200, width: 200, height: 40 });
  form.createTextField("Secret").addToPage(page, { x: 10, y: 10, width: 50, height: 20, hidden: true });
  const locked = form.createTextField("Locked");
  locked.addToPage(page, { x: 400, y: 200, width: 100, height: 20 });
  locked.enableReadOnly();
  return doc.save();
}

/** Every stream in the file, decoded, as one string (to find what's drawn). */
function allStreams(doc: PDFDocument): string {
  const out: string[] = [];
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      try { out.push(Buffer.from(decodePDFRawStream(obj).decode()).toString("latin1")); } catch { /* an image */ }
    }
  }
  return out.join("\n");
}
const hex = (s: string) => Buffer.from(s, "latin1").toString("hex").toUpperCase();

describe("reading a form's boxes", () => {
  it("finds every box someone can fill, in reading order, with what each one is", async () => {
    const boxes = readFormBoxes(await PDFDocument.load(await makeForm()));
    expect(boxes.map((b) => b.name)).toEqual(["Inspector", "Date tested", "Remarks", "Passed", "Result", "Result", "Shift", "InspectorSignature"]);
    const by = (n: string) => boxes.find((b) => b.name === n)!;
    // Where the form has it (pdf-lib pads a box by half its 1 pt border).
    expect(by("Inspector")).toMatchObject({ kind: "text", label: "Inspected by", page: 0, x: 99.5, y: 599.5, w: 201, h: 21 });
    expect(by("Date tested")).toMatchObject({ kind: "text", date: true });
    expect(by("Remarks")).toMatchObject({ kind: "text", multiline: true });
    expect(by("Passed")).toMatchObject({ kind: "check", value: false });
    expect(boxes.filter((b) => b.name === "Result").map((b) => b.option)).toEqual(["Pass", "Fail"]);
    expect(by("Result").options).toEqual(["Pass", "Fail"]);
    expect(by("Shift")).toMatchObject({ kind: "choice", options: ["Day", "Night"] });
    // A box named for a signature takes a drawn one.
    expect(by("InspectorSignature")).toMatchObject({ kind: "signature", label: "Inspector Signature" });
  });

  it("has none for a file with no fields, or one that isn't a PDF", async () => {
    const plain = await PDFDocument.create();
    plain.addPage();
    expect(await formBoxesOf(await plain.save())).toEqual([]);
    expect(await formBoxesOf(new Uint8Array([1, 2, 3]))).toEqual([]);
  });
});

describe("values typed into a blank form", () => {
  const fill = { Inspector: "Jane Doe", Remarks: "Line one\nLine two", Passed: true, Result: "Fail", Shift: "Night", InspectorSignature: SIG };
  const part = async (qr?: string): Promise<PackPart> => ({ id: "it_a1b2c3d", title: "Closure check", kind: "form", bytes: await makeForm(), mime: "application/pdf", fill, ...(qr ? { qr } : {}) });

  it("go into the form's own fields by name, and the form prints flat", async () => {
    const { pdf, fields } = await formPdfWithFields(meta, await part());
    const out = await PDFDocument.load(pdf);
    expect(out.getForm().getFields()).toHaveLength(0);
    // pdf-lib writes a field's text as hex.
    const ink = allStreams(out);
    expect(ink).toContain(hex("Jane Doe"));
    expect(ink).toContain(hex("Line two"));
    // The signature is a picture on the page.
    const xo = out.getPage(0).node.Resources()?.lookup(PDFName.of("XObject"));
    expect(String(xo)).toMatch(/Image|\/Im|Ref/i);
    // Copied as it is (no form code): every box where the form had it, holding what's printed.
    const who = fields.find((b) => b.name === "Inspector")!;
    expect(who).toMatchObject({ x: 99.5, y: 599.5, w: 201, h: 21, value: "Jane Doe" });
    expect(fields.find((b) => b.name === "Passed")!.value).toBe(true);
    expect(fields.find((b) => b.name === "Shift")!.value).toBe("Night");
  });

  it("keep their boxes lined up when the form is drawn smaller for its code", async () => {
    const { fields } = await formPdfWithFields(meta, await part("pkgform:WO-1001:it_a1b2c3d"));
    const who = fields.find((b) => b.name === "Inspector")!;
    // Shrunk (a strip at the foot for the code), top kept, centered.
    expect(who.w).toBeLessThan(201);
    expect(who.w).toBeGreaterThan(170);
    const s = who.w / 201;
    expect(who.h).toBeCloseTo(21 * s, 3);
    expect(who.x).toBeCloseTo((612 - 612 * s) / 2 + 99.5 * s, 3);
  });

  it("are on the package's own pages, with the item they belong to", async () => {
    const photo = await PDFDocument.create();
    photo.addPage([612, 792]);
    const extra: PackPart = { id: "it_e4f5g6h", title: "Notes", kind: "file", bytes: await photo.save(), mime: "application/pdf" };
    const built = await assemblePackage(meta, [extra, await part("pkgform:WO-1001:it_a1b2c3d")]);
    expect(built.fields.length).toBe(8);
    expect(new Set(built.fields.map((f) => f.itemId))).toEqual(new Set(["it_a1b2c3d"]));
    const at = built.toc.find((t) => t.id === "it_a1b2c3d")!.page;
    expect(built.fields.every((f) => f.page === at - 1)).toBe(true);
    expect(built.anchors[at - 1]).toBe("item:it_a1b2c3d:0");
  });

  it("are left alone on a signed copy (the field's copy is the record)", async () => {
    const signed: PackPart = { ...(await part()), signed: true };
    const built = await assemblePackage(meta, [signed]);
    expect(built.fields).toEqual([]);
  });
});

describe("drawing on a flat copy (filled in on a phone)", () => {
  it("draws changed values in their boxes and leaves the printed ones alone", async () => {
    const { pdf, fields } = await formPdfWithFields(meta, { id: "it_a1b2c3d", title: "Closure check", kind: "form", bytes: await makeForm(), mime: "application/pdf", fill: { Inspector: "Jane Doe" } });
    const values = { Inspector: "John Roe", Remarks: "All good", Passed: true, Result: "Pass", InspectorSignature: SIG };
    const done = await PDFDocument.load(await drawFields(pdf, fields, values));
    const ink = allStreams(done);
    expect(ink).toContain(hex("John Roe"));
    expect(ink).toContain(hex("All good"));
    // Nothing more drawn for a box whose value is what's printed.
    const count = (doc: PDFDocument) => allStreams(doc).split(hex("Jane Doe")).length - 1;
    const before = count(await PDFDocument.load(pdf));
    expect(before).toBeGreaterThan(0);
    const same = await PDFDocument.load(await drawFields(pdf, fields, { Inspector: "Jane Doe" }));
    expect(count(same)).toBe(before);
  });

  it("draws in boxes placed on a page with no fields (a scanned form)", async () => {
    const flat = await PDFDocument.create();
    flat.addPage([612, 792]);
    const placed: FormBox[] = [
      { name: "+1", kind: "text", label: "Text", page: 0, x: 72, y: 700, w: 200, h: 18 },
      { name: "+2", kind: "signature", label: "Signature", page: 0, x: 72, y: 600, w: 150, h: 50 },
    ];
    const done = await PDFDocument.load(await drawFields(await flat.save(), placed, { "+1": "Torqued to spec", "+2": SIG }));
    expect(allStreams(done)).toContain(hex("Torqued to spec"));
  });

  it("draws the same on a file that's already open, read once and saved once with more on it", async () => {
    const { pdf, fields } = await formPdfWithFields(meta, { id: "it_a1b2c3d", title: "Closure check", kind: "form", bytes: await makeForm(), mime: "application/pdf", fill: { Inspector: "Alex" } });
    const values = { Inspector: "Alex at Unit 100", Remarks: "All good", Passed: true, Result: "Pass", InspectorSignature: SIG };
    // Opened the way drawFields opens it, the two give the same file.
    const open = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
    await drawFieldsOnDoc(open, fields, values);
    expect(Buffer.from(await open.save()).equals(Buffer.from(await drawFields(pdf, fields, values)))).toBe(true);
    // Nothing is saved in between: more drawn on the same open copy (as the
    // viewer's marks are) is in the one file with what was typed.
    const both = await PDFDocument.load(pdf);
    await drawFieldsOnDoc(both, fields, values);
    both.getPage(0).drawText("MARKED", { x: 40, y: 40, size: 12 });
    const ink = allStreams(await PDFDocument.load(await both.save()));
    expect(ink).toContain(hex("Alex at Unit 100"));
    expect(ink).toContain(hex("All good"));
    expect(ink).toContain(hex("MARKED"));
  });

  it("knows a drawn signature from anything else", () => {
    expect(isSignature(SIG)).toBe(true);
    expect(isSignature("data:image/jpeg;base64,AAAA")).toBe(false);
    expect(isSignature("hello")).toBe(false);
    expect(sameValue("check", "Yes", true)).toBe(true);
    expect(sameValue("text", "a", "b")).toBe(false);
  });
});

describe("keeping what was typed on the package", () => {
  const pkg = (): WoPackage => ({
    key: "WO-1001", wos: ["WO-1001"], equipment: "E-101", description: "", status: "draft", updatedAt: "2026-12-10T14:00:00Z",
    items: [
      { id: "it_a1b2c3d", kind: "form", title: "Closure check", formId: "f1", fill: { Inspector: "Jane Doe" } },
      { id: "it_e4f5g6h", kind: "drawing", title: "P&ID", documentId: "d1" },
    ],
  });

  it("merges over what each form had, and says who and when", () => {
    const next = setFills(pkg(), { it_a1b2c3d: { Remarks: "Done", Passed: true } }, "planner@example.com", "2026-12-10T15:00:00Z");
    expect(next.items[0]).toMatchObject({ fill: { Inspector: "Jane Doe", Remarks: "Done", Passed: true }, fillBy: "planner@example.com", fillAt: "2026-12-10T15:00:00Z" });
  });

  it("drops what isn't a value, skips what isn't a form, and changes nothing when nothing changed", () => {
    const p = pkg();
    expect(setFills(p, { it_a1b2c3d: { Inspector: "Jane Doe" } }, "x", "t")).toBe(p);
    expect(setFills(p, { it_e4f5g6h: { A: "b" } }, "x", "t")).toBe(p);
    const odd = setFills(p, { it_a1b2c3d: { Big: "x".repeat(5000), Pic: SIG, Obj: {} as unknown as string } }, "x", "t");
    expect(odd.items[0].fill).toEqual({ Inspector: "Jane Doe", Pic: SIG });
  });

  it("says which form was too big to keep (two full-size signatures), and keeps one that fits", () => {
    const p = pkg();
    const big = `data:image/png;base64,${"A".repeat(100_000)}`;
    expect(isSignature(big)).toBe(true);
    const refused: string[] = [];
    expect(setFills(p, { it_a1b2c3d: { One: big, Two: big } }, "x", "t", refused)).toBe(p);
    expect(refused).toEqual(["Closure check"]);
    const none: string[] = [];
    const kept = setFills(p, { it_a1b2c3d: { One: big } }, "x", "t", none);
    expect(kept.items[0].fill).toMatchObject({ One: big });
    expect(none).toEqual([]);
    // A new signature is cut small enough for three on one form.
    expect(SIGNATURE_AIM * 3).toBeLessThan(FILL_MAX);
  });

  it("keeps marks drawn on the step-out's pages", () => {
    const marks = pagesToMarks({ 2: { objects: [{ type: "path" }] } }, ["cover", "item:stepout:0", "contents:0"], {}, pkg().items);
    expect(Object.keys(marks)).toEqual(["item:stepout:0"]);
  });
});
