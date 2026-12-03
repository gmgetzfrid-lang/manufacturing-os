import { describe, expect, it } from "vitest";
import {
  acceptTokens, checkFiles, describeAccept, fileMatches, hintLine, kindNoun, letGoWords, onlyWords, typeVerdict,
} from "@/lib/fileDrop";

const file = (name: string, type: string, size = 1000) => new File([new Uint8Array(size)], name, { type });

describe("acceptTokens", () => {
  it("splits and lower-cases", () => {
    expect(acceptTokens(" .PDF, image/* ,")).toEqual([".pdf", "image/*"]);
    expect(acceptTokens(undefined)).toEqual([]);
  });
});

describe("fileMatches", () => {
  it("takes anything without accept", () => {
    expect(fileMatches(file("a.dwg", ""), undefined)).toBe(true);
    expect(fileMatches(file("a.dwg", ""), "")).toBe(true);
  });
  it("checks extensions by name, any case", () => {
    expect(fileMatches(file("Plan.PDF", "application/pdf"), ".pdf")).toBe(true);
    expect(fileMatches(file("plan.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"), ".pdf")).toBe(false);
  });
  it("checks types and wildcards", () => {
    expect(fileMatches(file("a.png", "image/png"), "image/*")).toBe(true);
    expect(fileMatches(file("a.pdf", "application/pdf"), "image/*")).toBe(false);
    expect(fileMatches(file("a.jpg", "image/jpeg"), "image/jpeg,image/png")).toBe(true);
  });
  it("judges a file with no type by its extension", () => {
    expect(fileMatches(file("a.pdf", ""), "application/pdf")).toBe(true);
    expect(fileMatches(file("a.xlsx", ""), ".xlsx,.csv")).toBe(true);
    expect(fileMatches(file("a.dwg", ""), "application/pdf")).toBe(false);
  });
  it("matches an extension through the file's type", () => {
    // Named oddly, typed right.
    expect(fileMatches(file("scan", "application/pdf"), ".pdf")).toBe(true);
  });
  it("never calls a drawing an image", () => {
    expect(fileMatches(file("a.dwg", "image/vnd.dwg"), "image/*")).toBe(false);
    expect(fileMatches(file("a.dwg", "image/vnd.dwg"), ".dwg,.dxf")).toBe(true);
  });
});

describe("typeVerdict", () => {
  it("is yes with no accept", () => {
    expect(typeVerdict("application/pdf", "")).toBe("yes");
  });
  it("is yes for a fit, by type or extension", () => {
    expect(typeVerdict("application/pdf", ".pdf")).toBe("yes");
    expect(typeVerdict("image/png", "image/*")).toBe("yes");
    expect(typeVerdict("image/vnd.dwg", ".dwg")).toBe("yes");
  });
  it("is no only for a type it knows", () => {
    expect(typeVerdict("image/png", ".pdf")).toBe("no");
    expect(typeVerdict("image/vnd.dwg", "image/*")).toBe("no");
    expect(typeVerdict("application/x-weird", ".pdf")).toBe("unknown");
  });
  it("is unknown with no type (checked by name on the drop)", () => {
    expect(typeVerdict("", ".xer")).toBe("unknown");
    expect(typeVerdict("application/octet-stream", ".pdf")).toBe("unknown");
  });
});

describe("describeAccept", () => {
  it("names what a place takes in plain words", () => {
    expect(describeAccept(".pdf")).toBe("PDF");
    expect(describeAccept(".pdf,application/pdf")).toBe("PDF");
    expect(describeAccept("application/pdf,image/jpeg,image/png")).toBe("PDF, JPG or PNG");
    expect(describeAccept(".xlsx,.xls,.csv")).toBe("Excel or CSV");
    expect(describeAccept("image/*")).toBe("images");
  });
  it("lets images cover the picture kinds", () => {
    expect(describeAccept("image/*,image/png,.pdf")).toBe("images or PDF");
  });
  it("is null when the place takes anything", () => {
    expect(describeAccept("")).toBeNull();
    expect(describeAccept(undefined)).toBeNull();
  });
  it("falls back to the extension in capitals", () => {
    expect(describeAccept(".rvt")).toBe("RVT");
  });
});

