// What was left out of an attached file is said on its record, so the
// answer never claims a file was read whole when part of it was cut.
// Storage is stubbed; every file here is made up in the test.

import { describe, it, expect, vi, beforeEach } from "vitest";
import JSZip from "jszip";
import { PDFDocument } from "pdf-lib";

const store = new Map<string, { bytes: Uint8Array; length?: number }>();
vi.mock("@/lib/r2", () => ({
  R2_BUCKET: "b",
  r2: {
    send: async (cmd: { input: { Key: string } }) => {
      const f = store.get(cmd.input.Key);
      if (!f) throw new Error("no such file");
      return { Body: new Blob([f.bytes as BlobPart]).stream(), ContentLength: f.length ?? f.bytes.length };
    },
  },
}));

import { prepareAttachments, type AttachmentRef } from "@/lib/attachmentRead";

const enc = (s: string) => new TextEncoder().encode(s);
const ref = (name: string, kind: AttachmentRef["kind"], bytes: Uint8Array, mediaType = "text/plain"): AttachmentRef => {
  store.set(name, { bytes });
  return { id: name, kind, name, path: name, size: bytes.length, mediaType };
};

beforeEach(() => store.clear());

describe("what was cut from an attached file", () => {
  it("a small file is whole and nothing is left out", async () => {
    const att = await prepareAttachments([ref("notes.txt", "file", enc("Torque to 450 ft-lb."))]);
    expect(att.report(true)).toEqual([{ whole: true }]);
    expect(att.report(false)).toEqual([{ whole: false }]);
  });

  it("a long text file says how much was read, both ways it can go", async () => {
    const att = await prepareAttachments([ref("log.txt", "file", enc("x".repeat(250_000)))]);
    expect(att.report(true)).toEqual([{ whole: true, cut: "only the first 200,000 characters read" }]);
    expect(att.report(false)).toEqual([{ whole: false, cut: "only the first 60,000 characters of its words read" }]);
  });

  it("files past the whole-file budget go as words, and say what was cut", async () => {
    const att = await prepareAttachments(["a.txt", "b.txt", "c.txt"].map((n) => ref(n, "file", enc("y".repeat(190_000)))));
    const rep = att.report(true);
    expect(rep.map((r) => r.whole)).toEqual([true, true, false]);
    expect(rep[0].cut).toBeUndefined();
    expect(rep[2].cut).toBe("only the first 60,000 characters of its words read");
    // Read as words by a model that takes no documents: the shared limit
    // runs out, and the last file says so.
    const words = att.report(false).map((r) => r.cut);
    expect(words.slice(0, 2)).toEqual(Array(2).fill("only the first 60,000 characters of its words read"));
    expect(words[2]).toMatch(/^only the first 29,\d{3} characters of its words read$/);
  });

  it("a sheet past the row limit names the sheet", async () => {
    const rows = Array.from({ length: 5_001 }, (_, i) => `<row r="${i + 1}"><c r="A${i + 1}"><v>${i}</v></c></row>`).join("");
    const z = new JSZip();
    z.file("xl/workbook.xml", `<workbook><sheets><sheet name="Lines" sheetId="1" r:id="rId1"/></sheets></workbook>`);
    z.file("xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>`);
    z.file("xl/worksheets/sheet1.xml", `<worksheet><sheetData>${rows}</sheetData></worksheet>`);
    const bytes = await z.generateAsync({ type: "uint8array", compression: "DEFLATE" });
    const att = await prepareAttachments([ref("lines.xlsx", "file", bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")]);
    expect(att.files[0].cut).toBe("rows after 5,000 not read on sheet Lines");
    expect(att.report(false)[0].cut).toMatch(/^rows after 5,000 not read on sheet Lines/);
    // Handed over as its words (a Claude model): the rows left out are still said.
    expect(att.report(true)[0]).toEqual({ whole: true, cut: "rows after 5,000 not read on sheet Lines" });
  });

  it("a PDF past the page limit says which pages were not read", async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 152; i++) doc.addPage([200, 200]);
    const att = await prepareAttachments([ref("big.pdf", "pdf", await doc.save(), "application/pdf")]);
    expect(att.files[0].pages).toBe(152);
    expect(att.files[0].whole).toBe(false);
    expect(att.report(true)).toEqual([{ whole: false, cut: "pages 151 to 152 not read" }]);
  }, 30_000);

  it("the stored size is checked, not the size the browser sent", async () => {
    const a = ref("claims-small.txt", "file", enc("hello"));
    store.set(a.path, { bytes: enc("hello"), length: 33 * 1024 * 1024 });
    const att = await prepareAttachments([a]);
    expect(att.files[0].note).toBe("too big to read (files up to 32 MB)");
    expect(att.documents).toEqual([]);
  });
});
