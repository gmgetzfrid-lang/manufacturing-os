// Tests for the pure text machinery behind the AI knowledge libraries —
// chunking, model-output parsing, citation extraction, retrieval merging.

import { describe, it, expect } from "vitest";
import {
  chunkPageText, parseSearchQueries, parseRefineQueries, parseFollowupPlan,
  extractCitationNumbers, mergeRetrieved, isSectionHeading, splitPageIntoSections,
  parseAnswerBlocks, explodeRunOn, proofTerms, highlightQuote, ensurePdfPolyfills, sanitizeStorageText, type RetrievedChunk,
  splitVerdict, extractEvidenceBlock, locateSpan, quoteWindow, extractAnswerMeta, structureAnswer, isMissingFact, enforceDocumentsOnly, hasSource, referencedQuote, clauseFor,
} from "../knowledgeText";

describe("chunkPageText", () => {
  it("drops page furniture (too little text)", () => {
    expect(chunkPageText("Page 4")).toEqual([]);
    expect(chunkPageText("   ")).toEqual([]);
  });

  it("returns one chunk for a short page", () => {
    const text = "Flange bolting shall be torqued per the sequence in Appendix C. ".repeat(3);
    const chunks = chunkPageText(text);
    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toContain("Flange bolting");
  });

  it("splits long pages with overlap so boundary facts appear twice", () => {
    const sentence = "The minimum design metal temperature shall be verified against UCS-66. ";
    const text = sentence.repeat(60); // ~4200 chars
    const chunks = chunkPageText(text);
    expect(chunks.length).toBeGreaterThan(2);
    // Every chunk is within a sane size envelope.
    for (const c of chunks) {
      expect(c.length).toBeGreaterThanOrEqual(40);
      expect(c.length).toBeLessThanOrEqual(1500);
    }
    // Overlap: the tail of chunk 1 shares content with the head of chunk 2.
    const tail = chunks[0].slice(-80);
    expect(chunks[1].includes(tail.slice(0, 40)) || chunks[1].startsWith(tail.slice(-40))).toBe(true);
  });

  it("normalizes whitespace from PDF extraction artifacts", () => {
    const chunks = chunkPageText("Valve   spacing\n\nshall   be\t\tper   spec.   More words to pass the minimum length filter here.");
    expect(chunks[0]).not.toMatch(/\s{2,}/);
  });
});

