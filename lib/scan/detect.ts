// Finds the sheet of paper in a photo: the biggest bright, colorless patch,
// reduced to its four corners. Pure TypeScript on raw pixels (no OpenCV,
// no DOM), so it runs the same in tests and on a phone.
//
// Steps, on a copy shrunk to 400 px (fast, and the shrink itself smooths
// out print and paper grain):
//   1. "paperness" per pixel: brightness minus a share of color, so white
//      paper stands out from a tan desk or a yellow hard hat
//   2. 5x5 blur, then Otsu's threshold splits paper from background; the
//      paper then grows into darker patches that still have its color (a
//      shadow across the page dims the paper but doesn't change its tint)
//   3. the largest connected bright patch is the page
//   4. its convex hull, then the hull's 4 points that enclose the most area
//   5. straight lines fitted along each side, crossed to place the corners
//      (a dog-eared or rounded corner doesn't pull the corner inward)
//   6. each side traced at full size, so a bowed or curled edge is
//      followed rather than cut across (see bend.ts)

import { type Pt, type Quad, dist, isConvex, orderQuad, polygonArea } from "./geometry";
import type { ImageDataLike } from "./enhance";
import { type Bows, STRAIGHT, bowFromPoints, tidyBows } from "./bend";

/** Long side of the working copy, in px. */
const WORK_SIDE = 400;

export type Found = { quad: Quad; confident: boolean; bows: Bows };

export function findPage(img: ImageDataLike): Found {
  const W = img.width;
  const H = img.height;
  const fallback: Found = { quad: insetRect(W, H, 0.06), confident: false, bows: STRAIGHT };
  if (W < 16 || H < 16) return fallback;

  const s = Math.max(1, Math.max(W, H) / WORK_SIDE);
  const w = Math.max(1, Math.round(W / s));
  const h = Math.max(1, Math.round(H / s));

  const score = paperness(img, w, h);
  const soft = blur5(score.v, w, h);
  const t = otsu(soft);
  const mask = growPaper(soft, score.v, score.tint, w, h, t);
  // Bridge thin dark rules (a form's table lines) so they can't cut the
  // page into separate patches.
  closeMask(mask, w, h);

  const edge = pageEdge(mask, w, h);
  if (!edge) return fallback;
  const hull = convexHull(edge.sides);
  if (hull.length < 4) return fallback;
  const rough = cornersOf(hull);
  if (!rough) return fallback;
  const small = refineByLines(rough, edge.all) ?? rough;

  // Back to full size: centers of small pixels to centers of full ones.
  const sx = W / w;
  const sy = H / h;
  let quad = orderQuad(small.map((p) => ({
    x: clamp((p.x + 0.5) * sx - 0.5, 0, W - 1),
    y: clamp((p.y + 0.5) * sy - 0.5, 0, H - 1),
  })));
  const share = polygonArea(quad) / (W * H);
  const confident = share >= 0.2 && share <= 0.98 && isConvex(quad);
  if (!confident) return fallback;
  let samples = traceEdges(img, quad, edge.inside, w, h);
  // A corner lost in shade (paper and desk the same tone there): the two
  // sides that meet there, carried on from where they're sharp.
  const mended = mendCorners(quad, samples, W, H);
  if (mended) {
    quad = mended;
    samples = traceEdges(img, quad, edge.inside, w, h);
  }
  return { quad, confident, bows: bowsOf(quad, samples, W, H) };
}

