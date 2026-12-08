// Find on the site map reads a plain sentence: what it understood comes
// back as chips, the rest is searched as text, and one line answers.

import { describe, it, expect } from "vitest";
import { queryVocab, parseMapQuery, runMapQuery, dropChip, queryExamples, queryFacets } from "@/lib/mapQuery";
import { findOnMap } from "@/lib/siteShowcase";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, type, label, href: "#", degree: 0, ...extra });

// Dec 7, 2026 at 3:00 PM local time.
const NOW = new Date(2026, 11, 7, 15, 0, 0).getTime();
const at = (daysAgo: number) => new Date(2026, 11, 7 - daysAgo, 10, 0, 0).toISOString();

const nodes: GraphNode[] = [
  N("cbunit:10", "unit", "Crude Unit", { sub: "Unit 10" }),
  N("cbunit:200", "unit", "Unit 200 Hydrotreater", { sub: "Unit 200" }),
  N("unit:old", "unit", "Crude Unit", { sub: "10" }),          // the same area, drawn twice
  N("asset:p1", "asset", "P-101", { category: "Pumps" }),
  N("asset:p2", "asset", "P-102", { category: "Pumps" }),
  N("asset:e1", "asset", "E-101", { category: "Exchangers" }),
  N("asset:h1", "asset", "H-101", { sub: "CRUDE HEATER" }),     // type read from its name
  N("asset:e2", "asset", "E-201", { category: "Exchangers" }),
  N("asset:p3", "asset", "P-201", { category: "Pumps" }),
  N("doc:pid1", "document", "PID-100", { meta: { status: "Draft", updatedAt: at(1), checkedOutBy: "Rosa K." } }),
  N("doc:pid2", "document", "PID-200", { meta: { status: "Issued", updatedAt: at(2) } }),
  N("doc:ds1", "document", "DS-101", { meta: { status: "Issued", updatedAt: at(20) } }),
  N("doc:ds2", "document", "DS-201", { meta: { status: "Draft", updatedAt: at(0) } }),
  N("doc:memo", "document", "Loose memo", { meta: { status: "Draft", updatedAt: at(40) } }),
  N("doc:old", "document", "PID-300", { meta: { status: "Issued", updatedAt: at(10) } }),
  N("lib:pid", "library", "P&IDs"),
  N("lib:ds", "library", "Datasheets"),
  N("proj:hds", "project", "Hydrotreater Revamp"),
];
const edges: GraphEdge[] = [
  { a: "asset:p1", b: "cbunit:10", type: "unit" },
  { a: "asset:p2", b: "cbunit:10", type: "unit" },
  { a: "asset:e1", b: "cbunit:10", type: "unit" },
  { a: "asset:h1", b: "unit:old", type: "unit" },
  { a: "asset:e2", b: "cbunit:200", type: "unit" },
  { a: "asset:p3", b: "cbunit:200", type: "unit" },
  { a: "doc:pid1", b: "asset:p1", type: "tag" },
  { a: "doc:pid2", b: "asset:e2", type: "tag" },
  { a: "doc:ds1", b: "asset:e1", type: "tag" },
  { a: "doc:ds2", b: "asset:p3", type: "mention" },
  { a: "doc:memo", b: "cbunit:200", type: "unit" },
  { a: "doc:pid1", b: "lib:pid", type: "library" },
  { a: "doc:pid2", b: "lib:pid", type: "library" },
  { a: "doc:old", b: "lib:pid", type: "library" },
  { a: "doc:ds1", b: "lib:ds", type: "library" },
  { a: "doc:ds2", b: "lib:ds", type: "library" },
  { a: "proj:hds", b: "asset:e2", type: "project" },
  { a: "proj:hds", b: "doc:ds2", type: "project" },
];

const vocab = queryVocab(nodes, edges);
const ask = (q: string) => {
  const p = parseMapQuery(q, vocab);
  const r = runMapQuery(p, nodes, edges, { now: NOW });
  return { ...p, ...r, ids: r.hits.map((h) => h.id), kinds: p.chips.map((c) => c.kind) };
};

describe("the words it knows come from the data", () => {
  it("one area per place, the busiest first; types, statuses and people by how common", () => {
    expect(vocab.areas.map((a) => [a.id, a.label, a.code])).toEqual([["cbunit:10", "Crude Unit", "10"], ["cbunit:200", "Unit 200 Hydrotreater", "200"]]);
    expect(vocab.types).toEqual(["Pumps", "Exchangers", "Heaters / Furnaces"]);
    expect(vocab.statuses).toEqual(["Draft", "Issued"]);
    expect(vocab.people).toEqual(["Rosa K."]);
    expect(vocab.libraries.map((l) => l.label)).toEqual(["Datasheets", "P&IDs"]);
    expect(queryVocab(nodes, edges)).toBe(vocab);
  });

  it("examples are made from real names and each one is understood", () => {
    const ex = queryExamples(vocab);
    expect(ex).toEqual(["pumps in Crude Unit", "changed this week", "checked out", "equipment with no documents"]);
    for (const q of ex) expect(parseMapQuery(q, vocab).chips.length).toBeGreaterThan(0);
    expect(ask(ex[0]).ids).toEqual(["asset:p1", "asset:p2"]);
  });
});