describe("parseSearchQueries", () => {
  it("parses a clean JSON array", () => {
    expect(parseSearchQueries('["flange rating", "ASME B16.5"]', "q")).toEqual([
      "flange rating", "ASME B16.5",
    ]);
  });

  it("parses an array wrapped in prose or a code fence", () => {
    const out = parseSearchQueries(
      'Here are the queries:\n```json\n["relief valve set pressure", "PSV sizing"]\n```',
      "q",
    );
    expect(out).toEqual(["relief valve set pressure", "PSV sizing"]);
  });

  it("falls back to the raw question when the model rambles", () => {
    expect(parseSearchQueries("I think you should search for flanges.", "original question"))
      .toEqual(["original question"]);
  });

  it("caps at 5 queries and drops non-strings", () => {
    const out = parseSearchQueries('["a","b","c","d","e","f",42,""]', "q");
    expect(out).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("parseRefineQueries", () => {
  it("treats [] as satisfied - no new queries", () => {
    expect(parseRefineQueries("[]")).toEqual([]);
    expect(parseRefineQueries("  []  ")).toEqual([]);
  });

  it("treats a READY sentinel as satisfied", () => {
    expect(parseRefineQueries("READY - the passages cover it.")).toEqual([]);
  });

  it("returns new queries when the model provides them", () => {
    expect(parseRefineQueries('["pipe support spacing table", "maximum span"]'))
      .toEqual(["pipe support spacing table", "maximum span"]);
  });

  it("returns no queries (not a fallback) on unparseable rambling", () => {
    expect(parseRefineQueries("The passages seem fine to me.")).toEqual([]);
  });
});

describe("extractCitationNumbers", () => {
  it("returns ordered, deduped markers", () => {
    expect(extractCitationNumbers("Per [2], torque is 250 ft-lb [2][1]. See also [3].")).toEqual([2, 1, 3]);
  });

  it("ignores zero and 4-digit numbers, keeps 3-digit markers", () => {
    expect(extractCitationNumbers("[0] [1234] no citations here")).toEqual([]);
    expect(extractCitationNumbers("per [117] and [187]")).toEqual([117, 187]);
  });

  it("handles answers with no citations", () => {
    expect(extractCitationNumbers("Not covered by the passages.")).toEqual([]);
  });
});

describe("parseFollowupPlan", () => {
  it("parses the full object", () => {
    expect(parseFollowupPlan('{"queries": ["STD-205 bolting"], "missing_documents": ["ASME B31.3"]}'))
      .toEqual({ queries: ["STD-205 bolting"], missingDocs: ["ASME B31.3"], clarify: null });
  });

  it("treats []/{}/READY as satisfied", () => {
    expect(parseFollowupPlan("[]")).toEqual({ queries: [], missingDocs: [], clarify: null });
    expect(parseFollowupPlan("{}")).toEqual({ queries: [], missingDocs: [], clarify: null });
    expect(parseFollowupPlan("READY")).toEqual({ queries: [], missingDocs: [], clarify: null });
  });

  it("extracts an object wrapped in prose/fences", () => {
    const out = parseFollowupPlan('Here you go:\n```json\n{"queries": [], "missing_documents": ["API 653"]}\n```');
    expect(out.missingDocs).toEqual(["API 653"]);
  });

  it("accepts a bare array as queries-only (old format)", () => {
    expect(parseFollowupPlan('["welder qualification records"]'))
      .toEqual({ queries: ["welder qualification records"], missingDocs: [], clarify: null });
  });

  it("returns nothing on rambling instead of noise queries", () => {
    expect(parseFollowupPlan("The passages look fine.")).toEqual({ queries: [], missingDocs: [], clarify: null });
  });

  it("parses a well-formed clarify proposal", () => {
    const out = parseFollowupPlan(
      '{"queries": [], "missing_documents": [], "clarify": {"question": "Which aspects?", "options": ["Safety", "Fabrication", "Design"]}}',
    );
    expect(out.clarify).toEqual({ question: "Which aspects?", options: ["Safety", "Fabrication", "Design"] });
  });

  it("drops malformed clarify proposals instead of surfacing them broken", () => {
    expect(parseFollowupPlan('{"clarify": {"question": "Pick one", "options": ["only-one"]}}').clarify).toBeNull();
    expect(parseFollowupPlan('{"clarify": {"options": ["a", "b"]}}').clarify).toBeNull();
    expect(parseFollowupPlan('{"clarify": "safety or design?"}').clarify).toBeNull();
  });
});

describe("parseAnswerBlocks important tier", () => {
  it("parses ! lines and keyword prefixes as important", () => {
    const blocks = parseAnswerBlocks(
      "**Answer:** Span is `7 ft` [1].\n! Confirm against Table 121.5 before releasing to the field.\nIMPORTANT: hydrotest is a hold point [2].",
    );
    expect(blocks[1]).toEqual({ type: "important", text: "Confirm against Table 121.5 before releasing to the field." });
    expect(blocks[2]).toEqual({ type: "important", text: "hydrotest is a hold point [2]." });
  });
});

describe("isSectionHeading", () => {
  it("accepts numbered and keyword headings", () => {
    expect(isSectionHeading("5.3 Pipe Supports")).toBe(true);
    expect(isSectionHeading("12.1.4 Hydrostatic Testing Requirements")).toBe(true);
    expect(isSectionHeading("SECTION 7 - TESTING")).toBe(true);
    expect(isSectionHeading("APPENDIX C Tables")).toBe(true);
  });

  it("rejects prose, values, and long lines", () => {
    expect(isSectionHeading("the spacing shall not exceed 7 ft")).toBe(false);
    expect(isSectionHeading("3/4 in. NPS")).toBe(false);
    expect(isSectionHeading("5.3 " + "very long heading text ".repeat(8))).toBe(false);
    expect(isSectionHeading("")).toBe(false);
  });
});

describe("splitPageIntoSections", () => {
  it("splits at headings and carries the section forward", () => {
    const { segments, lastSection } = splitPageIntoSections([
      "continued text from the previous page about materials",
      "5.3 Pipe Supports",
      "Supports shall be spaced per Table 5-1.",
      "Spacing for water service is given below.",
      "5.4 Anchors",
      "Anchors shall be welded.",
    ], "5.2 Materials");
    expect(segments).toHaveLength(3);
    expect(segments[0].section).toBe("5.2 Materials");
    expect(segments[1].section).toBe("5.3 Pipe Supports");
    expect(segments[1].text).toContain("Table 5-1");
    expect(segments[2].section).toBe("5.4 Anchors");
    expect(lastSection).toBe("5.4 Anchors");
  });

  it("handles pages with no headings (inherit carry) and null carry", () => {
    const a = splitPageIntoSections(["just body text on this page"], "4.1 Scope");
    expect(a.segments[0].section).toBe("4.1 Scope");
    expect(a.lastSection).toBe("4.1 Scope");
    const b = splitPageIntoSections(["body text before any heading exists"], null);
    expect(b.segments[0].section).toBeNull();
  });
});

describe("parseAnswerBlocks", () => {
  it("parses the Answer/Basis/Check structure", () => {
    const blocks = parseAnswerBlocks(
      "**Answer:** Maximum span is 7 ft [2].\n**Basis:**\n- Per §5.3 Pipe Supports [2]\n- Water service governs [1]\n**Check:** Confirm against Table 5-1 on page 47.",
    );
    expect(blocks[0]).toEqual({ type: "hero", text: "Maximum span is 7 ft [2]." });
    expect(blocks[1]).toEqual({ type: "label", text: "Basis" });
    expect(blocks[2].type).toBe("bullet");
    expect(blocks[4].type).toBe("text");
    expect(blocks[4].text).toContain("Check:");
  });

  it("degrades to text blocks when the model ignores the format", () => {
    const blocks = parseAnswerBlocks("The passages do not cover this topic.\nTry rephrasing.");
    expect(blocks.every((b) => b.type === "text")).toBe(true);
    expect(blocks).toHaveLength(2);
  });

  it("treats numbered list items as bullets", () => {
    const blocks = parseAnswerBlocks("1. Verify preheat [1]\n2) Record interpass temp [2]");
    expect(blocks[0]).toEqual({ type: "bullet", text: "Verify preheat [1]" });
    expect(blocks[1]).toEqual({ type: "bullet", text: "Record interpass temp [2]" });
    // "1.5 NPS" is a designation, not a list item — needs the space after the dot
    expect(parseAnswerBlocks("1.5 NPS pipe requires support [1].")[0].type).toBe("text");
  });

  it("parses markdown and fully-bold headings as labels", () => {
    const blocks = parseAnswerBlocks("### Preheat requirements\n- 200F minimum [1]\n**Governing documents (which wins)**\n- Spec beats code [2]");
    expect(blocks[0]).toEqual({ type: "label", text: "Preheat requirements" });
    expect(blocks[2]).toEqual({ type: "label", text: "Governing documents (which wins)" });
  });

  it("accepts wider label lines - digits, parens, slashes", () => {
    const blocks = parseAnswerBlocks("**Table 121.5 limits (SA-106/B):**\n- 7 ft max [1]");
    expect(blocks[0]).toEqual({ type: "label", text: "Table 121.5 limits (SA-106/B)" });
  });

  it("promotes a plain-text heading sitting above bullets to a label", () => {
    const blocks = parseAnswerBlocks("Preheat requirements\n- 200F minimum for P-No 4 [1]\n- verify with contact pyrometer [2]");
    expect(blocks[0]).toEqual({ type: "label", text: "Preheat requirements" });
    expect(blocks[1].type).toBe("bullet");
  });

  it("escalates Note:/Caution:/Gap: lines to the important tier", () => {
    const blocks = parseAnswerBlocks("**Answer:** 7 ft [1].\nNote: table extraction can jumble numbers.");
    expect(blocks[1]).toEqual({ type: "important", text: "table extraction can jumble numbers." });
  });

  it("does NOT promote real sentences or cited lines to labels", () => {
    // ends with a period → real prose, even above bullets
    const a = parseAnswerBlocks("The weld failed inspection.\n- reject code UT-4 [1]");
    expect(a[0].type).toBe("text");
    // carries a citation → it's a fact, not a heading
    const b = parseAnswerBlocks("Preheat is 200F [1]\n- applies to P-No 4 [1]");
    expect(b[0].type).toBe("text");
  });
});

describe("mergeRetrieved", () => {
  const mk = (id: string, rank: number): RetrievedChunk => ({
    id, document_id: "d1", page: 1, content: `content ${id} `.repeat(10), rank,
  });

  it("dedupes by id keeping the best rank and sorts descending", () => {
    const merged = mergeRetrieved([
      [mk("a", 0.2), mk("b", 0.9)],
      [mk("a", 0.7), mk("c", 0.5)],
    ]);
    expect(merged.map((c) => c.id)).toEqual(["b", "a", "c"]);
    expect(merged.find((c) => c.id === "a")?.rank).toBe(0.7);
  });

  it("caps the count and truncates chunk content", () => {
    const many = Array.from({ length: 30 }, (_, i) => mk(`c${i}`, i / 30));
    const merged = mergeRetrieved([many], 14, 50);
    expect(merged).toHaveLength(14);
    for (const c of merged) expect(c.content.length).toBeLessThanOrEqual(50);
  });
});

describe("ensurePdfPolyfills", () => {
  it("installs a working Math.sumPrecise where the runtime lacks one", () => {
    ensurePdfPolyfills();
    const sum = (Math as Math & { sumPrecise: (v: Iterable<number>) => number }).sumPrecise;
    expect(typeof sum).toBe("function");
    expect(sum([1, 2, 3.5])).toBeCloseTo(6.5, 12);
    expect(sum([])).toBe(0);
    // The whole point: naive left-to-right addition loses the small term.
    expect(sum([1e16, 1, -1e16])).toBe(1);
  });

  it("is idempotent", () => {
    ensurePdfPolyfills();
    ensurePdfPolyfills();
    const sum = (Math as Math & { sumPrecise: (v: Iterable<number>) => number }).sumPrecise;
    expect(sum([2, 2])).toBe(4);
  });
});

// Tables used to be destroyed BEFORE chunking: all whitespace collapsed to
// single spaces, turning a stress table into an undelimited number soup the
// answer prompt had to disclaim. These pin the new contract: a table is one
// chunk, rows intact, caption attached — because "see Table 3" in prose is
// only answerable if a chunk exists that IS Table 3.
describe("table-aware chunking", () => {
  const TABLE = [
    "TABLE 3 - BOLT TORQUE",
    "Size | Torque | Lubricant",
    '1/2" | 30 ft-lb | dry',
    '3/4" | 100 ft-lb | dry',
    '1" | 245 ft-lb | moly',
  ].join("\n");

  it("keeps a table as ONE chunk with rows and caption intact", () => {
    const prose = "Bolting shall follow the torques given. ".repeat(40);
    const chunks = chunkPageText(`${prose}\n${TABLE}\n${prose}`);
    const tableChunk = chunks.find((c) => c.includes("TABLE 3"));
    expect(tableChunk).toBeTruthy();
    expect(tableChunk).toContain('3/4" | 100 ft-lb');
    expect(tableChunk!.split("\n").length).toBeGreaterThanOrEqual(5);
  });

  it("re-heads each part of an oversized table with caption + header row", () => {
    const rows = Array.from({ length: 200 }, (_, i) => `${i} | value-${i} | note-${i}`);
    const big = ["TABLE 9 - LONG", "id | value | note", ...rows].join("\n");
    const chunks = chunkPageText(big);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) {
      expect(c.startsWith("TABLE 9 - LONG")).toBe(true);
      expect(c.split("\n")[1]).toBe("id | value | note");
    }
  });

  it("column-aligned text-layer tables are detected too", () => {
    const t = [
      "FIGURE 5-1  SPAN LIMITS",
      "NPS 2      3.0 m      2.1 m",
      "NPS 4      4.3 m      3.0 m",
      "NPS 6      5.2 m      3.7 m",
    ].join("\n");
    const chunks = chunkPageText(`intro text that is long enough to matter here\n${t}`);
    const tc = chunks.find((c) => c.includes("FIGURE 5-1"));
    expect(tc).toBeTruthy();
    expect(tc).toContain("NPS 4");
  });

  it("plain prose still chunks exactly as before", () => {
    const prose = "This is a sentence about pipe supports. ".repeat(120);
    const chunks = chunkPageText(prose);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.includes("\n")).toBe(false);
  });
});

describe("sanitizeStorageText", () => {
  // Characters are built with fromCharCode so this source file itself stays
  // free of control bytes and lone surrogates.
  const NUL = String.fromCharCode(0);
  const LONE_HIGH = String.fromCharCode(0xd835);
  const LONE_LOW = String.fromCharCode(0xdd53);

  it("drops the lone surrogates a broken PDF CMap emits", () => {
    // This is the exact poison behind 'chunk insert failed: invalid input
    // syntax for type json' — an unpaired \udXXX escape in the insert body.
    expect(sanitizeStorageText(`V-101${LONE_HIGH} relief header`)).toBe("V-101 relief header");
    expect(sanitizeStorageText(`${LONE_LOW}see Table 3`)).toBe("see Table 3");
  });

  it("keeps a properly paired surrogate (real astral character)", () => {
    const bold = LONE_HIGH + LONE_LOW; // U+1D553 as a valid pair
    expect(sanitizeStorageText(`x${bold}y`)).toBe(`x${bold}y`);
  });

  it("drops NUL and control bytes but keeps newlines and tabs", () => {
    const dirty = `line one${NUL}\nline${String.fromCharCode(8)} two\tend`;
    expect(sanitizeStorageText(dirty)).toBe("line one\nline two\tend");
  });

  it("survives round-tripping through JSON like the insert body does", () => {
    const dirty = `PSV-12${LONE_HIGH}${NUL} set at 250 psig`;
    const clean = sanitizeStorageText(dirty);
    // JSON.parse(JSON.stringify(...)) is what PostgREST effectively does —
    // clean text must make it through without an unpaired escape.
    expect(JSON.parse(JSON.stringify(clean))).toBe("PSV-12 set at 250 psig");
    expect(clean.includes(NUL)).toBe(false);
  });
});

describe("explodeRunOn - the wall-of-text killer", () => {
  // The exact answer a user reported as "an ugly wall of text all ran
  // together": one 600-char sentence plus a trailing Note. It must come
  // apart into a short headline, scannable bullets, and an escalated note.
  const RUN_ON =
    "For a pump suction line, welding is governed by EP 5-5-1 (fabrication) plus its mandatory " +
    "welding supplement EP 5-5-2, with rotating-equipment-specific requirements in EP 5-6-2 - and " +
    "the pump-specific drivers are joint type (butt weld for vibration/fatigue/cyclic service, " +
    "socket weld only where permitted), Field Fit Welds at the pump so spools can be aligned " +
    "without field cutting, GTAW root pass with argon back purge on all compressor piping and " +
    "low-alloy/stainless tie-ins, and flange-face alignment to EP 5-6-2 rather than the looser " +
    "code tolerance. Note: the retrieved passages do not include the body of EP 5-6-2 (only " +
    "excerpts on NPSH), so its exact flange-alignment values and any additional pump-piping weld " +
    "rules are not in hand.";

  it("splits the reported run-on into hero + bullets + escalated note", () => {
    const blocks = explodeRunOn(RUN_ON)!;
    expect(blocks).not.toBeNull();
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text.length).toBeLessThan(220);
    expect(blocks[0].text).toContain("EP 5-5-1");
    expect(blocks[1]).toEqual({ type: "label", text: "Key points" });
    const bullets = blocks.filter((b) => b.type === "bullet");
    expect(bullets.length).toBeGreaterThanOrEqual(4);
    expect(bullets.some((b) => b.text.includes("GTAW root pass"))).toBe(true);
    // The paren list survives intact — commas inside parens never split.
    expect(bullets.some((b) => b.text.includes("(butt weld for vibration/fatigue/cyclic service, socket weld only where permitted)"))).toBe(true);
    const important = blocks.filter((b) => b.type === "important");
    expect(important).toHaveLength(1);
    expect(important[0].text).toContain("EP 5-6-2");
    expect(important[0].text.startsWith("Note:")).toBe(false);
  });

  it("leaves short answers alone; even punctuation-less monsters get hard-wrapped", () => {
    expect(explodeRunOn("Maximum span is 7 ft [2].")).toBeNull();
    // No sentence stops, no dashes, no commas, no spaces — the invariant
    // still holds: nothing leaves as one giant block.
    const blocks = explodeRunOn("x".repeat(900))!;
    expect(blocks).not.toBeNull();
    for (const b of blocks) expect(b.text.length).toBeLessThanOrEqual(320);
  });

  it("splits multi-sentence walls on sentence boundaries", () => {
    const text =
      "The governing spec is EP 4-2-1 for all carbon steel lines in this service. " +
      "Preheat to 200F applies for wall thickness over 25mm per Table 3. " +
      "Hydrotest at 1.5 times design pressure is a hold point requiring inspector signoff. " +
      "PWHT is required above 19mm nominal thickness in sour service per the supplement.";
    const blocks = explodeRunOn(text)!;
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text).toContain("EP 4-2-1");
    expect(blocks.filter((b) => b.type === "bullet").length).toBe(3);
  });

  it("keeps a long-but-complete first sentence whole as the headline", () => {
    // A user reported the collapsed headline reading "…when a system is
    // limited by the flange rating" — carved mid-thought at a comma. A
    // complete sentence up to 420 chars must survive intact, un-ellipsized.
    const firstSentence =
      "No passage gives a psig value for a Class 150 flange, because the governing rule in " +
      "EP 5-5-3 §6.6.2 is that when a system is limited by the flange rating, the hydrotest " +
      "pressure is set from the flange's maximum allowable rating at the test temperature " +
      "rather than from any fixed table value, so the number must be computed per rating class [1].";
    const text = `${firstSentence} The computed value becomes a hold point requiring inspector signoff before the test proceeds [2].`;
    const blocks = explodeRunOn(text)!;
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text).toBe(firstSentence);
    expect(blocks[0].text).not.toContain("…");
    expect(blocks.filter((b) => b.type === "bullet").length).toBeGreaterThanOrEqual(1);
  });

  it("marks a genuinely cut headline with ellipses so the cut reads intentional", () => {
    // First "sentence" longer than 420 chars with no sentence stops — it must
    // be carved, and the seam must be visible: hero trails "…", first
    // continuation bullet leads with "… ".
    const clause = (i: number) =>
      `requirement group ${i} covers the full weld procedure envelope for this line class in this unit`;
    const monster = Array.from({ length: 6 }, (_, i) => clause(i)).join(", ");
    expect(monster.length).toBeGreaterThan(420);
    const blocks = explodeRunOn(monster)!;
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text.endsWith("…")).toBe(true);
    const bullets = blocks.filter((b) => b.type === "bullet");
    expect(bullets[0].text.startsWith("… ")).toBe(true);
  });

  it("is applied by parseAnswerBlocks to run-on heroes", () => {
    const blocks = parseAnswerBlocks(`**Answer:** ${RUN_ON}`);
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text.length).toBeLessThan(220);
    expect(blocks.some((b) => b.type === "label" && b.text === "Key points")).toBe(true);
    expect(blocks.filter((b) => b.type === "bullet").length).toBeGreaterThanOrEqual(4);
  });

  it("is applied by parseAnswerBlocks to giant bare paragraphs, without the Key points label", () => {
    const blocks = parseAnswerBlocks(RUN_ON);
    expect(blocks[0].type).toBe("text");
    expect(blocks.some((b) => b.type === "label")).toBe(false);
    expect(blocks.filter((b) => b.type === "bullet").length).toBeGreaterThanOrEqual(4);
    expect(blocks.filter((b) => b.type === "important")).toHaveLength(1);
  });
});

