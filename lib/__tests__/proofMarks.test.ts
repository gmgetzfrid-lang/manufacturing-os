// Which words on a PDF page light up as the proof, and which match a
// search. Shared by the cited-page viewer and the whole-document viewer, so
// a proof is marked the same way in both.

import { describe, it, expect } from "vitest";
import {
  escapeHtml, normalizeText, straddles, quotesByPage, proofLevel, proofMatch,
  markOccurrences, countHits, FIND_MARK, PROOF_MARK,
} from "@/lib/proofMarks";

const QUOTE = "Gaskets for Class 600 flanges shall be spiral wound with inner rings.";

describe("normalizeText and escapeHtml", () => {
  it("compares pages and quotes as lower-case words and digits", () => {
    expect(normalizeText("Max. 450 PSI!  (at 650 °F)")).toBe("max 450 psi at 650 f");
  });
  it("escapes what a text layer could smuggle into HTML", () => {
    expect(escapeHtml(`<b> & "x"`)).toBe("&lt;b&gt; &amp; &quot;x&quot;");
  });
});

describe("straddles", () => {
  it("a printed line whose end opens the quote counts", () => {
    expect(straddles("see table 4 the flange rating shall be", "the flange rating shall be class 600")).toBe(true);
  });
  it("a line whose start closes the quote counts", () => {
    expect(straddles("class 600 for this service see note 2", "the flange rating shall be class 600 for this service")).toBe(true);
  });
  it("an overlap under 12 letters is chance, not proof", () => {
    expect(straddles("abc shall", "shall be class 600")).toBe(false);
  });
});

describe("quotesByPage", () => {
  it("groups quotes by page, skips empty ones, keeps each quote's own words", () => {
    const m = quotesByPage([
      { page: 2, quote: QUOTE },
      { page: 2, quote: "Bolting shall be B7." },
      { page: 5, quote: null },
      { page: 7, quote: "" },
    ]);
    expect([...m.keys()]).toEqual([2]);
    const [first, second] = m.get(2)!;
    expect(first.norm).toBe(normalizeText(QUOTE));
    expect(first.words.has("spiral")).toBe(true);
    expect(first.words.has("for")).toBe(false);   // short words don't count
    expect(second.words.has("spiral")).toBe(false); // no shared vocabulary
  });
});

describe("proofLevel", () => {
  const pq = quotesByPage([{ page: 1, quote: QUOTE }]).get(1);

  it("a line inside the quote is solid proof", () => {
    expect(proofLevel("Class 600 flanges shall be", pq)).toBe(2);
  });
  it("a short quote inside a longer line is solid proof", () => {
    const short = quotesByPage([{ page: 1, quote: "spiral wound" }]).get(1);
    expect(proofLevel("Gaskets shall be spiral wound with inner rings", short)).toBe(2);
  });
  it("a single word from a broken-up text layer is a lighter mark", () => {
    expect(proofLevel("flanges", pq)).toBe(1);
  });
  it("unrelated text, short words or no quotes mark nothing", () => {
    expect(proofLevel("Hydrotest at 1.5 times design pressure", pq)).toBe(0);
    expect(proofLevel("for the", pq)).toBe(0);
    expect(proofLevel("flanges", undefined)).toBe(0);
    expect(proofLevel("flanges", [])).toBe(0);
  });
});

describe("markOccurrences", () => {
  it("marks every match, any case, keeping the page's own letters", () => {
    expect(markOccurrences("Max 450 PSI at 450 F", "450")).toBe(
      `Max ${FIND_MARK("450")} PSI at ${FIND_MARK("450")} F`);
    expect(markOccurrences("PSI or psi", "psi", true)).toBe(
      `${FIND_MARK("PSI", true)} or ${FIND_MARK("psi", true)}`);
  });
  it("escapes the text around the marks", () => {
    expect(markOccurrences("a<b> 450", "450")).toBe(`a&lt;b&gt; ${FIND_MARK("450")}`);
  });
  it("nothing to mark: null", () => {
    expect(markOccurrences("Max 450 psi", "600")).toBeNull();
    expect(markOccurrences("Max 450 psi", " a ")).toBeNull();
  });
});

describe("countHits", () => {
  it("counts matches on a page, not overlapping", () => {
    expect(countHits("class 600 class 600 class", "class 600")).toBe(2);
    expect(countHits("aaaa", "aa")).toBe(2);
  });
  it("an empty or one-letter search counts nothing", () => {
    expect(countHits("class 600", "")).toBe(0);
    expect(countHits("class 600", "c")).toBe(0);
  });
});

describe("the count and the marks agree", () => {
  const marks = (html: string | null) => (html?.match(/<mark data-find/g) ?? []).length;
  it("a term typed with other punctuation than the page's is still marked", () => {
    for (const [line, term] of [
      ["Pump P-101 feeds E-101; P-101 is spared.", "P 101"],
      ["Pump P-101 feeds E-101; P-101 is spared.", "p-101"],
      ["Max. 450 psi (gauge) / 450 psi", "450 PSI"],
      ["1/8 in. root gap, 1/8 in max", "1/8 in"],
      ["A.B. c a b", "a b"],
    ] as const) {
      const n = countHits(normalizeText(line), normalizeText(term));
      expect(n).toBeGreaterThan(0);
      expect(marks(markOccurrences(line, term))).toBe(n);
    }
  });
  it("keeps the page's own letters inside the mark", () => {
    expect(markOccurrences("Pump P-101 runs", "p 101")).toBe(`Pump ${FIND_MARK("P-101")} runs`);
  });
  it("a tag typed without its dash finds it on the page, and only it", () => {
    const line = "V-4 feeds V-41; see REV 4 of the V 04 datasheet (PV-4 closed).";
    for (const term of ["v4", "V-4", "v 4", "V-04"]) {
      const n = countHits(normalizeText(line), normalizeText(term));
      expect(n, term).toBe(2);                                    // V-4 and V 04; not V-41, REV 4 or PV-4
      expect(marks(markOccurrences(line, term)), term).toBe(n);
    }
    expect(markOccurrences("Open V-4 now", "v4")).toBe(`Open ${FIND_MARK("V-4")} now`);
    expect(markOccurrences("Open V-41 now", "v4")).toBeNull();
    expect(markOccurrences("Issued REV 4", "v4")).toBeNull();
  });
  it("a term that is only punctuation marks nothing", () => {
    expect(markOccurrences("a - b", "--")).toBeNull();
  });
});

describe("proofMatch", () => {
  it("says which cited passage an item belongs to", () => {
    const pq = quotesByPage([
      { page: 3, quote: "Gaskets for Class 600 flanges shall be spiral wound." },
      { page: 3, quote: "Bolts shall be lubricated before torquing." },
    ]).get(3);
    expect(proofMatch("Bolts shall be lubricated", pq)).toEqual({ level: 2, at: 1 });
    expect(proofMatch("Gaskets for Class 600 flanges", pq)).toEqual({ level: 2, at: 0 });
    expect(proofMatch("Unrelated words here", pq)).toBeNull();
    expect(proofLevel("Bolts shall be lubricated", pq)).toBe(2);
  });
  it("a proof mark carries its passage's place", () => {
    expect(PROOF_MARK(2, "x", 1)).toContain('data-proof="1"');
    expect(PROOF_MARK(1, "x")).toContain('data-proof=""');
  });
});
