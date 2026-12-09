// lib/pfd/parts.ts - sorts a drawing's paths into what they are.
//
// A CAD process flow diagram puts each kind of thing on its own layer:
// pipes on a layer per stream ("300 FEED", "P-GASOIL"), equipment on
// "EQUIP", valves on "VALVES FITTINGS", lettering on "TEXT". That makes the
// sort exact when the PDF keeps its layers. The shapes then say the rest:
// a pipe is a long thin line or bar, an arrowhead a small filled triangle,
// a valve a bow tie, lettering a cluster of short strokes.

import type { Box, Prim, Pt } from "./vectors";

export type LayerKind = "line" | "oos" | "equipment" | "valve" | "instrument" | "text" | "streamTag" | "other";

/** What a CAD layer holds, from its name. */
export function layerKind(name: string | null): LayerKind {
  if (!name) return "other";
  const n = name.toUpperCase();
  if (/OUT OF SERV|\bOSS\b|\bOOS\b|ABANDON/.test(n)) return "oos";
  if (/VALVE|FITTING/.test(n)) return "valve";
  if (/INST/.test(n)) return "instrument";
  if (/STREAM ?(TAG|NO|NUM)/.test(n)) return "streamTag";
  if (/EQUIP|VESSEL|PUMP|TANK|EXCH|HEATER|COMPRESS|DRUM/.test(n)) return "equipment";
  if (/TEXT|TITLE|ANNO|NOTE|LABEL|\bTAG\b|G-TAG|DIM|BORDER|LEGEND|DEFPOINT/.test(n)) return "text";
  if (/^0$|^GRA|^GRAPH|HATCH|^G-|^A-|^X-?REF/.test(n)) return "other";
  return "line";
}

/** A straight run of pipe, page points. */
export interface Seg { a: Pt; b: Pt; color: string; thick: number; oos: boolean; layer?: string | null }
/** A filled arrowhead on a pipe: flow goes from base to tip. */
export interface Arrow { tip: Pt; base: Pt; color: string }
/** A thing drawn from several paths: a piece of equipment, a valve, an
 *  instrument, or a closed mark on a line (connector box). */
export interface Body { box: Box; outline: Pt[][]; kind: "equipment" | "valve" | "instrument" | "mark"; oos: boolean; bowtie: boolean }
/** The short strokes that make up one letter or word. */
export interface Stroke { box: Box; paths: Pt[][]; width: number; layer: string | null }

export interface Parts { segs: Seg[]; arrows: Arrow[]; bodies: Body[]; strokes: Stroke[]; layered: boolean }

const d2 = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** A path's corners with repeats and the closing copy dropped. */
function corners(p: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const q of p) if (!out.length || d2(out[out.length - 1], q) > 0.05) out.push(q);
  if (out.length > 1 && d2(out[0], out[out.length - 1]) <= 0.05) out.pop();
  return out;
}

const cross = (o: Pt, a: Pt, b: Pt) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
function segsCross(a: Pt, b: Pt, c: Pt, d: Pt) {
  const d1 = cross(c, d, a), d2_ = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
  return d1 * d2_ < 0 && d3 * d4 < 0;
}

/** A valve's bow tie: four corners whose outline crosses itself. */
export function isBowtie(c: Pt[]): boolean {
  if (c.length !== 4) return false;
  const w = Math.max(...c.map((p) => p[0])) - Math.min(...c.map((p) => p[0]));
  const h = Math.max(...c.map((p) => p[1])) - Math.min(...c.map((p) => p[1]));
  if (Math.max(w, h) > 14 || Math.min(w, h) < 1.5) return false;
  return segsCross(c[0], c[1], c[2], c[3]) || segsCross(c[1], c[2], c[3], c[0]);
}