describe("type and area", () => {
  it("pumps in crude", () => {
    const r = ask("pumps in crude");
    expect(r.chips.map((c) => [c.kind, c.label])).toEqual([["type", "Pumps"], ["area", "Crude Unit"]]);
    expect(r.rest).toBe("");
    expect(r.ids).toEqual(["asset:p1", "asset:p2"]);
    expect(r.hits[0].why).toBe("Pump · in Crude Unit");
    expect(r.answer).toBe("2 pumps in Crude Unit.");
  });

  it("a singular word finds a two-name type, and a legacy unit counts as its area", () => {
    const r = ask("Show me the furnace in Crude Unit");
    expect(r.chips.map((c) => c.label)).toEqual(["Heaters / Furnaces", "Crude Unit"]);
    expect(r.ids).toEqual(["asset:h1"]);
    expect(r.answer).toBe("1 heater / furnace in Crude Unit.");
  });

  it("an area by its number, and a project by 'on ... project'", () => {
    expect(ask("unit 200 pumps").ids).toEqual(["asset:p3"]);
    const r = ask("exchangers on the hydrotreater project");
    expect(r.chips.map((c) => [c.kind, c.label])).toEqual([["type", "Exchangers"], ["project", "Hydrotreater Revamp"]]);
    expect(r.ids).toEqual(["asset:e2"]);
    expect(r.answer).toBe("1 exchanger on Hydrotreater Revamp.");
    // Without "on" or "project", a name is an area, not a project.
    expect(ask("exchangers in hydrotreater").chips.map((c) => c.kind)).toEqual(["type", "area"]);
  });

  it("an area alone is the place and what's in it", () => {
    const r = ask("crude");
    expect(r.ids[0]).toBe("cbunit:10");
    expect(r.ids).not.toContain("unit:old");
    expect(r.answer).toBe("Crude Unit: 4 pieces of equipment and 2 documents.");
  });

  it("documents are in an area through their equipment or the unit itself", () => {
    expect(ask("documents in unit 200").ids).toEqual(["doc:ds2", "doc:memo", "doc:pid2"]);
  });
});

describe("status, time and who has it", () => {
  it("drafts changed this week", () => {
    const r = ask("drafts changed this week");
    expect(r.chips.map((c) => [c.kind, c.label])).toEqual([["status", "Draft"], ["time", "Changed this week"]]);
    expect(r.ids).toEqual(["doc:ds2", "doc:pid1"]);
    expect(r.hits.find((h) => h.id === "doc:pid1")!.why).toBe("Draft · changed yesterday");
    expect(r.answer).toBe("2 drafts changed this week.");
  });

  it("today, yesterday, the last 30 days, and 'changed' alone", () => {
    expect(ask("changed today").ids).toEqual(["doc:ds2"]);
    expect(ask("yesterday").ids).toEqual(["doc:pid1"]);
    expect(ask("documents changed in the last 30 days").ids).toEqual(["doc:ds1", "doc:ds2", "doc:pid1", "doc:pid2", "doc:old"]);
    expect(ask("changed").chips[0].label).toBe("Changed this week");
  });

  it("equipment asked about by time means its documents changed", () => {
    const r = ask("pumps changed this week");
    expect(r.ids).toEqual(["asset:p1", "asset:p3"]);
    expect(r.answer).toBe("2 pumps with documents changed this week.");
  });

  it("checked out, by anyone or by name", () => {
    const r = ask("documents checked out by rosa");
    expect(r.chips.map((c) => c.label)).toEqual(["Documents", "Checked out to Rosa K."]);
    expect(r.ids).toEqual(["doc:pid1"]);
    expect(r.answer).toBe("1 document checked out to Rosa K.");
    expect(ask("checked out").chips[0].label).toBe("Checked out");
    expect(ask("rosa's drafts").ids).toEqual(["doc:pid1"]);
  });
});

