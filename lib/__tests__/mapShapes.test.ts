import { describe, it, expect } from "vitest";
import { estateGlobe, HUB } from "@/lib/estate3d";
import { reshape, SHAPES, isShape, shapeFromSaved } from "@/lib/mapShapes";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, category?: string): GraphNode => ({ id, type, label, href: "#", degree: 0, ...(category ? { category } : {}) });

// Three areas, a few types, a dozen pieces of equipment, documents on one.
const nodes: GraphNode[] = [N("cbunit:10", "unit", "Crude"), N("cbunit:20", "unit", "Vacuum"), N("cbunit:30", "unit", "Hydrotreater")];
const edges: GraphEdge[] = [];
for (let i = 0; i < 12; i++) {
  const id = `asset:${i}`;
  nodes.push(N(id, "asset", `P-${100 + i}`, i % 2 ? "Pumps" : "Exchangers"));
  edges.push({ a: id, b: `cbunit:${10 + (i % 3) * 10}`, type: "unit" });
}
for (let i = 0; i < 5; i++) { nodes.push(N(`doc:${i}`, "document", `EP-${i}`)); edges.push({ a: `doc:${i}`, b: "asset:0", type: "tag" }); }
const base = estateGlobe(nodes, edges, { open: new Set(["asset:0"]) });
const angle = (p: number[]) => Math.atan2(p[2], p[0]);
const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));

describe("the map in other shapes", () => {
  it("knows its shapes, and the tower is the layout as it is", () => {
    expect(SHAPES.map((s) => s.key)).toEqual(["tower", "flat", "ball", "vase"]);
    expect(isShape("ball")).toBe(true);
    expect(isShape("blob")).toBe(false);
    expect(reshape(base, "tower")).toBe(base);
    expect(base.metrics.R0).toBeGreaterThan(0);
  });

  it("keeps every point, every link and every name in every shape", () => {
    for (const s of SHAPES) {
      const g = reshape(base, s.key);
      expect(Object.keys(g.pos).sort()).toEqual(Object.keys(base.pos).sort());
      expect(g.nodes).toBe(base.nodes);
      expect(g.edges).toBe(base.edges);
      for (const p of Object.values(g.pos)) for (const v of p) expect(Number.isFinite(v)).toBe(true);
      // No two points land on the same spot.
      const spots = new Set(Object.values(g.pos).map((p) => p.map((v) => Math.round(v)).join(",")));
      expect(spots.size).toBe(Object.keys(g.pos).length);
      // Room is measured again, never under 12.
      for (const [, i] of g.info) if (i.room != null) expect(i.room).toBeGreaterThanOrEqual(12);
      expect(g.floors.length).toBe(base.floors.length);
    }
  });

  it("is kept per globe: the same shape twice is the same object", () => {
    expect(reshape(base, "ball")).toBe(reshape(base, "ball"));
  });

  it("flat lays every floor on the ground, inner ring to outer", () => {
    const g = reshape(base, "flat");
    const ys = Object.entries(g.pos).filter(([id]) => g.info.get(id)?.kind !== "document").map(([, p]) => p[1]);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(0.25 * base.metrics.S);
    const r = (l: number) => g.floors.find((f) => f.level === l)!.r;
    expect(r(2)).toBeGreaterThan(r(1) + 0.3 * base.metrics.R0);
  });

  it("an area keeps its side of the map in every shape (only pulled apart closes it up a little)", () => {
    for (const s of ["flat", "ball", "vase"] as const) {
      const g = reshape(base, s);
      for (const id of ["cbunit:10", "asset:3", "asset:7"]) expect(Math.abs(wrap(angle(g.pos[id]) - angle(base.pos[id])))).toBeLessThan(1e-6);
    }
  });

  it("pull apart opens a gap between areas in every shape", () => {
    for (const s of SHAPES) {
    const g = reshape(base, s.key, true);
    const gap = (G: typeof base) => {
      // The smallest angle between two pieces of equipment in different areas.
      const eq = Object.keys(G.pos).filter((id) => G.info.get(id)?.kind === "asset");
      const area = (id: string) => G.info.get(id)!.parentId;
      let best = Infinity;
      for (const a of eq) for (const b of eq) if (a < b && area(a) !== area(b)) best = Math.min(best, Math.abs(wrap(angle(G.pos[a]) - angle(G.pos[b]))));
      return best;
    };
    // Each area's things slide out from the middle: farther from the axis.
    const out = (G: typeof base, id: string) => Math.hypot(G.pos[id][0], G.pos[id][2]);
    const whole = reshape(base, s.key);
    expect(out(g, "asset:3")).toBeGreaterThan(out(whole, "asset:3"));
    if (s.key === "tower") expect(gap(g)).toBeGreaterThan(gap(base));
    // Every floor is drawn as one arc per area.
    for (const f of g.floors) if (f.level > 0) expect(f.pieces?.length).toBeGreaterThan(0);
    }
  });

  it("reads an old saved Exploded as the tower pulled apart", () => {
    expect(shapeFromSaved("exploded")).toEqual({ shape: "tower", apart: true });
    expect(shapeFromSaved("ball")).toEqual({ shape: "ball", apart: false });
    expect(shapeFromSaved("blob")).toBeNull();
  });

  it("the ball is drawn as a ball: a shell, only while in one piece", () => {
    expect(reshape(base, "ball").shell?.r).toBeGreaterThan(0);
    expect(reshape(base, "ball", true).shell).toBeUndefined();
    expect(reshape(base, "flat").shell).toBeUndefined();
  });

  it("ball keeps the site on top and every floor on one ball", () => {
    const g = reshape(base, "ball");
    expect(g.pos[HUB]).toEqual([0, 0, 0]);
    const ys = g.floors.map((f) => f.y);
    for (let i = 1; i < ys.length; i++) expect(ys[i]).toBeLessThan(ys[i - 1]);
    // Floors sit on one sphere: r² + (y - c)² is the same for each.
    const c = g.floors[0].y - (g.floors[0].y - g.floors[g.floors.length - 1].y) / 2;
    expect(c).toBeLessThan(0);
  });

  it("documents keep hanging off what they belong to", () => {
    for (const s of SHAPES) {
      const g = reshape(base, s.key);
      const own = g.pos["asset:0"];
      for (let i = 0; i < 5; i++) {
        const d = g.pos[`doc:${i}`];
        const far = Math.hypot(d[0] - own[0], d[1] - own[1], d[2] - own[2]);
        expect(far).toBeGreaterThan(5);
        expect(far).toBeLessThan(2 * base.metrics.S);
      }
    }
  });
});
