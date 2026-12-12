// Curved pages. A page that's bowed, curled at an edge or still has its
// fold shows it in two ways: its edges bend, and the lines on it wave.
// This file flattens both:
//
//   warpCurved   squares the page up by its four corners AND its four
//                edges, each edge allowed to bend (a curve through the two
//                corners and a middle point). The perspective map does the
//                corners; a Coons patch (each output point blended from the
//                four edges) does the bend on top. Straight edges give
//                exactly the plain perspective warp.
//   straighten   then evens out waves left inside the page: it lines up the
//                rows of text and the ruled lines from strip to strip
//                across the page, and moves each column up or down so they
//                run straight.
//
// Pure TypeScript on raw RGBA pixels, like the rest of lib/scan.

import { type Pt, type Quad, applyH, dist, homography, sizeFor } from "./geometry";
import { boxMean } from "./pixels";
import type { ImageDataLike } from "./enhance";

/** How each side (top, right, bottom, left, in quad order) bows away
 *  from the straight line between its corners: px out from that line
 *  (positive away from the page's middle) at BOW_N evenly spaced points
 *  along it, or null for a straight edge. Kept relative to the corners,
 *  so a corner moved by hand goes through moveCorner, which fits the
 *  bends again and keeps a bent edge on the paper. */
export type Bows = [number[] | null, number[] | null, number[] | null, number[] | null];

/** Points along each side where its bow is kept: t = 1/8 .. 7/8. */
export const BOW_N = 7;

export const STRAIGHT: Bows = [null, null, null, null];

const bowT = (i: number) => (i + 1) / (BOW_N + 1);

/** The bow at t (0 at corner k, 1 at the next), as a smooth curve
 *  through the kept points and zero at both corners. */
export function bowAt(bow: number[] | null, t: number): number {
  if (!bow) return 0;
  const n = BOW_N + 1;
  const v = (i: number) => (i <= 0 || i >= n ? 0 : bow[i - 1]);
  const x = Math.min(1, Math.max(0, t)) * n;
  const i = Math.min(n - 1, Math.floor(x));
  const f = x - i;
  // Catmull-Rom; past a corner the curve carries straight on.
  const p0 = i === 0 ? 2 * v(0) - v(1) : v(i - 1);
  const p1 = v(i), p2 = v(i + 1);
  const p3 = i + 1 === n ? 2 * v(n) - v(n - 1) : v(i + 2);
  return 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
}

/** Unit normal of side k, pointing away from the page (corners go round
 *  clockwise on screen). */
function outward(q: Quad, k: number): Pt {
  const a = q[k], b = q[(k + 1) % 4];
  const len = dist(a, b) || 1;
  return { x: (b.y - a.y) / len, y: -(b.x - a.x) / len };
}

/** The point on side k's edge at t. */
export function sidePoint(q: Quad, bows: Bows, k: number, t: number): Pt {
  const a = q[k], b = q[(k + 1) % 4];
  const off = bowAt(bows[k], t);
  const n = outward(q, k);
  return { x: a.x + (b.x - a.x) * t + n.x * off, y: a.y + (b.y - a.y) * t + n.y * off };
}

/** Where each side's middle handle sits. */
export function sideMids(q: Quad, bows: Bows): [Pt, Pt, Pt, Pt] {
  return [0, 1, 2, 3].map((k) => sidePoint(q, bows, k, 0.5)) as [Pt, Pt, Pt, Pt];
}

/** Side k's bow after its middle handle is dragged to p: the middle
 *  moves to p's distance from the straight line, and the rest of the
 *  edge comes along smoothly (most in the middle, none at the corners).
 *  Dropped within `snap` px of the straight line, the side goes straight
 *  whatever shape its bend had: that is how a bend is taken off by hand. */
export function dragBow(q: Quad, bows: Bows, k: number, p: Pt, snap = 2): Bows {
  const a = q[k], b = q[(k + 1) % 4];
  const n = outward(q, k);
  const want = (p.x - (a.x + b.x) / 2) * n.x + (p.y - (a.y + b.y) / 2) * n.y;
  const delta = want - bowAt(bows[k], 0.5);
  const old = bows[k] ?? new Array(BOW_N).fill(0);
  const next = old.map((v, i) => v + delta * Math.sin(Math.PI * bowT(i)));
  const out = bows.slice() as Bows;
  // On the line, or as good as: straight. A lopsided bend would otherwise
  // keep its ends bent after the hump above put its middle back.
  out[k] = Math.abs(want) <= snap ? null : next;
  return tidyBows(out);
}

