import { describe, it, expect } from "vitest";
import { guessReach, docReach, folderReach, reachSource, rulesOver, rulesFor, rulesByType, suggestTypes, reachFromNode, reachNode, typeFromNode, typeNode, quietReach, reachSavePlan, settingsAfterPlan, reachSavedLine, type ReachSaveInput, gapWhy, dropQuietTies, liveRules, livePairs, indexRules, type ReachWorld } from "@/lib/estate/reach";

const world = (settings: Record<string, "site" | "compare" | "unit" | "equipment"> = {}): ReachWorld => ({
  libraries: new Map([["ss", "Site Standards"], ["ref", "Reference Materials"], ["dr", "Drawings"], ["eq", "Equipment Files"], ["pr", "Procedures"], ["misc", "Shared"]]),
  folderParent: new Map<string, string | null>([["e2g", null], ["s8", "e2g"], ["s8a", "s8"], ["crude", null]]),
  settings: new Map(Object.entries(settings)),
});

describe("guessReach", () => {
  it("reads a library's name", () => {
    expect(guessReach("Site Standards")).toBe("site");
    expect(guessReach("Reference Materials")).toBe("compare");
    expect(guessReach("Drawings")).toBe("unit");
    expect(guessReach("Equipment Files")).toBe("equipment");
    expect(guessReach("Procedures")).toBe("site");
    expect(guessReach("ASME Code Books")).toBe("site");
    expect(guessReach("Safety")).toBe("site");
    expect(guessReach("Shared")).toBe("unit");
  });
  it("codes govern even beside references; other standards are for comparison", () => {
    expect(guessReach("Codes and References")).toBe("site");
    expect(guessReach("Reference Standards")).toBe("compare");
    expect(guessReach("Other Facility Standards")).toBe("compare");
  });
});

describe("docReach", () => {
  it("guesses from the library with nothing set", () => {
    expect(docReach(world(), { id: "d1", libraryId: "ss", folderId: "s8a" })).toEqual({ reach: "site", from: "guess", at: "lib:ss" });
  });
  it("the nearest setting wins: document, then folder, then library", () => {
    const w = world({ "lib:pr": "site", "folder:crude": "unit", "doc:d9": "equipment" });
    expect(docReach(w, { id: "d1", libraryId: "pr", folderId: "crude" })).toEqual({ reach: "unit", from: "folder", at: "folder:crude" });
    expect(docReach(w, { id: "d9", libraryId: "pr", folderId: "crude" })).toEqual({ reach: "equipment", from: "document", at: "doc:d9" });
    expect(docReach(w, { id: "d2", libraryId: "pr", folderId: null })).toEqual({ reach: "site", from: "library", at: "lib:pr" });
  });
  it("a folder deep inside takes its section's setting", () => {
    const w = world({ "folder:s8": "unit" });
    expect(folderReach(w, "s8a", "ss")).toEqual({ reach: "unit", from: "folder", at: "folder:s8" });
  });
  it("survives a folder loop", () => {
    const w: ReachWorld = { ...world(), folderParent: new Map([["x", "y"], ["y", "x"]]) };
    expect(folderReach(w, "x", "ss").reach).toBe("site");
  });
  it("says where it came from", () => {
    const names = { folder: (id: string) => ({ s8: "8 - Heat Transfer" } as Record<string, string>)[id], library: (id: string) => ({ ss: "Site Standards" } as Record<string, string>)[id] };
    expect(reachSource({ reach: "site", from: "guess", at: "lib:ss" }, names)).toBe("guessed from the library's name (Site Standards)");
    expect(reachSource({ reach: "site", from: "folder", at: "folder:s8" }, names)).toBe("set on the folder 8 - Heat Transfer");
    expect(reachSource({ reach: "unit", from: "document", at: "doc:d" }, names)).toBe("set on this document");
  });
});

