// The site map drawn four ways. Each focus builds its own tree from the
// same records; each layer switch takes a layer away and nothing else;
// a record drawn twice (equipment on two projects) is one record.

import { describe, it, expect } from "vitest";
import { focusTree, aspectsFor, focusSummary, focusParts, focusEmpty, ASPECTS, SUBJECT, type FocusNode } from "@/lib/estateFocus";
import { estateGlobe } from "@/lib/estate3d";
import { siteFacts, recordLines } from "@/lib/siteShowcase";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, type, label, href: "#", degree: 0, ...extra });
const NOW = new Date(2026, 11, 5, 15, 0, 0).getTime();
const at = (daysAgo: number) => new Date(2026, 11, 5 - daysAgo, 10, 0, 0).toISOString();

const nodes: GraphNode[] = [
  N("cbunit:20", "unit", "Crude"),
  N("cbunit:30", "unit", "Vacuum"),
  N("asset:v", "asset", "V-14", { category: "Vessels" }),
  N("asset:w", "asset", "V-15", { category: "Vessels" }),
  N("asset:e", "asset", "E-101", { category: "Exchangers" }),
  N("doc:s", "document", "SHT05", { meta: { status: "Issued", rev: "3", updatedAt: at(0) } }),
  N("doc:t", "document", "SHT06", { meta: { status: "Draft", updatedAt: at(1), checkedOutBy: "Rosa K." } }),
  N("doc:old", "document", "SHT01", { meta: { status: "Superseded", updatedAt: at(40) } }),
  N("doc:lost", "document", "Loose memo", { meta: { status: "Draft", updatedAt: at(9) } }),
  N("lib:a", "library", "P&IDs"),
  N("proj:p1", "project", "2027 Turnaround", { sub: "active" }),
  N("proj:p2", "project", "Crude rerate", { sub: "active" }),
  N("proj:p0", "project", "2024 Turnaround", { sub: "complete" }),
];
const edges: GraphEdge[] = [
  { a: "asset:v", b: "cbunit:20", type: "unit" },
  { a: "asset:w", b: "cbunit:30", type: "unit" },
  { a: "asset:e", b: "cbunit:30", type: "unit" },
  { a: "doc:s", b: "asset:v", type: "tag" },
  { a: "doc:t", b: "asset:v", type: "mention" },
  { a: "doc:old", b: "asset:w", type: "tag" },
  { a: "doc:s", b: "lib:a", type: "library" },
  { a: "doc:t", b: "lib:a", type: "library" },
  { a: "doc:lost", b: "lib:a", type: "library" },
  { a: "proj:p1", b: "doc:s", type: "project" },
  { a: "proj:p2", b: "doc:t", type: "project" },
  { a: "proj:p0", b: "doc:old", type: "project" },
];

const ids = (t: FocusNode[]) => t.map((x) => x.id);
const kinds = (t: FocusNode[], k: string) => t.filter((x) => x.kind === k).map((x) => x.graphId ?? x.id);

describe("aspects", () => {
  it("start where the list says and follow what was switched", () => {
    expect(aspectsFor("project").closed).toBe(false);
    expect(aspectsFor("project", { closed: true }).closed).toBe(true);
    for (const f of Object.keys(ASPECTS) as Array<keyof typeof ASPECTS>) {
      const a = aspectsFor(f);
      for (const x of ASPECTS[f]) expect(a[x.key]).toBe(x.on);
    }
  });
});

describe("one vocabulary: each layer and view names the kind it draws", () => {
  it("each layer carries the mark of what it puts on the map", () => {
    const role = (f: keyof typeof ASPECTS, k: string) => ASPECTS[f].find((a) => a.key === k);
    expect(role("area", "types")?.role).toBe("type");
    expect(role("area", "unplaced")?.role).toBe("unplaced");
    expect(role("equipment", "byArea")?.role).toBe("areaGroup");
    expect(role("equipment", "bareOnly")).toMatchObject({ role: "asset", hollow: true });
    expect(role("document", "byStatus")?.role).toBe("status");
    expect(role("document", "retired")).toMatchObject({ role: "document", hollow: true });
    expect(role("project", "closed")).toMatchObject({ role: "project", faded: true });
    expect(role("project", "equipment")?.role).toBe("asset");
  });
  it("each view is about its own kind", () => {
    expect(SUBJECT).toEqual({ area: ["area"], equipment: ["asset"], document: ["document"], project: ["project"] });
  });
});