/** A side whose edge stays within `tol` px of straight is straight. */
export function tidyBows(bows: Bows, tol = 2): Bows {
  return bows.map((b) => (b && b.some((v) => Math.abs(v) > tol) ? b : null)) as Bows;
}

/** The edges' bends for corners that were put back in order (after a
 *  drag past each other): kept when the order is the same or only turned
 *  round (each edge keeps its bend), dropped when the corners were
 *  crossed over into a new shape. */
export function carryBows(before: Quad, bows: Bows, after: Quad): Bows {
  const at = (p: Pt) => before.findIndex((b) => b.x === p.x && b.y === p.y);
  const shift = at(after[0]);
  if (shift < 0 || !after.every((p, i) => at(p) === (i + shift) % 4)) return STRAIGHT;
  return tidyBows(after.map((_, i) => bows[(i + shift) % 4]) as Bows);
}

/** The two edges that meet at a corner, as they were drawn when its move
 *  began: points along the edge before the corner and along the edge
 *  after it, each null when that edge is straight. */
export type CornerHold = [Pt[] | null, Pt[] | null];

/** Points kept along each edge: plenty to follow its curve. */
const HOLD_STEPS = 48;

/** The edges that touch corner i, as drawn now (see moveCorner). */
export function holdEdges(q: Quad, bows: Bows, i: number): CornerHold {
  const drawn = (k: number): Pt[] | null => {
    if (!bows[k]) return null;
    const pts: Pt[] = [];
    for (let j = 0; j <= HOLD_STEPS; j++) pts.push(sidePoint(q, bows, k, j / HOLD_STEPS));
    return pts;
  };
  return [drawn((i + 3) % 4), drawn(i)];
}

/** Corner i moved to p. A bend is kept as px off the straight line between
 *  its corners, so when that line swings round with the corner it would
 *  carry a bent edge off the paper. Each bent edge at the corner is fitted
 *  again to where it was drawn (`held`), so it stays on the paper; only the
 *  stretch next to the moved corner follows it. A straight edge stays
 *  straight. During a drag pass the edges as they were when it began
 *  (holdEdges), not as the last move left them, or the shape drifts. */
export function moveCorner(q: Quad, bows: Bows, i: number, p: Pt, held: CornerHold = holdEdges(q, bows, i)): { quad: Quad; bows: Bows } {
  const quad = q.slice() as Quad;
  quad[i] = p;
  const out = bows.slice() as Bows;
  const before = (i + 3) % 4;
  if (held[0]) out[before] = bowThrough(quad, before, held[0]);
  if (held[1]) out[i] = bowThrough(quad, i, held[1]);
  return { quad, bows: tidyBows(out) };
}

/** Points as side k sees them: t along the straight line between its
 *  corners (0 at corner k, 1 at the next) and o, px out from that line.
 *  Null when the two corners sit on top of each other. */
function alongSide(q: Quad, k: number, pts: Pt[]): { t: number; o: number }[] | null {
  const a = q[k], b = q[(k + 1) % 4];
  const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  if (L2 < 1) return null;
  const n = outward(q, k);
  return pts.map((p) => ({
    t: ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / L2,
    o: (p.x - a.x) * n.x + (p.y - a.y) * n.y,
  }));
}

/** Side k's bow through points given in order along its edge: at each kept
 *  spot, how far out the edge runs, read between the two points either
 *  side of it. A spot the points don't reach takes 0. */
function bowThrough(q: Quad, k: number, pts: Pt[]): number[] | null {
  const st = alongSide(q, k, pts);
  if (!st) return null;
  const out: number[] = [];
  for (let i = 0; i < BOW_N; i++) {
    const t = bowT(i);
    let v = 0;
    for (let j = 1; j < st.length; j++) {
      const a = st[j - 1], b = st[j];
      if (a.t === b.t || (a.t - t) * (b.t - t) > 0) continue;
      v = a.o + ((b.o - a.o) * (t - a.t)) / (b.t - a.t);
      break;
    }
    out.push(v);
  }
  return out;
}

/** Side k's bow from points found along its edge (in any order): for
 *  each kept spot, how far out the edge runs there. Null when too few
 *  points cover the side. */
