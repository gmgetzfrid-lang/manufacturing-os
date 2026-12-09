// lib/flowScene.ts: a unit's process flow as a 3D scene, laid out like a
// plant you can read. Pure (no three.js): where each piece of equipment
// stands and the path each pipe takes, in meters-ish world units.
//
// The owner, Dec 9, after flow lines drawn across the site map: "this is
// unreadable", then "I want a 3d representation and you can take up as
// much room as you need what ever shape is fine as long as you can
// visualize and interperet it".
//
// So the flow gets its own scene and all the room it needs:
// - each step of the flow is a column, left to right (lib/flowLayout), each
//   branch its own row, front to back, with room between for the pipes;
// - a pipe leaves a piece from its right side and enters the next from its
//   left, at one height, and bends only in the gaps between columns, in a
//   smooth S the way a flow diagram draws it (square racks read as a maze);
// - a bend bows up a little, more the farther it moves, so two that cross
//   pass one over the other;
// - a line that runs back (a recycle, a reflux) arches over the top.

import { flowLayout, type FlowHint } from "@/lib/flowLayout";

export type V3 = [number, number, number];
export type PieceKind = "pump" | "compressor" | "exchanger" | "heater" | "column" | "tank" | "vessel" | "reactor" | "filter" | "mixer" | "valve" | "equipment";

/** The shapes are drawn this much bigger than their natural size, so a
 *  piece reads at a glance next to the room its pipes need. */
export const PIECE_SCALE = 1.45;
const BASE: Record<PieceKind, { hx: number; hz: number; h: number }> = {
  pump: { hx: 0.85, hz: 0.42, h: 1.15 },
  compressor: { hx: 1.1, hz: 0.7, h: 1.4 },
  exchanger: { hx: 1.6, hz: 0.56, h: 1.35 },
  heater: { hx: 1.05, hz: 0.85, h: 5.0 },
  column: { hx: 0.65, hz: 0.65, h: 6.0 },
  tank: { hx: 1.4, hz: 1.4, h: 2.4 },
  vessel: { hx: 1.36, hz: 0.72, h: 1.75 },
  reactor: { hx: 0.85, hz: 0.85, h: 4.0 },
  filter: { hx: 0.4, hz: 0.4, h: 1.4 },
  mixer: { hx: 0.6, hz: 0.6, h: 1.6 },
  valve: { hx: 0.35, hz: 0.3, h: 0.7 },
  equipment: { hx: 0.6, hz: 0.6, h: 1.2 },
};
/** Half its length along the flow (x), half its depth (z) and its height:
 *  the size of the shape the view draws for it. */
export const PIECE_SIZE = Object.fromEntries(Object.entries(BASE).map(([k, v]) => [k, { hx: v.hx * PIECE_SCALE, hz: v.hz * PIECE_SCALE, h: v.h * PIECE_SCALE }])) as Record<PieceKind, { hx: number; hz: number; h: number }>;

/** Column and row pitch, the pipes' running height, the room between
 *  pipes where they meet a piece, and how far a bend bows up. */
export const SCENE = { COL: 7.2, ROW: 4.6, RUN: 1.15, NOZZLE: 0.4, BOW: 0.12, BOW_MAX: 1.1 } as const;

export interface ScenePiece { id: string; x: number; z: number; kind: PieceKind }
/** A cubic Bezier piece of a pipe: start, two handles, end. */
export type Seg = [V3, V3, V3, V3];
export interface ScenePipe {
  key: string; a: string; b: string;
  /** The pipe, a to b, as cubic pieces end to end. A straight piece has
   *  its handles on the line. */
  segs: Seg[];
  /** Arches over the top: runs back against the flow. */
  back: boolean;
}
export interface FlowScene {
  pieces: Map<string, ScenePiece>;
  pipes: ScenePipe[];
  /** The ground the flow stands on: x0, z0, x1, z1. */
  box: [number, number, number, number];
  /** Tallest thing (for framing). */
  top: number;
}

export interface SceneFlow { key: string; a: string; b: string }

/** Lay the flow out. `kind` says what each piece is (its shape and size);
 *  `hint` is where it sits on the drawing (for the order of the first
 *  pieces). Flows whose ends are the same piece are left out. */
