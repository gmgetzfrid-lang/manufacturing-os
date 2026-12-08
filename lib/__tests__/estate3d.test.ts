import { describe, it, expect } from "vitest";
import { estateGlobe, capDirections, groupDocuments, HUB, hrefFor, spreadRing, wedgeAround } from "@/lib/estate3d";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string): GraphNode => ({ id, type, label, href: "#", degree: 0 });
const dist = (p: number[]) => Math.hypot(p[0], p[1], p[2]);

describe("the estate as a globe in 3D", () => {
  const nodes = [N("cbunit:20", "unit", "Crude"), N("cbunit:30", "unit", "Vacuum"), N("asset:v", "asset", "V-14"), N("doc:s", "document", "SHT05"), N("doc:lost", "document", "Lost"), N("lib:a", "library", "P&IDs")];
  const edges: GraphEdge[] = [
    { a: "asset:v", b: "cbunit:20", type: "unit", why: "The registry files V-14 under Crude" },
    { a: "doc:s", b: "asset:v", type: "tag", why: "V-14 is tagged on SHT05" },
    { a: "doc:lost", b: "lib:a", type: "library" },
  ];

  it("folds documents into a count until opened, and opening moves nothing else", () => {
    const shut = estateGlobe(nodes, edges);
    expect(shut.nodes.some((n) => n.id === "doc:s")).toBe(false);
    expect(shut.nodes.find((n) => n.id === "asset:v")?.label).toBe("V-14 · 1 doc");
    expect(shut.info.get("asset:v")).toMatchObject({ kind: "asset", docs: 1, openable: true, open: false });
    const opened = estateGlobe(nodes, edges, { open: new Set(["asset:v"]) });
    expect(opened.nodes.some((n) => n.id === "doc:s")).toBe(true);
    expect(opened.pos["asset:v"]).toEqual(shut.pos["asset:v"]);
    expect(opened.pos["cbunit:30"]).toEqual(shut.pos["cbunit:30"]);
    expect(dist(opened.pos["doc:s"])).toBeGreaterThan(dist(opened.pos["asset:v"]));
  });

  it("puts areas around the site, carries why each link exists", () => {
    const r = estateGlobe(nodes, edges, { open: new Set(["asset:v"]) });
    expect(r.pos[HUB]).toEqual([0, 0, 0]);
    expect(Math.abs(dist(r.pos["cbunit:20"]) - dist(r.pos["cbunit:30"]))).toBeLessThan(1);
    expect(r.edges.find((e) => e.a === "cbunit:20" && e.b === "asset:v")?.why).toBe("The registry files V-14 under Crude");
    expect(r.edges.find((e) => e.a === "asset:v" && e.b === "doc:s")?.why).toBe("V-14 is tagged on SHT05");
    // Documents placed nowhere are not lost: "Not placed yet" holds them.
    expect(r.nodes.find((n) => n.id === "__unplaced__")?.label).toMatch(/Not placed yet/);
    const spots = new Set(Object.values(r.pos).map((p) => p.map((v) => Math.round(v)).join(",")));
    expect(spots.size).toBe(Object.keys(r.pos).length);
  });

  it("hides what the lens hides", () => {
    const r = estateGlobe(nodes, edges, { hiddenTypes: ["document"] });
    expect(r.info.get("asset:v")?.docs).toBe(0);
  });

  it("Find reaches a document folded in a group: the group, then the document (Dec 8)", () => {
    const many = Array.from({ length: 40 }, (_, i) => N(`doc:e${i}`, "document", `EP-${8 + (i % 3)}-1-${i}`));
    const libEdges: GraphEdge[] = many.map((d) => ({ a: d.id, b: "lib:a", type: "library" }));
    const all = [...nodes, ...many];
    const holder = estateGlobe(all, [...edges, ...libEdges]).place.get("doc:e5")!;
    const opened = estateGlobe(all, [...edges, ...libEdges], { open: new Set([holder]) });
    const at = opened.place.get("doc:e5")!;
    // Not the library it hangs off: the drawn group it sits in.
    expect(at).not.toBe(holder);
    expect(opened.info.get(at)?.kind).toBe("docgroup");
    const deeper = estateGlobe(all, [...edges, ...libEdges], { open: new Set([holder, at]) });
    expect(deeper.place.get("doc:e5")).toBe("doc:e5");
  });

  it("splits hundreds of documents into named groups", () => {
    const docs = Array.from({ length: 380 }, (_, i) => ({ id: `d${i}`, label: `EP-${10 + (i % 9)}-${i}` }));
    const g = groupDocuments(docs);
    expect(g.length).toBeGreaterThan(1);
    expect(g.length).toBeLessThanOrEqual(14);
    expect(g[0].label).toMatch(/^EP-10 \(\d+\)$/);
    expect(g.reduce((s, x) => s + x.ids.length, 0)).toBe(380);
    // A real mix: nine numbered series plus sixty one-offs.
    const mix = [...Array.from({ length: 320 }, (_, i) => ({ id: `s${i}`, label: `EP-${10 + (i % 9)}-${i % 13}-${i % 5}` })), ...Array.from({ length: 60 }, (_, i) => ({ id: `o${i}`, label: `EP-${30 + i}` }))];
    const gm = groupDocuments(mix);
    expect(gm.length).toBeLessThanOrEqual(14);
    expect(gm.filter((x) => /^EP-1\d \(\d+\)$/.test(x.label))).toHaveLength(9);
    expect(gm.reduce((s, x) => s + x.ids.length, 0)).toBe(380);
    const flat = groupDocuments(Array.from({ length: 60 }, (_, i) => ({ id: `x${i}`, label: `Report ${i}` })));
    expect(flat.reduce((s, x) => s + x.ids.length, 0)).toBe(60);
    expect(flat.length).toBeLessThanOrEqual(14);
  });

  it("spreads directions evenly inside a cap", () => {
    const d = capDirections([0, 1, 0], 12, 0.6);
    expect(d).toHaveLength(12);
    for (const v of d) { expect(Math.abs(dist(v) - 1)).toBeLessThan(1e-9); expect(Math.acos(v[1])).toBeLessThanOrEqual(0.6 + 1e-9); }
  });

  it("sends a group to the list it stands for", () => {
    const cat = (parentId: string) => hrefFor({ id: `cat:${parentId}:Pumps`, kind: "category", label: "Pumps (12)", parentId, graphId: null });
    expect(cat("cbunit:20")).toBe("/admin/assets?unit=20&cat=Pumps");
    expect(cat("__loose_equipment__")).toBe("/admin/assets?unit=__unassigned&cat=Pumps");
    expect(hrefFor({ id: "__projects__", kind: "group", label: "Projects", parentId: null, graphId: null })).toBe("/projects");
  });
});

