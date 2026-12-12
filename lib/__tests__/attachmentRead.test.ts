import { describe, it, expect } from "vitest";
import { layoutPageText, sharePictures } from "@/lib/attachmentRead";
import { attachedDocsDirective } from "@/lib/ask/knowledgeAskHandler";
import { hasSource } from "@/lib/knowledgeText";

// Items as pdf.js gives them: [a, b, c, d, x, y] and a width.
const item = (str: string, x: number, y: number, width = str.length * 5) => ({ str, transform: [1, 0, 0, 1, x, y], width });

describe("layoutPageText (Dec 9: filled-in WPS read as blank)", () => {
  it("keeps a form's label and its value on one row, apart", () => {
    const t = layoutPageText([
      item("Types", 400, 700), item("Welding Processes", 60, 701), item("SMAW", 250, 700), item("Manual", 520, 700),
      item("P-No.", 60, 650), item("1", 150, 650),
    ]);
    expect(t.split("\n")[0]).toBe("Welding Processes | SMAW | Types | Manual");
    expect(t.split("\n")[1]).toBe("P-No. | 1");
  });
  it("joins pieces of one word without a gap", () => {
    expect(layoutPageText([item("E70", 100, 500, 15), item("18", 115, 500, 10)])).toBe("E7018");
  });
  it("is empty for a page with no words", () => {
    expect(layoutPageText([])).toBe("");
  });
});

describe("sharePictures", () => {
  it("gives every file pictures before any file gets more", () => {
    expect(sharePictures([6, 6, 4], 4)).toEqual([2, 1, 1]);
    expect(sharePictures([6, 6, 4], 12)).toEqual([4, 4, 4]);
  });
  it("passes a short file's unused share on", () => {
    expect(sharePictures([1, 10], 6)).toEqual([1, 5]);
  });
});

describe("attachedDocsDirective", () => {
  const d = attachedDocsDirective(["WPS-101 (Rev 4).pdf"], ["image 1 = WPS-101 (Rev 4).pdf page 1"]);
  it("says the text is the document and values on it are given", () => {
    expect(d).toMatch(/NEVER\s+call a document blank/);
    expect(d).toMatch(/never ask the asker for a value that is on the files/i);
    expect(d).toMatch(/outrank the asker's wording/);
  });
  it("asks for the failures, one line each, before what passed", () => {
    expect(d).toMatch(/DOES NOT COMPLY/);
    expect(d).toMatch(/ONLY the failures/);
    expect(d).toMatch(/Checked and OK/);
  });
});

describe("hasSource for what was read off the asker's form", () => {
  it("does not flag a reading of the form or a lead-in", () => {
    expect(hasSource("Found: 1/8\" ± 1/16\" on WPS-101", { attached: true })).toBe(true);
    expect(hasSource("Root gap:")).toBe(true);
    expect(hasSource("E6010 is listed for layers 1-2 on the form", { attached: true })).toBe(true);
  });
  it("still flags an uncited claim", () => {
    expect(hasSource("Cellulosic electrodes are acceptable for the root pass only", { attached: true })).toBe(false);
  });
  it("flags a form reading when no file was attached", () => {
    expect(hasSource("E6010 is listed for layers 1-2 on the form")).toBe(false);
  });
});
