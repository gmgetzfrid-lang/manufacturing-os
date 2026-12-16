// lib/mapGather.ts: a picked group pulled out as an island. Pure.
//
// On the map every piece of equipment stands on one long ring, so an area
// that holds half the site's equipment runs half way round it. Framing
// that area from far enough out to see all of it leaves its pieces a few
// pixels apart, and they all fold into their types: the owner picked
// Crude Unit on his phone and saw "Exchangers (40)" with two exchangers
// on it (owner, Dec 9: "thats not even close to all the equipment you can
// see the counts are big but what its showing is only a couple").
//
// So a picked group comes out of the ring as an island, laid out round
// it like a wheel: the group in the middle, its types in a ring round it,
// and every piece of equipment in a band outside them, each type's pieces
// fanned out in the slice behind it. The pieces sit on a hex grid, a
// fixed step apart, so none is closer than the step. The wheel lies flat
// on the equipment's floor, so from any side nothing covers anything and
// a type stands clear of its own pieces. The patch is as small as the
// pieces allow, so the camera frames all of it close enough for every
// piece to stand.
// Documents hanging off anything that moves go with it. Letting go puts
// everything back where it was (the map glides).
//
// The wheel can be an oval, wide the way the screen is wide (a phone's
// map is a short wide band under its buttons, over the pick's sheet): its
// long side runs across the view, along the floor's ring, and the camera
// looks at it from outside the site.

import { spreadRing, type GlobeInfo } from "@/lib/estate3d";
import type { MapShapeName } from "@/lib/mapShapes";
import type { FlowHint, TraceInput, TraceLayout } from "@/lib/flowLayout";
import { ROLE } from "@/components/graph/graphTheme";
import type { MapIcon } from "@/components/graph/mapSymbols";

type V3 = [number, number, number];

/** The step between two pieces in a patch, in map units (the rings use 44). */
export const GATHER_PITCH = 44;

/** What a pick pulls out: a group that holds equipment. */
const HOLDS = new Set(["area", "type", "areaGroup", "eqGroup", "project", "projects", "container"]);
const isDoc = (i: GlobeInfo | undefined) => i?.kind === "document" || i?.kind === "docgroup";
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** The n points of a hex grid nearest its middle, `pitch` apart: a round
 *  patch (an oval `aspect` times as wide as deep), leaving a hole in the
 *  middle (`hole`: its half width and half depth) free. No two closer than
 *  the pitch. In a fixed order (nearest first, then by angle), so a patch
 *  is the same every time. */
export function hexDisc(n: number, pitch: number, hole: number | [number, number] = 0, aspect = 1): Array<[number, number]> {
  if (n <= 0) return [];
  const k = Math.max(1, aspect), sk = Math.sqrt(k);
  const [ha, hb] = typeof hole === "number" ? [hole, hole] : hole;
  const h = (Math.sqrt(3) / 2) * pitch;
  // Enough grid to hold n outside the hole, out along the long side.
  const need = Math.sqrt((n * 0.866 * pitch * pitch) / Math.PI + ha * hb) * sk + Math.max(ha, hb);
  const R = Math.ceil(need / h) + 3;
  const pts: Array<[number, number, number, number]> = [];
  for (let j = -R; j <= R; j++) {
    for (let i = -R; i <= R; i++) {
      const x = (i + (Math.abs(j) % 2) * 0.5) * pitch, z = j * h;
      if (ha > 0 && hb > 0 && (x / ha) ** 2 + (z / hb) ** 2 < 1 - 1e-9) continue;
      // How far out, on the oval: the long side counts for less.
      const d = Math.round(((x / sk) ** 2 + (z * sk) ** 2) * 1e3) / 1e3;
      pts.push([x, z, d, Math.atan2(z * sk, x / sk)]);
    }
  }
  pts.sort((a, b) => a[2] - b[2] || a[3] - b[3]);
  return pts.slice(0, n).map((p) => [p[0], p[1]]);
}

export interface Shaped {
  pos: Record<string, V3>;
  /** Where a record is drawn (a piece folded into another point). */
  place?: Map<string, string>;
  info: Map<string, GlobeInfo>;
  /** Names, for the order inside a slice (X-1, X-2, X-10). */
  nodes?: Array<{ id: string; label: string }>;
}

/** Whether a pick makes an island: a group holding two or more pieces of
 *  equipment. Cheap: no layout. */