export function bowFromPoints(q: Quad, k: number, pts: Pt[]): number[] | null {
  const all = alongSide(q, k, pts);
  if (!all) return null;
  const st = all.filter((p) => p.t > 0 && p.t < 1);
  const out: number[] = [];
  const half = 0.5 / (BOW_N + 1);
  for (let i = 0; i < BOW_N; i++) {
    const t = bowT(i);
    const near = st.filter((p) => Math.abs(p.t - t) <= half).map((p) => p.o).sort((x, y) => x - y);
    if (near.length < 2) return null;
    out.push(near[near.length >> 1]);
  }
  return out;
}

/** Length of side k along its edge. */
export function sideLength(q: Quad, bows: Bows, k: number): number {
  if (!bows[k]) return dist(q[k], q[(k + 1) % 4]);
  let s = 0;
  let p = sidePoint(q, bows, k, 0);
  for (let i = 1; i <= 48; i++) {
    const n = sidePoint(q, bows, k, i / 48);
    s += dist(p, n);
    p = n;
  }
  return s;
}

/** The flattened page size: like outputSize, but measured along the
 *  bent edges (a bowed page is wider than its corners say). */
export function curvedOutputSize(q: Quad, bows: Bows, longSide = 2200): { w: number; h: number } {
  const w = (sideLength(q, bows, 0) + sideLength(q, bows, 2)) / 2;
  const h = (sideLength(q, bows, 1) + sideLength(q, bows, 3)) / 2;
  return sizeFor(w, h, longSide);
}

/** The long side to flatten a page to: as many pixels as its longest
 *  edge covers in the photo (stretching a small page further adds work
 *  and file size, not detail), kept between `min` and `max`. */
export function pageLongSide(q: Quad, bows: Bows, min = 1400, max = 2200): number {
  let long = 0;
  for (let k = 0; k < 4; k++) long = Math.max(long, sideLength(q, bows, k));
  // !(>=) also catches NaN from corners that don't make a page.
  return !(long >= min) ? min : long > max ? max : Math.round(long);
}

/** The frame pulled in toward the page's middle by `share`, as a copier
 *  trims a hair off the edge. */
export function insetFrame(q: Quad, bows: Bows, share: number): { quad: Quad; bows: Bows } {
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const pull = (p: Pt) => ({ x: p.x + (cx - p.x) * share, y: p.y + (cy - p.y) * share });
  return { quad: q.map(pull) as Quad, bows: bows.map((b) => (b ? b.map((v) => v * (1 - share)) : null)) as Bows };
}

/** The page inside four corners and four (maybe bent) edges, flattened
 *  onto a w x h image with bilinear sampling. */