describe("the count line: what's in view, kind by kind", () => {
  const parts = (f: Parameters<typeof focusTree>[0], st = {}) => focusParts(f, focusTree(f, nodes, edges, st)).map((p) => `${p.count} ${p.noun}`);
  it("areas: areas, equipment, documents first, then projects and what isn't placed", () => {
    expect(parts("area")).toEqual(["2 operating areas", "3 equipment", "4 documents", "3 projects", "1 not placed"]);
    expect(focusParts("area", focusTree("area", nodes, edges))[0].role).toBe("area");
    expect(parts("area", { docs: false, projects: false })).toEqual(["2 operating areas", "3 equipment"]);
  });
  it("counts an equipment type once however many areas it is in", () => {
    const many = Array.from({ length: 20 }, (_, i) => N(`asset:p${i}`, "asset", `P-${i + 1}`, { category: i % 2 ? "Pumps" : "Vessels" }));
    const ns = [...nodes, ...many];
    const es = [...edges, ...many.map((a, i) => ({ a: a.id, b: i < 10 ? "cbunit:20" : "cbunit:30", type: "unit" as const }))];
    const t = focusTree("area", ns, es, { docs: false, projects: false });
    // Five groups on the map (Vessels and Pumps in both areas, Exchangers
    // in one), three types of equipment.
    expect(t.filter((x) => x.kind === "category")).toHaveLength(5);
    expect(focusParts("area", t).find((x) => x.role === "type")).toEqual({ role: "type", count: 3, noun: "equipment types" });
  });
  it("equipment: types, equipment, documents, and areas when split by area", () => {
    expect(parts("equipment")).toEqual(["2 equipment types", "3 equipment", "3 documents"]);
    expect(parts("equipment", { byArea: true })).toEqual(["2 equipment types", "3 equipment", "3 documents", "2 operating areas"]);
  });
  it("documents: libraries, documents, statuses", () => {
    // Libraries show their own folders to start; by status on request.
    expect(parts("document")).toEqual(["1 library", "3 documents"]);
    expect(parts("document", { byStatus: true })).toEqual(["1 library", "3 documents", "2 statuses"]);
    // Superseded on: the one in no library brings its own group.
    expect(parts("document", { retired: true, byStatus: true })).toEqual(["2 libraries", "4 documents", "3 statuses"]);
  });
  it("projects: a piece on two projects is one piece", () => {
    expect(parts("project")).toEqual(["2 projects", "2 documents", "1 equipment"]);
  });
});

describe("areas", () => {
  it("is the estate tree: areas, equipment, documents", () => {
    const t = focusTree("area", nodes, edges);
    expect(kinds(t, "area").length).toBe(2);
    expect(kinds(t, "document")).toContain("doc:s");
    expect(t.find((x) => x.id === t.find((y) => y.id === "asset:v")!.parentId)?.kind).toBe("area");
  });
  it("types off puts the equipment straight under its area", () => {
    // A big area is split by equipment type; switched off, it isn't.
    const many = Array.from({ length: 16 }, (_, i) => N(`asset:p${i}`, "asset", `P-${i + 1}`, { category: i % 2 ? "Pumps" : "Vessels" }));
    const ns = [...nodes, ...many];
    const es = [...edges, ...many.map((a) => ({ a: a.id, b: "cbunit:20", type: "unit" as const }))];
    expect(focusTree("area", ns, es).some((x) => x.kind === "category")).toBe(true);
    const t = focusTree("area", ns, es, { types: false });
    expect(t.some((x) => x.kind === "category")).toBe(false);
    expect(t.find((x) => x.id === t.find((y) => y.id === "asset:p3")!.parentId)?.kind).toBe("area");
    expect(kinds(t, "asset").length).toBe(19);
  });
  it("documents off takes away every document and nothing else", () => {
    const all = focusTree("area", nodes, edges);
    const t = focusTree("area", nodes, edges, { docs: false });
    expect(kinds(t, "document")).toEqual([]);
    expect(kinds(t, "asset").sort()).toEqual(kinds(all, "asset").sort());
  });
});

