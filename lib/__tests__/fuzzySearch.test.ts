// One search the way it's typed in the field: tags any way round, typos,
// part of a WO number.

import { describe, it, expect } from "vitest";
import { searchMatcher, searchFilter, searchMatches, editDistance, listFilter, pickBest, tagPattern, typedTags } from "@/lib/fuzzySearch";

const names = [
  "WO 310359 V-01 - De-Butanizer Column Schultz",
  "WO 310357 V-03 - De-Ethanizer Column Schultz",
  "WO 310661 Pull V-12A - 2nd Stage Suction Bottle",
  "WO 310745 PSV-823 - V-01 De-Butanizer Reboiler Pressure Relief",
  "WO 310456 E-02 - De-Butanizer Condenser Ancon",
  "WO 305282 LRU-078 - Replace Piping from V-21 to V-11",
  "WO 308260 MCC #4 - LRU Switch House Cleaning",
  "WO 312478 E-22 - Compressor Interstage Cooler - Tubes",
];
const find = (q: string) => searchFilter(names, q, (x) => x).map((x) => x.split(" ")[1]);

describe("equipment tags, however they're typed", () => {
  it("v1, v-1, V 01, V-01 all find V-01 (and the PSV on it), not V-12 or V-11", () => {
    for (const q of ["v1", "v-1", "V 01", "V-01", "v01"]) expect(find(q).sort()).toEqual(["310359", "310745"]);
  });
  it("e2 is E-02, not E-22", () => expect(find("e2")).toEqual(["310456"]));
  it("v12 finds V-12A; v12a too", () => {
    expect(find("v12")).toEqual(["310661"]);
    expect(find("v-12a")).toEqual(["310661"]);
  });
  it("psv823, PSV 823; mcc4, MCC #4; lru78 and lru-078", () => {
    expect(find("psv823")).toEqual(["310745"]);
    expect(find("PSV 823")).toEqual(["310745"]);
    expect(find("mcc4")).toEqual(["308260"]);
    expect(find("lru78")).toEqual(["305282"]);
    expect(find("lru-078")).toEqual(["305282"]);
  });
});

describe("typos and part words", () => {
  it("a letter off, or two swapped, in a longer word", () => {
    expect(find("debutanizr")).toEqual(["310359", "310745", "310456"]);
    expect(find("condensor")).toEqual(["310456"]);
    expect(find("shultz").sort()).toEqual(["310357", "310359"]);
    expect(find("comrpessor")).toEqual(["312478"]);
  });
  it("the start of a word, or of a WO number", () => {
    expect(find("reboil")).toEqual(["310745"]);
    expect(find("31074")).toEqual(["310745"]);
    expect(find("3103").sort()).toEqual(["310357", "310359"]);
  });
  it("every word must be found; the best matches first", () => {
    expect(find("v1 column")).toEqual(["310359"]);
    expect(find("column v1 reboiler")).toEqual([]);
    expect(searchFilter(["Debutanizer column", "De-Butanizer Column"], "de-butanizer", (x) => x)).toHaveLength(2);
    const m = searchMatcher("column");
    expect(m("V-01 Column")).toBeGreaterThan(m("V-01 Colum"));
  });
  it("short words aren't guessed at; nothing typed keeps everything", () => {
    expect(searchMatches("cat", "car wash")).toBe(false);
    expect(find("")).toHaveLength(names.length);
  });
  it("edit distance counts a swap as one", () => {
    expect(editDistance("comrpessor", "compressor")).toBe(1);
    expect(editDistance("abc", "xyz", 1)).toBe(2);
  });
});