export function canGather(g: Shaped, pickId: string): boolean {
  const pi = g.info.get(pickId);
  if (!pi || !g.pos[pickId] || !HOLDS.has(pi.role)) return false;
  let n = 0;
  for (const [id, i] of g.info) {
    if (i.kind !== "asset" || !g.pos[id]) continue;
    let up = i.parentId, guard = 0;
    while (up && guard++ < 64) { if (up === pickId) { if (++n >= 2) return true; break; } up = g.info.get(up)?.parentId ?? null; }
  }
  return false;
}

/** Which group a pick opens as an island, if any: the pick itself when it
 *  holds equipment; a piece picked on the island that's open keeps that
 *  island; any other piece opens its own group. `was` is the island open
 *  before this pick. */
export function islandFor(g: Shaped, pickId: string | null | undefined, was: string | null): string | null {
  if (!pickId || !g.info.has(pickId)) return null;
  if (canGather(g, pickId)) return pickId;
  let up: string | null = pickId, guard = 0;
  while (was && up && guard++ < 64) { if (up === was) { if (canGather(g, was)) return was; break; } up = g.info.get(up)?.parentId ?? null; }
  const parent = g.info.get(pickId)?.parentId ?? null;
  return g.info.get(pickId)?.kind === "asset" && parent && canGather(g, parent) ? parent : null;
}

/** A pick's branch: what sits under it (documents aside: they follow
 *  later), its equipment, and each piece's holder (its type; the pick
 *  itself for pieces filed straight under it), biggest type first. */
function branchOf(g: Shaped, pickId: string) {
  const kids = new Map<string, string[]>();
  for (const [id, i] of g.info) {
    if (isDoc(i) || !i.parentId || !g.pos[id]) continue;
    const l = kids.get(i.parentId); if (l) l.push(id); else kids.set(i.parentId, [id]);
  }
  const branch: string[] = [];
  const stack = [...(kids.get(pickId) ?? [])];
  while (stack.length) { const id = stack.pop()!; branch.push(id); for (const k of kids.get(id) ?? []) stack.push(k); }
  const assets = branch.filter((id) => g.info.get(id)?.kind === "asset");
  const holderOf = (id: string) => g.info.get(id)?.parentId ?? pickId;
  const byHolder = new Map<string, string[]>();
  for (const id of assets) { const h = holderOf(id); const l = byHolder.get(h); if (l) l.push(id); else byHolder.set(h, [id]); }
  // Biggest type first, then by name, so the slices read the same way round.
  const names = new Map((g.nodes ?? []).map((n) => [n.id, n.label]));
  const byName = (a: string, b: string) => natural.compare(names.get(a) ?? a, names.get(b) ?? b) || (a < b ? -1 : a > b ? 1 : 0);
  const holders = [...byHolder.keys()].sort((a, b) => byHolder.get(b)!.length - byHolder.get(a)!.length || byName(a, b));
  for (const h of holders) byHolder.get(h)!.sort(byName);
  return { kids, branch, assets, byHolder, holders, byName };
}

/** The patch's frame: its middle where the pick is, on the equipment's own
 *  floor (a ball: on the equipment's shell, round the pick's direction);
 *  `u` across the view, `v` toward the eye, `up` toward the pick. */
/** `rowsDown`: on the ball, +v runs down the screen (the camera looks in
 *  from outside with the world's up as its up), so rows read top to
 *  bottom as they do on the tower; the wheel doesn't mind either way. */