describe("proofTerms + highlightQuote - the verification moment", () => {
  it("extracts designations, values, and content words; drops glue", () => {
    const terms = proofTerms("Preheat to **200F** minimum per `EP 5-5-2` for P-No 4 material [3]");
    expect(terms).toContain("EP 5-5-2");
    expect(terms).toContain("200F");
    expect(terms).toContain("preheat");
    expect(terms).toContain("minimum");
    expect(terms).not.toContain("the");
    expect(terms).not.toContain("must");
  });

  it("marks the claim's terms inside the source quote", () => {
    const segs = highlightQuote(
      "Preheating of P-No 4 materials shall reach 200F before the first pass.",
      proofTerms("Preheat to 200F minimum for P-No 4 [1]"),
    );
    const marked = segs.filter((s) => s.hit).map((s) => s.text.toLowerCase());
    expect(marked).toContain("200f");
    expect(marked.some((t) => t.startsWith("preheat"))).toBe(true);
    // Round trip: segments reassemble to the exact quote.
    expect(segs.map((s) => s.text).join("")).toBe("Preheating of P-No 4 materials shall reach 200F before the first pass.");
  });

  it("handles empty quotes and no terms without throwing", () => {
    expect(highlightQuote("", ["x"])).toEqual([]);
    expect(highlightQuote("some text", [])).toEqual([{ text: "some text", hit: false }]);
  });
});