/** A rectangle `m` (a share of each side) in from the photo's edges. */
export function insetRect(W: number, H: number, m: number): Quad {
  const x0 = (W - 1) * m, x1 = (W - 1) * (1 - m);
  const y0 = (H - 1) * m, y1 = (H - 1) * (1 - m);
  return [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
}

// ── 1. shrink and score each pixel ──────────────────────────────────

/** Box-average shrink to w x h, scoring each pixel as gray minus half its
 *  color spread (max - min channel). Paper is bright and colorless. Also
 *  each small pixel's tint (its red and green shares of r + g + b), which
 *  a shadow leaves alone. */
function paperness(img: ImageDataLike, w: number, h: number): { v: Float32Array; tint: Float32Array } {
  const { data, width: W, height: H } = img;
  const out = new Float32Array(w * h);
  const tint = new Float32Array(w * h * 2);
  for (let oy = 0; oy < h; oy++) {
    const y0 = Math.floor((oy * H) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((oy + 1) * H) / h));
    for (let ox = 0; ox < w; ox++) {
      const x0 = Math.floor((ox * W) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((ox + 1) * W) / w));
      let sum = 0, sr = 0, sg = 0, sb = 0;
      for (let y = y0; y < y1; y++) {
        let p = (y * W + x0) * 4;
        for (let x = x0; x < x1; x++, p += 4) {
          const r = data[p], g = data[p + 1], b = data[p + 2];
          const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
          const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
          sum += 0.299 * r + 0.587 * g + 0.114 * b - 0.5 * (mx - mn);
          sr += r; sg += g; sb += b;
        }
      }
      const i = oy * w + ox;
      out[i] = sum / ((x1 - x0) * (y1 - y0));
      const all = sr + sg + sb + 1;
      tint[2 * i] = sr / all;
      tint[2 * i + 1] = sg / all;
    }
  }
  return { v: out, tint };
}

/** 5x5 box blur (two 5-tap passes), edges repeated. */
function blur5(src: Float32Array, w: number, h: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += src[row + clamp(x + k, 0, w - 1)];
      tmp[row + x] = s / 5;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let k = -2; k <= 2; k++) s += tmp[clamp(y + k, 0, h - 1) * w + x];
      out[y * w + x] = s / 5;
    }
  }
  return out;
}

// ── 2. split paper from background ──────────────────────────────────

/** Otsu's threshold: the cut that best separates two groups of values. */
function otsu(v: Float32Array): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < v.length; i++) hist[clamp(Math.round(v[i]), 0, 255)]++;
  const total = v.length;
  let sumAll = 0;
  for (let i = 0; i < 256; i++) sumAll += i * hist[i];
  let wB = 0, sumB = 0, best = -1, cut = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; cut = t; }
  }
  return cut;
}

/** Paper is everything above the cut, plus darker patches joined to it
 *  that still have the paper's tint (a shadow across the page). Without
 *  this a shadowed corner falls on the background side of the cut and gets
 *  chopped off. `v` is blurred, `raw` isn't (for sharp steps). */
