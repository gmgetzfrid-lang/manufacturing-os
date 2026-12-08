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
    for (const s of ["flat", "vase"] as const) {
      const g = reshape(base, s);
      for (const id of ["cbunit:10", "asset:3", "asset:7"]) expect(Math.abs(wrap(angle(g.pos[id]) - angle(base.pos[id])))).toBeLessThan(1e-6);
    }
    // The orb: each area's segment sits on its side, and its things inside it.
    const g = reshape(base, "ball");
    for (const sl of g.orb!.slices) {
      expect(Math.abs(wrap((sl.a0 + sl.a1) / 2 - angle(base.pos[sl.id])))).toBeLessThan(0.7);
      for (const [id, i] of g.info) {
        if (i.parentId !== sl.id) continue;
        const d = wrap(angle(g.pos[id]) - sl.a0);
        expect(d).toBeGreaterThanOrEqual(-1e-9);
        expect(d).toBeLessThanOrEqual(sl.a1 - sl.a0 + 1e-9);
      }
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
    // Every floor is drawn as one arc per area (the orb: one segment per
    // area, each slid out).
    if (s.key === "ball") for (const sl of g.orb!.slices) expect(Math.hypot(sl.push[0], sl.push[2])).toBeGreaterThan(0);
    else for (const f of g.floors) if (f.level > 0) expect(f.pieces?.length).toBeGreaterThan(0);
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

  it("the ball is an orb: the site in the middle, each floor a shell round it, deeper ones farther out", () => {
    const g = reshape(base, "ball");
    expect(g.pos[HUB]).toEqual([0, 0, 0]);
    const shells = g.orb!.shells;
    expect(shells.map((x) => x.level)).toEqual(g.floors.map((f) => f.level));
    for (let k = 1; k < shells.length; k++) expect(shells[k].r).toBeGreaterThan(shells[k - 1].r);
    // No shell huddles at the middle: each has at least an even share of the orb's face.
    const outer = shells[shells.length - 1].r;
    shells.forEach((x, k) => expect(x.r).toBeGreaterThanOrEqual(outer * Math.sqrt((k + 1) / shells.length) - 1e-9));
    const rOf = new Map(shells.map((x) => [x.level, x.r]));
    for (const [id, i] of g.info) {
      if (i.kind === "document" || i.kind === "docgroup" || i.level < 1) continue;
      const p = g.pos[id];
      expect(Math.hypot(p[0], p[1], p[2])).toBeCloseTo(rOf.get(i.level)!, 6);
      // Off the poles, where everything would crowd.
      expect(Math.abs(p[1]) / rOf.get(i.level)!).toBeLessThanOrEqual(0.87);
    }
    // Floors are shells round the middle, named as such.
    for (const f of g.floors) { expect(f.ball).toBe(true); expect(f.y).toBe(0); }
    // Documents hang outward, away from the middle.
    const own = Math.hypot(...g.pos["asset:0"]);
    for (let i = 0; i < 5; i++) expect(Math.hypot(...g.pos[`doc:${i}`])).toBeGreaterThan(own);
    // Pulled apart: every point moves straight out with its area.
    const a = reshape(base, "ball", true);
    for (const id of ["cbunit:10", "asset:3"]) expect(Math.hypot(a.pos[id][0], a.pos[id][2])).toBeGreaterThan(Math.hypot(g.pos[id][0], g.pos[id][2]));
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