describe("parseAnswerBlocks - multi-paragraph wall fallback", () => {
  it("bulletizes paragraphs 2+ when an answer has zero structure", () => {
    const p = (s: string) => `${s} and the requirement applies to every line class in this service group [1].`;
    const wall = [p("First topic covers scope"), p("Second topic covers preheat"), p("Third topic covers hydrotest"), p("Fourth topic covers PWHT")].join("\n");
    const blocks = parseAnswerBlocks(wall);
    expect(blocks[0].type).toBe("text");
    expect(blocks.filter((b) => b.type === "bullet").length).toBe(3);
  });

  it("leaves short unstructured answers and structured answers alone", () => {
    const short = parseAnswerBlocks("Not covered.\nTry rephrasing.\nOr upload the document.");
    expect(short.every((b) => b.type === "text")).toBe(true);
    const structured = parseAnswerBlocks("Intro line one [1].\n- already a bullet [1]\nTrailing note line for the reader here [2].");
    expect(structured.filter((b) => b.type === "bullet").length).toBe(1);
  });
});

describe("parseAnswerBlocks - no-wall invariant", () => {
  // The exact answer a user reported rendering as one unbroken block.
  const REPORTED =
    "For piping welded at/around pumps, the governing site document is EP 5-5-2 (Welding " +
    "Requirements for Piping Constructed to ASME B31.3), invoked by the piping standard EP 5-2-1 " +
    "§8.2.1 [143] - plus two pump-specific overlays: all compressor and pump tie-in piping in " +
    "low-alloy/stainless P-numbers must have a GTAW root with an argon backside purge per " +
    "EP 5-5-1 §15.15 [142], and for HTM pump service auxiliary piping in contact with the pumped " +
    "fluid must be butt welded and flanged or socket welded and flanged, with butt welds full " +
    "penetration per EP 6-1-5 §5.15 [141]. Below is the complete requirement set from the loaded " +
    "documents; some items (line class, AES designation, PWHT temperatures) live in documents " +
    "not retrieved and are named at the end.";

  const NASTY_INPUTS = [
    `**Answer:** ${REPORTED}\n**Basis:**\n- item [1]`,
    REPORTED,
    `**Answer:**\n${REPORTED}`,
    // Punctuation-less monster: no sentence stops, no dashes, no commas.
    Array.from({ length: 120 }, (_, i) => `word${i}`).join(" "),
    // Space-less monster (OCR/base64 junk).
    "x".repeat(900),
  ];

  it("never emits a block longer than 420 chars, whatever the model does", () => {
    for (const input of NASTY_INPUTS) {
      const blocks = parseAnswerBlocks(input);
      for (const b of blocks) {
        expect(b.text.length, `block "${b.text.slice(0, 40)}…" from input "${input.slice(0, 40)}…"`)
          .toBeLessThanOrEqual(420);
      }
      expect(blocks.length).toBeGreaterThan(1);
    }
  });

  it("handles the bare **Answer:** marker line - next line becomes the hero", () => {
    const blocks = parseAnswerBlocks("**Answer:**\nMaximum span is 7 ft [2].\n**Basis:**\n- per §5.3 [2]");
    expect(blocks[0]).toEqual({ type: "hero", text: "Maximum span is 7 ft [2]." });
    expect(blocks.some((b) => b.text === "*" || b.text === "")).toBe(false);
  });

  it("explodes the reported answer into hero + bullets in the **Answer:** form", () => {
    const blocks = parseAnswerBlocks(`**Answer:** ${REPORTED}`);
    expect(blocks[0].type).toBe("hero");
    expect(blocks[0].text.length).toBeLessThan(320);
    expect(blocks.filter((b) => b.type === "bullet").length).toBeGreaterThanOrEqual(4);
  });
});