describe("gaps", () => {
  it("equipment with no documents", () => {
    const r = ask("equipment with no documents");
    expect(r.chips.map((c) => c.kind)).toEqual(["kind", "gap"]);
    expect(r.ids).toEqual(["asset:h1", "asset:p2"]);
    expect(r.answer).toBe("2 pieces of equipment with no documents.");
  });

  it("documents not tied yet (the Gaps view's rule)", () => {
    const r = ask("documents with no equipment");
    expect(r.ids).toEqual(["doc:memo", "doc:old"]);
    expect(r.answer).toBe("2 documents not tied yet.");
    expect(ask("untied").ids).toEqual(["doc:memo", "doc:old"]);
  });
});

describe("libraries", () => {
  it("P&IDs in unit 200, by any spelling", () => {
    const r = ask("P&IDs in unit 200");
    expect(r.chips.map((c) => [c.kind, c.label])).toEqual([["library", "P&IDs"], ["area", "Unit 200 Hydrotreater"]]);
    expect(r.ids).toEqual(["doc:pid2"]);
    expect(r.answer).toBe("1 P&ID in Unit 200 Hydrotreater.");
    expect(ask("pids").chips[0].label).toBe("P&IDs");
    expect(ask("p&id").chips[0].label).toBe("P&IDs");
    expect(ask("datasheet in crude").answer).toBe("1 datasheet in Crude Unit.");
  });
});

describe("commands and questions", () => {
  it("only the whole text is a command", () => {
    const c = (q: string) => parseMapQuery(q, vocab).command;
    expect(c("flatten")).toEqual({ verb: "shape", shape: "flat" });
    expect(c("Make it flat")).toEqual({ verb: "shape", shape: "flat" });
    expect(c("explode")).toEqual({ verb: "apart", on: true });
    expect(c("pull apart")).toEqual({ verb: "apart", on: true });
    expect(c("put back together")).toEqual({ verb: "apart", on: false });
    expect(c("sphere")).toEqual({ verb: "shape", shape: "ball" });
    expect(c("take a tour")).toEqual({ verb: "tour" });
    expect(c("reset")).toEqual({ verb: "reset" });
    expect(c("fit all")).toEqual({ verb: "fit" });
    expect(c("top view")).toEqual({ verb: "top" });
    expect(c("from above")).toEqual({ verb: "top" });
    expect(c("side view")).toEqual({ verb: "side" });
    expect(parseMapQuery("flatten", vocab).chips).toEqual([]);
    const g = parseMapQuery("flat gasket", vocab);
    expect(g.command).toBeNull();
    expect(g.chips).toEqual([]);
    expect(g.rest).toBe("flat gasket");
  });

  it("knows a question and still reads it", () => {
    const r = parseMapQuery("why are pumps in crude bare?", vocab);
    expect(r.question).toBe(true);
    expect(r.chips.map((c) => c.kind)).toEqual(["type", "area", "gap"]);
    expect(parseMapQuery("what changed this week", vocab).question).toBe(true);
    expect(parseMapQuery("pumps in crude", vocab).question).toBe(false);
  });

  it("a question looks for what it's about, not its question words", () => {
    const r = parseMapQuery("why is P-101 late?", vocab);
    expect(r.question).toBe(true);
    expect(r.rest).toBe("P-101");
    expect(runMapQuery(r, nodes, edges, { now: NOW }).hits[0]?.id).toBe("asset:p1");
  });
});

describe("text and the old search", () => {
  it("with no chips it is exactly the old Find", () => {
    for (const q of ["E-101", "V-14", "memo", "  loose "]) {
      const p = parseMapQuery(q, vocab);
      expect(p.chips).toEqual([]);
      expect(p.rest).toBe(q.trim());
      const r = runMapQuery(p, nodes, edges, { now: NOW });
      expect(r.hits).toEqual(findOnMap(q.trim(), nodes, edges));
      expect(r.answer).toBe("");
    }
  });

  it("words it doesn't know narrow the chips as text", () => {
    const r = ask("pumps in crude 102");
    expect(r.rest).toBe("102");
    expect(r.chips.at(-1)).toMatchObject({ kind: "text", label: "102" });
    expect(r.ids).toEqual(["asset:p2"]);
    expect(r.answer).toBe('1 pump in Crude Unit matching "102".');
    // A document matches by its equipment's name too.
    const d = ask("P-101 drafts");
    expect(d.ids).toEqual(["doc:pid1"]);
    expect(d.hits[0].why).toBe("Draft · on P-101");
  });

  it("areas and projects are asked about through what's in them", () => {
    expect(ask("projects with drafts")).toMatchObject({ ids: ["proj:hds"], answer: "1 project with drafts." });
    expect(ask("areas with pumps").answer).toBe("2 operating areas with pumps.");
  });
});