function frameOf(g: Shaped, A: V3, assets: string[], shape: MapShapeName, rowsDown = false) {
  const ball = shape === "ball";
  const mean = (f: (p: V3) => number) => assets.reduce((s, id) => s + f(g.pos[id]), 0) / assets.length;
  let C: V3, up: V3, u: V3, v: V3;
  if (ball) {
    const ra = mean((p) => Math.hypot(p[0], p[1], p[2]));
    const la = Math.hypot(A[0], A[1], A[2]);
    const n: V3 = la > 1e-6 ? [A[0] / la, A[1] / la, A[2] / la] : [1, 0, 0];
    C = [n[0] * ra, n[1] * ra, n[2] * ra];
    // Toward what holds it is toward the middle of the ball.
    up = [-n[0], -n[1], -n[2]];
    const ref: V3 = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    u = norm(cross(ref, n)); v = rowsDown ? cross(u, n) : cross(n, u);
  } else {
    const y = mean((p) => p[1]);
    const ra = mean((p) => Math.hypot(p[0], p[2]));
    const la = Math.hypot(A[0], A[2]);
    C = la > 1 ? [(A[0] / la) * ra, y, (A[2] / la) * ra] : [mean((p) => p[0]), y, mean((p) => p[2])];
    up = [0, 1, 0];
    // Across: along the ring there; deep: out from the middle.
    const cl = Math.hypot(C[0], C[2]);
    v = cl > 1 ? [C[0] / cl, 0, C[2] / cl] : [0, 0, 1];
    u = [v[2], 0, -v[0]];
  }
  /** A spot on the patch's plane (x along u, z along v), `lift` toward the pick. */
  const at = (x: number, z: number, lift: number): V3 => {
    const p: V3 = [C[0] + u[0] * x + v[0] * z + up[0] * lift, C[1] + u[1] * x + v[1] * z + up[1] * lift, C[2] + u[2] * x + v[2] * z + up[2] * lift];
    if (!ball) return p;
    // On the ball, the patch follows the shell's curve.
    const r = Math.hypot(C[0], C[1], C[2]) - lift, l = Math.hypot(p[0], p[1], p[2]) || 1;
    return [(p[0] / l) * r, (p[1] / l) * r, (p[2] / l) * r];
  };
  return { u, v, up, at };
}

/** Where the island's pieces go, for a pick: the pick in the middle, its
 *  types in a ring round it, every piece of equipment in the band outside,
 *  each type's pieces in the slice behind it. Null when the pick holds
 *  fewer than two pieces of equipment (nothing to gather). */