describe("a list's own filter (rows keep their order)", () => {
  const rows = [
    "310359 Open and clean tower V-4 (2010.04) Stripper Tower not started",
    "310357 Replace sump pump P-12A (2020.12) printed",
    "310661 Clean exchanger E-101 (2030.01) De-Butanizer Cooler approved",
    "305282 Inspect V-41 (2010.41) power feed",
  ];
  const keep = (q: string) => { const f = listFilter(q); return rows.filter(f).map((r) => r.split(" ")[0]); };
  it("a tag typed without its dash, with a space or with zeros finds it, and only it", () => {
    for (const q of ["v4", "V4", "v-4", "v 4", "V-04"]) expect(keep(q)).toEqual(["310359"]);
    expect(keep("e101")).toEqual(["310661"]);
    expect(keep("p12a")).toEqual(["310357"]);
    expect(keep("p12")).toEqual(["310357"]);
    // V-4 is not V-41; two digits typed is the start of a longer number.
    expect(keep("v41")).toEqual(["305282"]);
    expect(keep("v-41")).toEqual(["305282"]);
    expect(keep("e-10")).toEqual(["310661"]);
    expect(keep("e-1")).toEqual([]);
  });
  it("what matched as typed still matches: part of a number, part of a word, a state", () => {
    expect(keep("0359")).toEqual(["310359"]);
    expect(keep("2010.4")).toEqual(["310359", "305282"]);
    expect(keep("stripp")).toEqual(["310359"]);
    expect(keep("printed")).toEqual(["310357"]);
    expect(keep("butanizer")).toEqual(["310661"]);
    expect(keep("debutanizer")).toEqual(["310661"]);
  });
  it("every word must be found, tags and plain words together", () => {
    expect(keep("v4 open")).toEqual(["310359"]);
    expect(keep("v4 0359")).toEqual(["310359"]);
    expect(keep("v4 pump")).toEqual([]);
    expect(keep("clean e101")).toEqual(["310661"]);
  });
  it("words are not guessed at: pump is not sump, tower is not power", () => {
    expect(keep("pump")).toEqual(["310357"]);
    expect(keep("tower")).toEqual(["310359"]);
    expect(keep("towr")).toEqual([]);
  });
  it("a word and part of a number is still found, as it was before tags were read", () => {
    expect(keep("tower 310")).toEqual(["310359"]);
    expect(keep("clean 3106")).toEqual(["310661"]);
    expect(keep("pump 3103")).toEqual(["310357"]);
    expect(keep("sump 12")).toEqual(["310357"]);
    // Two letters and a number that stand apart in the text (a flange spec).
    const spec = listFilter("rf 300");
    expect(spec("4 in 300# RF WN flange")).toBe(true);
    expect(listFilter("wn 300")("4 in 300# RF WN flange")).toBe(true);
    // ...but two letters that are a tag's letters stay a tag: PV-4 is not PV-41.
    expect(listFilter("pv 4")("Stroke PV-41")).toBe(false);
    expect(listFilter("pv 4")("Stroke PV-4")).toBe(true);
    // A tag typed with a space among other words is still that tag.
    expect(keep("v 4 open")).toEqual(["310359"]);
    expect(keep("inspect v 4")).toEqual([]);
    expect(keep("tower 310 open")).toEqual(["310359"]);
    // One letter never falls back: "e 101" is E-101 only.
    expect(keep("e 101")).toEqual(["310661"]);
    expect(listFilter("e 101")("Replace 1010 gasket")).toBe(false);
  });
  it("a tag is not the tail of longer letters: v4 is not Rev4, v-4 is not PSV-4", () => {
    expect(listFilter("v4")("D-1004 Rev4 issued")).toBe(false);
    expect(listFilter("v 4")("D-1004 REV 4 issued")).toBe(false);
    expect(listFilter("v-4")("Test PSV-4 on the bench")).toBe(false);
    expect(listFilter("v4")("Rev4 of the V-4 datasheet")).toBe(true);
    expect(listFilter("v-4")("(V-4) open and clean")).toBe(true);
  });
  it("a number typed in parts is found with its parts side by side, not a 1 and a 2 somewhere", () => {
    expect(listFilter("1/2")("E-2 gasket set qty 1")).toBe(false);
    expect(listFilter("1/2")("1-1/2 in gate valve")).toBe(true);
    expect(listFilter("3/4")("4 in 300# flange, 3 off")).toBe(false);
    expect(listFilter("3/4")("3/4 in ball valve")).toBe(true);
    expect(listFilter("2030.3")("Cooler (2030.03) bay")).toBe(true);
    expect(listFilter("2030.3")("Area 2030 bay 3")).toBe(false);
    expect(listFilter("2030.3")("3 pumps in 2030")).toBe(false);
    expect(listFilter("12/5/2026")("Due 12/05/2026")).toBe(true);
  });
  it("nothing typed keeps every row", () => {
    expect(keep("")).toHaveLength(rows.length);
    expect(keep("   ")).toHaveLength(rows.length);
  });
  it("a number typed with its zeros is found as typed: dr-00 is the start of DR-0012", () => {
    expect(listFilter("dr-00")("DR-0012 Piping plan")).toBe(true);
    expect(listFilter("pid-01")("PID-0107 Feed section")).toBe(true);
    expect(listFilter("dr-00")("DR-12 Piping plan")).toBe(false);
    // Without zeros the tag stays whole: DR-1 is not DR-12.
    expect(listFilter("dr-1")("DR-12 Piping plan")).toBe(false);
  });
  it("a document number typed in one piece finds that document, not every row with its parts somewhere", () => {
    const f = listFilter("100-pid-0012");
    expect(f("100-PID-0012 Feed section sheet 1 rev 2")).toBe(true);
    expect(f("100-PID-0120 Overhead sheet 1 rev 2")).toBe(false);
    expect(f("100-PID-1200 Utilities sheet 1 rev 2")).toBe(false);
    // "pid" and a 12 (the sheet) are both in this row, apart.
    expect(f("100-PID-0034 Bottoms sheet 12 rev 0")).toBe(false);
    const d = listFilter("d-1004-01");
    expect(d("D-1004-01 General arrangement rev 3")).toBe(true);
    expect(d("D-1004-02 Nozzle schedule rev 1")).toBe(false);
    expect(d("D-10041-07 Platform rev 1")).toBe(false);
    expect(listFilter("ep-5-2-3")("EP 5-2-3 Piping specification")).toBe(true);
    expect(listFilter("ep-5-2-3")("EP 5-3-2 Valve specification")).toBe(false);
  });
  it("...however its parts are joined, whatever zeros lead a number, and while it is still being typed", () => {
    expect(listFilter("v-04-ds-001")("V-4-DS-001 Datasheet")).toBe(true);
    expect(listFilter("100pid0012")("100-PID-0012 Feed section")).toBe(true);
    expect(listFilter("100pid001")("100-PID-0012 Feed section")).toBe(true);
    expect(listFilter("100-pid-00")("100-PID-0012 Feed section")).toBe(true);
    expect(listFilter("x-31-ds")("X-31 DS-001 Datasheet")).toBe(true);
    expect(listFilter("e-101a/b")("E-101 A/B Feed exchangers")).toBe(true);
  });
  it("words typed in one piece are still each looked for, and so are tags with a slash between", () => {
    expect(listFilter("crude/vacuum")("Vacuum and Crude units")).toBe(true);
    expect(listFilter("p&id")("P and ID markup")).toBe(true);
    expect(listFilter("e-101/e-102")("E-101 and E-102 bundle pull")).toBe(true);
    expect(listFilter("v-1,v-2")("Blind V-2, then V-1")).toBe(true);
    expect(listFilter("e-101/e-102")("E-101 bundle pull")).toBe(false);
  });
  it("a document number typed with spaces, or with no dashes at all, still finds that document only", () => {
    const f = listFilter("100 pid 0012");
    expect(f("100-PID-0012 Feed section sheet 1 rev 2")).toBe(true);
    expect(f("100-PID-0120 Overhead sheet 1 rev 2")).toBe(false);
    expect(f("100-PID-1200 Utilities sheet 1 rev 2")).toBe(false);
    expect(f("100-PID-0034 Bottoms sheet 12 rev 0")).toBe(false);
    expect(listFilter("pid00")("100-PID-0012 Feed section")).toBe(true);
    expect(listFilter("d100401")("D-1004-01 General arrangement")).toBe(true);
    expect(listFilter("d100401")("D-1004-02 Nozzle schedule")).toBe(false);
    // Zeros typed in front still mean the same tag: "v 04" is V-4, "e022" is E-22, and not E-220.
    expect(listFilter("v 04")("Blind V-4 inlet")).toBe(true);
    expect(listFilter("e022")("Pull E-22 bundle")).toBe(true);
    expect(listFilter("e022")("Pull E-220 bundle")).toBe(false);
    // A short tag is never found inside a longer one by its letters and digits alone.
    expect(listFilter("v4")("V-41 general arrangement")).toBe(false);
  });
  it("a train letter may be written with a dash: p101a is P-101A and P-101-A", () => {
    expect(listFilter("p101a")("P-101-A pump seal plan")).toBe(true);
    expect(listFilter("p101a")("P-101A pump seal plan")).toBe(true);
    expect(listFilter("e22a")("E-22-A/B bundle pull")).toBe(true);
    // A word after the tag is not its letter.
    expect(listFilter("p101a")("P-101 a new gasket")).toBe(false);
    expect(listFilter("p101a")("P-101-AB spare")).toBe(false);
    expect(searchMatches("p-101a", "Pull P-101-A seal")).toBe(true);
  });
  it("a tag in a file name (joined with an underscore or a dot) is the same tag", () => {
    for (const q of ["v4", "v-4", "v 4", "V-04"]) expect(listFilter(q)("V_4_datasheet.pdf"), q).toBe(true);
    expect(listFilter("v4")("V_41_datasheet.pdf")).toBe(false);
    expect(listFilter("v4")("REV_4_markup.pdf")).toBe(false);
    expect(searchMatches("x31", "X_31_datasheet.pdf")).toBe(true);
    // Typed with its zeros, as the file name writes it.
    expect(listFilter("sop-001")("SOP_001_Lockout.pdf")).toBe(true);
    expect(listFilter("pid-0012")("100_PID_0012_rev2.pdf")).toBe(true);
    expect(listFilter("lru078")("LRU.078 feeder")).toBe(true);
    expect(listFilter("rev0")("Rev. 0 IFC")).toBe(true);
    expect(listFilter("pid-0012")("100-PID-0120 Overhead")).toBe(false);
    expect(listFilter("pid-0012")("PID index, sheet 12")).toBe(false);
  });
  it("a grade typed in one piece finds the row that writes Gr or Grade before it", () => {
    expect(listFilter("a106-b")("Pipe 2 in sch 80 A106 Gr B smls")).toBe(true);
    expect(listFilter("sa-516-70")("Plate SA516 Gr 70 0.5 in")).toBe(true);
    expect(listFilter("sa-516-70")("Plate SA-516 Grade 70")).toBe(true);
    expect(listFilter("sa-516-70")("Plate SA-516 Gr 60")).toBe(false);
    // Never inside a plain number: a half is not "1 in Gr 2".
    expect(listFilter("1/2")("Tube 1 in Gr 2 titanium")).toBe(false);
  });
  it("tags typed short (e-22a/b, e-101/102) find the row that writes each one in full", () => {
    expect(listFilter("e-22a/b")("E-22A/E-22B Interstage coolers")).toBe(true);
    expect(listFilter("e-22a/b")("E-22A and E-22B Interstage coolers")).toBe(true);
    expect(listFilter("e-101/102")("E-101 and E-102 bundle pull")).toBe(true);
    expect(listFilter("e-101/102/103")("E-101, E-102, E-103 feed exchangers")).toBe(true);
    expect(listFilter("e-22a/b")("E-22A bundle only")).toBe(false);
    expect(listFilter("e-101/102")("E-101 only, WO 102")).toBe(false);
    expect(listFilter("v-1/2")("V-1 1/2 in drain")).toBe(false);
  });
  it("a long pasted blob finds nothing and never throws", () => {
    for (const blob of ["a1".repeat(4000), "1".repeat(100000) + ".5", "v" + "7".repeat(100000), "x".repeat(160000) + "-1-2"]) {
      const f = listFilter(blob);
      expect(f("V-4 Stripper open and clean")).toBe(false);
      expect(pickBest(["V-4 Stripper"], blob, (d) => d, 8)).toEqual([]);
    }
    // A long document number is still a document number.
    expect(listFilter("100-pid-0012-sht-001-rev-02-ifc")("100-PID-0012 SHT 001 REV 02 IFC")).toBe(true);
  });
});

