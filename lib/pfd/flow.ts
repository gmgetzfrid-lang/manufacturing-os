// lib/pfd/flow.ts - joins a drawing's pipes into flows between things.
//
// Pipes on a CAD flow diagram are straight runs that meet at corners and
// tees, stop at a piece of equipment, break for a valve, and break where
// they cross another line (the line drawn on top keeps going, the one
// underneath has a short gap). Arrowheads give the direction. This builds
// that network and walks it from each piece of equipment to the next one,
// through valves, recording which valves the way goes through. A way that
// only gets through a normally closed valve is kept apart: a bypass.

import type { Body, Parts, Seg } from "./parts";
import type { Box, Pt } from "./vectors";

const d2 = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const sub = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const len = (a: Pt) => Math.hypot(a[0], a[1]);
const unit = (a: Pt): Pt => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
const boxPts = (ps: Pt[], pad = 0): Box => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of ps) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0 - pad, y0 - pad, x1 + pad, y1 + pad];
};
const overlaps = (a: Box, b: Box) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** Distance from point p to segment ab. */
export function distSeg(p: Pt, a: Pt, b: Pt): number {
  const ab = sub(b, a), L2 = dot(ab, ab);
  if (L2 === 0) return d2(p, a);
  const t = Math.max(0, Math.min(1, dot(sub(p, a), ab) / L2));
  return d2(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]);
}
function segsCross(a: Pt, b: Pt, c: Pt, d: Pt) {
  const cr = (o: Pt, p: Pt, q: Pt) => (p[0] - o[0]) * (q[1] - o[1]) - (p[1] - o[1]) * (q[0] - o[0]);
  return cr(c, d, a) * cr(c, d, b) < 0 && cr(a, b, c) * cr(a, b, d) < 0;
}

/** A coarse grid for finding things near a point. */
class Grid<T> {
  private m = new Map<string, T[]>();
  constructor(private cell: number) {}
  private k(i: number, j: number) { return `${i},${j}`; }
  add(box: Box, v: T) {
    const c = this.cell;
    for (let i = Math.floor(box[0] / c); i <= Math.floor(box[2] / c); i++)
      for (let j = Math.floor(box[1] / c); j <= Math.floor(box[3] / c); j++) {
        const key = this.k(i, j), l = this.m.get(key);
        if (l) l.push(v); else this.m.set(key, [v]);
      }
  }
  near(box: Box): Set<T> {
    const c = this.cell, out = new Set<T>();
    for (let i = Math.floor(box[0] / c); i <= Math.floor(box[2] / c); i++)
      for (let j = Math.floor(box[1] / c); j <= Math.floor(box[3] / c); j++) for (const v of this.m.get(this.k(i, j)) ?? []) out.add(v);
    return out;
  }
}

/** One piece of the network between two nodes. */
export interface Edge {
  u: number; v: number;
  /** +1 flows u to v, -1 v to u, 0 not shown. */
  dir: number;
  kind: "pipe" | "valve" | "crossing" | "gap" | "through";
  /** The valve (body index) a valve edge goes through. */
  body?: number;
  /** The direction was worked out by a rule of thumb (flow keeps going
   *  straight through a tee), not shown or forced. */
  guess?: boolean;
  color: string; oos: boolean;
  /** The CAD layer the pipe was drawn on (it names the stream). */
  layer?: string | null;
}
export interface Net {
  pts: Pt[];
  edges: Edge[];
  /** Node -> edges at it. */
  at: number[][];
  /** Node -> the body it touches (equipment, or a mark such as a sheet
   *  connector), when it is a pipe's end at one. */
  port: Map<number, number>;
  /** Pipe ends that touch nothing. */
  loose: number[];
}

const TOL = 1.2;

/** Arrowheads give their pipe its direction; one sitting at a pipe's end
 *  stretches the pipe to the arrow's tip. */
