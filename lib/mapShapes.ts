// lib/mapShapes.ts: the site map in other shapes. Pure.
//
// The map is laid out once as a TOWER (lib/estate3d): the site on top,
// each level one floor lower, every floor a ring, each area a wedge all
// the way down. The other shapes move the same points somewhere else
// and keep everything that makes the map a place you can learn: every
// point keeps its angle (an area stays on its side), every floor stays a
// ring, and documents stay hanging off what they belong to.
//
//   Flat      every floor laid on the ground, inner ring to outer: the
//             whole site at once, best seen from above.
//   Exploded  the areas pulled apart and the floors spread out: where
//             one area ends and the next begins is plain.
//   Ball      the floors wrapped around a ball: small and round, the
//             site at the top.
//   Vase      each floor as wide as what it holds: the outline says
//             where the bulk is.
//
// The map glides between shapes (a point's target moved), so changing
// shape is one smooth move, not a jump.

import { RK, roomOf, type GlobeInfo, type GlobeFloor, type GlobeSector, type GlobeMetrics } from "@/lib/estate3d";

export type MapShapeName = "tower" | "flat" | "exploded" | "ball" | "vase";

export const SHAPES: Array<{ key: MapShapeName; label: string; hint: string }> = [
  { key: "tower", label: "Tower", hint: "Floors stacked: the site on top, each level one floor down" },
  { key: "flat", label: "Flat", hint: "Every floor laid out on the ground, inner ring to outer" },
  { key: "exploded", label: "Exploded", hint: "Areas pulled apart and floors spread out" },
  { key: "ball", label: "Ball", hint: "The floors wrapped around a ball, the site on top" },
  { key: "vase", label: "Vase", hint: "Each floor as wide as what it holds" },
];

export const isShape = (s: unknown): s is MapShapeName => typeof s === "string" && SHAPES.some((x) => x.key === s);

type V3 = [number, number, number];

/** What a shape needs from a laid-out globe. */
export interface Shapeable {
  pos: Record<string, V3>;
  info: Map<string, GlobeInfo>;
  floors: GlobeFloor[];
  ground: { y: number; R: number };
  sectors: Map<string, GlobeSector>;
  metrics?: GlobeMetrics;
}

const cache = new WeakMap<object, Map<MapShapeName, unknown>>();
const isDoc = (i: GlobeInfo | undefined) => i?.kind === "document" || i?.kind === "docgroup";

/** A local frame at a point: out (along the ring, away from the middle),
 *  along (around the ring) and down. Documents hang in their owner's
 *  frame, so they follow it into any shape. */
interface Frame { out: V3; along: V3; down: V3 }
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const flatFrame = (a: number, down: V3): Frame => ({ out: [Math.cos(a), 0, Math.sin(a)], along: [-Math.sin(a), 0, Math.cos(a)], down });

/** The same globe in another shape: new positions, floors, ground,
 *  wedges and room; the same points, links and names. The tower (or a
 *  globe with no metrics) comes back as it is. Kept per globe, so
 *  switching back and forth costs nothing. */