export function flowScene(flows: ReadonlyArray<SceneFlow>, kind: (id: string) => PieceKind, hint?: FlowHint): FlowScene {
  const edges = flows.filter((f) => f.a !== f.b);
  const ids = [...new Set(edges.flatMap((e) => [e.a, e.b]))];
  const L = flowLayout(ids, edges, hint);
  const X = (col: number) => col * SCENE.COL, Z = (row: number) => row * SCENE.ROW;
  const pieces = new Map<string, ScenePiece>();
  for (const [id, p] of L.at) pieces.set(id, { id, x: X(p.col), z: Z(p.row), kind: kind(id) });
  const size = (id: string) => PIECE_SIZE[pieces.get(id)?.kind ?? "equipment"];

  // One route per drawn pair and way; the drawing can list a pair twice.
  const seen = new Set<string>();
  type Plan = { f: SceneFlow; way: Array<{ col: number; row: number; real: boolean }>; back: boolean };
  const plans: Plan[] = [];
  for (const f of edges) {
    const k = `${f.a}>${f.b}`;
    if (seen.has(k) || !pieces.has(f.a) || !pieces.has(f.b)) continue;
    seen.add(k);
    const r = L.routes.get(k);
    const A = L.at.get(f.a)!, B = L.at.get(f.b)!;
    const back = !r || r.back || B.col <= A.col;
    const via = back ? [] : r!.via;
    plans.push({ f, back, way: [{ ...A, real: true }, ...via.map((v) => ({ ...v, real: false })), { ...B, real: true }] });
  }

  // Where each pipe meets its piece: outlets on the right side, inlets on
  // the left, spread across the piece's depth in the order of where they
  // go (so they leave without crossing).
  const outs = new Map<string, Plan[]>(), ins = new Map<string, Plan[]>();
  for (const p of plans) {
    if (p.back) continue;
    (outs.get(p.f.a) ?? outs.set(p.f.a, []).get(p.f.a)!).push(p);
    (ins.get(p.f.b) ?? ins.set(p.f.b, []).get(p.f.b)!).push(p);
  }
  const nozzle = new Map<string, number>();
  const spread = (list: Plan[], id: string, side: "out" | "in") => {
    const toward = (p: Plan) => (side === "out" ? p.way[1].row : p.way[p.way.length - 2].row);
    list.sort((x, y) => toward(x) - toward(y) || x.f.key.localeCompare(y.f.key));
    const step = Math.min(SCENE.NOZZLE, (2 * size(id).hz * 0.9) / Math.max(1, list.length - 1));
    list.forEach((p, i) => nozzle.set(`${side}:${p.f.key}`, (i - (list.length - 1) / 2) * step));
  };
  for (const [id, l] of outs) spread(l, id, "out");
  for (const [id, l] of ins) spread(l, id, "in");

  const zAt = (p: Plan, i: number) => {
    const w = p.way[i];
    const off = i === 0 ? nozzle.get(`out:${p.f.key}`) ?? 0 : i === p.way.length - 1 ? nozzle.get(`in:${p.f.key}`) ?? 0 : 0;
    return Z(w.row) + off;
  };
  // How far each column reaches either side of its middle: a pipe runs
  // straight past a column and bends only in the clear gap after it.
  const halfAt = new Map<number, number>();
  for (const [id, p] of L.at) halfAt.set(p.col, Math.max(halfAt.get(p.col) ?? 0, size(id).hx));
  const half = (c: number) => halfAt.get(c) ?? 0.6;
  // How steeply a line may cross column c at depth z and stay clear of
  // the pieces standing in it.
  const standing = new Map<number, Array<[number, number]>>();
  for (const [id, p] of L.at) (standing.get(p.col) ?? standing.set(p.col, []).get(p.col)!).push([Z(p.row), size(id).hz]);
  const clearSlope = (c: number, z: number) => {
    let room = Infinity;
    for (const [pz, hz] of standing.get(c) ?? []) room = Math.min(room, Math.abs(pz - z) - hz - 0.35);
    return room === Infinity ? 1.5 : Math.max(0, Math.min(1.5, room / half(c)));
  };
  const line = (a: V3, b: V3): Seg => [a, [a[0] + (b[0] - a[0]) / 3, a[1] + (b[1] - a[1]) / 3, a[2] + (b[2] - a[2]) / 3], [a[0] + (2 * (b[0] - a[0])) / 3, a[1] + (2 * (b[1] - a[1])) / 3, a[2] + (2 * (b[2] - a[2])) / 3], b];
  const R = SCENE.RUN;

  const pipes: ScenePipe[] = plans.map((p) => {
    const A = pieces.get(p.f.a)!, B = pieces.get(p.f.b)!;
    if (p.back) {
      // Up out of the top of one, over everything between, and down into
      // the top of the other.
      const ta = size(p.f.a).h, tb = size(p.f.b).h;
      const lo = Math.min(A.x, B.x), hi = Math.max(A.x, B.x);
      let over = Math.max(ta, tb);
      for (const q of pieces.values()) if (q.x >= lo - 0.01 && q.x <= hi + 0.01) over = Math.max(over, PIECE_SIZE[q.kind].h);
      const lift = over + 1.6 + Math.min(2.5, ((hi - lo) / SCENE.COL) * 0.35);
      return { key: p.f.key, a: p.f.a, b: p.f.b, back: true, segs: [[[A.x, ta, A.z], [A.x, lift + 1.2, A.z], [B.x, lift + 1.2, B.z], [B.x, tb, B.z]]] };
    }
    // Through its points (out of A, its place in each column it passes,
    // into B) in one smooth line, level where it leaves and arrives; past
    // a column it keeps clear of the pieces either side.
    const last = p.way.length - 1;
    const P: V3[] = p.way.map((w, i) => [i === 0 ? A.x + size(p.f.a).hx : i === last ? B.x - size(p.f.b).hx : X(w.col), R, zAt(p, i)]);
    const slope = P.map((q, i) => {
      if (i === 0 || i === last) return 0;
      const m = (P[i + 1][2] - P[i - 1][2]) / (P[i + 1][0] - P[i - 1][0]);
      const lim = clearSlope(p.way[i].col, q[2]);
      return Math.max(-lim, Math.min(lim, m));
    });
    // It bows up by how far it moves front to back, highest mid-way, so
    // two that cross pass one over the other.
    const span = P[last][0] - P[0][0] || 1;
    const B0 = Math.min(SCENE.BOW_MAX, Math.abs(P[last][2] - P[0][2]) * SCENE.BOW + (Math.abs(P[last][2] - P[0][2]) > 1e-6 ? 0.15 : 0));
    const yAt = (x: number) => { const u = (x - P[0][0]) / span; return R + B0 * 4 * u * (1 - u); };
    const dyAt = (x: number) => { const u = (x - P[0][0]) / span; return (B0 * 4 * (1 - 2 * u)) / span; };
    const out: Seg[] = [];
    for (let i = 0; i < last; i++) {
      const a = P[i], b = P[i + 1], dx = (b[0] - a[0]) / 3;
      const ya = yAt(a[0]), yb = yAt(b[0]);
      if (Math.abs(a[2] - b[2]) < 1e-6 && slope[i] === 0 && slope[i + 1] === 0 && B0 === 0) { out.push(line([a[0], ya, a[2]], [b[0], yb, b[2]])); continue; }
      out.push([[a[0], ya, a[2]], [a[0] + dx, ya + dyAt(a[0]) * dx, a[2] + slope[i] * dx], [b[0] - dx, yb - dyAt(b[0]) * dx, b[2] - slope[i + 1] * dx], [b[0], yb, b[2]]]);
    }
    return { key: p.f.key, a: p.f.a, b: p.f.b, back: false, segs: out };
  });

  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, top = 0;
  for (const p of pieces.values()) {
    const s = PIECE_SIZE[p.kind];
    x0 = Math.min(x0, p.x - s.hx); x1 = Math.max(x1, p.x + s.hx); z0 = Math.min(z0, p.z - s.hz); z1 = Math.max(z1, p.z + s.hz); top = Math.max(top, s.h);
  }
  for (const p of pipes) for (const g of p.segs) for (const q of g) top = Math.max(top, q[1]);
  if (!pieces.size) { x0 = z0 = x1 = z1 = 0; }
  return { pieces, pipes, box: [x0, z0, x1, z1], top };
}

/** A piece's kind from its map symbol (components/graph/mapSymbols). */
export function kindOfIcon(icon: string | null | undefined): PieceKind {
  return icon && icon in PIECE_SIZE ? (icon as PieceKind) : "equipment";
}