describe("rules", () => {
  const rules = [{ subject: "folder:s8", category: "Exchangers" }, { subject: "doc:asme8", category: "Exchangers" }, { subject: "lib:ss", category: "Tanks" }];
  it("a document carries its section's and library's types", () => {
    expect(rulesOver(world(), rules, { docId: "d1", folderId: "s8a", libraryId: "ss" }).sort()).toEqual(["Exchangers", "Tanks"]);
  });
  it("an index by type, built once, lists the same", () => {
    const by = rulesByType(rules);
    expect(rulesFor(by, "exchangers")).toEqual(rulesFor(rules, "exchangers"));
    expect(rulesFor(by, " Tanks ")).toEqual(["lib:ss"]);
    expect(rulesFor(by, "Pumps")).toEqual([]);
  });
  it("lists what governs a type, the most specific first", () => {
    expect(rulesFor(rules, "exchangers")).toEqual(["doc:asme8", "folder:s8"]);
    expect(rulesFor(rules, "Pumps")).toEqual([]);
  });
});

describe("rules and pairs still in force", () => {
  // Section 8 covers the whole site; another section and one document are
  // another facility's, for comparison.
  const w = world({ "folder:s8": "site", "folder:crude": "compare", "doc:t1": "compare" });
  const reachOf = (s: string) =>
    s.startsWith("lib:") ? folderReach(w, null, s.slice(4)).reach
      : s.startsWith("folder:") ? folderReach(w, s.slice(7), "ss").reach
        : s.startsWith("doc:") ? docReach(w, { id: s.slice(4), libraryId: "dr" }).reach : null;
  it("a rule counts only while what it hangs on covers the whole site", () => {
    const rules = [{ subject: "folder:s8", category: "Exchangers" }, { subject: "folder:crude", category: "Exchangers" }, { subject: "lib:ss", category: "Tanks" }, { subject: "doc:t1", category: "Pumps" }];
    expect(liveRules(rules, reachOf)).toEqual([{ subject: "folder:s8", category: "Exchangers" }, { subject: "lib:ss", category: "Tanks" }]);
  });
  it("a pair counts only while the other facility's document is for comparison", () => {
    const pairs = [{ theirs: "doc:t1", ours: "doc:o1" }, { theirs: "doc:t2", ours: "doc:o2" }];
    expect(livePairs(pairs, reachOf)).toEqual([{ theirs: "doc:t1", ours: "doc:o1" }]);
  });
  it("an index of the rules, built once, reads the same as the list", () => {
    const rules = [{ subject: "folder:s8", category: "Exchangers" }, { subject: "lib:ss", category: "Tanks" }, { subject: "folder:s8", category: "Coolers" }];
    const by = indexRules(rules);
    expect(by.get("folder:s8")).toEqual(["Exchangers", "Coolers"]);
    const at = { docId: "d1", folderId: "s8a", libraryId: "ss" };
    expect(rulesOver(w, by, at)).toEqual(rulesOver(w, rules, at));
  });
});

describe("suggestTypes", () => {
  const known = ["Exchangers", "Heaters / Furnaces", "Pumps", "Compressors / Blowers", "Tanks", "Vessels / Drums", "Towers / Columns", "Reactors", "Relief valves (PSV)", "Filters / Strainers"];
  it("reads the section's name", () => {
    expect(suggestTypes("8 - Heat Transfer Equipment", known)).toEqual(["Exchangers", "Heaters / Furnaces"]);
    expect(suggestTypes("9 - Storage Tanks", known)).toEqual(["Tanks"]);
    expect(suggestTypes("6 - Rotating Equipment", known)).toEqual(["Pumps", "Compressors / Blowers"]);
    expect(suggestTypes("7 - Pressure Vessels", known)).toEqual(["Vessels / Drums", "Towers / Columns", "Reactors"]);
    expect(suggestTypes("Pressure Relieving Systems", known)).toEqual(["Relief valves (PSV)"]);
  });
  it("site-wide sections suggest no type", () => {
    for (const s of ["5 - Piping", "4 - Structures & Foundations", "13 - Electrical", "2 - Documentation Requirements", "1 - Index & Use"]) expect(suggestTypes(s, known)).toEqual([]);
  });
  it("only the types this site has", () => {
    expect(suggestTypes("8 - Heat Transfer Equipment", ["Pumps"])).toEqual([]);
  });
});

