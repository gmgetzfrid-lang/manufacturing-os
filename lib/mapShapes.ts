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
//   Ball      an orb with the site at its middle: each floor a shell
//             round it, the deeper floors farther out, each area a
//             segment from the middle out to the surface, like an
//             orange's (owner, Dec 8: "the ball still isnt a orb with the
//             site as an epicenter"). Each thing sits over its own part
//             of what it holds, so a branch reads from the middle out.
//   Vase      each floor as wide as what it holds: the outline says
//             where the bulk is.
//
// Pull apart works on every shape: each area slides out from the middle
// along its own wedge, like slices pulled from a pie, so there is more
// room between things and where one area ends and the next begins is
// plain (owner, Dec 8: "its different shape should have an exploded view
// like a toggle to give more space").
//
// The map glides between shapes (a point's target moved), so changing
// shape is one smooth move, not a jump.

import { RK, roomOf, wedgeAround, type GlobeInfo, type GlobeFloor, type GlobeSector, type GlobeMetrics } from "@/lib/estate3d";

export type MapShapeName = "tower" | "flat" | "ball" | "vase";

export const SHAPES: Array<{ key: MapShapeName; label: string; hint: string }> = [
  { key: "tower", label: "Tower", hint: "Floors stacked: the site on top, each level one floor down" },
  { key: "flat", label: "Flat", hint: "Every floor laid out on the ground, inner ring to outer" },
  { key: "ball", label: "Ball", hint: "An orb: the site in the middle, each floor a shell round it" },
  { key: "vase", label: "Vase", hint: "Each floor as wide as what it holds" },
];

export const isShape = (s: unknown): s is MapShapeName => typeof s === "string" && SHAPES.some((x) => x.key === s);
/** A saved shape, read back: the old "exploded" is the tower pulled apart. */
export const shapeFromSaved = (s: unknown): { shape: MapShapeName; apart: boolean } | null =>
  s === "exploded" ? { shape: "tower", apart: true } : isShape(s) ? { shape: s, apart: false } : null;

type V3 = [number, number, number];

/** What a shape needs from a laid-out globe. */
export interface Shapeable {
  pos: Record<string, V3>;
  info: Map<string, GlobeInfo>;
  floors: GlobeFloor[];
  ground: { y: number; R: number };
  sectors: Map<string, GlobeSector>;
  metrics?: GlobeMetrics;
  /** The ball itself (its middle's height and radius), when the map is a
   *  ball and in one piece: drawn as a shell so it reads as a ball. */
  shell?: { y: number; r: number };
  /** The Ball's shells and its areas' segments, so they can be drawn: a
   *  shell per floor round the middle (y), each area's segment between
   *  two angles from pole to pole (z up to zMax), slid out by `push`
   *  when pulled apart. */
  orb?: { y: number; zMax: number; shells: Array<{ level: number; r: number; role: GlobeFloor["role"] }>; slices: Array<{ id: string; a0: number; a1: number; push: V3 }> };
}

const cache = new WeakMap<object, Map<string, unknown>>();
/** How far toward the poles the orb's things reach (z is the sine of
 *  the height on the shell): the poles stay clear, where everything
 *  would crowd to one point. */
