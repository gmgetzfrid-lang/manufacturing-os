// A picked group comes out of the ring as an island laid out like a wheel:
// the pick in the middle, its types round it, every piece of its equipment
// in the band outside, no two closer than the step, each type's pieces in
// the slice behind it. Owner, Dec 9: "thats not even close to all the
// equipment".

import { describe, it, expect } from "vitest";
import { hexDisc, gatherPlan, gather, canGather, islandFor, GATHER_PITCH } from "@/lib/mapGather";
import type { GlobeInfo } from "@/lib/estate3d";

type V3 = [number, number, number];
const inf = (kind: GlobeInfo["kind"], role: GlobeInfo["role"], level: number, parentId: string | null): GlobeInfo =>
  ({ kind, kindLabel: kind, docs: 0, equipment: 0, openable: false, open: false, parentId, role, family: "equipment", shape: 0, level, icon: null } as unknown as GlobeInfo);

/** A site: Crude (Exchangers 40, Pumps 29, Drums 8, Filters 1) and Storage
 *  (Tanks 6), all equipment on one ring like the map lays it out. */
function site() {
  const pos: Record<string, V3> = { site: [0, 0, 0] };
  const info = new Map<string, GlobeInfo>([["site", inf("site" as GlobeInfo["kind"], "site", 0, null)]]);
  const nodes: Array<{ id: string; label: string }> = [];
  const areas: Array<[string, number, Array<[string, number]>]> = [
    ["crude", 0.4, [["ex", 40], ["pu", 29], ["dr", 8], ["fi", 1]]],
    ["storage", 3.6, [["tk", 6]]],
  ];
  let a = 0;
  for (const [area, ang, types] of areas) {
    pos[area] = [Math.cos(ang) * 1000, -500, Math.sin(ang) * 1000];
    info.set(area, inf("area", "area", 1, "site"));
    nodes.push({ id: area, label: area });
    for (const [t, n] of types) {
      const tid = `${area}:${t}`;
      pos[tid] = [Math.cos(ang) * 1250, -1000, Math.sin(ang) * 1250];
      info.set(tid, inf("category", "type", 2, area));
      nodes.push({ id: tid, label: `${t} (${n})` });
      for (let k = 0; k < n; k++) {
        const id = `${tid}:${k}`;
        a += 0.02;
        pos[id] = [Math.cos(ang + a) * 1450, -1500, Math.sin(ang + a) * 1450];
        info.set(id, inf("asset", "asset", 3, tid));
        nodes.push({ id, label: `${t.toUpperCase()}-${k + 1}` });
      }
    }
  }
  return { pos, info, nodes };
}
const d3 = (p: V3, q: V3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
/** Out from the site's middle where Crude is (at angle 0.4), on the floor. */
const OUT: [number, number] = [Math.cos(0.4), Math.sin(0.4)];
/** Where a point shows on the equipment's floor (y -1500) when the island
 *  is looked at from `tilt` radians off straight above, from the side
 *  `turn` radians round from outside the site: what stands above the floor
 *  shows further back. */
const seen = (p: V3, tilt: number, turn: number): [number, number] => {
  const back = (p[1] + 1500) * Math.tan(tilt), a = 0.4 + turn;
  return [p[0] - Math.cos(a) * back, p[2] - Math.sin(a) * back];
};
const d2 =(p: [number, number], q: [number, number]) => Math.hypot(p[0] - q[0], p[1] - q[1]);

describe("hexDisc", () => {
  it("gives n points, none closer than the step, packed round the middle", () => {
    for (const n of [1, 2, 7, 40, 110, 240]) {
      const pts = hexDisc(n, 10);
      expect(pts).toHaveLength(n);
      let near = Infinity;
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) near = Math.min(near, Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]));
      if (n > 1) expect(near).toBeGreaterThanOrEqual(9.999);
      // Round: no point much farther out than a disc of that many needs.
      const far = Math.max(...pts.map((p) => Math.hypot(p[0], p[1])));
      expect(far).toBeLessThanOrEqual(10 * (Math.sqrt(n / (Math.PI * 0.866)) + 1.2));
    }
  });
  it("leaves the hole in the middle free and still gives n points", () => {
    const pts = hexDisc(110, 10, 35);
    expect(pts).toHaveLength(110);
    for (const p of pts) expect(Math.hypot(p[0], p[1])).toBeGreaterThanOrEqual(35 - 1e-6);
    const far = Math.max(...pts.map((p) => Math.hypot(p[0], p[1])));
    expect(far).toBeLessThanOrEqual(Math.sqrt((110 * 0.866 * 100) / Math.PI + 35 * 35) + 12);
  });
});