export function warpCurved(img: ImageDataLike, q: Quad, bows: Bows, w: number, h: number): ImageDataLike {
  const W1 = w - 1, H1 = h - 1;
  const rect: Quad = [{ x: 0, y: 0 }, { x: W1, y: 0 }, { x: W1, y: H1 }, { x: 0, y: H1 }];
  const H = homography(rect, q);
  const Hinv = homography(q, rect);

  // Each edge in the squared-up frame, sampled by its length so a bent
  // edge's print is spread evenly: top and bottom per output column, left
  // and right per output row.
  const edge = (k: number, n: number, reverse: boolean): Float64Array => {
    const out = new Float64Array(n * 2);
    if (!bows[k]) {
      for (let i = 0; i < n; i++) {
        const t = n > 1 ? i / (n - 1) : 0;
        const a = rect[k], b = rect[(k + 1) % 4];
        const s = reverse ? 1 - t : t;
        out[2 * i] = a.x + (b.x - a.x) * s;
        out[2 * i + 1] = a.y + (b.y - a.y) * s;
      }
      return out;
    }
    const M = 256;
    const pts: Pt[] = [];
    const cum = new Float64Array(M + 1);
    for (let j = 0; j <= M; j++) {
      const t = reverse ? 1 - j / M : j / M;
      pts.push(applyH(Hinv, sidePoint(q, bows, k, t)));
      if (j) cum[j] = cum[j - 1] + dist(pts[j], pts[j - 1]);
    }
    const total = cum[M] || 1;
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = (n > 1 ? i / (n - 1) : 0) * total;
      while (j < M - 1 && cum[j + 1] < s) j++;
      const seg = cum[j + 1] - cum[j] || 1;
      const f = Math.min(1, Math.max(0, (s - cum[j]) / seg));
      out[2 * i] = pts[j].x + (pts[j + 1].x - pts[j].x) * f;
      out[2 * i + 1] = pts[j].y + (pts[j + 1].y - pts[j].y) * f;
    }
    return out;
  };
  const T = edge(0, w, false); // top, left to right
  const R = edge(1, h, false); // right, top to bottom
  const B = edge(2, w, true); //  bottom, stored left to right
  const L = edge(3, h, true); //  left, stored top to bottom

  const src = img.data;
  const SW = img.width;
  const maxX = img.width - 1;
  const maxY = img.height - 1;
  const [a, b, c, d, e, f, g, hh, k] = H;
  const out = new Uint8ClampedArray(w * h * 4);
  // How far across each column sits (0 to 1): worked out once, not per pixel.
  const S = new Float64Array(w);
  for (let x = 0; x < w; x++) S[x] = W1 > 0 ? x / W1 : 0;
  let o = 0;
  for (let y = 0; y < h; y++) {
    const t = H1 > 0 ? y / H1 : 0;
    const lx = L[2 * y], ly = L[2 * y + 1], rx = R[2 * y], ry = R[2 * y + 1];
    for (let x = 0; x < w; x++, o += 4) {
      const s = S[x];
      // Coons patch: the blend of the four edges, less the blend of the
      // four corners (counted twice).
      const X = (1 - t) * T[2 * x] + t * B[2 * x] + (1 - s) * lx + s * rx - s * W1;
      const Y = (1 - t) * T[2 * x + 1] + t * B[2 * x + 1] + (1 - s) * ly + s * ry - t * H1;
      // One division for the pixel, not two.
      const iz = 1 / (g * X + hh * Y + k);
      let sx = (a * X + b * Y + c) * iz;
      let sy = (d * X + e * Y + f) * iz;
      if (!(sx >= 0)) sx = 0; else if (sx > maxX) sx = maxX;
      if (!(sy >= 0)) sy = 0; else if (sy > maxY) sy = maxY;
      const x0 = sx | 0, y0 = sy | 0;
      const fx = sx - x0, fy = sy - y0;
      const dx = x0 < maxX ? 4 : 0;
      const dy = y0 < maxY ? SW * 4 : 0;
      const p = (y0 * SW + x0) * 4;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      out[o] = src[p] * w00 + src[p + dx] * w10 + src[p + dy] * w01 + src[p + dx + dy] * w11;
      out[o + 1] = src[p + 1] * w00 + src[p + dx + 1] * w10 + src[p + dy + 1] * w01 + src[p + dx + dy + 1] * w11;
      out[o + 2] = src[p + 2] * w00 + src[p + dx + 2] * w10 + src[p + dy + 2] * w01 + src[p + dx + dy + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

// ── waves inside the page ────────────────────────────────────────────

/** How far each part of the page should move up or down so its rows of
 *  text and ruled lines run straight, on a coarse grid (strips across,
 *  bands down), or null when the page has nothing to line up or is
 *  already straight.
 *
 *  Each vertical strip's row profile (how much ink is on each row) is
 *  matched against its neighbour's, band by band, to find how far one is
 *  shifted from the other. The shifts are joined up (least squares, kept
 *  smooth, the page's average height left where it is). Strips with no
 *  lines (blank margins) just follow their neighbours. */
export function waveField(img: ImageDataLike): { dy: Float32Array; nx: number; ny: number } | null {
  const { data, width: W, height: H } = img;
  // Half size is plenty, and quicker.
  const w = Math.max(1, W >> 1), h = Math.max(1, H >> 1);
  const ink = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = ((2 * y) * W + 2 * x) * 4;
    ink[y * w + x] = 255 - (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
  }
  // Ink relative to the paper around it, so shading doesn't count as ink.
  const bg = boxMean(ink, w, h, Math.max(4, Math.round(w / 40)));
  for (let i = 0; i < ink.length; i++) ink[i] = Math.max(0, ink[i] - bg[i] - 6);

  const nx = 24, ny = 12;
  const sw = w / nx;
  const band = h / ny;
  const maxLag = Math.max(3, Math.round(h * 0.008)); // per neighbouring strip
  // Row profiles per strip, a little smoothed.
  const prof: Float32Array[] = [];
  for (let s = 0; s < nx; s++) {
    const x0 = Math.round(s * sw), x1 = Math.round((s + 1) * sw);
    const pr = new Float32Array(h);
    for (let y = 0; y < h; y++) { let t = 0; for (let x = x0; x < x1; x++) t += ink[y * w + x]; pr[y] = t / Math.max(1, x1 - x0); }
    const sm = new Float32Array(h);
    for (let y = 0; y < h; y++) sm[y] = (pr[Math.max(0, y - 1)] + 2 * pr[y] + pr[Math.min(h - 1, y + 1)]) / 4;
    prof.push(sm);
  }
  // Shift and weight between strip s and strip s + g in each band, for
  // neighbours and for strips 2 and 4 apart: the longer matches keep small
  // errors from adding up across the page. A longer match only looks near
  // what the neighbours' shifts add up to, so it can't mistake one row of
  // text for the next.
  const GAPS = [1, 2, 4];
  const rels = GAPS.map((g) => new Float32Array((nx - g) * ny));
  const wts = GAPS.map((g) => new Float32Array((nx - g) * ny));
  const reach = maxLag * GAPS[GAPS.length - 1] + maxLag;
  for (let b = 0; b < ny; b++) {
    const y0 = Math.max(reach, Math.round((b - 0.5) * band)), y1 = Math.min(h - reach, Math.round((b + 1.5) * band));
    if (y1 - y0 < 8) continue;
    GAPS.forEach((g, gi) => {
      const sc = new Float32Array(2 * maxLag + 1);
      for (let s = 0; s + g < nx; s++) {
        // Where to look: around zero for neighbours; around the sum of the
        // neighbours' shifts for a longer match (skipped if one is missing).
        let centre = 0;
        if (g > 1) {
          let ok = true;
          for (let j = s; j < s + g; j++) {
            if (!(wts[0][b * (nx - 1) + j] > 0)) { ok = false; break; }
            centre += rels[0][b * (nx - 1) + j];
          }
          if (!ok) continue;
          centre = Math.round(centre);
        }
        const A = prof[s], Bp = prof[s + g];
        let ma = 0, mb = 0;
        for (let y = y0; y < y1; y++) { ma += A[y]; mb += Bp[y]; }
        ma /= y1 - y0; mb /= y1 - y0;
        let va = 0, vb = 0;
        for (let y = y0; y < y1; y++) { va += (A[y] - ma) ** 2; vb += (Bp[y] - mb) ** 2; }
        // Too little on either strip to line up.
        if (va / (y1 - y0) < 4 || vb / (y1 - y0) < 4) continue;
        let best = -1, bestLag = 0;
        for (let d = -maxLag; d <= maxLag; d++) {
          const lag = centre + d;
          let num = 0, vb2 = 0;
          for (let y = y0; y < y1; y++) { const bb = Bp[y + lag] - mb; num += (A[y] - ma) * bb; vb2 += bb * bb; }
          const r = num / Math.sqrt(va * vb2 + 1e-9);
          sc[d + maxLag] = r;
          if (r > best) { best = r; bestLag = d; }
        }
        // A weak match, or a peak at the end of the range, is a guess.
        if (best < 0.5 || Math.abs(bestLag) === maxLag) continue;
        // Sub-pixel: a parabola through the peak and its neighbours.
        let sub = centre + bestLag;
        const i0 = bestLag + maxLag;
        const l = sc[i0 - 1], c = sc[i0], r = sc[i0 + 1];
        const den = l - 2 * c + r;
        if (den < 0) sub += Math.max(-0.5, Math.min(0.5, (0.5 * (l - r)) / den));
        rels[gi][b * (nx - g) + s] = sub;
        wts[gi][b * (nx - g) + s] = (best - 0.4) * Math.sqrt(va * vb) / (y1 - y0);
      }
    });
  }
  const near = wts[0];
  let have = 0;
  for (let i = 0; i < near.length; i++) if (near[i] > 0) have++;
  if (have < (nx - 1) * ny * 0.25) return null;
  // Normalize the weights so smoothing means the same on every page.
  let wmax = 0;
  for (let i = 0; i < near.length; i++) wmax = Math.max(wmax, near[i]);
  for (const wt of wts) for (let i = 0; i < wt.length; i++) wt[i] = Math.min(1, wt[i] / (0.25 * wmax));

  // Join up: D[b][s] is how far strip s is shifted in band b. Gauss-Seidel
  // on the matches (each says D[s + g] - D[s] is about its shift), kept
  // smooth down the page and across, each band's average held at zero.
  const D = new Float32Array(nx * ny);
  const lamB = 0.6, lamS = 0.05;
  for (let it = 0; it < 400; it++) {
    for (let b = 0; b < ny; b++) {
      for (let s = 0; s < nx; s++) {
        let num = 0, den = 0;
        GAPS.forEach((g, gi) => {
          const rel = rels[gi], wt = wts[gi], row = b * (nx - g);
          if (s - g >= 0) { const q = wt[row + s - g]; num += q * (D[b * nx + s - g] + rel[row + s - g]); den += q; }
          if (s + g < nx) { const q = wt[row + s]; num += q * (D[b * nx + s + g] - rel[row + s]); den += q; }
        });
        if (b > 0) { num += lamB * D[(b - 1) * nx + s]; den += lamB; }
        if (b < ny - 1) { num += lamB * D[(b + 1) * nx + s]; den += lamB; }
        // A little pull toward the neighbours across: the shift bends gently.
        if (s > 0 && s < nx - 1) { num += lamS * (D[b * nx + s - 1] + D[b * nx + s + 1]) / 2; den += lamS; }
        D[b * nx + s] = den > 0 ? num / den : 0;
      }
      let m = 0;
      for (let s = 0; s < nx; s++) m += D[b * nx + s];
      m /= nx;
      for (let s = 0; s < nx; s++) D[b * nx + s] -= m;
    }
  }
  // Back to full-size pixels; tiny waves aren't worth a resample.
  let peak = 0;
  for (let i = 0; i < D.length; i++) { D[i] *= 2; peak = Math.max(peak, Math.abs(D[i])); }
  if (peak < 1.5) return null;
  const cap = H * 0.04;
  for (let i = 0; i < D.length; i++) D[i] = Math.max(-cap, Math.min(cap, D[i]));
  return { dy: D, nx, ny };
}

/** The page with its rows evened out (see waveField). Returns the image
 *  unchanged when there's nothing to straighten. */
export function straighten(img: ImageDataLike): ImageDataLike {
  const field = waveField(img);
  if (!field) return img;
  const { dy, nx, ny } = field;
  const { data, width: w, height: h } = img;
  const out = new Uint8ClampedArray(data.length);
  const sw = w / nx, band = h / ny;
  // Per column: which two strips it sits between, and how far.
  const sx0 = new Int32Array(w), sx1 = new Int32Array(w), sfx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.min(nx - 1, Math.max(0, (x + 0.5) / sw - 0.5));
    sx0[x] = gx | 0; sx1[x] = Math.min(nx - 1, sx0[x] + 1); sfx[x] = gx - sx0[x];
  }
  const maxY = h - 1;
  for (let y = 0; y < h; y++) {
    const gy = Math.min(ny - 1, Math.max(0, (y + 0.5) / band - 0.5));
    const b0 = gy | 0, b1 = Math.min(ny - 1, b0 + 1), fb = gy - b0;
    for (let x = 0; x < w; x++) {
      const top = dy[b0 * nx + sx0[x]] + (dy[b0 * nx + sx1[x]] - dy[b0 * nx + sx0[x]]) * sfx[x];
      const bot = dy[b1 * nx + sx0[x]] + (dy[b1 * nx + sx1[x]] - dy[b1 * nx + sx0[x]]) * sfx[x];
      // A strip shifted down by D shows its rows D lower: read from y + D.
      let sy = y + top + (bot - top) * fb;
      if (!(sy >= 0)) sy = 0; else if (sy > maxY) sy = maxY;
      const y0 = sy | 0, fy = sy - y0;
      const p0 = (y0 * w + x) * 4, p1 = (Math.min(maxY, y0 + 1) * w + x) * 4, o = (y * w + x) * 4;
      out[o] = data[p0] + (data[p1] - data[p0]) * fy;
      out[o + 1] = data[p0 + 1] + (data[p1 + 1] - data[p0 + 1]) * fy;
      out[o + 2] = data[p0 + 2] + (data[p1 + 2] - data[p0 + 2]) * fy;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}