export function gatherPlan(g: Shaped, pickId: string, shape: MapShapeName, pitch = GATHER_PITCH, aspect = 1): Map<string, V3> | null {
  const pi = g.info.get(pickId);
  const A = g.pos[pickId];
  if (!pi || !A || !HOLDS.has(pi.role)) return null;
  const { kids, branch, assets, byHolder, holders } = branchOf(g, pickId);
  if (assets.length < 2) return null;
  const { at } = frameOf(g, A, assets, shape);

  // The wheel, laid out flat: x across, z deep, and a lift toward the pick.
  const k = Math.max(1, Math.min(3, aspect)), sk = Math.sqrt(k);
  const ring = holders.filter((h) => h !== pickId && g.pos[h]);
  type Flat = [number, number, number];
  const layout = (rb: number) => {
    const ra = rb * k;
    const flat = new Map<string, Flat>();
    // The band of pieces outside the types' oval.
    const hole: [number, number] = ring.length ? [ra + 1.4 * pitch, rb + 1.4 * pitch] : [1.5 * pitch * sk, 1.5 * pitch];
    /** Round the oval: a point's angle as if the oval were a circle. */
    const around = (q: [number, number]) => Math.atan2(q[1] / hole[1], q[0] / hole[0]);
    const outOf = (q: [number, number]) => Math.hypot(q[0] / hole[0], q[1] / hole[1]);
    // Its points in angle order: each type takes the next run of them, so
    // its pieces sit together in one slice; inside a slice, the pieces in
    // name order from the middle out.
    const pts = hexDisc(assets.length, pitch, hole, k);
    const order = pts.map((q, j) => [around(q), j] as const).sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => pts[x[1]]);
    const mid = new Map<string, number>();
    let at0 = 0;
    for (const h of holders) {
      const list = byHolder.get(h)!;
      const slice = order.slice(at0, at0 + list.length).sort((a, b) => outOf(a) - outOf(b) || around(a) - around(b));
      at0 += list.length;
      let sx = 0, sz = 0;
      list.forEach((id, j) => { const q = slice[j]; flat.set(id, [q[0], q[1], 0]); const t = around(q); sx += Math.cos(t); sz += Math.sin(t); });
      mid.set(h, Math.atan2(sz, sx));
    }
    // The types on their oval, each in front of its slice (on the ball, a
    // little in from it); kept apart by the way round it, not by angle,
    // so its narrow ends hold them as well as its long sides.
    let gap = Infinity;
    if (ring.length) {
      const N = 720, arc = new Float64Array(N + 1);
      for (let j = 1; j <= N; j++) {
        const t0 = ((j - 1) / N) * 2 * Math.PI, t1 = (j / N) * 2 * Math.PI;
        arc[j] = arc[j - 1] + Math.hypot(ra * (Math.cos(t1) - Math.cos(t0)), rb * (Math.sin(t1) - Math.sin(t0)));
      }
      const L = arc[N];
      const sOf = (t: number) => { const w = ((((t / (2 * Math.PI)) % 1) + 1) % 1) * N, j = Math.floor(w); return arc[j] + (arc[Math.min(N, j + 1)] - arc[j]) * (w - j); };
      const tOf = (s0: number) => {
        const sv = ((s0 % L) + L) % L;
        let lo = 0, hi = N;
        while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arc[m] <= sv) lo = m; else hi = m; }
        return ((lo + (sv - arc[lo]) / Math.max(1e-9, arc[hi] - arc[lo])) / N) * 2 * Math.PI;
      };
      const spread = spreadRing(ring.map((h) => (sOf(mid.get(h)!) / L) * 2 * Math.PI), (2 * Math.PI * 1.75 * pitch) / L);
      const placed = ring.map((h, j) => { const t = tOf((spread[j] / (2 * Math.PI)) * L); const q: Flat = [Math.cos(t) * ra, Math.sin(t) * rb, 0.5 * pitch]; flat.set(h, q); return q; });
      for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) gap = Math.min(gap, Math.hypot(placed[i][0] - placed[j][0], placed[i][1] - placed[j][1]));
    }
    return { flat, gap, ra, rb };
  };
  // As small as holds the types a step and a half apart.
  const perim = (a: number, b: number) => Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  let rb = 0;
  if (ring.length) { rb = 1.5 * pitch; while (perim(rb * k, rb) < ring.length * 1.85 * pitch) rb += 0.05 * pitch; }
  let lay = layout(rb);
  for (let tries = 0; ring.length > 1 && lay.gap < 1.55 * pitch && tries < 60; tries++) lay = layout((rb += 0.1 * pitch));
  // The wheel lies flat on the equipment's floor. An island is looked at
  // from one side, never from straight above, so anything standing above
  // the floor shows further back than it is: a type at the back of the
  // wheel sat, to the eye, on the pieces behind it and was drawn smaller
  // than its own pieces to fit (owner, Dec 15, a unit with two heaters
  // whose type's symbol was the smallest of the three: "duplication ...
  // things reads strange"). Flat, every type shows where the wheel has it,
  // clear of the pieces, from every side and at every tilt. (The ball is
  // looked at face on, and toward the pick is toward its middle: there the
  // types and the pick keep their step in.)
  const rise = shape === "ball" ? 1 : 0;
  const out = new Map<string, V3>();
  for (const [id, q] of lay.flat) out.set(id, at(q[0], q[1], rise * q[2]));
  // Anything between the pick and its types: half way out, toward them.
  for (const id of branch) {
    if (out.has(id)) continue;
    const under = (kids.get(id) ?? []).map((c) => lay.flat.get(c)).filter((p): p is Flat => !!p);
    if (!under.length) continue;
    const a = Math.atan2(under.reduce((t, p) => t + p[1] / Math.max(1e-6, lay.rb || 1), 0), under.reduce((t, p) => t + p[0] / Math.max(1e-6, lay.ra || 1), 0));
    out.set(id, at(Math.cos(a) * lay.ra * 0.5, Math.sin(a) * lay.rb * 0.5, rise * 0.75 * pitch));
  }
  // The pick in the middle (on the ball, a step in from its types).
  out.set(pickId, at(0, 0, rise * pitch));
  return out;
}

/** A unit's process flow, between drawn points: each line with its
 *  stream, the drawing's color, and whether a person checked it; where
 *  each piece is on the drawing; which pieces mix what comes in (a tower,
 *  a drum); and whether the view is taller than wide (a phone: the flow
 *  then runs down it). */
