// Home's site map: every count is a list of real ids, every light sits
// where the thing is drawn (or on what it's folded into), and Find reaches
// documents that are folded away.

import { describe, it, expect } from "vitest";
import { siteFacts, lensItems, nodeForLink, metaLines, findOnMap, agoShort, type LensColors } from "@/lib/siteShowcase";
import { estateGlobe } from "@/lib/estate3d";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, extra: Partial<GraphNode> = {}): GraphNode =>
  ({ id, type, label, href: "#", degree: 0, ...extra });

// Dec 5, 2026 at 3:00 PM local time.
const NOW = new Date(2026, 11, 5, 15, 0, 0).getTime();
const at = (daysAgo: number, hour = 10) => { const d = new Date(2026, 11, 5 - daysAgo, hour, 0, 0); return d.toISOString(); };

const nodes: GraphNode[] = [
  N("cbunit:20", "unit", "Crude"),
  N("cbunit:30", "unit", "Vacuum"),
  N("asset:v", "asset", "V-14", { href: "/assets/V-14", category: "Vessels" }),
  N("asset:e", "asset", "E-101", { href: "/assets/E-101", category: "Exchangers" }),
  N("doc:s", "document", "SHT05", { href: "/documents/pid?doc=s", meta: { status: "Issued", rev: "3", updatedAt: at(0) } }),
  N("doc:t", "document", "SHT06", { href: "/documents/pid?doc=t", meta: { status: "Draft", updatedAt: at(1), checkedOutBy: "Rosa K." } }),
  N("doc:lost", "document", "Loose memo", { href: "/documents/memo?doc=lost", meta: { status: "Draft", updatedAt: at(9) } }),
  N("lib:a", "library", "P&IDs"),
  N("proj:p1", "project", "2027 Turnaround", { href: "/projects/p1" }),
];
const edges: GraphEdge[] = [
  { a: "asset:v", b: "cbunit:20", type: "unit" },
  { a: "asset:e", b: "cbunit:30", type: "unit" },
  { a: "doc:s", b: "asset:v", type: "tag" },
  { a: "doc:t", b: "asset:v", type: "mention" },
  { a: "doc:lost", b: "lib:a", type: "library" },
];
const colors: LensColors = { late: "#d00", turn: "#d90", news: "#89c", changed: "#26e", gap: "#d91", out: "#27e", draft: "#8ad" };

describe("site facts", () => {
  const f = siteFacts(nodes, edges, NOW);

  it("counts what is on the site", () => {
    expect(f.areas).toBe(2);
    expect(f.equipment).toBe(2);
    expect(f.documents).toBe(3);
  });

  it("measures how much is tied to equipment, and names the gaps", () => {
    expect(f.tiedPct).toBe(67);
    expect(f.untied).toEqual(["doc:lost"]);
    expect(f.bare).toEqual(["asset:e"]);
    expect(siteFacts([N("asset:x", "asset", "X")], [], NOW).tiedPct).toBeNull();
  });

  it("lists this week's changes newest first, with one count per day", () => {
    expect(f.week).toEqual(["doc:s", "doc:t"]);
    expect(f.spark).toHaveLength(7);
    expect(f.spark[6]).toBe(1);   // today
    expect(f.spark[5]).toBe(1);   // yesterday
    expect(f.spark.reduce((a, b) => a + b, 0)).toBe(2);
  });

  it("knows what is in work", () => {
    expect(f.out).toEqual(["doc:t"]);
    expect(f.drafts).toEqual(["doc:t", "doc:lost"]);
  });
});