/** A thin bar (a pipe drawn as a filled strip): its centre line and width. */
function bar(c: Pt[]): { a: Pt; b: Pt; thick: number } | null {
  if (c.length !== 4) return null;
  const s = [d2(c[0], c[1]), d2(c[1], c[2]), d2(c[2], c[3]), d2(c[3], c[0])];
  // Opposite sides about equal: a parallelogram.
  if (Math.abs(s[0] - s[2]) > 0.3 || Math.abs(s[1] - s[3]) > 0.3) return null;
  const thin = Math.min(s[0], s[1]), long = Math.max(s[0], s[1]);
  if (thin > 2.2 || long < 1) return null;
  return s[0] <= s[1]
    ? { a: mid(c[0], c[1]), b: mid(c[2], c[3]), thick: thin }
    : { a: mid(c[1], c[2]), b: mid(c[3], c[0]), thick: thin };
}

const boxOf = (ps: Pt[][]): Box => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ps) for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return [x0, y0, x1, y1];
};
const near = (a: Box, b: Box, t: number) => a[0] <= b[2] + t && b[0] <= a[2] + t && a[1] <= b[3] + t && b[1] <= a[3] + t;

/** Union-find clusters of boxes that touch within `t`. */
export function clusterBoxes(boxes: Box[], t: number): number[][] {
  const n = boxes.length, par = Array.from({ length: n }, (_, i) => i);
  const f = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const order = boxes.map((_, i) => i).sort((i, j) => boxes[i][0] - boxes[j][0]);
  for (let a = 0; a < n; a++) {
    const i = order[a];
    for (let b = a + 1; b < n; b++) {
      const j = order[b];
      if (boxes[j][0] > boxes[i][2] + t) break;
      if (near(boxes[i], boxes[j], t)) par[f(i)] = f(j);
    }
  }
  const g = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const r = f(i); const l = g.get(r); if (l) l.push(i); else g.set(r, [i]); }
  return [...g.values()];
}

/** Letters are short strokes: nothing longer than this (points). */
export const LETTER = 7.5;