describe("equipment", () => {
  it("groups by type, each piece with its documents", () => {
    const t = focusTree("equipment", nodes, edges);
    expect(ids(t.filter((x) => !x.parentId)).sort()).toEqual(["etype:Exchangers", "etype:Vessels"]);
    expect(t.find((x) => x.id === "etype:Vessels")?.label).toBe("Vessels (2)");
    expect(t.filter((x) => x.parentId === "asset:v").map((x) => x.id).sort()).toEqual(["doc:s", "doc:t"]);
  });
  it("by area splits each type by operating area", () => {
    const t = focusTree("equipment", nodes, edges, { byArea: true });
    const groups = t.filter((x) => x.parentId === "etype:Vessels");
    expect(groups.map((g) => g.label).sort()).toEqual(["Crude (1)", "Vacuum (1)"]);
    expect(t.find((x) => x.id === "asset:w")?.parentId).toBe("etype:Vessels:cbunit:30");
  });
  it("only with no documents keeps just the bare equipment", () => {
    const t = focusTree("equipment", nodes, edges, { bareOnly: true });
    expect(kinds(t, "asset")).toEqual(["asset:e"]);
  });
});

describe("documents", () => {
  it("files current documents by library, by status on request; superseded stays out until switched on", () => {
    const t = focusTree("document", nodes, edges);
    expect(kinds(t, "document").sort()).toEqual(["doc:lost", "doc:s", "doc:t"]);
    expect(t.filter((x) => x.parentId === "lib:a").map((x) => x.label)).toEqual(["Loose memo", "SHT05", "SHT06"]);
    const st = focusTree("document", nodes, edges, { byStatus: true });
    expect(st.filter((x) => x.parentId === "lib:a").map((x) => x.label)).toEqual(["Issued (1)", "Draft (2)"]);
    const all = focusTree("document", nodes, edges, { retired: true });
    expect(kinds(all, "document")).toContain("doc:old");
    expect(all.find((x) => x.id === "__nolib__")?.label).toBe("No library (1)");
  });
  it("only not tied to equipment keeps the untied ones", () => {
    const t = focusTree("document", nodes, edges, { untiedOnly: true, byStatus: false });
    expect(kinds(t, "document")).toEqual(["doc:lost"]);
    expect(t.find((x) => x.id === "doc:lost")?.parentId).toBe("lib:a");
  });
});

describe("projects", () => {
  it("shows open projects with their documents and equipment; closed ones on request", () => {
    const t = focusTree("project", nodes, edges);
    expect(kinds(t, "project").sort()).toEqual(["proj:p1", "proj:p2"]);
    expect(t.find((x) => x.id === "doc:s")?.parentId).toBe("proj:p1");
    expect(kinds(focusTree("project", nodes, edges, { closed: true }), "project")).toContain("proj:p0");
  });
  it("draws equipment on two projects twice, as one record", () => {
    const t = focusTree("project", nodes, edges);
    const copies = t.filter((x) => x.graphId === "asset:v");
    expect(copies.map((c) => c.id).sort()).toEqual(["proj:p1>asset:v", "proj:p2>asset:v"]);
    const g = estateGlobe(nodes, edges, { tree: t });
    const drawn = g.nodes.filter((n) => n.ref === "asset:v");
    expect(drawn).toHaveLength(2);
    expect(drawn[0].label).toBe("V-14");
    // Lights and Find go to one of them.
    expect(["proj:p1>asset:v", "proj:p2>asset:v"]).toContain(g.place.get("asset:v"));
    expect(focusSummary("project", t)).toBe("2 projects · 2 documents · 1 equipment");
  });
  it("says why nothing shows, and how to see it", () => {
    const t = focusTree("project", nodes.filter((n) => n.id !== "proj:p1" && n.id !== "proj:p2"), edges);
    expect(t).toEqual([]);
    expect(focusEmpty("project")).toMatch(/Closed projects/);
    expect(focusEmpty("equipment", { bareOnly: true })).toMatch(/Every piece/);
  });
});

describe("hover facts by record", () => {
  const lines = recordLines(nodes, edges, siteFacts(nodes, edges, NOW), NOW);
  it("says where equipment is and what changed on it", () => {
    expect(lines.get("asset:v")).toEqual(["In Crude", "Last change today", "1 in draft", "1 checked out"]);
    expect(lines.get("asset:e")).toEqual(["In Vacuum"]);
  });
  it("says what an area did this week and what it's missing", () => {
    expect(lines.get("cbunit:20")).toEqual(["2 changed this week", "1 in draft", "1 checked out"]);
    expect(lines.get("cbunit:30")).toEqual(["Last change 40 days ago", "1 equipment with no documents"]);
  });
  it("gives a document its record and the equipment it's on", () => {
    expect(lines.get("doc:s")).toEqual(["Issued · Rev 3", "Changed today", "On V-14"]);
  });
});