describe("what each view lights", () => {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const facts = siteFacts(nodes, edges, NOW);
  const shut = estateGlobe(nodes, edges);

  it("folded documents light the equipment they sit on", () => {
    const v = lensItems("week", { nodes: byId, facts, place: shut.place, needs: [], colors, now: NOW });
    expect(v.items.map((i) => i.id)).toEqual(["doc:s", "doc:t"]);
    expect(v.items.every((i) => i.at === "asset:v")).toBe(true);
    expect([...v.lights.keys()]).toEqual(["asset:v"]);
    expect(v.items[0].detail).toBe("Changed today");
    expect(v.items[1].detail).toBe("Changed yesterday");
  });

  it("opened, a document lights itself", () => {
    const open = estateGlobe(nodes, edges, { open: new Set(["asset:v"]) });
    expect(open.place.get("doc:s")).toBe("doc:s");
    const v = lensItems("week", { nodes: byId, facts, place: open.place, needs: [], colors, now: NOW });
    expect(v.lights.get("doc:s")).toBe(colors.changed);
  });

  it("needs: late is red, your turn amber, the rest soft; off-map ones are counted", () => {
    const needs = [
      { key: "a", name: "SHT05", todo: "Approve Rev 3", link: "/documents/pid?doc=s&ask=approve", overdue: true, yourTurn: true },
      { key: "b", name: "V-14", todo: "Inspection due", link: "/assets/V-14", overdue: false, yourTurn: true },
      { key: "c", name: "Shift note", todo: "Read it", link: "/shift/123", overdue: false, yourTurn: false },
    ];
    const v = lensItems("needs", { nodes: byId, facts, place: shut.place, needs, colors });
    expect(v.items.map((i) => [i.id, i.color, i.needKey])).toEqual([["doc:s", colors.late, "a"], ["asset:v", colors.turn, "b"]]);
    expect(v.offMap).toBe(1);
    // Both sit on V-14; the most urgent color wins.
    expect(v.lights.get("asset:v")).toBe(colors.late);
  });

  it("gaps and work list real ids", () => {
    const g = lensItems("gaps", { nodes: byId, facts, place: shut.place, needs: [], colors });
    expect(g.items.map((i) => i.id).sort()).toEqual(["asset:e", "doc:lost"]);
    const w = lensItems("work", { nodes: byId, facts, place: shut.place, needs: [], colors });
    expect(w.items.map((i) => [i.id, i.detail])).toEqual([["doc:t", "Checked out to Rosa K."], ["doc:lost", "Draft"]]);
  });
});

describe("links, hover lines, find", () => {
  it("finds the graph node a Home link points at", () => {
    expect(nodeForLink("/documents/pid?doc=s&ask=approve", nodes)).toBe("doc:s");
    expect(nodeForLink("/projects/p1", nodes)).toBe("proj:p1");
    expect(nodeForLink("/assets/V-14?code=x", nodes)).toBe("asset:v");
    expect(nodeForLink("/inbox", nodes)).toBeNull();
    expect(nodeForLink("/documents/pid?doc=gone", nodes)).toBeNull();
  });

  it("says a record's facts in short lines", () => {
    expect(metaLines(nodes[4], NOW)).toEqual(["Issued · Rev 3", "Changed today"]);
    expect(metaLines(nodes[5], NOW)).toEqual(["Draft", "Changed yesterday", "Checked out to Rosa K."]);
    expect(metaLines(nodes[0], NOW)).toEqual([]);
    expect(agoShort(new Date(2026, 11, 2, 9).getTime(), NOW)).toBe("3 days ago");
  });

  it("finds tags and drawings, starts-with first, ignoring dashes and case", () => {
    expect(findOnMap("sht", nodes).map((n) => n.id)).toEqual(["doc:s", "doc:t"]);
    expect(findOnMap("v14", nodes).map((n) => n.id)).toEqual(["asset:v"]);
    expect(findOnMap("memo", nodes).map((n) => n.id)).toEqual(["doc:lost"]);
    expect(findOnMap("p", nodes).length).toBe(0);
    // Libraries are not on the list (they're not on the globe as themselves).
    expect(findOnMap("pids", nodes).length).toBe(0);
  });
});

describe("where everything sits on the globe", () => {
  it("every document has a place: itself once opened, else what holds it", () => {
    const shut = estateGlobe(nodes, edges);
    for (const n of nodes) if (n.type === "document" || n.type === "asset") expect(shut.place.has(n.id)).toBe(true);
    expect(shut.place.get("asset:v")).toBe("asset:v");
    expect(shut.place.get("doc:s")).toBe("asset:v");
    expect(shut.nodes.some((n) => n.id === shut.place.get("doc:lost"))).toBe(true);
  });
});