describe("taking a chip off", () => {
  const drop = (q: string, kind: string) => dropChip(q, parseMapQuery(q, vocab).chips.find((c) => c.kind === kind)!);
  it("removes its words and the word that led into them", () => {
    expect(drop("pumps in crude", "area")).toBe("pumps");
    expect(drop("pumps in crude", "type")).toBe("in crude");
    expect(drop("exchangers on the hydrotreater project", "project")).toBe("exchangers");
    expect(drop("documents checked out by rosa", "person")).toBe("documents");
    expect(drop("drafts in crude changed this week", "area")).toBe("drafts changed this week");
    expect(drop("pumps with drafts", "status")).toBe("pumps");
    expect(drop("show me the drafts", "status")).toBe("");
  });
});

describe("the answer line", () => {
  it("says none, one and many, with thousands", () => {
    expect(ask("pumps on hydrotreater project").answer).toBe("No pumps on Hydrotreater Revamp.");
    expect(ask("pumps in unit 200").answer).toBe("1 pump in Unit 200 Hydrotreater.");
    expect(ask("issued P&IDs").answer).toBe("2 issued P&IDs.");
    expect(ask("drafts changed today").answer).toBe("1 draft changed today.");
    expect(ask("no documents").answer).toBe("2 pieces of equipment with no documents.");
    expect(ask("exchangers with no documents").answer).toBe("No exchangers with no documents.");
    const many = Array.from({ length: 1200 }, (_, i) => N(`asset:x${i}`, "asset", `P-${1000 + i}`, { category: "Pumps" }));
    const big = [...nodes, ...many];
    const bigEdges = [...edges, ...many.map((n) => ({ a: n.id, b: "cbunit:10", type: "unit" as const }))];
    const p = parseMapQuery("pumps in crude", queryVocab(big, bigEdges));
    expect(runMapQuery(p, big, bigEdges, { now: NOW }).answer).toBe("1,202 pumps in Crude Unit.");
  });

  it("is quick on a big site", () => {
    const big: GraphNode[] = [...nodes], bigEdges: GraphEdge[] = [...edges];
    for (let i = 0; i < 2500; i++) {
      big.push(N(`asset:b${i}`, "asset", `P-${5000 + i}`, { category: i % 2 ? "Pumps" : "Exchangers" }));
      big.push(N(`doc:b${i}`, "document", `DWG-${i}`, { meta: { status: i % 3 ? "Issued" : "Draft", updatedAt: at(i % 30) } }));
    }
    for (let i = 0; i < 20000; i++) {
      const k = i % 2500;
      bigEdges.push(i % 4 === 0 ? { a: `asset:b${k}`, b: i % 8 ? "cbunit:10" : "cbunit:200", type: "unit" } : { a: `doc:b${(k * 7 + i) % 2500}`, b: `asset:b${k}`, type: "tag" });
    }
    const t0 = performance.now();
    const v = queryVocab(big, bigEdges);
    for (const q of ["pumps in crude", "drafts changed this week", "pumps with drafts", "equipment with no documents", "crude", "P-50"]) runMapQuery(parseMapQuery(q, v), big, bigEdges, { now: NOW });
    expect(performance.now() - t0).toBeLessThan(1500);
  });
});

describe("narrowing what Find matched", () => {
  it("splits equipment by area and type, and each split's words narrow the sentence to it", () => {
    const p = parseMapQuery("equipment", vocab);
    const hits = runMapQuery(p, nodes, edges, { now: NOW }).hits;
    const f = queryFacets(hits, p, nodes, edges);
    const area = f.filter((x) => x.kind === "area");
    expect(area.map((x) => [x.label, x.n])).toEqual([["Crude Unit", 4], ["Unit 200 Hydrotreater", 2]]);
    const pumps = f.find((x) => x.kind === "type" && x.label === "Pumps")!;
    expect(pumps.n).toBe(3);
    // Tapping it adds its words: the sentence still reads, and narrows.
    const narrowed = runMapQuery(parseMapQuery(`equipment ${pumps.words} ${area[0].words}`, vocab), nodes, edges, { now: NOW }).hits;
    expect(narrowed.map((h) => h.id).sort()).toEqual(["asset:p1", "asset:p2"]);
  });
  it("leaves out what the sentence already says, and a split that isn't one", () => {
    const p = parseMapQuery("pumps in crude", vocab);
    const hits = runMapQuery(p, nodes, edges, { now: NOW }).hits;
    expect(queryFacets(hits, p, nodes, edges)).toEqual([]);
    const d = parseMapQuery("documents", vocab);
    const f = queryFacets(runMapQuery(d, nodes, edges, { now: NOW }).hits, d, nodes, edges);
    expect(f.some((x) => x.kind === "kind")).toBe(false);
    expect(f.filter((x) => x.kind === "status").map((x) => [x.label, x.n])).toEqual([["Draft", 3], ["Issued", 3]]);
  });
});