// Owner, Dec 8: "its not showing all and showing some children as roots".
// A library is drawn the way it files its documents: its folders, in its
// own order, each holding its folders and documents.
describe("a library's own folders", () => {
  const F = (id: string, name: string, parentId: string | null, order: number | null = null) => ({ id, name, parentId, libraryId: "lib1", order });
  const folders = [
    F("suite", "E2G Engineering Suite", null),
    F("prac", "E2G Practices", "suite"),
    F("p10", "10 Piping", "prac"),
    F("p2", "2 Pressure Vessels", "prac"),
    F("p1", "1 General", "prac"),
    F("ds", "Data Sheets", "p1"),
    F("std", "Standards", null),
    F("mss", "MSS", "std"),
    { id: "other", name: "Other library's folder", parentId: null, libraryId: "lib2", order: null },
  ];
  const D = (id: string, label: string, folderId?: string) => N(id, "document", label, { meta: { status: "Issued", ...(folderId ? { folderId } : {}) } });
  const fnodes: GraphNode[] = [
    N("lib:lib1", "library", "Site Standards"),
    D("doc:a", "EP-10-2", "ds"), D("doc:b", "EP-10-10", "ds"), D("doc:c", "EP-5", "p2"),
    D("doc:d", "EP-30", "p10"), D("doc:e", "Index", undefined), D("doc:f", "Lost", "gone"),
  ];
  const fedges: GraphEdge[] = ["a", "b", "c", "d", "e", "f"].map((x) => ({ a: `doc:${x}`, b: "lib:lib1", type: "library" }));
  const under = (t: FocusNode[], p: string) => t.filter((x) => x.parentId === p).map((x) => x.label);

  it("draws the folder tree, in counting order, with how much each holds", () => {
    const t = focusTree("document", fnodes, fedges, {}, folders);
    const suite = t.find((x) => x.label.startsWith("E2G Engineering Suite"))!;
    expect(suite.parentId).toBe("lib:lib1");
    expect(suite.kind).toBe("folder");
    expect(suite.label).toBe("E2G Engineering Suite (4)");
    const prac = t.find((x) => x.parentId === suite.id)!;
    expect(under(t, prac.id)).toEqual(["1 General (2)", "2 Pressure Vessels (1)", "10 Piping (1)"]);
    const ds = t.find((x) => x.label.startsWith("Data Sheets"))!;
    expect(under(t, ds.id)).toEqual(["EP-10-2", "EP-10-10"]);
    // The library's own documents (and one whose folder is gone) at its top,
    // after its folders. An empty folder still shows: nothing is missing.
    expect(under(t, "lib:lib1")).toEqual(["E2G Engineering Suite (4)", "Standards (0)", "Index", "Lost"]);
    expect(under(t, t.find((x) => x.label === "Standards (0)")!.id)).toEqual(["MSS (0)"]);
    // Every document once; another library's folder never.
    expect(kinds(t, "document").sort()).toEqual(["doc:a", "doc:b", "doc:c", "doc:d", "doc:e", "doc:f"]);
    expect(t.some((x) => x.label.startsWith("Other library"))).toBe(false);
    // A folder opens that folder in its library.
    expect(suite.href).toBe("/documents/lib1?folderId=suite");
  });

  it("puts hand-set places before counting order", () => {
    const t = focusTree("document", fnodes, fedges, {}, folders.map((f) => (f.id === "p10" ? { ...f, order: 0 } : f)));
    const prac = t.find((x) => x.label.startsWith("E2G Practices"))!;
    expect(under(t, prac.id)[0]).toBe("10 Piping (1)");
  });

  it("by status: each status holds the folders its documents are in", () => {
    const t = focusTree("document", fnodes, fedges, { byStatus: true }, folders);
    expect(under(t, "lib:lib1")).toEqual(["Issued (6)"]);
    const issued = t.find((x) => x.label === "Issued (6)")!;
    // Folders with none of that status are left out there.
    expect(under(t, issued.id)).toEqual(["E2G Engineering Suite (4)", "Index", "Lost"]);
  });

  it("not placed yet, in the Areas view, sits in the library's folders too", () => {
    const t = focusTree("area", fnodes, fedges, {}, folders);
    const lib = t.find((x) => x.id === "orphanlib:lib1")!;
    expect(lib.parentId).toBe("__unplaced__");
    expect(under(t, lib.id)).toEqual(["E2G Engineering Suite (4)", "Index", "Lost"]);
  });

  it("on the 3D map: folders hang under the opened library and open one at a time", () => {
    const tree = focusTree("document", fnodes, fedges, {}, folders);
    const shut = estateGlobe(fnodes, fedges, { tree });
    // Folded: the library says what it holds, nothing hangs.
    expect(shut.info.get("lib:lib1")?.docs).toBe(6);
    expect(shut.info.get("lib:lib1")?.openable).toBe(true);
    expect([...shut.info.values()].some((i) => i.role === "folder")).toBe(false);
    const open1 = estateGlobe(fnodes, fedges, { tree, open: new Set(["lib:lib1"]) });
    const suite = tree.find((x) => x.label.startsWith("E2G Engineering Suite"))!;
    const prac = tree.find((x) => x.label.startsWith("E2G Practices"))!;
    const gen = tree.find((x) => x.label.startsWith("1 General"))!;
    const si = open1.info.get(suite.id)!;
    expect(si.role).toBe("folder");
    expect(si.kind).toBe("docgroup");
    expect(si.kindLabel).toBe("Folder");
    expect(si.parentId).toBe("lib:lib1");
    expect(si.docs).toBe(4);
    expect(si.open).toBe(false);
    expect(open1.info.has(prac.id)).toBe(false);
    expect(open1.place.get("doc:a")).toBe(suite.id);
    // The suite holds only one folder: opening the suite opens that too, so
    // its numbered folders show in one click.
    const openS = estateGlobe(fnodes, fedges, { tree, open: new Set(["lib:lib1", suite.id]) });
    expect(openS.info.get(prac.id)?.parentId).toBe(suite.id);
    expect(openS.info.get(prac.id)?.open).toBe(true);
    expect(openS.info.get(gen.id)?.parentId).toBe(prac.id);
    expect(openS.info.has("doc:a")).toBe(false);
    // A folder not open: its documents are placed on it.
    expect(openS.place.get("doc:a")).toBe(gen.id);
    // The library's own documents hang beside its folders.
    expect(open1.info.get("doc:e")?.parentId).toBe("lib:lib1");
    // Each level hangs lower than the one it is in.
    expect(openS.pos[prac.id][1]).toBeLessThan(openS.pos[suite.id][1]);
    expect(openS.pos[suite.id][1]).toBeLessThan(openS.pos["lib:lib1"][1]);
    const open2 = estateGlobe(fnodes, fedges, { tree, open: new Set(["lib:lib1", suite.id, gen.id]) });
    const ds = tree.find((x) => x.label.startsWith("Data Sheets"))!;
    expect(open2.info.get(ds.id)?.parentId).toBe(gen.id);
    // Data Sheets is all 1 General holds: it opens too.
    expect(open2.info.get("doc:a")?.parentId).toBe(ds.id);
    // Nothing on one ring sits on top of another.
    const ring = [...open1.info.entries()].filter(([, i]) => i.parentId === "lib:lib1").map(([id]) => open1.pos[id]);
    for (let i = 0; i < ring.length; i++) for (let j = i + 1; j < ring.length; j++) {
      expect(Math.hypot(ring[i][0] - ring[j][0], ring[i][2] - ring[j][2])).toBeGreaterThan(20);
    }
  });

  it("a folder with many documents splits them into numbered groups inside it", () => {
    const many: GraphNode[] = [N("lib:lib1", "library", "Site Standards"), ...Array.from({ length: 30 }, (_, i) => D(`doc:m${i}`, `EP-${i % 3}-${i}`, "ds"))];
    const medges: GraphEdge[] = many.slice(1).map((d) => ({ a: d.id, b: "lib:lib1", type: "library" }));
    const tree = focusTree("document", many, medges, {}, folders);
    const ds = tree.find((x) => x.label.startsWith("Data Sheets"))!;
    const open = ["E2G Engineering Suite", "1 General"].map((n) => tree.find((x) => x.label.startsWith(n))!.id);
    const g = estateGlobe(many, medges, { tree, open: new Set(["lib:lib1", ...open]) });
    const kidsOfDs = [...g.info.entries()].filter(([, i]) => i.parentId === ds.id);
    expect(kidsOfDs.length).toBeGreaterThan(1);
    expect(kidsOfDs.every(([, i]) => i.role === "docgroup")).toBe(true);
    expect(kidsOfDs.reduce((s, [, i]) => s + i.docs, 0)).toBe(30);
  });
});
