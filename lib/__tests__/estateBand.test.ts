import { describe, it, expect } from "vitest";
import { estateGlobe, BAND_ROWS, RK } from "@/lib/estate3d";
import { reshape } from "@/lib/mapShapes";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

const N = (id: string, type: GraphNode["type"], label: string, category?: string): GraphNode => ({ id, type, label, href: "#", degree: 0, ...(category ? { category } : {}) });

// A refinery-sized site: 6 areas, 5 equipment types in each, 8 of each
// type (240 pieces), documents on one pump.
const CATS = ["Pumps", "Exchangers", "Drums", "Columns", "Filters"];
const nodes: GraphNode[] = [];
const edges: GraphEdge[] = [];
for (let u = 0; u < 6; u++) nodes.push(N(`cbunit:${u}`, "unit", `Unit ${u}`));
let k = 0;
for (let u = 0; u < 6; u++) for (const c of CATS) for (let j = 0; j < 8; j++) {
  const id = `asset:${k++}`;
  nodes.push(N(id, "asset", `${c[0]}-${k}`, c));
  edges.push({ a: id, b: `cbunit:${u}`, type: "unit" });
}
for (let i = 0; i < 4; i++) { nodes.push(N(`doc:${i}`, "document", `EP-${i}`)); edges.push({ a: `doc:${i}`, b: "asset:0", type: "tag" }); }
const g = estateGlobe(nodes, edges, { open: new Set(["asset:0"]) });

/** A floor's tightest gaps (5th percentile of each point's nearest
 *  neighbour on the same floor, across the ground). */
function tight(pos: Record<string, number[]>, list: string[]) {
  const d = list.map((a) => Math.min(...list.filter((b) => b !== a).map((b) => Math.hypot(pos[a][0] - pos[b][0], pos[a][2] - pos[b][2]))));
  d.sort((x, y) => x - y);
  return d[Math.floor(0.05 * (d.length - 1))];
}
const onFloor = (role: string) => [...g.info].filter(([id, i]) => i.role === role && i.kind !== "document" && i.kind !== "docgroup" && g.pos[id]).map(([id]) => id);

describe("children near their parents' size (owner, Dec 9)", () => {
  const eq = onFloor("asset"), types = eq.length ? [...new Set(eq.map((id) => g.info.get(id)!.parentId!))] : [];

  it("equipment stands in a band of rows, not one thin ring", () => {
    expect(eq.length).toBe(240);
    const rs = eq.map((id) => Math.hypot(g.pos[id][0], g.pos[id][2]));
    const rows = new Set(rs.map((r) => Math.round(r / 10)));
    expect(rows.size).toBeGreaterThan(1);
    expect(rows.size).toBeLessThanOrEqual(BAND_ROWS);
    // Twice the room one ring would give, and a fair share of a type's
    // (a thin ring gave a sixth of it).
    const ring = (2 * Math.PI * RK(3) * g.metrics.R0) / eq.length;
    expect(tight(g.pos, eq)).toBeGreaterThan(2 * ring);
    expect(tight(g.pos, eq)).toBeGreaterThan(0.35 * tight(g.pos, types));
  });

  it("a type's equipment stays together, under its type's side of the map", () => {
    for (const t of types) {
      const mine = eq.filter((id) => g.info.get(id)!.parentId === t);
      const at = Math.atan2(g.pos[t][2], g.pos[t][0]);
      for (const id of mine) {
        const d = Math.atan2(Math.sin(Math.atan2(g.pos[id][2], g.pos[id][0]) - at), Math.cos(Math.atan2(g.pos[id][2], g.pos[id][0]) - at));
        expect(Math.abs(d)).toBeLessThan(0.6);
      }
    }
  });

  it("documents move with the equipment they hang off", () => {
    const p = g.pos["asset:0"];
    const docs = [...g.info].filter(([id, x]) => x.kind === "document" && x.parentId === "asset:0" && g.pos[id]).map(([id]) => id);
    expect(docs.length).toBe(4);
    for (const id of docs) expect(Math.hypot(g.pos[id][0] - p[0], g.pos[id][2] - p[2])).toBeLessThan(0.5 * g.metrics.R0);
  });

  it("the Vase never draws a floor's things smaller than the things under them", () => {
    for (const apart of [false, true]) {
      const v = reshape(g, "vase", apart);
      expect(tight(v.pos, types)).toBeGreaterThanOrEqual(0.95 * tight(v.pos, eq));
    }
  });
});