export function reshape<G extends Shapeable>(g: G, shape: MapShapeName): G {
  if (shape === "tower" || !g.metrics) return g;
  let byShape = cache.get(g);
  if (!byShape) { byShape = new Map(); cache.set(g, byShape); }
  const hit = byShape.get(shape) as G | undefined;
  if (hit) return hit;

  const { R0, S, firstRing } = g.metrics;
  const { pos, info } = g;
  const ids = Object.keys(pos);

  // Each point's first-ring root (its area), for wedges.
  const ring = new Set(firstRing);
  const rootOf = new Map<string, string>();
  const findRoot = (id: string): string | null => {
    if (rootOf.has(id)) return rootOf.get(id)!;
    let up: string | null | undefined = id, guard = 0;
    while (up && !ring.has(up) && guard++ < 64) up = info.get(up)?.parentId;
    const r = up && ring.has(up) ? up : null;
    if (r) rootOf.set(id, r);
    return r;
  };
  const angleOf = (p: V3) => Math.atan2(p[2], p[0]);
  const wrap = (d: number) => { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

  // How many structural points each floor holds, and the deepest floor.
  const count = new Map<number, number>();
  let deepest = 0;
  for (const id of ids) {
    const i = info.get(id);
    if (!i || isDoc(i)) continue;
    count.set(i.level, (count.get(i.level) ?? 0) + 1);
    deepest = Math.max(deepest, i.level);
  }
  const ringR = (l: number) => RK(l) * R0;

  // ── Each shape: where a floor's ring goes, and where a point on it goes.
  // `q` is how far in or out of its ring a point sat (leaves too close
  // step in and out), kept in every shape.
  const theta = (l: number) => (Math.PI * l) / (deepest + 1);
  let ballR = 1.2 * R0;
  for (const [l, c] of count) if (l > 0) ballR = Math.max(ballR, (c * 46) / (2 * Math.PI * Math.max(0.35, Math.sin(theta(l)))));
  const vaseR = (l: number) => (l <= 0 ? 0 : Math.max(l === 1 ? 0.45 * R0 : 0.35 * R0, ((count.get(l) ?? 1) * 50) / (2 * Math.PI)));
  const mids = new Map<string, number>();
  for (const [id, s] of g.sectors) mids.set(id, (s.a0 + s.a1) / 2);

  const floorAt = (l: number): { y: number; r: number } => {
    switch (shape) {
      case "flat": return { y: -0.06 * S * l, r: l <= 0 ? 0 : ringR(l) + 0.5 * R0 * (l - 1) };
      case "exploded": return { y: -1.9 * S * l, r: l <= 0 ? 0 : ringR(l) * (1 + 0.1 * (l - 1)) };
      case "ball": return { y: ballR * Math.cos(theta(l)) - ballR, r: ballR * Math.sin(theta(l)) };
      case "vase": return { y: -1.1 * S * l, r: vaseR(l) };
      default: return { y: -S * l, r: ringR(l) };
    }
  };

  // Exploded: each area slides out from the middle along its own
  // wedge, like slices pulled from a pie, so the gaps are plain.
  const PUSH = 0.7 * R0;
  const pieceSpan = new Map<string, [number, number]>(); // level|root -> lo, hi around the wedge middle

  const out: Record<string, V3> = {};
  const oldFrame = new Map<string, Frame>(), newFrame = new Map<string, Frame>();
  const placeStructural = (id: string, i: GlobeInfo) => {
    const p = pos[id];
    const l = i.level;
    const r = Math.hypot(p[0], p[2]);
    let a = angleOf(p);
    const base = ringR(l);
    const q = l > 0 && base > 0 ? r / base : 1;
    const f = floorAt(l);
    oldFrame.set(id, flatFrame(a, [0, -1, 0]));
    if (l <= 0 || r < 1e-6) {
      out[id] = [0, f.y, 0];
      newFrame.set(id, shape === "ball" ? { out: [1, 0, 0], along: [0, 0, 1], down: [0, 1, 0] } : flatFrame(a, [0, -1, 0]));
      return;
    }
    if (shape === "exploded") {
      // The area's things close up toward the middle of its wedge and the
      // whole wedge slides out, so a clear gap opens between areas.
      const root = findRoot(id);
      const m = root != null ? mids.get(root) : undefined;
      if (root != null && m != null) {
        const d = 0.8 * wrap(a - m);
        a = m + d;
        const k = `${l}|${root}`, sp = pieceSpan.get(k);
        pieceSpan.set(k, sp ? [Math.min(sp[0], d), Math.max(sp[1], d)] : [d, d]);
        const R = f.r * q;
        out[id] = [R * Math.cos(a) + PUSH * Math.cos(m), f.y, R * Math.sin(a) + PUSH * Math.sin(m)];
        newFrame.set(id, flatFrame(a, [0, -1, 0]));
        return;
      }
    }
    if (shape === "ball") {
      const t = theta(l);
      const R = ballR * q;
      out[id] = [R * Math.sin(t) * Math.cos(a), R * Math.cos(t) - ballR, R * Math.sin(t) * Math.sin(a)];
      // On the ball, "down" is away from its middle (documents hang
      // outside it) and "out" runs toward the bottom.
      const n: V3 = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
      newFrame.set(id, { out: [Math.cos(t) * Math.cos(a), -Math.sin(t), Math.cos(t) * Math.sin(a)], along: [-Math.sin(a), 0, Math.cos(a)], down: n });
      return;
    }
    const R = f.r * q;
    out[id] = [R * Math.cos(a), f.y, R * Math.sin(a)];
    newFrame.set(id, flatFrame(a, [0, -1, 0]));
  };

  // How far documents hang in each shape (flat: they lie nearly flat).
  const hang = shape === "flat" ? 0.25 : shape === "exploded" ? 1.4 : shape === "ball" ? 0.6 : 1;
  const spread = shape === "exploded" ? 1.15 : 1;
  const placeDoc = (id: string): void => {
    if (out[id]) return;
    const i = info.get(id)!;
    const par = i.parentId;
    if (!par || !pos[par]) { out[id] = pos[id]; return; }
    if (!out[par]) place(par);
    const fo = oldFrame.get(par) ?? flatFrame(angleOf(pos[par]), [0, -1, 0]);
    const fn = newFrame.get(par) ?? fo;
    const d: V3 = [pos[id][0] - pos[par][0], pos[id][1] - pos[par][1], pos[id][2] - pos[par][2]];
    const o = dot(d, fo.out) * spread, s = dot(d, fo.along) * spread, h = dot(d, fo.down) * hang;
    const P = out[par];
    out[id] = [
      P[0] + o * fn.out[0] + s * fn.along[0] + h * fn.down[0],
      P[1] + o * fn.out[1] + s * fn.along[1] + h * fn.down[1],
      P[2] + o * fn.out[2] + s * fn.along[2] + h * fn.down[2],
    ];
    oldFrame.set(id, fo);
    newFrame.set(id, fn);
  };
  const place = (id: string) => {
    if (out[id]) return;
    const i = info.get(id);
    if (!i) { out[id] = pos[id]; return; }
    if (isDoc(i)) placeDoc(id); else placeStructural(id, i);
  };
  for (const id of ids) place(id);

  // Floors, ground, wedges and room, measured again in the new shape.
  const floors: GlobeFloor[] = g.floors.map((f) => {
    const nf: GlobeFloor = { ...f, ...floorAt(f.level) };
    if (shape !== "exploded") return nf;
    // An exploded floor is a ring broken into one arc per area, each arc
    // where its slice went.
    const pieces: NonNullable<GlobeFloor["pieces"]> = [];
    for (const [root, m] of mids) {
      const sp = pieceSpan.get(`${f.level}|${root}`);
      if (!sp) continue;
      const pad = 0.05;
      pieces.push({ a0: m + Math.min(sp[0], -pad) - pad, a1: m + Math.max(sp[1], pad) + pad, cx: PUSH * Math.cos(m), cz: PUSH * Math.sin(m) });
    }
    return { ...nf, pieces };
  });
  let minY = 0, maxR = 0;
  for (const id of ids) { const p = out[id]; minY = Math.min(minY, p[1]); maxR = Math.max(maxR, Math.hypot(p[0], p[2])); }
  const sectors = new Map<string, GlobeSector>();
  for (const [fid, s0] of g.sectors) {
    if (shape === "ball") {
      // Under the ball, each area's side of the ground, whole: the ball
      // has no floors to lay wedges on.
      sectors.set(fid, { ...s0, r0: 0.12 * ballR, r1: 1.04 * ballR });
      continue;
    }
    const p = out[fid];
    if (!p) continue;
    const a = angleOf(p);
    let lo = 0, hi = 0, rin = Infinity, rout = 0;
    for (const id of ids) {
      if (findRoot(id) !== fid) continue;
      const q = out[id];
      const d = wrap(angleOf(q) - a);
      lo = Math.min(lo, d); hi = Math.max(hi, d);
      const r = Math.hypot(q[0], q[2]);
      rin = Math.min(rin, r); rout = Math.max(rout, r);
    }
    const half = Math.max(0.12, Math.max(-lo, hi) + 0.04);
    sectors.set(fid, { ...s0, a0: a - half, a1: a + half, r0: Math.max(0, (Number.isFinite(rin) ? rin : R0) - 40), r1: rout + 40 });
  }
  const room = roomOf(out, ids);
  const info2 = new Map<string, GlobeInfo>();
  for (const [id, i] of info) info2.set(id, room.has(id) ? { ...i, room: room.get(id) } : i);

  const res = {
    ...g, pos: out, info: info2, floors, sectors,
    ground: { y: minY - 0.35 * S, R: Math.max(200, maxR * 1.12) },
  } as G;
  byShape.set(shape, res);
  return res;
}