export interface IslandFlows {
  edges: ReadonlyArray<{ a: string; b: string; stream?: string | null; color?: string; checked?: boolean; undirected?: boolean; shut?: boolean }>;
  /** The unit's pieces with no line (lib/pfdMaps FlowAlone), each inside
   *  the picture: by what it stands by (`by`: a spare by its pump, one not
   *  on the drawing by the nearest tag of its kind), else where the drawing
   *  has it (`hint`). Never in a row of their own. */
  alone?: ReadonlyArray<{ id: string; by?: string | null }>;
  /** What the flow comes from or goes to outside the unit's equipment
   *  (storage, other units, equipment not in the registry): each a point of
   *  its own at the end of its line, so the flow is whole. */
  ends?: ReadonlyArray<IslandEnd>;
  hint?: FlowHint;
  mixes?: (id: string) => boolean;
  portrait?: boolean;
  /** The layout, worked out ahead (off the page's thread): null while it
   *  isn't ready (the island stays as it is till then). Without this there
   *  is no flow island: the layout code is big, so only a screen that shows
   *  a flow loads it. */
  layout?: (input: TraceInput) => TraceLayout | null;
}

/** Something a unit's flow comes from or goes to outside its own equipment
 *  (lib/pfdMaps FlowEnd), as the island draws it: a point of its own, under
 *  the unit, named as the drawing names it ("PRODUCT TO STORAGE", "V-201 ·
 *  Water"). A place (storage, another unit) wears a unit's color; another
 *  unit's equipment, or equipment not in the registry, its own type's. */
export interface IslandEnd {
  id: string;
  label: string;
  /** What it is, in a word or two ("Storage", "Not in the registry"). */
  kindLabel: string;
  role: "area" | "asset";
  icon: MapIcon;
  /** Outside the unit (storage, another unit or its equipment): where the
   *  flow comes in from, the trace starts at it. */
  outside?: boolean;
  /** The page its card opens (a unit with no point on the map yet). */
  href?: string | null;
}

/** One line of the flow on the island: its corners on the map (its ends
 *  are its two pieces, wherever they are). */
export interface IslandLine {
  key: string;
  a: string;
  b: string;
  via: V3[];
  kind: "on" | "back";
  stream: string;
  color: string | null;
  checked: boolean;
  undirected: boolean;
  /** Carried across: the stretch from way[gap] to way[gap + 1] of its way
   *  (a, ...via, b) is not drawn (see TraceLine.gap). */
  gap?: number;
  /** Through a closed valve or out of service: drawn dotted, never run. */
  shut?: boolean;
}

/** A unit's island laid out the way a trace runs its flow
 *  (lib/flowLayout.ts): its lines, the layout (for when the trace reaches
 *  each piece), and the island's directions: `axis` the way the flow runs,
 *  `down` across it, `up` toward the pick. */
export interface FlowIsland {
  layout: TraceLayout;
  lines: IslandLine[];
  axis: V3;
  down: V3;
  up: V3;
  /** One unit of the layout, in map units. */
  step: number;
}

/** One unit of the layout (a pump to its spare), in steps: room for a name
 *  under each piece and a line between. The same across and down, so a
 *  straight line stays as straight and as clear of the pieces as laid out.
 *  Down a phone, a little closer. */
const FLOW_UNIT = 2.1, FLOW_UNIT_TALL = 1.7;

/** What a unit's flow layout is worked out from: its lines between the
 *  island's own equipment (where each piece is drawn), the drawing's order,
 *  the pieces that mix, and every other piece of the island with what it
 *  stands by. Null when fewer than two open lines join them. */
export function flowInput(g: Shaped, pickId: string, flows: IslandFlows): TraceInput | null {
  const pi = g.info.get(pickId);
  if (!pi || !g.pos[pickId] || pi.role !== "area") return null;
  const { assets } = branchOf(g, pickId);
  if (assets.length < 2) return null;
  const mine = new Set([...assets, ...(flows.ends ?? []).map((e) => e.id)]);
  const at0 = (id: string) => g.place?.get(id) ?? id;
  const edges = flows.edges.map((e) => ({ a: at0(e.a), b: at0(e.b), stream: e.stream ?? null, ...(e.shut ? { shut: true } : {}) })).filter((e) => e.a !== e.b && mine.has(e.a) && mine.has(e.b));
  if (edges.filter((e) => !e.shut).length < 2) return null;
  // And every other piece of the island, each inside the picture by what
  // it stands by (owner, Dec 10: "you can not pull things out and stick
  // them on the bottom").
  const ids = [...new Set([...edges.flatMap((e) => [e.a, e.b]), ...(flows.alone ?? []).map((a) => at0(a.id)).filter((id) => mine.has(id)), ...assets])];
  const has = new Set(ids);
  const by: Array<[string, string]> = [];
  for (const a of flows.alone ?? []) {
    const x = at0(a.id), y = a.by ? at0(a.by) : null;
    if (y && x !== y && has.has(x) && has.has(y)) by.push([x, y]);
  }
  const hint: TraceInput["hint"] = [];
  for (const id of ids) { const h = flows.hint?.(id); if (h) hint.push([id, [h[0], h[1], h[2]]]); }
  // A pump and its spare share the tag's letters; an end never pairs.
  const name = new Map((g.nodes ?? []).map((n) => [n.id, n.label]));
  const ends = new Map((flows.ends ?? []).map((e) => [e.id, e]));
  const kinds: Array<[string, string]> = [];
  for (const id of ids) { const k = ends.has(id) ? "" : /^[A-Za-z]+/.exec(name.get(id) ?? "")?.[0]?.toUpperCase() ?? ""; if (k) kinds.push([id, k]); }
  const inlets = ids.filter((id) => ends.get(id)?.outside);
  return { ids, edges, hint, mixes: ids.filter((id) => flows.mixes?.(id)), kinds, inlets, ...(by.length ? { by } : {}) };
}