describe("parseAnswerBlocks - paragraph runs above structure", () => {
  it("bulletizes a multi-paragraph intro even when bullets exist below", () => {
    const input = [
      "The governing document for this service is EP 5-5-2 as invoked by EP 5-2-1 for all B31.3 piping in the unit [1].",
      "Two overlays add pump-specific requirements on top of the base welding standard for this class of service [2].",
      "The alignment tolerances come from the rotating equipment standard rather than the code default values [3].",
      "### Requirements",
      "- GTAW root with argon purge [2]",
    ].join("\n");
    const blocks = parseAnswerBlocks(input);
    expect(blocks[0].type).toBe("text");
    expect(blocks[1].type).toBe("bullet");
    expect(blocks[2].type).toBe("bullet");
    expect(blocks[3]).toEqual({ type: "label", text: "Requirements" });
  });

  it("leaves a single paragraph next to structure alone", () => {
    const blocks = parseAnswerBlocks("One intro paragraph with a citation [1].\n- a bullet [1]");
    expect(blocks[0].type).toBe("text");
    expect(blocks[1].type).toBe("bullet");
  });
});

// ── Verdict + evidence spans ────────────────────────────────────────────────


describe("splitVerdict", () => {
  it("reads each verdict word and strips it from the sentence", () => {
    expect(splitVerdict("YES, WITH CONDITIONS - EP 5-2-1 Table 4 lists welded A312 304 [70].")).toEqual({
      verdict: "conditional", text: "EP 5-2-1 Table 4 lists welded A312 304 [70].",
    });
    expect(splitVerdict("NO - cast B16.9 fittings are prohibited [58].").verdict).toBe("no");
    expect(splitVerdict("YES - permitted for Category D [36].").verdict).toBe("yes");
    expect(splitVerdict("NOT SETTLED - the line class in EP 5-2-3 decides it.").verdict).toBe("unsettled");
    expect(splitVerdict("**YES** - allowed.").verdict).toBe("yes");
  });

  it("ignores ordinary sentences that start with yes/no words", () => {
    expect(splitVerdict("No welding is permitted on the shell [2].").verdict).toBeNull();
    expect(splitVerdict("Yes, the table lists it [3].").verdict).toBeNull();
    expect(splitVerdict("NOTE the spacing table applies [1].").verdict).toBeNull();
  });
});

describe("extractEvidenceBlock", () => {
  const answer = [
    "**Answer:** YES, WITH CONDITIONS - welded 304 is listed [70][11].",
    "**Basis:**",
    "- Table 4 lists A312 and A358 Grade 304 [70].",
    "",
    "**Evidence:**",
    "- [70] decides - A312/A358 304 listed for pipe - \"ASTM A358/A358M Grade 304\"",
    "- [11] decides - A312 covers welded pipe - “Seamless, Welded, and Heavily Cold Worked”",
    "- [36] limits: §6.4 applies to Table 2 pipe only: \"Restricted Service piping per Table 2\"",
    "- [9] context - no quote here",
  ].join("\n");

  it("removes the block from the text the reader sees", () => {
    const out = extractEvidenceBlock(answer);
    expect(out.answer).not.toMatch(/Evidence/);
    expect(out.answer.endsWith("[70].")).toBe(true);
  });

  it("parses role, claim, and quote per line; drops lines without a quote", () => {
    const { spans } = extractEvidenceBlock(answer);
    expect(spans).toEqual([
      { n: 70, role: "decides", claim: "A312/A358 304 listed for pipe", quote: "ASTM A358/A358M Grade 304" },
      { n: 11, role: "decides", claim: "A312 covers welded pipe", quote: "Seamless, Welded, and Heavily Cold Worked" },
      { n: 36, role: "limits", claim: "§6.4 applies to Table 2 pipe only", quote: "Restricted Service piping per Table 2" },
    ]);
  });

  it("leaves answers without a block untouched", () => {
    expect(extractEvidenceBlock("**Answer:** 250 ft-lb [2].")).toEqual({ answer: "**Answer:** 250 ft-lb [2].", spans: [] });
  });
});