describe("gatherPlan", () => {
  it("an area: the area in the middle, its types round it, every piece in the band outside", () => {
    const g = site();
    const plan = gatherPlan(g, "crude", "tower")!;
    expect(plan).not.toBeNull();
    const assets = [...g.info].filter(([id, i]) => i.kind === "asset" && id.startsWith("crude:")).map(([id]) => id);
    expect(assets).toHaveLength(78);
    for (const id of assets) expect(plan.has(id)).toBe(true);
    // Nothing of Storage moves.
    expect([...plan.keys()].some((id) => id.startsWith("storage"))).toBe(false);
    // No two pieces closer than the step; all on the equipment's floor.
    let near = Infinity;
    for (let i = 0; i < assets.length; i++) for (let j = i + 1; j < assets.length; j++) near = Math.min(near, d3(plan.get(assets[i])!, plan.get(assets[j])!));
    expect(near).toBeGreaterThanOrEqual(GATHER_PITCH - 1e-6);
    for (const id of assets) expect(plan.get(id)![1]).toBeCloseTo(-1500, 6);
    // The area in the middle of the wheel, at the patch's own middle.
    const ar = plan.get("crude")!, mid: [number, number] = [ar[0], ar[2]];
    const flat = (p: V3) => d2([p[0], p[2]], mid);
    const angle = (p: V3) => Math.atan2(p[2] - mid[1], p[0] - mid[0]);
    expect(d2(mid, [OUT[0] * 1450, OUT[1] * 1450])).toBeLessThan(1e-6);
    // Compact: a few steps across, not half a ring.
    const span = Math.max(...assets.map((id) => flat(plan.get(id)!)));
    expect(span).toBeLessThan(GATHER_PITCH * 8);
    // The types on one ring inside the band, clear of each other and of
    // every piece.
    const types = ["ex", "pu", "dr", "fi"].map((t) => `crude:${t}`);
    const inner = Math.min(...assets.map((id) => flat(plan.get(id)!)));
    for (const t of types) {
      const p = plan.get(t)!;
      expect(flat(p)).toBeLessThan(inner - GATHER_PITCH * 0.9);
      expect(flat(p)).toBeGreaterThan(GATHER_PITCH);
      expect(flat(p)).toBeCloseTo(flat(plan.get(types[0])!), 6);
      for (const id of assets) expect(d3(p, plan.get(id)!)).toBeGreaterThan(GATHER_PITCH * 1.25);
    }
    for (let i = 0; i < types.length; i++) for (let j = i + 1; j < types.length; j++) expect(d3(plan.get(types[i])!, plan.get(types[j])!)).toBeGreaterThan(GATHER_PITCH * 1.5);
    // The wheel lies flat on the equipment's floor: the area and its types
    // stand no higher than the pieces. Anything standing above the floor
    // shows further back than it is, from wherever it is looked at, so a
    // type at the back of the wheel sat, to the eye, on the pieces behind
    // it and was drawn smaller than they were (owner, Dec 15: a unit with
    // two heaters whose type's symbol was the smallest of the three).
    for (const id of ["crude", ...types]) expect(plan.get(id)![1]).toBeCloseTo(-1500, 6);
    // So as the eye sees it, at the tilt an island opens at and at a lower
    // one, from in front, from the side and from behind, each type keeps
    // its room: more from every piece than two pieces have between them.
    for (const tilt of [0.3, 0.62, 1.15]) for (const turn of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      for (const t of types) for (const id of assets) expect(d2(seen(plan.get(t)!, tilt, turn), seen(plan.get(id)!, tilt, turn))).toBeGreaterThan(GATHER_PITCH * 1.25);
    }
    // Each type's pieces in one slice, behind it: every piece within that
    // slice's width of the type's own angle.
    for (const t of ["ex", "pu", "dr"]) {
      const mine = assets.filter((id) => id.startsWith(`crude:${t}:`)).map((id) => plan.get(id)!);
      const ta = angle(plan.get(`crude:${t}`)!);
      const half = Math.PI * (mine.length / assets.length) + 0.5;
      for (const p of mine) {
        let d = angle(p) - ta;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        expect(Math.abs(d)).toBeLessThan(half);
      }
    }
  });

  it("an oval for a wide view: wider than deep, across the ring, the step kept", () => {
    const g = site();
    const plan = gatherPlan(g, "crude", "tower", GATHER_PITCH, 2.2)!;
    // The wheel's middle: where the area is.
    const ar: [number, number] = [plan.get("crude")![0], plan.get("crude")![2]];
    // Across: along the ring at the area's direction; deep: out from the middle.
    const out = OUT;
    const across = [out[1], -out[0]];
    const assets = [...plan.keys()].filter((id) => g.info.get(id)?.kind === "asset");
    const xs = assets.map((id) => { const p = plan.get(id)!; return [(p[0] - ar[0]) * across[0] + (p[2] - ar[1]) * across[1], (p[0] - ar[0]) * out[0] + (p[2] - ar[1]) * out[1]]; });
    const wide = Math.max(...xs.map((q) => Math.abs(q[0]))), deep = Math.max(...xs.map((q) => Math.abs(q[1])));
    expect(wide / deep).toBeGreaterThan(1.7);
    let near = Infinity;
    for (let i = 0; i < assets.length; i++) for (let j = i + 1; j < assets.length; j++) near = Math.min(near, d3(plan.get(assets[i])!, plan.get(assets[j])!));
    expect(near).toBeGreaterThanOrEqual(GATHER_PITCH - 1e-6);
    // The types still a step and a half apart and clear of every piece.
    const types = ["ex", "pu", "dr", "fi"].map((t) => plan.get(`crude:${t}`)!);
    for (let i = 0; i < types.length; i++) for (let j = i + 1; j < types.length; j++) expect(d3(types[i], types[j])).toBeGreaterThan(GATHER_PITCH * 1.5);
    for (const t of types) for (const id of assets) expect(d3(t, plan.get(id)!)).toBeGreaterThan(GATHER_PITCH);
  });

  it("a type: its pieces round under it, nothing else moves", () => {
    const g = site();
    const plan = gatherPlan(g, "crude:ex", "tower")!;
    expect([...plan.keys()].filter((id) => id.startsWith("crude:ex:"))).toHaveLength(40);
    expect(plan.has("crude:pu")).toBe(false);
    expect(plan.has("crude")).toBe(false);
  });

  it("pieces in name order from the middle out (X-1 before X-10)", () => {
    const g = site();
    const plan = gatherPlan(g, "crude:ex", "tower")!;
    // A type: in the middle with its pieces round it, on their floor, room
    // left for it.
    const c: [number, number] = [plan.get("crude:ex")![0], plan.get("crude:ex")![2]];
    expect(plan.get("crude:ex")![1]).toBeCloseTo(-1500, 6);
    for (let k = 0; k < 40; k++) expect(Math.hypot(plan.get(`crude:ex:${k}`)![0] - c[0], plan.get(`crude:ex:${k}`)![2] - c[1])).toBeGreaterThanOrEqual(GATHER_PITCH * 1.5 - 1e-6);
    const r = (k: number) => Math.hypot(plan.get(`crude:ex:${k}`)![0] - c[0], plan.get(`crude:ex:${k}`)![2] - c[1]);
    expect(r(0)).toBeLessThanOrEqual(r(9));
    expect(r(1)).toBeLessThanOrEqual(r(39));
  });

  it("nothing to gather: a piece of equipment, the site, a group with one piece", () => {
    const g = site();
    expect(canGather(g, "crude")).toBe(true);
    expect(canGather(g, "crude:ex")).toBe(true);
    for (const id of ["crude:ex:3", "site", "crude:fi", "nope"]) expect(canGather(g, id)).toBe(false);
    expect(gatherPlan(g, "crude:ex:3", "tower")).toBeNull();
    expect(gatherPlan(g, "site", "tower")).toBeNull();
    expect(gatherPlan(g, "crude:fi", "tower")).toBeNull();
    expect(gatherPlan(g, "nope", "tower")).toBeNull();
  });

  it("the Ball: the patch lies on the equipment's shell, the area inward of it", () => {
    // (Each floor its own shell.)
    const g = site();
    for (const id of Object.keys(g.pos)) {
      const l = g.info.get(id)!.level;
      const p = g.pos[id], m = Math.hypot(p[0], p[2]) || 1;
      g.pos[id] = l === 0 ? [0, 0, 0] : [(p[0] / m) * 300 * l, 0, (p[2] / m) * 300 * l];
    }
    const plan = gatherPlan(g, "crude", "ball")!;
    for (const [id, p] of plan) if (g.info.get(id)!.kind === "asset") expect(Math.hypot(...p)).toBeCloseTo(900, 3);
    expect(Math.hypot(...plan.get("crude")!)).toBeLessThan(900);
    // The ball is looked at face on: the area a step in, straight toward
    // the middle from the patch's own middle (never off to one side), and
    // its types between it and the shell.
    const pk = plan.get("crude")!, a0 = g.pos["crude"];
    expect(Math.hypot(...pk)).toBeCloseTo(900 - GATHER_PITCH, 3);
    expect((pk[0] * a0[0] + pk[1] * a0[1] + pk[2] * a0[2]) / (Math.hypot(...pk) * Math.hypot(...a0))).toBeCloseTo(1, 9);
    for (const t of ["ex", "pu", "dr", "fi"]) expect(Math.hypot(...plan.get(`crude:${t}`)!)).toBeCloseTo(900 - GATHER_PITCH / 2, 3);
  });
});