function growPaper(v: Float32Array, raw: Float32Array, tint: Float32Array, w: number, h: number, cut: number): Uint8Array {
  const n = w * h;
  const mask = new Uint8Array(n);
  // The background: how bright it runs.
  let bn = 0, bs = 0;
  for (let i = 0; i < n; i++) if (v[i] <= cut) { bn++; bs += v[i]; }
  // The paper's tint: the middle of the bright side's.
  const rs: number[] = [], gs: number[] = [];
  for (let i = 0; i < n; i += 3) if (v[i] > cut) { rs.push(tint[2 * i]); gs.push(tint[2 * i + 1]); }
  const stack = new Int32Array(n);
  let sp = 0;
  for (let i = 0; i < n; i++) if (v[i] > cut) { mask[i] = 1; stack[sp++] = i; }
  if (bn < n * 0.02 || rs.length < 16) return mask;
  const mean = bs / bn;
  rs.sort((a, b) => a - b);
  gs.sort((a, b) => a - b);
  const pr = rs[rs.length >> 1], pg = gs[gs.length >> 1];
  const off = (j: number) => Math.abs(tint[2 * j] - pr) + Math.abs(tint[2 * j + 1] - pg);
  // How far the background's tint is from the paper's. A brown desk is
  // far off, so tint alone tells shadowed paper from desk and the paper
  // may grow into deep shade. A gray or white desk under the same light
  // has the paper's tint, so only clearly brighter-than-desk counts.
  const offs: number[] = [];
  for (let i = 0; i < n; i += 3) if (v[i] <= cut) offs.push(off(i));
  offs.sort((a, b) => a - b);
  const deskOff = offs.length ? offs[offs.length >> 1] : 0;
  const byTint = deskOff >= 0.04;
  const tol = byTint ? Math.min(0.03, deskOff * 0.45) : 0.02;
  // Same tint as the desk: a shadow's edge is soft, the page's edge is
  // sharp, so the paper grows into shade but never across a sharp step.
  // How big the desk's own small steps run sets what counts as sharp.
  const steps: number[] = [];
  for (let i = 0; i < n - 1; i += 2) if (v[i] <= cut && (i + 1) % w) steps.push(Math.abs(raw[i + 1] - raw[i]));
  steps.sort((a, b) => a - b);
  const sharp = Math.max(8, 2.5 * (steps.length ? steps[Math.floor(steps.length * 0.9)] : 0));
  const pv: number[] = [];
  for (let i = 0; i < n; i += 3) if (v[i] > cut) pv.push(v[i]);
  pv.sort((a, b) => a - b);
  const paperLevel = pv[pv.length >> 1];
  const low = byTint ? Math.max(20, 0.5 * mean) : Math.max(20, 0.3 * paperLevel);
  const ok = (from: number, j: number) => v[j] > low && off(j) < tol && (byTint || Math.abs(raw[j] - raw[from]) < sharp);
  let strong = 0, strongEdge = 0;
  const onEdge = (i: number) => { const x = i % w, y = (i / w) | 0; return x === 0 || y === 0 || x === w - 1 || y === h - 1; };
  for (let i = 0; i < n; i++) if (mask[i]) { strong++; if (onEdge(i)) strongEdge++; }
  while (sp > 0) {
    const j = stack[--sp];
    const x = j % w;
    if (x > 0 && !mask[j - 1] && ok(j, j - 1)) { mask[j - 1] = 1; stack[sp++] = j - 1; }
    if (x < w - 1 && !mask[j + 1] && ok(j, j + 1)) { mask[j + 1] = 1; stack[sp++] = j + 1; }
    if (j >= w && !mask[j - w] && ok(j, j - w)) { mask[j - w] = 1; stack[sp++] = j - w; }
    if (j < n - w && !mask[j + w] && ok(j, j + w)) { mask[j + w] = 1; stack[sp++] = j + w; }
  }
  // Leaked onto the desk (it grew as big as the paper again, or out to
  // the photo's edge where the paper wasn't): keep the bright part only.
  let all = 0, allEdge = 0;
  for (let i = 0; i < n; i++) if (mask[i]) { all++; if (onEdge(i)) allEdge++; }
  if (all - strong > 0.8 * strong || allEdge > strongEdge + 0.02 * (2 * w + 2 * h)) {
    for (let i = 0; i < n; i++) mask[i] = v[i] > cut ? 1 : 0;
  }
  return mask;
}

/** Morphological close (grow then shrink by 1 px). Past the image edge
 *  counts as the pixel itself, so a page running off the photo keeps its
 *  edge. */
function closeMask(m: Uint8Array, w: number, h: number) {
  const tmp = new Uint8Array(m.length);
  pass3(m, tmp, w, h, true, true);
  pass3(tmp, m, w, h, false, true);
  pass3(m, tmp, w, h, true, false);
  pass3(tmp, m, w, h, false, false);
}

function pass3(src: Uint8Array, dst: Uint8Array, w: number, h: number, across: boolean, grow: boolean) {
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const b = src[i];
      const a = across ? (x > 0 ? src[i - 1] : b) : y > 0 ? src[i - w] : b;
      const c = across ? (x < w - 1 ? src[i + 1] : b) : y < h - 1 ? src[i + w] : b;
      dst[i] = grow ? a | b | c : a & b & c;
    }
  }
}

// ── 3. the page patch and its edge ──────────────────────────────────

/** The largest 4-connected bright patch, as its edge points: `sides` (the
 *  leftmost and rightmost pixel of each row, enough for the hull) and
 *  `all` (those plus the top and bottom pixel of each column, for fitting
 *  the top and bottom sides). Null when there is no real patch. */