export const ORB_ZMAX = 0.86;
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
export function reshape<G extends Shapeable>(g: G, shape: MapShapeName, apart = false): G & Pick<Shapeable, "shell" | "orb"> {
  if ((shape === "tower" && !apart) || !g.metrics) return g;
  let byShape = cache.get(g);
  if (!byShape) { byShape = new Map(); cache.set(g, byShape); }
  const key = apart ? `${shape}+apart` : shape;
  const hit = byShape.get(key) as G | undefined;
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

  // How many structural points each floor holds.
  const count = new Map<number, number>();
  for (const id of ids) {
    const i = info.get(id);
    if (!i || isDoc(i)) continue;
    count.set(i.level, (count.get(i.level) ?? 0) + 1);
  }
  const ringR = (l: number) => RK(l) * R0;

  // ── Each shape: where a floor's ring goes, and where a point on it goes.
  // `q` is how far in or out of its ring a point sat (leaves too close
  // step in and out), kept in every shape.
  const ball = shape === "ball" ? orbOf(g, apart) : null;
  // Pulled apart, an area's things close up toward the middle of its
  // wedge by this much.
  const CLOSE = 0.8;
  const mids = new Map<string, number>();
  for (const [id, s] of g.sectors) mids.set(id, (s.a0 + s.a1) / 2);
  const vaseBase = (l: number) => (l <= 0 ? 0 : Math.max(l === 1 ? 0.45 * R0 : 0.35 * R0, ((count.get(l) ?? 1) * 50) / (2 * Math.PI)));
  // The Vase: each floor as wide as what it holds, but never so narrow
  // that its things get less room than the things on the floor under
  // them, so a parent never draws smaller than its children (owner,
  // Dec 9: "the children are renedered a fraction of the size of the
  // parents"). A floor's room is its tightest gaps (5th percentile) in
  // the tower, grown with the floor's width.
  const vaseW = new Map<number, number>();
  if (shape === "vase") {
    const byL = new Map<number, string[]>();
    for (const id of ids) {
      const i = info.get(id);
      if (!i || isDoc(i) || i.level <= 0) continue;
      const l = byL.get(i.level); if (l) l.push(id); else byL.set(i.level, [id]);
    }
    // Where a point sits across the ground in the tower, its area closed
    // up as pulled apart closes it.
    const seen = (id: string): [number, number, number] => {
      const p = pos[id], r = Math.hypot(p[0], p[2]);
      let a = angleOf(p);
      const root = apart ? findRoot(id) : null, m = root != null ? mids.get(root) : undefined;
      if (m != null) a = m + CLOSE * wrap(a - m);
      return [a, r * Math.cos(a), r * Math.sin(a)];
    };
    const tight = (list: string[]) => {
      if (list.length < 2) return 0;
      const s = list.map(seen).sort((a, b) => a[0] - b[0]);
      const n = s.length, K = Math.min(n - 1, 12), d: number[] = [];
      for (let j = 0; j < n; j++) {
        const p = s[j];
        let best = Infinity;
        for (let k = 1; k <= K; k++) for (const o of [s[(j + k) % n], s[(j - k + n) % n]]) best = Math.min(best, Math.hypot(o[1] - p[1], o[2] - p[2]));
        d.push(best);
      }
      d.sort((a, b) => a - b);
      return d[Math.floor(0.05 * (n - 1))];
    };
    let below = 0;
    for (const l of [...byL.keys()].sort((a, b) => b - a)) {
      const base = vaseBase(l), T = tight(byL.get(l)!), R = ringR(l);
      const r = T > 1 && below > 0 ? Math.min(Math.max(base, (R * below) / T), Math.max(base, 1.5 * R)) : base;
      vaseW.set(l, r);
      if (T > 1) below = (T * r) / R;
    }
  }
  const vaseR = (l: number) => vaseW.get(l) ?? vaseBase(l);

  const floorAt = (l: number): { y: number; r: number } => {
    switch (shape) {
      case "flat": return { y: -0.06 * S * l, r: l <= 0 ? 0 : ringR(l) + 0.5 * R0 * (l - 1) };
      case "ball": return { y: 0, r: ball?.shellR.get(l) ?? 0 };
      case "vase": return { y: -1.1 * (apart ? 1.3 : 1) * S * l, r: vaseR(l) };
      // Pulled apart, the tower's floors also spread a little, down and out.
      default: return apart ? { y: -1.4 * S * l, r: l <= 0 ? 0 : ringR(l) * (1 + 0.1 * (l - 1)) } : { y: -S * l, r: ringR(l) };
    }
  };

  // Pulled apart: each area slides out from the middle along its own
  // wedge, like slices pulled from a pie, so the gaps are plain.
  const PUSH = shape === "flat" ? 0.9 * R0 : 0.7 * R0;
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
    if (ball) {
      // The Ball: where the orb put it, documents hanging outward.
      out[id] = ball.pos.get(id) ?? [0, 0, 0];
      newFrame.set(id, ball.frame.get(id) ?? { out: [1, 0, 0], along: [0, 0, 1], down: [0, 1, 0] });
      return;
    }
    if (l <= 0 || r < 1e-6) {
      out[id] = [0, f.y, 0];
      newFrame.set(id, flatFrame(a, [0, -1, 0]));
      return;
    }
    // Pulled apart: the area's things close up toward the middle of its
    // wedge and the whole wedge slides out, so a clear gap opens between
    // areas.
    let px = 0, pz = 0;
    if (apart) {
      const root = findRoot(id);
      const m = root != null ? mids.get(root) : undefined;
      if (root != null && m != null) {
        const d = CLOSE * wrap(a - m);
        a = m + d;
        const k = `${l}|${root}`, sp = pieceSpan.get(k);
        pieceSpan.set(k, sp ? [Math.min(sp[0], d), Math.max(sp[1], d)] : [d, d]);
        px = PUSH * Math.cos(m); pz = PUSH * Math.sin(m);
      }
    }
    const R = f.r * q;
    out[id] = [R * Math.cos(a) + px, f.y, R * Math.sin(a) + pz];
    newFrame.set(id, flatFrame(a, [0, -1, 0]));
  };

  // How far documents hang in each shape (flat: they lie nearly flat).
  const hang = shape === "flat" ? 0.25 : shape === "ball" ? 0.6 : apart ? 1.2 : 1;
  const spread = apart ? 1.15 : 1;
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
    const nf: GlobeFloor = { ...f, ...floorAt(f.level), ...(ball ? { ball: true } : {}) };
    if (!apart || ball) return nf;
    // A floor pulled apart is a ring broken into one arc per area, each
    // arc where its slice went.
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
    if (ball) {
      // Each area's segment of the orb, out to its surface.
      const sl = ball.slices.find((x) => x.id === fid);
      sectors.set(fid, { ...s0, ...(sl ? { a0: sl.a0, a1: sl.a1 } : {}), r0: 0, r1: ball.outer });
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
    const [w0, w1] = wedgeAround(lo, hi);
    sectors.set(fid, { ...s0, a0: a + w0, a1: a + w1, r0: Math.max(0, (Number.isFinite(rin) ? rin : R0) - 40), r1: rout + 40 });
  }
  const room = roomOf(out, ids);
  const info2 = new Map<string, GlobeInfo>();
  for (const [id, i] of info) info2.set(id, room.has(id) ? { ...i, room: room.get(id) } : i);

  const res = {
    ...g, pos: out, info: info2, floors, sectors,
    ground: { y: minY - 0.35 * S, R: Math.max(200, maxR * 1.12) },
    shell: ball && !apart ? { y: 0, r: ball.outer * 1.06 } : undefined,
    orb: ball ? { y: 0, zMax: ORB_ZMAX, shells: [...ball.shellR].filter(([l]) => l > 0).map(([level, r]) => ({ level, r, role: g.floors.find((f) => f.level === level)?.role ?? "container" })), slices: ball.slices } : undefined,
  } as G;
  byShape.set(key, res);
  return res;
}