describe("gather", () => {
  it("moves the island and documents hanging off it, keeps the rest, says what moved", () => {
    const g = site();
    g.pos["doc1"] = [g.pos["crude:ex:0"][0], g.pos["crude:ex:0"][1] - 100, g.pos["crude:ex:0"][2]];
    g.info.set("doc1", inf("document", "document", 4, "crude:ex:0"));
    const out = gather(g, "crude", "tower");
    expect(out.island?.has("crude:ex:0")).toBe(true);
    const e = out.pos["crude:ex:0"], d = out.pos["doc1"];
    expect(d[1]).toBeCloseTo(e[1] - 100, 6);
    expect(d[0]).toBeCloseTo(e[0], 6);
    expect(out.pos["storage:tk:0"]).toEqual(g.pos["storage:tk:0"]);
    expect(gather(g, null, "tower")).toBe(g);
    expect(gather(g, "crude:ex:0", "tower")).toBe(g);
  });
});

describe("islandFor", () => {
  // The same choice on Home and Intelligence > Graph: a group opens all of
  // itself; a piece keeps the island it's on, else opens its own group.
  it("a group that holds equipment opens itself", () => {
    const g = site();
    expect(islandFor(g, "crude", null)).toBe("crude");
    expect(islandFor(g, "crude:ex", null)).toBe("crude:ex");
  });
  it("a piece on the open island keeps it; a piece elsewhere opens its type", () => {
    const g = site();
    expect(islandFor(g, "crude:pu:3", "crude")).toBe("crude");
    expect(islandFor(g, "storage:tk:2", "crude")).toBe("storage:tk");
    expect(islandFor(g, "crude:pu:3", null)).toBe("crude:pu");
  });
  it("nothing to open: no pick, the site's lone filter, an unknown id", () => {
    const g = site();
    expect(islandFor(g, null, "crude")).toBeNull();
    expect(islandFor(g, "crude:fi:0", null)).toBeNull();
    expect(islandFor(g, "nope", "crude")).toBeNull();
  });
});