/** An operating area's island laid out by its process flow: the trace's
 *  steps left to right (down a phone), every piece of it inside that one
 *  picture, and the area and its types in a row before it. Null when fewer
 *  than two lines join its equipment (the wheel then). */
export function flowPlan(g: Shaped, pickId: string, shape: MapShapeName, flows: IslandFlows, pitch = GATHER_PITCH): { plan: Map<string, V3>; flow: FlowIsland } | null {
  const A = g.pos[pickId];
  const input = flowInput(g, pickId, flows);
  if (!A || !input) return null;
  const L = flows.layout?.(input) ?? null;
  if (!L) return null;
  const { branch, assets, byHolder, holders, byName } = branchOf(g, pickId);
  const mine = new Set([...assets, ...(flows.ends ?? []).map((e) => e.id)]);
  const at0 = (id: string) => g.place?.get(id) ?? id;
  const edges = flows.edges.map((e) => ({ ...e, a: at0(e.a), b: at0(e.b) })).filter((e) => e.a !== e.b && mine.has(e.a) && mine.has(e.b));
  const P = !!flows.portrait;
  // Down a phone the flow's columns are its rows.
  const COL = (P ? FLOW_UNIT_TALL : FLOW_UNIT) * pitch, ROW = COL;
  const W = Math.max(0, L.cols - 1) * COL, Hh = (L.bottom - L.top) * ROW;
  /** A spot of the layout, flat: x across the view, z down it. */
  const spot = (col: number, row: number): [number, number] => (P ? [(row - L.top) * ROW - Hh / 2, col * COL] : [col * COL - W / 2, (row - L.top) * ROW]);
  const flat = new Map<string, [number, number, number]>();
  for (const [id, p] of L.at) { const [x, z] = spot(p.col, p.row); flat.set(id, [x, z, 0]); }
  const span = P ? Hh : W;
  // The area and its types (and anything between) in a row before the
  // flow, the area in the middle, clear of the flow's first row (a piece
  // standing by the flow's top edge never reads as one of its types).
  const over = [...holders.filter((h) => h !== pickId), ...branch.filter((id) => !mine.has(id) && !byHolder.has(id))]
    .filter((id, i, l) => g.pos[id] && l.indexOf(id) === i).sort(byName);
  const topZ = -2.6 * COL, gap = Math.min(2.6 * pitch, (span + 2 * pitch) / Math.max(1, over.length + 1));
  const half = Math.ceil(over.length / 2);
  over.forEach((id, i) => {
    const side = i < half ? -(half - i) : i - half + 1;
    flat.set(id, [side * gap, topZ, 0.5 * pitch]);
  });
  flat.set(pickId, [0, topZ - 0.3 * pitch, pitch]);
  // Centred on the pick's spot, top to bottom.
  let lo = Infinity, hi = -Infinity;
  for (const q of flat.values()) { lo = Math.min(lo, q[1]); hi = Math.max(hi, q[1]); }
  const mid = (lo + hi) / 2;
  const { u, v, up, at } = frameOf(g, A, assets, shape, true);
  const plan = new Map<string, V3>();
  for (const [id, q] of flat) plan.set(id, at(q[0], q[1] - mid, q[2]));
  const byKey = new Map<string, (typeof edges)[number]>();
  for (const e of edges) if (!byKey.has(`${e.a}>${e.b}`)) byKey.set(`${e.a}>${e.b}`, e);
  const lines: IslandLine[] = [];
  for (const [key, l] of L.lines) {
    const e = byKey.get(key);
    lines.push({
      key, a: l.a, b: l.b, kind: l.kind, stream: l.stream,
      via: l.via.map((p) => { const [x, z] = spot(p.col, p.row); return at(x, z - mid, 0); }),
      color: e?.color && /^#[0-9a-f]{6}$/i.test(e.color) ? e.color : null, checked: !!e?.checked, undirected: !!e?.undirected,
      ...(l.gap === undefined ? {} : { gap: l.gap }),
      ...(l.shut ? { shut: true } : {}),
    });
  }
  return { plan, flow: { layout: L, lines, axis: P ? v : u, down: P ? u : v, up, step: COL } };
}