describe("locateSpan", () => {
  const passage = "ASTM A312   Specification for Seamless, Welded,\nand Heavily Cold Worked Austenitic Stainless Steel Pipes ASTM A358 Specification for Electric–Fusion–Welded Pipe";

  it("finds the span despite whitespace, case, and dash differences - returning the passage's own text", () => {
    expect(locateSpan(passage, "seamless, welded, and heavily cold worked")).toBe("Seamless, Welded,\nand Heavily Cold Worked");
    expect(locateSpan(passage, "Electric-Fusion-Welded Pipe")).toBe("Electric–Fusion–Welded Pipe");
  });

  it("uses the longest piece around an ellipsis", () => {
    expect(locateSpan(passage, "ASTM A312 … Heavily Cold Worked Austenitic Stainless")).toBe("Heavily Cold Worked Austenitic Stainless");
  });

  it("returns null for words that aren't in the passage", () => {
    expect(locateSpan(passage, "welded pipe is prohibited in all services")).toBeNull();
    expect(locateSpan(passage, "A312")).toBeNull(); // too short to trust
  });
});

describe("quoteWindow", () => {
  it("frames the highlight with clipped context", () => {
    const text = "word ".repeat(100) + "THE PROOF SENTENCE" + " tail".repeat(100);
    const w = quoteWindow(text, "THE PROOF SENTENCE", 40)!;
    expect(w.hit).toBe("THE PROOF SENTENCE");
    expect(w.clippedStart && w.clippedEnd).toBe(true);
    expect(w.before.length).toBeLessThanOrEqual(40);
    expect(w.after.length).toBeLessThanOrEqual(40);
  });

  it("is null when the highlight isn't in the text", () => {
    expect(quoteWindow("abc", "zzz")).toBeNull();
  });
});

describe("parseAnswerBlocks - long markdown headings", () => {
  it("turns a long ### heading into a label, without its citation", () => {
    const blocks = parseAnswerBlocks("**Answer:** See below [2].\n### Table 1 - Applicable SEMI Programs at Equity Engineering Sites (EP 19-1-1, p.4) [2]\n- Row [2]");
    expect(blocks[1]).toEqual({ type: "label", text: "Table 1 - Applicable SEMI Programs at Equity Engineering Sites (EP 19-1-1, p.4)" });
  });
});

describe("extractAnswerMeta", () => {
  const raw = [
    "**Answering for:** 304 stainless · welded pipe · EP 5-2-1 · line class: not given",
    "**Answer:** YES, WITH CONDITIONS - Table 4 lists welded A312 304 [70].",
    "**Why:**",
    "- Table 1 sends austenitic steels to Table 4 [66].",
    "**One question:** Which line class is it? | options: 1S1; 3S2",
  ].join("\n");

  it("pulls the chips and the one question out of the text", () => {
    const m = extractAnswerMeta(raw);
    expect(m.answeringFor).toEqual(["304 stainless", "welded pipe", "EP 5-2-1", "line class: not given"]);
    expect(m.followup).toEqual({ question: "Which line class is it?", options: ["1S1", "3S2"] });
    expect(m.answer.startsWith("**Answer:**")).toBe(true);
    expect(m.answer).not.toMatch(/Answering for|One question/);
  });

  it("keeps the hero first so the answer still parses", () => {
    expect(parseAnswerBlocks(extractAnswerMeta(raw).answer)[0].type).toBe("hero");
  });

  it("marks missing facts", () => {
    expect(isMissingFact("line class: not given")).toBe(true);
    expect(isMissingFact("EP 5-2-1")).toBe(false);
  });
});

describe("structureAnswer", () => {
  it("sorts sections into why / before / more and keeps groups inside Why", () => {
    const s = structureAnswer(parseAnswerBlocks([
      "**Answer:** Use the Owner's Engineer insulation schedule [38].",
      "**Why:**",
      "### Where the rule lives",
      "- §9.0 makes the schedule govern [38].",
      "**Before you act:**",
      "- Confirm the schedule revision [38].",
      "! Steam traps shall NOT be insulated [19].",
      "**More:**",
      "- EP 11-3-2 covers application details [41].",
    ].join("\n")));
    expect(s.hero).toBe("Use the Owner's Engineer insulation schedule [38].");
    expect(s.why.map((b) => b.type)).toEqual(["label", "bullet"]);
    expect(s.before.map((b) => b.type)).toEqual(["bullet", "important"]);
    expect(s.more.some((b) => b.text.includes("EP 11-3-2"))).toBe(true);
  });

  it("maps older Basis/Check answers and drops repeats and filler", () => {
    const s = structureAnswer(parseAnswerBlocks([
      "**Answer:** Steam piping shall be insulated [19].",
      "! Steam piping, including flanges, shall be insulated [19].",
      "**Key points:**",
      "- Steam piping, including flanges, shall be insulated [19].",
      "- Details below.",
      "**Check:** verify the thickness table on p.4 [23].",
    ].join("\n")));
    expect(s.why).toEqual([]);
    expect(s.before.map((b) => b.type)).toEqual(["important", "bullet"]);
  });
});