function pageEdge(mask: Uint8Array, w: number, h: number): { sides: Pt[]; all: Pt[]; inside: Uint8Array } | null {
  const n = w * h;
  const labels = new Int32Array(n);
  const stack = new Int32Array(n);
  let next = 0, best = 0, bestArea = 0;
  for (let i = 0; i < n; i++) {
    if (!mask[i] || labels[i]) continue;
    next++;
    let sp = 0, area = 0;
    labels[i] = next;
    stack[sp++] = i;
    while (sp > 0) {
      const j = stack[--sp];
      area++;
      const x = j % w;
      if (x > 0 && mask[j - 1] && !labels[j - 1]) { labels[j - 1] = next; stack[sp++] = j - 1; }
      if (x < w - 1 && mask[j + 1] && !labels[j + 1]) { labels[j + 1] = next; stack[sp++] = j + 1; }
      if (j >= w && mask[j - w] && !labels[j - w]) { labels[j - w] = next; stack[sp++] = j - w; }
      if (j < n - w && mask[j + w] && !labels[j + w]) { labels[j + w] = next; stack[sp++] = j + w; }
    }
    if (area > bestArea) { bestArea = area; best = next; }
  }
  // Under 5% of the photo is a reflection or a scrap, not the page.
  if (!best || bestArea < n * 0.05) return null;

  const sides: Pt[] = [];
  for (let y = 0; y < h; y++) {
    let lo = -1, hi = -1;
    for (let x = 0; x < w; x++) {
      if (labels[y * w + x] === best) { if (lo < 0) lo = x; hi = x; }
    }
    if (lo >= 0) { sides.push({ x: lo, y }); if (hi !== lo) sides.push({ x: hi, y }); }
  }
  const all = sides.slice();
  for (let x = 0; x < w; x++) {
    let lo = -1, hi = -1;
    for (let y = 0; y < h; y++) {
      if (labels[y * w + x] === best) { if (lo < 0) lo = y; hi = y; }
    }
    if (lo >= 0) { all.push({ x, y: lo }); if (hi !== lo) all.push({ x, y: hi }); }
  }
  const inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = labels[i] === best ? 1 : 0;
  return { sides, all, inside };
}

// ── 4. hull and corners ─────────────────────────────────────────────

/** Convex hull, Andrew's monotone chain. Drops points on a straight run. */
function convexHull(points: Pt[]): Pt[] {
  const pts = points.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (pts.length < 3) return pts;
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Pt[] = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Four hull points: first the ones furthest toward each corner of the
 *  photo, then each moved, one at a time, to whichever hull point makes
 *  the quad biggest while it stays convex. A page is the biggest
 *  four-sided shape inside its own outline, so bumps (a thumb, a clip)
 *  lose to the real corners. */
function cornersOf(hull: Pt[]): Quad | null {
  let tl = 0, tr = 0, br = 0, bl = 0;
  for (let i = 1; i < hull.length; i++) {
    const p = hull[i];
    if (p.x + p.y < hull[tl].x + hull[tl].y) tl = i;
    if (p.x + p.y > hull[br].x + hull[br].y) br = i;
    if (p.x - p.y > hull[tr].x - hull[tr].y) tr = i;
    if (p.x - p.y < hull[bl].x - hull[bl].y) bl = i;
  }
  let idx = [tl, tr, br, bl];
  const quadOf = (ix: number[]) => ix.map((i) => hull[i]) as Quad;
  let area = polygonArea(quadOf(idx));
  for (let round = 0; round < 10; round++) {
    let grew = false;
    for (let k = 0; k < 4; k++) {
      for (let j = 0; j < hull.length; j++) {
        if (idx.includes(j)) continue;
        const trial = idx.slice();
        trial[k] = j;
        const q = quadOf(trial);
        const a = polygonArea(q);
        if (a > area + 1e-9 && isConvex(q)) { idx = trial; area = a; grew = true; }
      }
    }
    if (!grew) break;
  }
  const q = quadOf(idx);
  return isConvex(q) ? q : null;
}

// ── 5. fit the sides ────────────────────────────────────────────────

type Line = { cx: number; cy: number; dx: number; dy: number };

/** Fits a straight line to the edge points along the middle of each side
 *  and crosses neighbouring lines for the corners. Null (keep the rough
 *  corners) when a side has too few points or a corner would jump. */
function refineByLines(q: Quad, pts: Pt[]): Quad | null {
  const lines: Line[] = [];
  let perimeter = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k];
    const b = q[(k + 1) % 4];
    const len = dist(a, b);
    if (len < 8) return null;
    perimeter += len;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const tol = Math.max(1.5, len * 0.02);
    const near: Pt[] = [];
    for (const p of pts) {
      const dx = p.x - a.x, dy = p.y - a.y;
      const t = (dx * ux + dy * uy) / len;
      if (t < 0.12 || t > 0.88) continue; // keep clear of the corners
      if (Math.abs(dx * uy - dy * ux) <= tol) near.push(p);
    }
    lines.push(near.length >= 6 ? fitLine(near) : { cx: a.x, cy: a.y, dx: ux, dy: uy });
  }
  const maxShift = Math.max(3, (perimeter / 4) * 0.04);
  const out: Pt[] = [];
  for (let k = 0; k < 4; k++) {
    // Corner k sits where the side coming in (k-1 to k) meets the side going out (k to k+1).
    const p = intersect(lines[(k + 3) % 4], lines[k]);
    if (!p || dist(p, q[k]) > maxShift) return null;
    out.push(p);
  }
  const r = out as Quad;
  return isConvex(r) ? r : null;
}