describe("room on every ring (owner, Dec 8: \"its dumb that some are smaller than others\")", () => {
  const gapOf = (a: number[]) => {
    const t = a.map((x) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).sort((p, q) => p - q);
    let g = t[0] + 2 * Math.PI - t[t.length - 1];
    for (let i = 1; i < t.length; i++) g = Math.min(g, t[i] - t[i - 1]);
    return g;
  };

  it("steps crowded points apart, keeps their order, and leaves spread ones alone", () => {
    const tight = [0, 0.01, 0.02, 0.03, 3];
    const out = spreadRing(tight, 0.5);
    expect(gapOf(out)).toBeGreaterThanOrEqual(0.5 - 1e-4);
    for (let i = 1; i < 4; i++) expect(out[i]).toBeGreaterThan(out[i - 1]);
    // The lone point far off barely moves.
    expect(Math.abs(out[4] - 3)).toBeLessThan(0.05);
    const even = [0, 1, 2, 3, 4, 5];
    expect(spreadRing(even, 0.5)).toEqual(even);
    // A gap too big for the ring is cut to fit, never looping forever.
    const many = Array.from({ length: 40 }, (_, i) => i * 0.01);
    expect(gapOf(spreadRing(many, 1))).toBeGreaterThan(0.9 * (2 * Math.PI) / 40);
  });

  it("gives a wedge round a point from what it holds, never too thin", () => {
    const [w0, w1] = wedgeAround(-0.3, 0.5);
    expect(w0).toBeCloseTo(-0.34, 9);
    expect(w1).toBeCloseTo(0.54, 9);
    const [a, b] = wedgeAround(0, 0);
    expect(b - a).toBeCloseTo(0.24, 9);
  });

  it("a type with one thing in it never sits cramped beside the next small type", () => {
    // One big type and five small ones: the small ones' points would sit
    // shoulder to shoulder on their ring; spread, they have room.
    const nodes: GraphNode[] = [];
    const edges: GraphEdge[] = [];
    const add = (cat: string, n: number) => { for (let i = 0; i < n; i++) { const id = `asset:${cat}${i}`; nodes.push({ ...N(id, "asset", `${cat}-${i}`), category: cat }); } };
    add("Exchangers", 60); for (const c of ["Columns", "Reactors", "Heaters", "Filters", "Compressors"]) add(c, 1);
    const g = estateGlobe(nodes, edges);
    const ring = [...g.info].filter(([, i]) => i.level === 1 && i.kind !== "document").map(([id]) => Math.atan2(g.pos[id][2], g.pos[id][0]));
    expect(ring.length).toBeGreaterThan(1);
    expect(gapOf(ring)).toBeGreaterThanOrEqual(0.8 * (2 * Math.PI) / ring.length - 1e-6);
  });
});