describe("node ids", () => {
  it("round-trips", () => {
    expect(reachFromNode(reachNode("compare"))).toBe("compare");
    expect(reachFromNode("reach:bogus")).toBeNull();
    expect(typeFromNode(typeNode("Vessels / Drums"))).toBe("Vessels / Drums");
    expect(quietReach("site") && quietReach("compare") && !quietReach("unit")).toBe(true);
  });
});

describe("gapWhy", () => {
  it("site-wide and comparison documents are never gaps", () => {
    expect(gapWhy("site", false, false)).toBeNull();
    expect(gapWhy("compare", false, false)).toBeNull();
  });
  it("a unit's document is held once it is on its unit or on equipment", () => {
    expect(gapWhy("unit", true, false)).toBeNull();
    expect(gapWhy("unit", false, true)).toBeNull();
    expect(gapWhy("unit", false, false)).toBe("Not tied to a unit or any equipment");
  });
  it("an equipment document, or one with no reach, needs equipment", () => {
    expect(gapWhy("equipment", true, false)).toBe("Not tied to any equipment");
    expect(gapWhy(undefined, true, false)).toBe("Not tied to any equipment");
    expect(gapWhy("equipment", false, true)).toBeNull();
  });
});

describe("dropQuietTies", () => {
  const edges = [
    { a: "doc:ep", b: "cbunit:72", type: "belongs_to_unit" },
    { a: "doc:ep", b: "asset:t1", type: "tagged_to" },
    { a: "doc:ep", b: "proj:p", type: "in_project" },
    { a: "folder:f", b: "asset:t1", type: "about_asset" },
  ];
  it("the matcher never ties a site-wide or comparison document to a unit or equipment; a project link stays", () => {
    expect(dropQuietTies(edges, "doc:ep", "site").map((e) => e.type)).toEqual(["in_project", "about_asset"]);
    expect(dropQuietTies(edges, "doc:ep", "compare").map((e) => e.type)).toEqual(["in_project", "about_asset"]);
  });
  it("a unit's or equipment document keeps every tie", () => {
    expect(dropQuietTies(edges, "doc:ep", "unit")).toHaveLength(4);
    expect(dropQuietTies(edges, "doc:ep", "equipment")).toHaveLength(4);
  });
});