function directed(parts: Parts): Array<Seg & { dir: number }> {
  const segs = parts.segs.map((s) => ({ ...s, a: [...s.a] as Pt, b: [...s.b] as Pt, dir: 0, votes: 0 }));
  const grid = new Grid<number>(24);
  segs.forEach((s, i) => grid.add(boxPts([s.a, s.b], 2), i));
  const extra: Array<Seg & { dir: number }> = [];
  for (const ar of parts.arrows) {
    const ax = unit(sub(ar.tip, ar.base));
    let best = -1, bestOv = -Infinity;
    for (const i of grid.near(boxPts([ar.tip, ar.base], 2))) {
      const s = segs[i], L = d2(s.a, s.b), u = unit(sub(s.b, s.a));
      if (Math.abs(dot(u, ax)) < 0.985) continue;
      const off = (p: Pt) => Math.abs((p[0] - s.a[0]) * u[1] - (p[1] - s.a[1]) * u[0]);
      if (off(ar.tip) > TOL || off(ar.base) > TOL) continue;
      const t1 = dot(sub(ar.base, s.a), u), t2 = dot(sub(ar.tip, s.a), u);
      const ov = Math.min(L, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
      if (ov > -TOL && ov > bestOv) { bestOv = ov; best = i; }
    }
    if (best < 0) { extra.push({ a: ar.base, b: ar.tip, color: ar.color, thick: 1, oos: false, dir: 1 }); continue; }
    const s = segs[best], u = unit(sub(s.b, s.a)), L = d2(s.a, s.b);
    s.votes += dot(ax, u) > 0 ? 1 : -1;
    // Stretch the pipe to cover the arrow.
    const t = [dot(sub(ar.base, s.a), u), dot(sub(ar.tip, s.a), u)];
    const lo = Math.min(...t), hi = Math.max(...t);
    if (lo < 0) s.a = [s.a[0] + u[0] * lo, s.a[1] + u[1] * lo];
    if (hi > L) s.b = [s.a[0] + u[0] * (hi - Math.min(lo, 0)), s.a[1] + u[1] * (hi - Math.min(lo, 0))];
  }
  for (const s of segs) s.dir = Math.sign(s.votes);
  return [...segs, ...extra];
}

export function buildNet(parts: Parts): Net {
  const segs = directed(parts);
  // Split runs where another pipe's end meets them (a tee).
  const grid = new Grid<number>(24);
  segs.forEach((s, i) => grid.add(boxPts([s.a, s.b], 2), i));
  const cuts: number[][] = segs.map(() => []);
  for (let i = 0; i < segs.length; i++) for (const p of [segs[i].a, segs[i].b]) {
    for (const j of grid.near(boxPts([p], 2))) {
      if (j === i) continue;
      const s = segs[j], L = d2(s.a, s.b), u = unit(sub(s.b, s.a));
      const t = dot(sub(p, s.a), u);
      if (t <= TOL || t >= L - TOL) continue;
      const off = Math.abs((p[0] - s.a[0]) * u[1] - (p[1] - s.a[1]) * u[0]);
      if (off <= TOL + s.thick / 2) cuts[j].push(t);
    }
  }
  // Nodes: points closer than TOL are one.
  const pts: Pt[] = [];
  const ng = new Grid<number>(4);
  const node = (p: Pt) => {
    for (const k of ng.near(boxPts([p], TOL))) if (d2(pts[k], p) <= TOL) return k;
    pts.push(p); ng.add(boxPts([p]), pts.length - 1); return pts.length - 1;
  };
  const edges: Edge[] = [];
  const segOf: number[] = [];
  segs.forEach((s, i) => {
    const u = unit(sub(s.b, s.a));
    const ts = [0, ...cuts[i].sort((x, y) => x - y), d2(s.a, s.b)];
    let prev = node(s.a);
    for (let k = 1; k < ts.length; k++) {
      const q: Pt = k === ts.length - 1 ? s.b : [s.a[0] + u[0] * ts[k], s.a[1] + u[1] * ts[k]];
      const n = node(q);
      if (n !== prev) { edges.push({ u: prev, v: n, dir: s.dir, kind: "pipe", color: s.color, oos: s.oos, layer: s.layer }); segOf.push(i); }
      prev = n;
    }
  });
  const at: number[][] = pts.map(() => []);
  const link = (e: Edge) => { edges.push(e); at[e.u].push(edges.length - 1); at[e.v].push(edges.length - 1); };
  const all = edges.splice(0);
  for (const e of all) link(e);

  // Bridge the short breaks: valves, crossings, tiny gaps.
  const bodyGrid = new Grid<number>(24);
  parts.bodies.forEach((b, i) => bodyGrid.add(b.box, i));
  const pipeGrid = new Grid<number>(24);
  edges.forEach((e, i) => pipeGrid.add(boxPts([pts[e.u], pts[e.v]], 1), i));
  const ends = () => pts.map((_, i) => i).filter((i) => at[i].length === 1);
  const outward = (n: number): Pt => { const e = edges[at[n][0]]; const o = e.u === n ? e.v : e.u; return unit(sub(pts[n], pts[o])); };
  const endGrid = new Grid<number>(16);
  const E0 = ends();
  E0.forEach((n) => endGrid.add(boxPts([pts[n]]), n));
  const used = new Set<number>();
  const pairs: Array<{ a: number; b: number; gap: number; kind: Edge["kind"]; body?: number }> = [];
  for (const a of E0) {
    const oa = outward(a);
    for (const b of endGrid.near(boxPts([pts[a]], 16))) {
      if (b <= a) continue;
      const ob = outward(b), ab = sub(pts[b], pts[a]), gap = len(ab);
      if (gap > 16 || gap < 0.01) continue;
      if (dot(oa, ob) > -0.995 || dot(unit(ab), oa) < 0.995) continue;
      const gb = boxPts([pts[a], pts[b]], 0.8);
      let kind: Edge["kind"] | null = null, body: number | undefined;
      let blocked = false;
      for (const k of bodyGrid.near(gb)) {
        const B = parts.bodies[k];
        if (!overlaps(B.box, gb)) continue;
        if (B.kind === "valve") { kind = "valve"; body = k; }
        else if (B.kind === "equipment" || B.kind === "mark") blocked = true;
      }
      if (blocked && kind !== "valve") continue;
      if (!kind) {
        const crossed = [...pipeGrid.near(gb)].some((k) => { const e = edges[k]; return segsCross(pts[a], pts[b], pts[e.u], pts[e.v]); });
        if (crossed && gap <= 9) kind = "crossing";
        else if (gap <= 2.5) kind = "gap";
      }
      if (kind) pairs.push({ a, b, gap, kind, body });
    }
  }
  pairs.sort((x, y) => x.gap - y.gap);
  for (const p of pairs) {
    if (used.has(p.a) || used.has(p.b)) continue;
    used.add(p.a); used.add(p.b);
    const ea = edges[at[p.a][0]], eb = edges[at[p.b][0]];
    // Carry a known direction across the break.
    const da = ea.dir === 0 ? 0 : (ea.v === p.a) === (ea.dir > 0) ? 1 : -1; // +1: flows into a
    const db = eb.dir === 0 ? 0 : (eb.u === p.b) === (eb.dir > 0) ? 1 : -1; // +1: flows out of b
    link({ u: p.a, v: p.b, dir: Math.sign(da + db), kind: p.kind, body: p.body, color: ea.color, oos: ea.oos && eb.oos });
  }

  // Ends at a body: equipment ports and sheet connectors.
  const port = new Map<number, number>(), loose: number[] = [];
  for (const n of pts.map((_, i) => i).filter((i) => at[i].length === 1)) {
    const p = pts[n];
    let best = -1, bd = Infinity;
    for (const k of bodyGrid.near(boxPts([p], 3))) {
      const B = parts.bodies[k];
      if (B.kind === "instrument") continue;
      const inside = p[0] > B.box[0] && p[0] < B.box[2] && p[1] > B.box[1] && p[1] < B.box[3];
      let d = inside ? 0 : Infinity;
      if (!inside) for (const path of B.outline) for (let j = 1; j < path.length; j++) d = Math.min(d, distSeg(p, path[j - 1], path[j]));
      if (d <= 2.5 && d < bd) { bd = d; best = k; }
    }
    if (best >= 0) port.set(n, best); else loose.push(n);
  }
  return { pts, edges, at, port, loose };
}

/** A way from one thing to the next. */
export interface Way {
  from: number; to: number;
  /** "body" ends are bodies; "end" ends are loose pipe ends (nodes). */
  fromKind: "body" | "end"; toKind: "body" | "end";
  /** Every step had its direction shown (or carried from one shown). */
  sure: boolean;
  /** No direction anywhere on the way. */
  undirected: boolean;
  /** Only gets through a normally closed valve. */
  nc: boolean;
  /** Valves on the way (body indexes). */
  valves: number[];
  color: string; oos: boolean;
  /** The CAD layer most of the way's pipe is on. */
  layer: string | null;
  /** The way's pipe, for drawing and for the evidence crop. */
  edges: number[];
  box: Box;
}

/** Spread directions: along a run (one direction end to end), through a
 *  junction where all but one branch are known (what goes in comes out), a
 *  two-nozzle thing (a pump: one out means the other in), and last, by a
 *  rule of thumb, straight on through a tee. */
function settle(net: Net) {
  const { edges, at, pts } = net;
  // Direction relative to a node: +1 flows into n, -1 out of n, 0 unknown.
  const rel = (e: Edge, n: number) => (e.dir === 0 ? 0 : (e.v === n) === (e.dir > 0) ? 1 : -1);
  const setRel = (k: number, n: number, r: number, guess: boolean) => { const e = edges[k]; e.dir = (e.v === n) === (r > 0) ? 1 : -1; e.guess = guess; };
  const byBody = new Map<number, number[]>();
  for (const [n, b] of net.port) { const l = byBody.get(b); if (l) l.push(n); else byBody.set(b, [n]); }
  const sure = () => {
    let changed = false;
    for (let n = 0; n < at.length; n++) {
      const es = at[n];
      if (es.length < 2 || net.port.has(n)) continue;
      const unknown = es.filter((k) => edges[k].dir === 0);
      if (!unknown.length) continue;
      const known = es.filter((k) => edges[k].dir !== 0);
      if (!known.length) continue;
      const g = known.some((k) => edges[k].guess);
      const rs = known.map((k) => rel(edges[k], n));
      if (es.length === 2) { setRel(unknown[0], n, -rs[0], g); changed = true; continue; }
      if (unknown.length === 1) {
        if (rs.every((r) => r > 0)) { setRel(unknown[0], n, -1, g); changed = true; }
        else if (rs.every((r) => r < 0)) { setRel(unknown[0], n, 1, g); changed = true; }
      }
    }
    for (const ns of byBody.values()) {
      if (ns.length !== 2 || at[ns[0]].length !== 1 || at[ns[1]].length !== 1) continue;
      const [a, b] = ns.map((n) => at[n][0]);
      const ra = rel(edges[a], ns[0]), rb = rel(edges[b], ns[1]);
      if (ra !== 0 && rb === 0) { setRel(b, ns[1], -ra, !!edges[a].guess); changed = true; }
      else if (rb !== 0 && ra === 0) { setRel(a, ns[0], -rb, !!edges[b].guess); changed = true; }
    }
    return changed;
  };
  const straight = () => {
    let changed = false;
    for (let n = 0; n < at.length; n++) {
      const es = at[n];
      if (es.length < 3) continue;
      for (const k of es) {
        if (edges[k].dir !== 0) continue;
        const e = edges[k], o = e.u === n ? e.v : e.u, du = unit(sub(pts[o], pts[n]));
        for (const j of es) {
          const f = edges[j];
          if (j === k || f.dir === 0) continue;
          const fo = f.u === n ? f.v : f.u, dv = unit(sub(pts[fo], pts[n]));
          if (dot(du, dv) < -0.995) { setRel(k, n, -rel(f, n), true); changed = true; break; }
        }
      }
    }
    return changed;
  };
  for (let pass = 0; pass < 200; pass++) {
    if (sure()) continue;
    if (!straight()) break;
  }
}

/** Walk from each body's pipe ends to the next bodies or loose ends.
 *  `isNC(body)` says a valve is shown normally closed; `passThrough(body)`
 *  says a body is part of the line (an unnamed fitting), not a stop. */
export function ways(net: Net, parts: Parts, isNC: (body: number) => boolean, passThrough: (body: number) => boolean = () => false): Way[] {
  const { edges, at, pts, port } = net;
  // Bodies the line goes through join their ports.
  const extra: Edge[] = [];
  const byBody = new Map<number, number[]>();
  for (const [n, b] of port) { const l = byBody.get(b); if (l) l.push(n); else byBody.set(b, [n]); }
  for (const [b, ns] of byBody) if (passThrough(b)) for (let i = 1; i < ns.length; i++) {
    const e: Edge = { u: ns[0], v: ns[i], dir: 0, kind: "through", body: b, color: "#000000", oos: false };
    edges.push(e); at[ns[0]].push(edges.length - 1); at[ns[i]].push(edges.length - 1); extra.push(e);
  }
  const pipeDeg = (n: number) => at[n].filter((k) => edges[k].kind !== "through").length;
  const stopAt = (n: number) => { const b = port.get(n); return b != null && !passThrough(b) ? b : null; };
  settle(net);
  const looseSet = new Set(net.loose);
  const out: Way[] = [];
  const starts: Array<{ kind: "body" | "end"; id: number; nodes: number[] }> = [];
  for (const [b, ns] of byBody) if (!passThrough(b)) starts.push({ kind: "body", id: b, nodes: ns });
  for (const n of net.loose) starts.push({ kind: "end", id: n, nodes: [n] });

  for (const s of starts) {
    const found = new Map<string, Way>();
    for (const allowNC of [false, true]) {
      // BFS over nodes; prev edge to rebuild the way.
      const prev = new Map<number, number>();
      const q: number[] = [];
      for (const n of s.nodes) { prev.set(n, -1); q.push(n); }
      while (q.length) {
        const n = q.shift()!;
        const here = stopAt(n);
        const isStart = s.nodes.includes(n);
        if (!isStart && (here != null || looseSet.has(n))) {
          const key = here != null ? `b${here}` : `e${n}`;
          if (here === s.id && s.kind === "body") continue;
          if (found.has(key)) continue;
          const path: number[] = [];
          for (let m = n; prev.get(m)! >= 0;) { const k = prev.get(m)!; path.push(k); const e = edges[k]; m = e.u === m ? e.v : e.u; }
          path.reverse();
          const vs = path.map((k) => edges[k]).filter((e) => e.kind === "valve" && e.body != null).map((e) => e.body!);
          const es = path.map((k) => edges[k]);
          const nc = vs.some((v) => isNC(v));
          const pipe = es.filter((e) => e.kind === "pipe");
          found.set(key, {
            from: s.id, fromKind: s.kind, to: here ?? n, toKind: here != null ? "body" : "end",
            sure: es.every((e) => e.dir !== 0 && !e.guess), undirected: es.every((e) => e.dir === 0), nc, valves: vs,
            color: mode(pipe.map((e) => e.color)) ?? "#000000", oos: pipe.length > 0 && pipe.every((e) => e.oos),
            layer: mode(pipe.map((e) => e.layer ?? "").filter(Boolean)),
            edges: path, box: boxPts(path.flatMap((k) => [pts[edges[k].u], pts[edges[k].v]]), 2),
          });
          continue;
        }
        if (!isStart && here != null) continue;
        for (const k of at[n]) {
          const e = edges[k];
          const m = e.u === n ? e.v : e.u;
          if (prev.has(m)) continue;
          // Never against a shown direction, and never off a tee down a
          // branch whose direction is not shown: that is how a walk goes
          // upstream into another feed.
          if (e.dir !== 0 && ((e.u === n) !== (e.dir > 0))) continue;
          if (e.dir === 0 && !isStart && pipeDeg(n) >= 3) continue;
          // Nor on through a junction reached along a pipe whose direction
          // is not known: the walk may be going up another branch's feed.
          if (!isStart && pipeDeg(n) >= 3 && prev.get(n)! >= 0 && edges[prev.get(n)!].dir === 0) continue;
          if (!allowNC && e.kind === "valve" && e.body != null && isNC(e.body)) continue;
          prev.set(m, k); q.push(m);
        }
      }
    }
    out.push(...found.values());
  }
  // Remove the "through" edges again so the net stays as built.
  for (const e of extra) { const k = edges.indexOf(e); at[e.u] = at[e.u].filter((x) => x !== k); at[e.v] = at[e.v].filter((x) => x !== k); }
  // A way walked both ends with no direction shown: keep one.
  const seen = new Set<string>();
  return out.filter((w) => {
    if (!w.undirected) return true;
    const a = `${w.fromKind}${w.from}`, b = `${w.toKind}${w.to}`;
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (seen.has(key)) return false;
    seen.add(key); return true;
  });
}

function mode(xs: string[]): string | null {
  const m = new Map<string, number>();
  for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1);
  let best: string | null = null, n = 0;
  for (const [k, v] of m) if (v > n) { best = k; n = v; }
  return best;
}

export type { Body };