/** Least-squares line (principal direction through the middle). */
function fitLine(pts: Pt[]): Line {
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= pts.length; cy /= pts.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) {
    const dx = p.x - cx, dy = p.y - cy;
    sxx += dx * dx; sxy += dx * dy; syy += dy * dy;
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { cx, cy, dx: Math.cos(angle), dy: Math.sin(angle) };
}

function intersect(a: Line, b: Line): Pt | null {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((b.cx - a.cx) * b.dy - (b.cy - a.cy) * b.dx) / den;
  return { x: a.cx + t * a.dx, y: a.cy + t * a.dy };
}

// ── 6. trace each side ──────────────────────────────────────────────

/** Points along a side where the page's edge was found sharp, with how
 *  far along the side (t) each sits. */
type EdgeHits = Array<{ t: number; p: Pt }>;
const HIT_STEPS = 48;

/** Along each side, at many points, looks out along the side's normal for
 *  where the page patch ends, then pins that down on the full-size photo
 *  at the steepest drop from paper to background. Where the patch ends at
 *  a soft change (a shadow's edge, not the paper's), there's no hit. */
function traceEdges(img: ImageDataLike, quad: Quad, inside: Uint8Array, w: number, h: number): EdgeHits[] {
  const { data, width: W, height: H } = img;
  const sx = W / w, sy = H / h;
  const inAt = (x: number, y: number) => {
    const ix = Math.round((x + 0.5) / sx - 0.5), iy = Math.round((y + 0.5) / sy - 0.5);
    return ix >= 0 && iy >= 0 && ix < w && iy < h && inside[iy * w + ix] === 1;
  };
  const score = (x: number, y: number) => {
    const xi = Math.min(W - 1, Math.max(0, Math.round(x))), yi = Math.min(H - 1, Math.max(0, Math.round(y)));
    const p = (yi * W + xi) * 4;
    const r = data[p], g = data[p + 1], b = data[p + 2];
    return 0.299 * r + 0.587 * g + 0.114 * b - 0.5 * (Math.max(r, g, b) - Math.min(r, g, b));
  };
  const cell = Math.max(sx, sy);
  return [0, 1, 2, 3].map((k) => {
    const a = quad[k], b = quad[(k + 1) % 4];
    const len = dist(a, b);
    const hits: EdgeHits = [];
    if (len < 40) return hits;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const nx = uy, ny = -ux; // away from the page
    const reach = Math.min(len * 0.15, 60 * cell);
    for (let j = 1; j < HIT_STEPS; j++) {
      const t = j / HIT_STEPS;
      const cx = a.x + (b.x - a.x) * t, cy = a.y + (b.y - a.y) * t;
      // Coarse: the outermost spot along the normal still on the page.
      let edge = NaN;
      for (let o = reach; o >= -reach; o -= cell * 0.5) {
        if (inAt(cx + nx * o, cy + ny * o)) { edge = o; break; }
      }
      if (!Number.isFinite(edge) || edge >= reach || edge <= -reach) continue;
      // Fine: the steepest drop within two small pixels of it, smoothed a
      // little along the side so print and grain don't decide it.
      let best = 0, at = edge;
      const prof: number[] = [];
      const o0 = edge - 2.5 * cell, o1 = edge + 2.5 * cell;
      for (let o = o0; o <= o1; o += 1) {
        let v = 0;
        for (let d = -2; d <= 2; d++) v += score(cx + nx * o + ux * d * 2, cy + ny * o + uy * d * 2);
        prof.push(v / 5);
      }
      for (let i = 2; i < prof.length - 2; i++) {
        const drop = prof[i - 2] - prof[i + 2];
        if (drop > best) { best = drop; at = o0 + i; }
      }
      if (best < 12) continue;
      hits.push({ t, p: { x: cx + nx * at, y: cy + ny * at } });
    }
    return hits;
  });
}

