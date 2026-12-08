import { describe, it, expect } from "vitest";
import { guessReach, docReach, folderReach, reachSource, rulesOver, rulesFor, suggestTypes, reachFromNode, reachNode, typeFromNode, typeNode, quietReach, gapWhy, dropQuietTies, type ReachWorld } from "@/lib/estate/reach";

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
  it("lists what governs a type, the most specific first", () => {
    expect(rulesFor(rules, "exchangers")).toEqual(["doc:asme8", "folder:s8"]);
    expect(rulesFor(rules, "Pumps")).toEqual([]);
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