/** The map with the pick's island in place: what it gathers moves there,
 *  documents hanging off them move with them. The same map when there's nothing to gather. With a
 *  unit's flow shown, its island is laid out the way the flow runs. */
export function gather<G extends Shaped>(g: G, pickId: string | null | undefined, shape: MapShapeName, aspect = 1, pitch = GATHER_PITCH, flows?: IslandFlows): G & { island?: Set<string>; flowIsland?: FlowIsland } {
  if (!pickId) return g;
  const fp = flows?.edges.length ? flowPlan(g, pickId, shape, flows, pitch) : null;
  const plan = fp?.plan ?? gatherPlan(g, pickId, shape, pitch, aspect);
  if (!plan) return g;
  const pos: Record<string, V3> = { ...g.pos };
  const moved = new Map<string, V3>();
  for (const [id, p] of plan) {
    const o = g.pos[id];
    if (!o) continue;
    moved.set(id, [p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
    pos[id] = p;
  }
  // The flow's outside ends: points of their own, on the island under the
  // unit, on its equipment's floor (no line from the unit: the flow's own
  // line is theirs).
  const endInfo = new Map<string, GlobeInfo>();
  const endNodes: Array<{ id: string; type: "unit" | "asset"; label: string; sub: string; href: string; degree: number }> = [];
  if (fp && flows?.ends?.length) {
    const lvl = fp.flow.layout.at.size ? Math.max(0, ...[...fp.flow.layout.at.keys()].map((id) => g.info.get(id)?.level ?? 0)) : 0;
    for (const e of flows.ends) {
      const p = plan.get(e.id);
      if (!p || g.pos[e.id]) continue;
      pos[e.id] = p;
      endInfo.set(e.id, {
        kind: e.role === "area" ? "area" : "asset", kindLabel: e.kindLabel, docs: 0, equipment: 0, openable: false, open: false,
        parentId: pickId, role: e.role, family: ROLE[e.role].family, shape: ROLE[e.role].shape, level: lvl, icon: e.icon,
      });
      endNodes.push({ id: e.id, type: e.role === "area" ? "unit" : "asset", label: e.label, sub: e.kindLabel, href: e.href ?? "#", degree: 1 });
    }
  }
  // Documents go with what they hang off.
  for (const [id, i] of g.info) {
    if (!isDoc(i) || !g.pos[id]) continue;
    let up: string | null | undefined = i.parentId, guard = 0;
    while (up && guard++ < 32 && isDoc(g.info.get(up))) up = g.info.get(up)?.parentId;
    const d = up ? moved.get(up) : undefined;
    if (d) pos[id] = [g.pos[id][0] + d[0], g.pos[id][1] + d[1], g.pos[id][2] + d[2]];
  }
  // The same facts object when no flow ends join it: what reads it further
  // down is not worked out again for a move that changed no facts.
  const info = endInfo.size ? new Map([...g.info, ...endInfo]) : g.info;
  const out = { ...g, pos, info, island: new Set(plan.keys()), ...(fp ? { flowIsland: fp.flow } : {}) };
  if (endNodes.length) {
    const nodes = (g as { nodes?: unknown[] }).nodes;
    if (Array.isArray(nodes)) (out as { nodes?: unknown[] }).nodes = [...nodes, ...endNodes];
    const place = new Map(g.place ?? []);
    for (const e of endNodes) place.set(e.id, e.id);
    out.place = place;
  }
  return out;
}

function norm(a: V3): V3 { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }
function cross(a: V3, b: V3): V3 { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