describe("onlyWords", () => {
  it("says what a refused drag needs", () => {
    expect(onlyWords("PDF")).toBe("PDFs only");
    expect(onlyWords("images")).toBe("Images only");
    expect(onlyWords("Excel or CSV")).toBe("Only Excel or CSV");
    expect(onlyWords("Word (.docx)")).toBe("Word (.docx) files only");
  });
});

describe("hintLine", () => {
  it("joins kinds and size, capitalised", () => {
    expect(hintLine("PDF", 25)).toBe("PDF · up to 25 MB");
    expect(hintLine("images or PDFs", null)).toBe("Images or PDFs");
    expect(hintLine(null, 100)).toBe("Any file up to 100 MB");
    expect(hintLine(null, 2048)).toBe("Any file up to 2 GB");
    expect(hintLine(null)).toBeNull();
  });
});

describe("letGoWords", () => {
  it("says what letting go does", () => {
    expect(letGoWords(1, true)).toBe("Let go to add it");
    expect(letGoWords(3, true)).toBe("Let go to add 3 files");
    expect(letGoWords(1, false)).toBe("Let go to add it");
    expect(letGoWords(3, false)).toBe("Let go to add the first of 3");
  });
});

describe("kindNoun", () => {
  it("reads naturally after \"isn't\"", () => {
    expect(kindNoun("PDF")).toBe("a PDF file");
    expect(kindNoun("Excel or CSV")).toBe("an Excel or CSV file");
    expect(kindNoun("SVG")).toBe("an SVG file");
    expect(kindNoun("XML, XER or CSV")).toBe("an XML, XER or CSV file");
    expect(kindNoun("JPEG or PNG")).toBe("a JPEG or PNG file");
    expect(kindNoun("images")).toBe("an image");
    expect(kindNoun("images or PDFs")).toBe("an image or PDF");
    expect(kindNoun("PDF or photo")).toBe("a PDF or photo");
  });
});

describe("checkFiles", () => {
  it("names each refused file and why", () => {
    const r = checkFiles([file("plan.pdf", "application/pdf"), file("plan.dwg", "")], { accept: ".pdf", multiple: true });
    expect(r.accepted.map((f) => f.name)).toEqual(["plan.pdf"]);
    expect(r.refused).toEqual(["plan.dwg isn't a PDF file."]);
  });
  it("uses the caller's words for the kinds", () => {
    const r = checkFiles([file("a.txt", "text/plain")], { accept: ".xlsx,.csv", kinds: "Excel or CSV" });
    expect(r.refused).toEqual(["a.txt isn't an Excel or CSV file."]);
  });
  it("refuses a file over the size limit, saying both sizes", () => {
    const r = checkFiles([file("big.pdf", "application/pdf", 5 * 1024 * 1024)], { accept: ".pdf", maxSizeMb: 3 });
    expect(r.accepted).toEqual([]);
    expect(r.refused).toEqual(["big.pdf is 5.0 MB. The limit is 3 MB."]);
  });
  it("takes the first of many in a one-file place, and says so", () => {
    const r = checkFiles([file("a.pdf", "application/pdf"), file("b.pdf", "application/pdf")], { accept: ".pdf" });
    expect(r.accepted.map((f) => f.name)).toEqual(["a.pdf"]);
    expect(r.refused).toEqual(["This takes one file at a time. Added a.pdf, left out b.pdf."]);
    const r3 = checkFiles([file("a.pdf", "application/pdf"), file("b.pdf", "application/pdf"), file("c.pdf", "application/pdf")], { accept: ".pdf" });
    expect(r3.refused).toEqual(["This takes one file at a time. Added a.pdf, left out 2 others."]);
  });
  it("takes everything when the place takes anything", () => {
    const r = checkFiles([file("a.dwg", ""), file("b.zip", "application/zip")], { multiple: true });
    expect(r.accepted).toHaveLength(2);
    expect(r.refused).toEqual([]);
  });
});