/** How each side bows (see bend.ts), from its hits. A side within a hair
 *  of straight is straight, so noise doesn't bend it. */
function bowsOf(quad: Quad, hits: EdgeHits[], W: number, H: number): Bows {
  const bows = [0, 1, 2, 3].map((k) => bowFromPoints(quad, k, hits[k].map((e) => e.p))) as Bows;
  return tidyBows(quad, bows, Math.max(3, 0.004 * Math.max(W, H)));
}

/** When a corner's end of a side has no sharp edge (the page there was
 *  lost in shade), the corner goes where the two sides meeting there
 *  cross, each side's line fitted to its sharp stretch. Only ever makes
 *  the page bigger, and only when both lines are well supported. Null
 *  when no corner needs it. */
function mendCorners(quad: Quad, hits: EdgeHits[], W: number, H: number): Quad | null {
  const within = (k: number, t0: number, t1: number) => hits[k].filter((e) => e.t >= t0 && e.t <= t1);
  const steps = (t0: number, t1: number) => Math.max(1, Math.round((t1 - t0) * HIT_STEPS));
  const out = quad.slice() as Quad;
  let moved = false;
  for (let k = 0; k < 4; k++) {
    // The side coming into corner k, and the side going out of it: each
    // one's line from its stretch away from the corner, and its stretch
    // next to the corner.
    const sides = [
      { side: (k + 3) % 4, far: [0, 0.55], end: [0.75, 1] },
      { side: k, far: [0.45, 1], end: [0, 0.25] },
    ].map(({ side, far, end }) => {
      const anchor = within(side, far[0], far[1]);
      const line = anchor.length >= 8 && anchor.length >= 0.5 * steps(far[0], far[1]) ? robustLine(anchor.map((e) => e.p)) : null;
      const len = dist(quad[side], quad[(side + 1) % 4]);
      const tol = Math.max(3, 0.01 * len);
      const near = within(side, end[0], end[1]);
      const onLine = line ? near.filter((e) => Math.abs((e.p.x - line.cx) * line.dy - (e.p.y - line.cy) * line.dx) <= tol).length : 0;
      return { line, cover: near.length / steps(end[0], end[1]), onLine: onLine / steps(end[0], end[1]) };
    });
    // Lost: next to the corner, a side has little sharp edge, and what it
    // has isn't on its own line (a bowed edge keeps plenty, so it stays).
    const lost = sides.some((e) => e.cover < 0.6 && e.onLine < 0.3);
    if (!lost || !sides[0].line || !sides[1].line) continue;
    const c = intersect(sides[0].line, sides[1].line);
    if (!c) continue;
    const slack = 0.02 * Math.max(W, H);
    if (c.x < -slack || c.y < -slack || c.x > W - 1 + slack || c.y > H - 1 + slack) continue;
    out[k] = { x: clamp(c.x, 0, W - 1), y: clamp(c.y, 0, H - 1) };
    moved = true;
  }
  if (!moved || !isConvex(out)) return null;
  // A real mend reaches out to take back the lost corner.
  if (polygonArea(out) < polygonArea(quad) * 1.01) return null;
  return out;
}

/** A line fitted to points, refitted twice without the ones well off it. */
function robustLine(pts: Pt[]): Line | null {
  let use = pts;
  let line = fitLine(use);
  for (let round = 0; round < 2; round++) {
    const off = use.map((p) => Math.abs((p.x - line.cx) * line.dy - (p.y - line.cy) * line.dx));
    const sorted = off.slice().sort((x, y) => x - y);
    const tol = Math.max(2, 2.5 * sorted[sorted.length >> 1]);
    const keep = use.filter((_, i) => off[i] <= tol);
    if (keep.length < 6) return null;
    use = keep;
    line = fitLine(use);
  }
  return line;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