describe("a picker's short list (pickBest)", () => {
  const docs = ["D-1041 V-41 general arrangement", "D-1004 V-4 general arrangement", "D-2001 Valve list rev 4", "D-3000 Pump P-101 datasheet", "D-1005 V-04 nozzle schedule"];
  const pick = (q: string, n = 8) => pickBest(docs, q, (d) => d, n).map((d) => d.split(" ")[0]);
  it("the tag typed any way comes first, in the list's own order between equals", () => {
    expect(pick("v4")).toEqual(["D-1004", "D-1005"]);
    expect(pick("V-04")).toEqual(["D-1004", "D-1005"]);
  });
  it("then what only holds the text as typed; the rest is left out", () => {
    // "v-4" as typed is also the start of V-41: kept, after the tag itself.
    expect(pick("v-4")).toEqual(["D-1004", "D-1005", "D-1041"]);
    expect(pick("d-10")).toEqual(["D-1041", "D-1004", "D-1005"]);
    expect(pick("p-1")).toEqual(["D-3000"]);
    expect(pick("boiler")).toEqual([]);
  });
  it("cuts to the limit after ranking, and keeps everything when nothing is typed", () => {
    expect(pick("v-4", 2)).toEqual(["D-1004", "D-1005"]);
    expect(pick("", 3)).toEqual(["D-1041", "D-1004", "D-2001"]);
  });
});