describe("what one save of the covers sheet writes", () => {
  // Another facility's document, paired with two of ours.
  const base: ReachSaveInput = { kind: "document", own: "compare", choice: "compare", above: "unit", ownRules: [], picked: [], ownPairs: ["doc:a", "doc:b"], removed: [], added: [] };
  it("nothing touched: Save stays off and no pair is taken off", () => {
    expect(reachSavePlan(base)).toEqual({ reach: false, rules: null, rulesCleared: false, pairsOff: [], pairsOn: [], pairsCleared: false, changed: false });
  });
  it("takes off only the pairs a person took off, and adds only the ones added", () => {
    const plan = reachSavePlan({ ...base, removed: ["doc:b", "doc:never"], added: ["doc:c", "doc:a", "doc:c"] });
    expect(plan.pairsOff).toEqual(["doc:b"]);
    expect(plan.pairsOn).toEqual(["doc:c"]);
    expect(plan.pairsCleared).toBe(false);
    expect(plan.changed).toBe(true);
  });
  it("off For comparison its pairs go, and the line says so", () => {
    const plan = reachSavePlan({ ...base, choice: "unit" });
    expect(plan).toMatchObject({ reach: true, pairsOff: ["doc:a", "doc:b"], pairsOn: [], pairsCleared: true, changed: true });
    expect(reachSavedLine("EP-101", plan, "unit", { off: ["A", "B"], on: [] }))
      .toBe("EP-101 now covers one unit. Its pairs with our documents were taken off, since it is no longer for comparison.");
  });
  it("off Whole site its types go, and the line says so", () => {
    const plan = reachSavePlan({ kind: "folder", own: "site", choice: "compare", above: "site", ownRules: ["Exchangers"], picked: ["Exchangers"], ownPairs: [], removed: [], added: [] });
    expect(plan).toMatchObject({ reach: true, rules: [], rulesCleared: true, changed: true });
    expect(reachSavedLine("Section 8", plan, "compare", { off: [], on: [] }))
      .toBe("Section 8 is now for comparison only. Its equipment types were taken off, since it no longer covers the whole site.");
  });
  it("types left on a section that is no longer site-wide do not light Save by themselves", () => {
    const plan = reachSavePlan({ kind: "folder", own: null, choice: null, above: "compare", ownRules: ["Exchangers"], picked: ["Exchangers"], ownPairs: [], removed: [], added: [] });
    expect(plan.changed).toBe(false);
    expect(plan.rules).toBeNull();
  });
  it("ticks are written only while it covers the whole site", () => {
    const site = reachSavePlan({ kind: "folder", own: null, choice: "site", above: "unit", ownRules: [], picked: ["Exchangers"], ownPairs: [], removed: [], added: [] });
    expect(site).toMatchObject({ reach: true, rules: ["Exchangers"], rulesCleared: false });
    expect(reachSavedLine("Section 8", site, "site", { off: [], on: [] })).toBe("Section 8 now covers the whole site and applies to Exchangers.");
    const unit = reachSavePlan({ kind: "folder", own: null, choice: "unit", above: "site", ownRules: [], picked: ["Exchangers"], ownPairs: [], removed: [], added: [] });
    expect(unit.rules).toBeNull();
  });
  it("says a change of pairs or types alone in plain words", () => {
    const pairs = reachSavePlan({ ...base, removed: ["doc:b"], added: ["doc:c"] });
    expect(reachSavedLine("EP-101", pairs, "compare", { off: ["B"], on: ["C"] })).toBe("EP-101 is now compared with C and is no longer compared with B.");
    const none = reachSavePlan({ kind: "library", own: "site", choice: "site", above: "site", ownRules: ["Pumps"], picked: [], ownPairs: [], removed: [], added: [] });
    expect(reachSavedLine("Site Standards", none, "site", { off: [], on: [] })).toBe("Site Standards now applies to no equipment type.");
  });
  it("gives the settings as they stand after the save", () => {
    const before = {
      settings: new Map<string, "site" | "compare" | "unit" | "equipment">([["doc:t", "compare"]]),
      rules: [{ subject: "doc:t", category: "Pumps" }, { subject: "folder:s8", category: "Exchangers" }],
      compares: [{ theirs: "doc:t", ours: "doc:a" }, { theirs: "doc:t", ours: "doc:b" }, { theirs: "doc:u", ours: "doc:a" }],
    };
    const after = settingsAfterPlan(before, "doc:t", "compare", reachSavePlan({ ...base, removed: ["doc:b"], added: ["doc:c"] }));
    expect(after.compares).toEqual([{ theirs: "doc:t", ours: "doc:a" }, { theirs: "doc:u", ours: "doc:a" }, { theirs: "doc:t", ours: "doc:c" }]);
    expect(after.rules).toBe(before.rules);
    const moved = settingsAfterPlan(before, "doc:t", null, reachSavePlan({ ...base, ownRules: ["Pumps"], picked: ["Pumps"], choice: null }));
    expect(moved.settings.has("doc:t")).toBe(false);
    expect(moved.rules).toEqual([{ subject: "folder:s8", category: "Exchangers" }]);
    expect(moved.compares).toEqual([{ theirs: "doc:u", ours: "doc:a" }]);
    // The settings it was given are left as they were.
    expect(before.settings.get("doc:t")).toBe("compare");
  });
});