describe("verdict answers from real use", () => {
  it("keeps a long NOT SETTLED answer in one piece instead of scattering it into Why", () => {
    const hero = "NOT SETTLED - the restricted-service welded-pipe rules in EP 5-2-1 §6.4.5/6.4.6 cover only " +
      "carbon-steel API 5L / ASTM A53 grades, not 304 SS [2], so they neither permit nor forbid your line; the " +
      "deciding documents are the line class in EP 5-2-3 and the AES rules in EP 10-2-1 / EP 10-2-3, with the " +
      "Owner's Engineer approving.";
    const s = structureAnswer(parseAnswerBlocks(`**Answer:** ${hero}\n**Why:**\n- §6.4 lists carbon steel only [2].`));
    const v = splitVerdict(s.hero ?? "");
    expect(v.verdict).toBe("unsettled");
    expect(v.text).toMatch(/^the restricted-service welded-pipe rules/);
    expect(v.text).toMatch(/Owner's Engineer approving\.$/);
    expect(s.why).toHaveLength(1);
  });

  it("reads a mixed-case verdict followed by a dash", () => {
    expect(splitVerdict("Yes, with conditions - Table 4 lists it [98].").verdict).toBe("conditional");
    expect(splitVerdict("Not settled - the line class decides.").verdict).toBe("unsettled");
  });

  it("caps Why at 4 steps and the checklist at 6, moving the rest under More", () => {
    const lines = ["**Answer:** YES - listed [1].", "**Why:**"];
    for (let i = 1; i <= 7; i++) lines.push(`- reason ${i} [1].`);
    lines.push("**Before you act:**", "! Never skip the hold point [1].");
    for (let i = 1; i <= 8; i++) lines.push(`- check ${i} [1].`);
    const s = structureAnswer(parseAnswerBlocks(lines.join("\n")));
    expect(s.why.filter((b) => b.type === "bullet")).toHaveLength(4);
    expect(s.before.filter((b) => b.type === "bullet")).toHaveLength(6);
    expect(s.before.some((b) => b.type === "important")).toBe(true);
    expect(s.more.filter((b) => b.type === "label").map((b) => b.text)).toEqual(["More of the reasoning", "More checks"]);
    expect(s.more.filter((b) => b.type === "bullet")).toHaveLength(5);
  });

  it("leaves a grouped requirements list uncapped", () => {
    const lines = ["**Answer:** Six requirements apply [1].", "**Why:**", "### Preheat"];
    for (let i = 1; i <= 6; i++) lines.push(`- requirement ${i} [1].`);
    const s = structureAnswer(parseAnswerBlocks(lines.join("\n")));
    expect(s.why.filter((b) => b.type === "bullet")).toHaveLength(6);
  });
});

describe("tables survive section splitting", () => {
  it("keeps a pipe-class table as its own chunk with rows intact", () => {
    const lines = [
      "6.2 Pipe Class 1S4",
      "The following components apply to class 1S4.",
      "Table 6 – Pipe Class 1S4",
      "Component | Size | Spec | Notes",
      "Pipe | 1/2-2 | ASTM A312 TP304 Seamless | Sch 40S",
      "Pipe | 3-24 | ASTM A312 TP304 Welded | Sch 10S",
      "Flange | All | ASTM A182 F304 | WN RF",
    ];
    const { segments } = splitPageIntoSections(lines, null);
    const chunks = segments.flatMap((s) => chunkPageText(s.text));
    const table = chunks.find((c) => c.includes("Component | Size"));
    expect(table).toBeDefined();
    expect(table!.split("\n")).toHaveLength(5);
    expect(table).toContain("Pipe | 3-24 | ASTM A312 TP304 Welded | Sch 10S");
  });
});

describe("enforceDocumentsOnly", () => {
  it("removes statements the model marked as outside the library, and says so", () => {
    const out = enforceDocumentsOnly([
      "**Answer:** NO - EP 5-2-2 §4.3 prohibits it [12].",
      "**Why:**",
      "- §4.3 prohibits slip-ons directly on fittings [12].",
      "- Engineering reason (not from your library): the fillet weld sits in the fitting's transition.",
    ].join("\n"));
    expect(out.removed).toBe(1);
    expect(out.answer).not.toMatch(/fillet weld sits/);
    expect(out.answer).toMatch(/1 statement not backed by your documents was removed/);
  });

  it("leaves a clean answer untouched", () => {
    const a = "**Answer:** YES - listed [1].";
    expect(enforceDocumentsOnly(a)).toEqual({ answer: a, removed: 0 });
  });
});

describe("hasSource", () => {
  it("accepts a citation or something the user said, nothing else", () => {
    expect(hasSource("§4.3 prohibits slip-ons on fittings [12].")).toBe(true);
    expect(hasSource("You said the line is in sour service.")).toBe(true);
    expect(hasSource("The fillet weld sits in the fitting's high-stress transition.")).toBe(false);
  });
});

describe("referencedQuote", () => {
  it("prefixes the designation and the clause the sentence sits under, and adds the page", () => {
    const quote = "6.2 Flanges 6.2.1 Weld neck flanges shall be used for Class 600. 6.2.3 Slip-on flanges shall not be directly welded to pipe fittings (e.g., welding elbows and tees).";
    expect(referencedQuote({
      documentName: "B31 - EP-5-5-1.pdf", section: "6.2 Flanges", page: 9, quote,
      highlight: "Slip-on flanges shall not be directly welded to pipe fittings (e.g., welding elbows and tees)",
    })).toBe('EP 5-5-1 §6.2.3: "Slip-on flanges shall not be directly welded to pipe fittings (e.g., welding elbows and tees)" (p.9)');
  });

  it("falls back to the section heading's number, then to no clause", () => {
    expect(referencedQuote({ documentName: "EP-5-2-1", section: "6.4 Special Requirements", page: 11, quote: "pipe may be prone to corrosion", highlight: "prone to corrosion" }))
      .toBe('EP 5-2-1 §6.4: "prone to corrosion" (p.11)');
    expect(referencedQuote({ documentName: "Hydrotest Checklist.pdf", page: 2, quote: "Vent all high points." }))
      .toBe('Hydrotest Checklist: "Vent all high points." (p.2)');
  });

  it("cites a web source by title and address", () => {
    expect(referencedQuote({ url: "https://asme.org/a", title: "ASME A", quote: "Slip-ons need straight pipe." }))
      .toBe('"Slip-ons need straight pipe." - ASME A, https://asme.org/a');
  });
});

describe("clauseFor", () => {
  it("doesn't mistake a value for a clause number", () => {
    const quote = "6.4.5 SAW pipe may be used. 4) X42 PSL2 shall have a maximum CE of 0.43 per SR18 and a yield of 50,000 psi.";
    expect(clauseFor(quote, "maximum CE of 0.43 per SR18", "6.4 Special Requirements")).toBe("6.4.5");
  });
});

// Dec 10: why the stepped answer (Why, Before you act, Watch out for, How it
// ties together, Extra knowledge) stopped showing, pinned so it can't return.
describe("the stepped answer survives how the model opens", () => {
  it("short chatter before the answer line goes; the answer leads", () => {
    const blocks = parseAnswerBlocks([
      "I read your file in full.",
      "**Answer:** Use a spiral wound gasket with inner rings [1].",
      "**Why:**",
      "- The spec calls for it on Class 600 [1].",
    ].join("\n"));
    expect(blocks[0]).toEqual({ type: "hero", text: "Use a spiral wound gasket with inner rings [1]." });
    expect(blocks.some((b) => /read your file/.test(b.text))).toBe(false);
  });

  it("a short opening that says what was not read is kept, after the answer", () => {
    for (const caveat of [
      "I could only read pages 1 to 40.",
      "I read your file, but the last sheet was blurry.",
      "Based on the attached procedure, the gasket table is missing.",
      "The second photo couldn't be read.",
    ]) {
      const blocks = parseAnswerBlocks([caveat, "**Answer:** YES [1]."].join("\n"));
      expect(blocks[0]).toEqual({ type: "hero", text: "YES [1]." });
      expect(blocks.slice(1).map((b) => b.text)).toEqual([caveat]);
    }
  });

  it("a short opening that is not filler is kept too", () => {
    const blocks = parseAnswerBlocks(["This is for the E-101 exchanger.", "**Answer:** YES [1]."].join("\n"));
    expect(blocks.map((b) => b.text)).toEqual(["YES [1].", "This is for the E-101 exchanger."]);
  });

  it("plain filler openings are dropped", () => {
    for (const filler of ["Sure, here is the answer.", "Here's what the documents say.", "I've reviewed the attached procedure.", "Based on the library, the answer is below."]) {
      const blocks = parseAnswerBlocks([filler, "**Answer:** YES [1]."].join("\n"));
      expect(blocks.map((b) => b.type)).toEqual(["hero"]);
    }
  });

  it("a long opening is kept, after the answer", () => {
    const para = "The attached procedure covers bolting for flanged joints in hydrocarbon service, and the library adds the gasket table. ".repeat(2).trim();
    const blocks = parseAnswerBlocks([para, para, "**Answer:** YES [1]."].join("\n"));
    expect(blocks[0]).toEqual({ type: "hero", text: "YES [1]." });
    // Nothing dropped (the second paragraph of a run reads as a bullet, as anywhere).
    expect(blocks.slice(1).map((b) => b.text)).toEqual([para, para]);
  });

  it("no Answer label but sectioned: the opening paragraph is the answer", () => {
    const s = structureAnswer(parseAnswerBlocks([
      "Use a spiral wound gasket with inner rings [1].",
      "**Why:**",
      "- The spec calls for it on Class 600 [1].",
    ].join("\n")));
    expect(s.hero).toBe("Use a spiral wound gasket with inner rings [1].");
    expect(s.why).toEqual([{ type: "bullet", text: "The spec calls for it on Class 600 [1]." }]);
  });

  it("a plain reply with no sections is not promoted", () => {
    expect(structureAnswer(parseAnswerBlocks("Just a plain reply with no sections.")).hero).toBeNull();
  });

  it("sorts ties, watch-outs and extra knowledge into their own parts", () => {
    const s = structureAnswer(parseAnswerBlocks([
      "**Answer:** Use a spiral wound gasket [1].",
      "**How it ties together:**",
      "- The piping class sets the gasket; the bolting spec sets the torque [1][2].",
      "**Watch out for:**",
      "! Hold point before the hydrotest [2].",
      "- The flange faces need inspecting [2].",
      "**Extra knowledge:**",
      "- Generally, spiral wound gaskets need flat, smooth faces.",
      "! In most plants, a reused gasket is a common cause of leaks.",
    ].join("\n")));
    expect(s.ties).toEqual([{ type: "bullet", text: "The piping class sets the gasket; the bolting spec sets the torque [1][2]." }]);
    expect(s.dontMiss.map((b) => b.type)).toEqual(["important", "bullet"]);
    expect(s.before).toEqual([]);
    // General knowledge stays walled off, even a "!" line.
    expect(s.extra.map((b) => b.type)).toEqual(["bullet", "important"]);
  });
});

describe("hasSource: a short line with a number still needs its source", () => {
  it("a short value line is a fact", () => {
    expect(hasSource("Max 450 psi")).toBe(false);
    expect(hasSource("Max 450 psi [2]")).toBe(true);
  });
  it("headings and lead-ins state no fact", () => {
    expect(hasSource("Root gap:")).toBe(true);
    expect(hasSource("Checked and OK")).toBe(true);
    expect(hasSource("**Yes.**")).toBe(true);
  });
  it("what was read off the asker's own file is sourced by it", () => {
    expect(hasSource("Found: 1/8 in on WPS-101", { attached: true })).toBe(true);
    expect(hasSource("Preheat 200 F on the attached WPS", { attached: true })).toBe(true);
    expect(hasSource("Per your WPS the root is E6010", { attached: true })).toBe(true);
  });
  it("with nothing attached, words about a form or procedure are no source", () => {
    expect(hasSource("Found nothing that forbids it")).toBe(false);
    expect(hasSource("The limit in the procedure is high enough")).toBe(false);
    expect(hasSource("Found: 1/8 in on WPS-101")).toBe(false);
    expect(hasSource("From your documents, the limit is 450 psi")).toBe(false);
  });
  it("a short claim with no number still needs its source", () => {
    expect(hasSource("PWHT is not required")).toBe(false);
    expect(hasSource("PWHT is not required", { attached: true })).toBe(false);
    expect(hasSource("PWHT is not required [3]")).toBe(true);
  });
});

describe("enforceDocumentsOnly keeps the Extra knowledge section", () => {
  it("removes a marked outside claim in the answer, keeps Extra knowledge lines", () => {
    const out = enforceDocumentsOnly([
      "**Answer:** Use a spiral wound gasket [1].",
      "- Gaskets wear out every five years (not from your library).",
      "**Extra knowledge:**",
      "- Generally, spiral wound gaskets need flat, smooth faces (not from your library).",
      "**More:**",
      "- Another outside claim (not from your library).",
    ].join("\n"));
    expect(out.removed).toBe(2);
    expect(out.answer).toMatch(/flat, smooth faces/);
    expect(out.answer).not.toMatch(/five years|Another outside claim/);
  });

  it("a bold bullet is not a section label", () => {
    const out = enforceDocumentsOnly([
      "**Extra knowledge:**",
      "- Generally, faces must be clean.",
      "- **Note:** a claim (not from your library).",
    ].join("\n"));
    // The bullet stays inside Extra knowledge: nothing removed.
    expect(out.removed).toBe(0);
  });
});

describe("a line that starts with the word Check keeps it", () => {
  it("only the Check: label moves to the checklist and loses its label", () => {
    const s = structureAnswer(parseAnswerBlocks([
      "**Answer:** YES [1].",
      "**Before you act:**",
      "- Check the flange faces for scratches [2].",
      "**Why:**",
      "- Checked and OK against the class sheet [1].",
      "**Check:** verify the torque table [2].",
      "Check: the gauge is calibrated.",
    ].join("\n")));
    expect(s.before.map((b) => b.text)).toEqual([
      "Check the flange faces for scratches [2].",
      "verify the torque table [2].",
      "the gauge is calibrated.",
    ]);
    expect(s.why.map((b) => b.text)).toEqual(["Checked and OK against the class sheet [1]."]);
  });
});