describe("the tags in what was typed", () => {
  it("typedTags reads each tag, however it's written", () => {
    expect(typedTags("v4")).toEqual(["v4"]);
    expect(typedTags("V 04 datasheet")).toEqual(["v4"]);
    expect(typedTags("p-101a and e 22")).toEqual(["p101a", "e22"]);
    expect(typedTags("datasheet")).toEqual([]);
    expect(typedTags("310359")).toEqual([]);
    // A little word between two numbers is not a tag's letters.
    expect(typedTags("1 to 5")).toEqual([]);
    expect(typedTags("torque bolts 1 to 5")).not.toContain("to5");
    expect(typedTags("3 of 4 for v4")).toEqual(["v4"]);
    // Typed alone it is still a tag.
    expect(typedTags("to 5")).toEqual(["to5"]);
  });
  it("tagPattern is the same rule for the database: V-4 any way, not V-41 or Rev 4", () => {
    // The database's own spelling of "a space" ([:space:]) read as this language's.
    const re = new RegExp(tagPattern("v4")!.replace("[:space:]", "\\s"), "i");
    for (const s of ["V-4", "v4", "V 4", "V-04", "Clean V-4 tower", "(V-4)", "V_4_datasheet.pdf", "V.4"]) expect(re.test(s), s).toBe(true);
    for (const s of ["V-41", "REV 4", "Rev4", "PV-4", "V-14"]) expect(re.test(s), s).toBe(false);
    expect(tagPattern("datasheet")).toBeNull();
    expect(tagPattern("")).toBeNull();
  });
});