/** The Ball as an orb: the site in the middle, each floor a shell round
 *  it. Each area gets a segment of the orb from pole to pole, as wide as
 *  what it holds; inside it, each thing gets its own part of its
 *  parent's, split in two again and again along the longer side, the
 *  parts as big as what they hold (and a fair share for a small one, so
 *  no two sit cramped). Each thing sits in the middle of its part, on
 *  its floor's shell, so a branch runs from the middle straight out.
 *  Shells are far enough apart to read as layers, and big enough that
 *  the things on each keep a clear gap. */
function orbOf(g: Shapeable, apart: boolean) {
  const { S, firstRing } = g.metrics!;
  const { pos, info } = g;
  const TAU = Math.PI * 2;
  const angleOf = (p: V3) => Math.atan2(p[2], p[0]);
  const wrap = (d: number) => Math.atan2(Math.sin(d), Math.cos(d));
  const kids = new Map<string, string[]>();
  for (const [id, i] of info) {
    if (isDoc(i) || !i.parentId || !pos[id]) continue;
    const pi = info.get(i.parentId);
    if (!pi || isDoc(pi)) continue;
    const l = kids.get(i.parentId); if (l) l.push(id); else kids.set(i.parentId, [id]);
  }
  const leaves = new Map<string, number>();
  const leafOf = (id: string): number => {
    const hit = leaves.get(id); if (hit != null) return hit;
    const ks = kids.get(id);
    const v = ks?.length ? ks.reduce((s, k) => s + leafOf(k), 0) : 1;
    leaves.set(id, v);
    return v;
  };
  /** Shares among siblings: by what each holds, and a fair share each. */
  const shares = (list: string[]) => {
    const w = list.map(leafOf);
    const mean = w.reduce((a, b) => a + b, 0) / Math.max(1, w.length);
    return w.map((x) => x + 0.6 * mean);
  };
  type Part = { a0: number; a1: number; z0: number; z1: number };
  const where = new Map<string, { a: number; z: number }>();
  const split = (list: string[], w: number[], R: Part) => {
    if (!list.length) return;
    if (list.length === 1) { give(list[0], R); return; }
    const total = w.reduce((a, b) => a + b, 0) || 1;
    let acc = 0, cut = 1, best = Infinity;
    for (let j = 1; j < list.length; j++) { acc += w[j - 1]; const d = Math.abs(acc - total / 2); if (d < best) { best = d; cut = j; } }
    const f = w.slice(0, cut).reduce((a, b) => a + b, 0) / total;
    const zm = (R.z0 + R.z1) / 2;
    const wide = (R.a1 - R.a0) * Math.sqrt(Math.max(0.05, 1 - zm * zm));
    const tall = Math.asin(R.z1) - Math.asin(R.z0);
    if (wide >= tall) {
      const ac = R.a0 + (R.a1 - R.a0) * f;
      split(list.slice(0, cut), w.slice(0, cut), { ...R, a1: ac });
      split(list.slice(cut), w.slice(cut), { ...R, a0: ac });
    } else {
      // Equal-area: a cut in z splits the area in the same share.
      const zc = R.z1 - (R.z1 - R.z0) * f;
      split(list.slice(0, cut), w.slice(0, cut), { ...R, z0: zc });
      split(list.slice(cut), w.slice(cut), { ...R, z1: zc });
    }
  };
  // Children in order round their parent (its side of the map first).
  const ordered = (id: string) => {
    const ks = kids.get(id) ?? [];
    const a = pos[id] && Math.hypot(pos[id][0], pos[id][2]) > 1e-6 ? angleOf(pos[id]) : 0;
    return [...ks].sort((p, q) => wrap(angleOf(pos[p]) - a) - wrap(angleOf(pos[q]) - a) || (p < q ? -1 : 1));
  };
  const give = (id: string, R: Part) => {
    where.set(id, { a: (R.a0 + R.a1) / 2, z: (R.z0 + R.z1) / 2 });
    const ks = ordered(id);
    split(ks, shares(ks), R);
  };
  // The areas: segments round the orb in their order round the tower,
  // turned so each sits as near its own side as it can.
  const ring = [...firstRing].filter((id) => pos[id]).sort((p, q) => angleOf(pos[p]) - angleOf(pos[q]));
  // Every area gets at least most of an even share, so small ones side by
  // side don't bunch up round the site.
  const w0 = shares(ring);
  let least = 0;
  for (let k = 0; k < 30; k++) least = (0.8 * w0.reduce((s, x) => s + Math.max(x, least), 0)) / Math.max(1, ring.length);
  const w = w0.map((x) => Math.max(x, least));
  const total = w.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  const mids = ring.map((_, k) => { const m = ((acc + w[k] / 2) / total) * TAU; acc += w[k]; return m; });
  let sx = 0, sz = 0;
  ring.forEach((id, k) => { const d = angleOf(pos[id]) - mids[k]; sx += Math.cos(d); sz += Math.sin(d); });
  const turn = ring.length ? Math.atan2(sz, sx) : 0;
  const slices: Array<{ id: string; a0: number; a1: number; push: V3 }> = [];
  acc = 0;
  ring.forEach((id, k) => {
    const a0 = turn + (acc / total) * TAU; acc += w[k];
    const a1 = turn + (acc / total) * TAU;
    slices.push({ id, a0, a1, push: [0, 0, 0] });
    give(id, { a0, a1, z0: -ORB_ZMAX, z1: ORB_ZMAX });
  });

  // The shells: each far enough out from the last to read as a layer,
  // and big enough for a clear gap between the things on it.
  const byLevel = new Map<number, string[]>();
  for (const id of where.keys()) { const l = info.get(id)!.level; const L = byLevel.get(l); if (L) L.push(id); else byLevel.set(l, [id]); }
  const unit = (id: string): V3 => { const { a, z } = where.get(id)!; const c = Math.sqrt(Math.max(0, 1 - z * z)); return [c * Math.cos(a), z, c * Math.sin(a)]; };
  const GAP = 56;
  const shellR = new Map<number, number>([[0, 0]]);
  let last = 0;
  for (const l of [...byLevel.keys()].sort((a, b) => a - b)) {
    if (l <= 0) continue;
    const list = byLevel.get(l)!;
    // The closest pairs (one in ten), as an angle on the shell.
    const u = list.map(unit);
    const near: number[] = [];
    const step = Math.max(1, Math.floor(list.length / 600));
    for (let i = 0; i < u.length; i += step) {
      let best = Infinity;
      for (let j = 0; j < u.length; j++) {
        if (i === j) continue;
        const d = Math.hypot(u[i][0] - u[j][0], u[i][1] - u[j][1], u[i][2] - u[j][2]);
        if (d < best) best = d;
      }
      if (Number.isFinite(best)) near.push(best);
    }
    near.sort((a, b) => a - b);
    const tight = near.length ? Math.max(0.02, near[Math.floor(near.length * 0.1)]) : 1;
    const even = Math.sqrt((4 * Math.PI * ORB_ZMAX) / Math.max(1, list.length));
    const roomR = Math.min(GAP / tight, (2.2 * GAP) / even);
    const r = Math.max(last + 0.75 * S, l === 1 ? 0.6 * S : 0, roomR);
    shellR.set(l, r);
    last = r;
  }
  const outer = last || S;
  // No shell huddles at the middle: each gets at least an even share of
  // the orb's face (the k-th of n at sqrt(k/n) of the way out), so on a
  // phone the areas still ring the site with room between them.
  const levels = [...shellR.keys()].filter((l) => l > 0).sort((a, b) => a - b);
  levels.forEach((l, k) => shellR.set(l, Math.max(shellR.get(l)!, outer * Math.sqrt((k + 1) / levels.length))));

  // Pulled apart: each area's segment slides straight out from the middle.
  const PUSH = 0.32 * outer;
  const push = new Map<string, V3>();
  if (apart) for (const sl of slices) {
    const m = (sl.a0 + sl.a1) / 2;
    sl.push = [PUSH * Math.cos(m), 0, PUSH * Math.sin(m)];
    const stack = [sl.id];
    while (stack.length) { const id = stack.pop()!; push.set(id, sl.push); for (const k of kids.get(id) ?? []) stack.push(k); }
  }

  const out = new Map<string, V3>();
  const frame = new Map<string, Frame>();
  for (const id of Object.keys(pos)) {
    const i = info.get(id);
    if (!i || isDoc(i)) continue;
    if (!where.has(id)) {
      // The site (or anything not under an area) in the middle.
      out.set(id, [0, 0, 0]);
      frame.set(id, { out: [1, 0, 0], along: [0, 0, 1], down: [0, 1, 0] });
      continue;
    }
    const { a, z } = where.get(id)!;
    const c = Math.sqrt(Math.max(0, 1 - z * z));
    const r = shellR.get(i.level) ?? outer;
    const pv = push.get(id) ?? [0, 0, 0];
    const n: V3 = [c * Math.cos(a), z, c * Math.sin(a)];
    out.set(id, [r * n[0] + pv[0], r * n[1] + pv[1], r * n[2] + pv[2]]);
    // Documents hang outward, away from the middle; "out" runs down the
    // shell toward the bottom pole.
    frame.set(id, { down: n, along: [-Math.sin(a), 0, Math.cos(a)], out: [z * Math.cos(a), -c, z * Math.sin(a)] });
  }
  return { pos: out, frame, shellR, outer, slices };
}