export function sortParts(prims: Prim[], kindOf: (layer: string | null) => LayerKind = layerKind): Parts {
  const layered = prims.some((p) => p.layer != null);
  const segs: Seg[] = [], arrows: Arrow[] = [], strokes: Stroke[] = [];
  const pieces: Array<{ box: Box; paths: Pt[][]; kind: Body["kind"]; oos: boolean; bowtie: boolean }> = [];
  const gray = (c: string) => { const r = parseInt(c.slice(1, 3), 16), g = parseInt(c.slice(3, 5), 16), b = parseInt(c.slice(5, 7), 16); return Math.max(r, g, b) - Math.min(r, g, b) < 12 && r > 150 && r < 235; };

  for (const p of prims) {
    let k = kindOf(p.layer);
    const size = Math.max(p.box[2] - p.box[0], p.box[3] - p.box[1]);
    // Without layers, go by shape: short strokes are lettering, the rest
    // could be pipe.
    if (!layered) k = p.paint === "stroke" && size <= LETTER ? "text" : "line";
    const oos = k === "oos" || gray(p.color);
    // A small filled triangle is an arrowhead, whatever layer it is on
    // (CAD often keeps them on a general layer).
    if (p.paint !== "stroke" && size <= 10 && k !== "text" && k !== "streamTag" && k !== "equipment" && k !== "valve" && k !== "instrument") {
      let all = true;
      for (let i = 0; i < p.paths.length; i++) {
        const c = corners(p.paths[i]);
        if (!(p.closed[i] && c.length === 3)) { all = false; continue; }
        const s = [d2(c[1], c[2]), d2(c[2], c[0]), d2(c[0], c[1])];
        const k0 = s.indexOf(Math.min(...s));
        const tip = c[k0], base = mid(c[(k0 + 1) % 3], c[(k0 + 2) % 3]);
        if (d2(tip, base) > 1) arrows.push({ tip, base, color: p.color });
      }
      if (all) continue;
    }
    if (k === "text" || k === "streamTag" || k === "other") {
      if (p.paint === "stroke" && size <= LETTER) strokes.push({ box: p.box, paths: p.paths, width: p.width, layer: p.layer });
      else if (k === "other") {
        // Shapes on a general layer: a pump drawn on layer "0", a sheet
        // connector box. Frames and long rules are not things.
        for (let i = 0; i < p.paths.length; i++) {
          const bx = boxOf([p.paths[i]]), sz = Math.max(bx[2] - bx[0], bx[3] - bx[1]);
          if (sz > LETTER && sz <= 60 && corners(p.paths[i]).length >= 3) pieces.push({ box: bx, paths: [p.paths[i]], kind: "mark", oos, bowtie: false });
        }
      }
      continue;
    }
    if (k === "instrument") { pieces.push({ box: p.box, paths: p.paths, kind: "instrument", oos, bowtie: false }); continue; }
    for (let i = 0; i < p.paths.length; i++) {
      const path = p.paths[i], c = corners(path), closed = p.closed[i];
      const bx = boxOf([path]), sz = Math.max(bx[2] - bx[0], bx[3] - bx[1]);
      if (closed && isBowtie(c)) { pieces.push({ box: bx, paths: [path], kind: "valve", oos, bowtie: true }); continue; }
      if (k === "valve") { pieces.push({ box: bx, paths: [path], kind: "valve", oos, bowtie: false }); continue; }
      if (k === "equipment") { pieces.push({ box: bx, paths: [path], kind: "equipment", oos, bowtie: false }); continue; }
      // A pipe layer (or out of service): bars and lines.
      if (closed && p.paint !== "stroke") {
        const b = bar(c);
        if (b) { if (d2(b.a, b.b) >= 0.5) segs.push({ a: b.a, b: b.b, color: p.color, thick: b.thick, oos, layer: p.layer }); continue; }
        if (sz > 3) pieces.push({ box: bx, paths: [path], kind: k === "oos" ? "equipment" : "mark", oos, bowtie: false });
        continue;
      }
      if (sz <= 3) continue;
      if (closed && c.length >= 5 && sz > 6) {
        // A closed outline on a pipe layer: a vessel drawn out of service,
        // or a box on the line.
        pieces.push({ box: bx, paths: [path], kind: k === "oos" ? "equipment" : "mark", oos, bowtie: false });
        continue;
      }
      const pts = closed ? [...c, c[0]] : corners(path);
      for (let j = 1; j < pts.length; j++) if (d2(pts[j - 1], pts[j]) >= 0.5) segs.push({ a: pts[j - 1], b: pts[j], color: p.color, thick: p.width, oos, layer: p.layer });
    }
  }

  // Pieces that touch make one body; a body with a bow tie is a valve.
  const bodies: Body[] = [];
  for (const kind of ["equipment", "valve", "instrument", "mark"] as const) {
    const ps = pieces.filter((q) => q.kind === kind);
    for (const g of clusterBoxes(ps.map((q) => q.box), 0.6)) {
      const parts = g.map((i) => ps[i]);
      const outline = parts.flatMap((q) => q.paths);
      bodies.push({ box: boxOf(outline), outline, kind, oos: parts.every((q) => q.oos), bowtie: parts.some((q) => q.bowtie) });
    }
  }
  // A control valve is drawn on the equipment layer: a bow tie with its
  // actuator. Valves that touch it join it.
  const valves = bodies.filter((b) => b.kind === "valve");
  for (const b of bodies) {
    if (b.kind !== "equipment") continue;
    const size = Math.max(b.box[2] - b.box[0], b.box[3] - b.box[1]);
    const tie = valves.find((v) => v.bowtie && near(v.box, b.box, 0.6));
    if (tie && size <= 16) b.kind = "valve";
  }
  // A filled triangle inside a symbol is part of it (a pump's nozzle), not
  // an arrow on a pipe.
  const inBody = (p: Pt) => bodies.some((b) => b.kind !== "instrument" && p[0] > b.box[0] + 0.3 && p[0] < b.box[2] - 0.3 && p[1] > b.box[1] + 0.3 && p[1] < b.box[3] - 0.3);
  const kept = arrows.filter((a) => !inBody(mid(a.tip, a.base)));
  return { segs, arrows: kept, bodies, strokes, layered };
}
