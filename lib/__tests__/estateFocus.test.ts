// The site map drawn four ways. Each focus builds its own tree from the
// same records; each layer switch takes a layer away and nothing else;
// a record drawn twice (equipment on two projects) is one record.

import { describe, it, expect } from "vitest";
import { focusTree, aspectsFor, focusSummary, focusEmpty, ASPECTS, type FocusNode } from "@/lib/estateFocus";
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
  it("files current documents by library and status; superseded stays out until switched on", () => {
    const t = focusTree("document", nodes, edges);
    expect(kinds(t, "document").sort()).toEqual(["doc:lost", "doc:s", "doc:t"]);
    expect(t.filter((x) => x.parentId === "lib:a").map((x) => x.label)).toEqual(["Issued (1)", "Draft (2)"]);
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
