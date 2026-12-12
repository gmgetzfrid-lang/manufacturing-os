// Squares up and cleans a photographed page. Pure TypeScript on raw RGBA
// pixels (no DOM), written for a phone: typed arrays, the math inlined in
// the pixel loops, nothing allocated per pixel.

import { type Quad, homography } from "./geometry";
import { boxMean } from "./pixels";

export type ImageDataLike = { data: Uint8ClampedArray; width: number; height: number };

/** The quad's contents stretched onto a flat w x h image. Each output
 *  pixel is mapped back into the photo and read with bilinear sampling. */
export function warp(img: ImageDataLike, quad: Quad, w: number, h: number): ImageDataLike {
  const rect: Quad = [{ x: 0, y: 0 }, { x: w - 1, y: 0 }, { x: w - 1, y: h - 1 }, { x: 0, y: h - 1 }];
  const [a, b, c, d, e, f, g, hh, k] = homography(rect, quad);
  const src = img.data;
  const SW = img.width;
  const maxX = img.width - 1;
  const maxY = img.height - 1;
  const out = new Uint8ClampedArray(w * h * 4);
  let o = 0;
  for (let y = 0; y < h; y++) {
    // Along a row the map's top and bottom terms only grow by a constant,
    // so step them instead of multiplying for every pixel.
    let X = b * y + c;
    let Y = e * y + f;
    let Z = hh * y + k;
    for (let x = 0; x < w; x++, X += a, Y += d, Z += g, o += 4) {
      let sx = X / Z;
      let sy = Y / Z;
      if (!(sx >= 0)) sx = 0; else if (sx > maxX) sx = maxX; // !(>=) also catches NaN
      if (!(sy >= 0)) sy = 0; else if (sy > maxY) sy = maxY;
      const x0 = sx | 0;
      const y0 = sy | 0;
      const fx = sx - x0;
      const fy = sy - y0;
      const dx = x0 < maxX ? 4 : 0;
      const dy = y0 < maxY ? SW * 4 : 0;
      const p = (y0 * SW + x0) * 4;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      out[o] = src[p] * w00 + src[p + dx] * w10 + src[p + dy] * w01 + src[p + dx + dy] * w11;
      out[o + 1] = src[p + 1] * w00 + src[p + dx + 1] * w10 + src[p + dy + 1] * w01 + src[p + dx + dy + 1] * w11;
      out[o + 2] = src[p + 2] * w00 + src[p + dx + 2] * w10 + src[p + dy + 2] * w01 + src[p + dx + dy + 2] * w11;
      out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/** Black and white for forms: shadows and uneven light flattened out,
 *  paper pure white, ink dark, gray shading kept. It stays grayscale (not
 *  hard 1-bit) so light pencil and handwriting keep their shape. */
export function toDocument(img: ImageDataLike): ImageDataLike {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const light = lightField(img);
  // Each pixel over the light that falls on it: 1.0 is paper, wherever a
  // shadow falls; ink is well under. Grain from the shadows taken out,
  // desk showing at the rim set to paper, sharpened a touch, then kept as
  // ratio x 200 in a byte.
  const clean = quietGrain(ratioOf(data, w, h, light), w, h, light);
  rimOf(clean, w, h);
  const y = sharpenRatio(clean, w, h);
  const RATIO = 200;
  const ratio = new Uint8Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const q = Math.round(y[i] * RATIO);
    const v = q > 255 ? 255 : q < 0 ? 0 : q;
    ratio[i] = v;
    hist[v]++;
  }
  // Black point from the darkest 1% (the ink), kept within sane bounds so
  // a nearly blank page doesn't turn its paper grain into black specks.
  // White point a little under paper: faint grain and JPEG noise go white.
  let black = percentile(hist, n, 0.01) / RATIO;
  black = Math.min(0.5, Math.max(0.12, black));
  const white = 0.9;
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    const t = (v / RATIO - black) / (white - black);
    const c = t <= 0 ? 0 : t >= 1 ? 1 : t;
    // A gentle curve darkens the middle tones so pen strokes read bolder.
    lut[v] = Math.round(255 * Math.pow(c, 1.35));
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const v = lut[ratio[i]];
    out[p] = v;
    out[p + 1] = v;
    out[p + 2] = v;
    out[p + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

/** Color that reads like a scan, not a photo: the same shadow and light
 *  flattening as black and white, done for each color, so the paper comes
 *  out white everywhere (a yellow work light and a shadow both go) while
 *  red stamps, blue ink, highlighter and gray shading keep their color. */
export function toColor(img: ImageDataLike): ImageDataLike {
  const { data, width: w, height: h } = img;
  const n = w * h;
  const light = lightField(img);
  // Only the brightness is kept as a full-size plane. Each color over its
  // light is worked out pixel by pixel where it is used, from the same
  // row-blended light: three more planes this size are too much for a phone.
  const rows = lightRows(w, light);
  const yr = brightnessOver(data, w, h, rows);
  // Grain lifted with the shadows is smoothed out of the brightness first;
  // the change reaches each color through `lift` below.
  const clean = quietGrain(yr, w, h, light);
  const rim = rimOf(clean, w, h);
  const ys = sharpenRatio(clean, w, h);
  const floor = colorNoise(yr, data, w, h, light, rows);

  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i += 4) { const v = Math.round(ys[i] * 200); hist[v > 255 ? 255 : v < 0 ? 0 : v]++; }
  let black = percentile(hist, Math.ceil(n / 4), 0.005) / 200;
  black = Math.min(0.35, Math.max(0.04, black));
  const white = 0.92;
  // The tone curve as a table (a power per color per pixel is slow on a phone).
  const STEPS = 4096;
  const curve = new Float32Array(STEPS + 1);
  for (let k = 0; k <= STEPS; k++) curve[k] = Math.pow(k / STEPS, 1.2);
  const span = STEPS / (white - black);
  const tone = (v: number) => { const t = (v - black) * span; return t <= 0 ? 0 : t >= STEPS ? 1 : curve[t | 0]; };
  const out = new Uint8ClampedArray(n * 4);
  const { gw, gh, f } = light;
  const cellX = new Int32Array(w);
  for (let x = 0; x < w; x++) cellX[x] = Math.min(gw - 1, (x / f) | 0);
  const { row: lrow, x0: lx0, x1: lx1, fx: lfx } = rows;
  for (let yy = 0, i = 0, p = 0; yy < h; yy++) {
    rows.at(yy);
    const row = Math.min(gh - 1, (yy / f) | 0) * gw;
    for (let x = 0; x < w; x++, i++, p += 4) {
      // The grain cleanup and sharpening are worked out on brightness and
      // added to each color.
      const y = yr[i];
      const lift = ys[i] - y;
      // Each color over its light, rounded as when it was kept in a plane.
      const ga = lx0[x], gb = lx1[x], gf = lfx[x];
      let l1 = lrow[ga + 1] + (lrow[gb + 1] - lrow[ga + 1]) * gf;
      let l2 = lrow[ga + 2] + (lrow[gb + 2] - lrow[ga + 2]) * gf;
      let l3 = lrow[ga + 3] + (lrow[gb + 3] - lrow[ga + 3]) * gf;
      if (l1 < 4) l1 = 4;
      if (l2 < 4) l2 = 4;
      if (l3 < 4) l3 = 4;
      let dr = Math.fround(data[p] / l1) - y, dg = Math.fround(data[p + 1] / l2) - y, db = Math.fround(data[p + 2] / l3) - y;
      if (rim && rim[i]) dr = dg = db = 0;
      // Color no stronger than the shadow's color noise goes; real color
      // (a stamp, ink, highlighter) is far stronger and stays.
      if (floor) {
        const a = dr < 0 ? -dr : dr, b = dg < 0 ? -dg : dg, c = db < 0 ? -db : db;
        const d = a > b ? (a > c ? a : c) : b > c ? b : c;
        const t = floor[row + cellX[x]];
        if (d < 2 * t) { const keep = d <= t ? 0 : (d - t) / t; dr *= keep; dg *= keep; db *= keep; }
      }
      const base = y + lift;
      const r = tone(base + dr), g = tone(base + dg), b = tone(base + db);
      // Colors from a phone come out washed: a little more saturation, so a
      // red stamp reads red. Paper (near white) is left alone.
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      const k = 1.15;
      out[p] = 255 * (l + (r - l) * k);
      out[p + 1] = 255 * (l + (g - l) * k);
      out[p + 2] = 255 * (l + (b - l) * k);
      out[p + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/** As shot, for a page that is a picture (a photo, or a datasheet with
 *  pictures on it): the light's color evened out and a mild stretch from
 *  the darkest part to the brightest, each color through one table. No
 *  light is divided out, so the smooth tones inside a picture stay as
 *  they were. */
export function toPhoto(img: ImageDataLike): ImageDataLike {
  const { data, width: w, height: h } = img;
  const n = w * h;
  // Every 4th pixel is plenty for averages and percentiles.
  let sr = 0, sg = 0, sb = 0;
  for (let p = 0; p < data.length; p += 16) {
    const r = data[p], g = data[p + 1], b = data[p + 2];
    const l = (r * 77 + g * 150 + b * 29) >> 8;
    if (l < 24 || l > 250) continue; // ink and blown highlights say nothing about the light
    sr += r; sg += g; sb += b;
  }
  let kr = 1, kg = 1, kb = 1;
  if (sr > 0 && sg > 0 && sb > 0) {
    const m = (sr + sg + sb) / 3;
    // Capped, so a page that really is colored doesn't swing too far.
    kr = Math.min(1.4, Math.max(0.7, m / sr));
    kg = Math.min(1.4, Math.max(0.7, m / sg));
    kb = Math.min(1.4, Math.max(0.7, m / sb));
  }

  const hist = new Uint32Array(256);
  let count = 0;
  for (let p = 0; p < data.length; p += 16) {
    const l = Math.round(0.299 * data[p] * kr + 0.587 * data[p + 1] * kg + 0.114 * data[p + 2] * kb);
    hist[l > 255 ? 255 : l]++;
    count++;
  }
  let lo = Math.min(48, percentile(hist, count, 0.005));
  let hi = Math.max(170, percentile(hist, count, 0.995));
  if (hi - lo < 32) { lo = 0; hi = 255; }
  const span = 255 / (hi - lo);

  const lr = new Uint8ClampedArray(256), lg = new Uint8ClampedArray(256), lb = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    lr[v] = (v * kr - lo) * span;
    lg[v] = (v * kg - lo) * span;
    lb[v] = (v * kb - lo) * span;
  }
  const out = new Uint8ClampedArray(n * 4);
  for (let p = 0; p < out.length; p += 4) {
    out[p] = lr[data[p]];
    out[p + 1] = lg[data[p + 1]];
    out[p + 2] = lb[data[p + 2]];
    out[p + 3] = 255;
  }
  return { data: out, width: w, height: h };
}

// ── the light on the page ────────────────────────────────────────────

/** How much light falls on each part of the page, as brightness on a
 *  grid of `f` px cells plus the light's color (each channel's share of
 *  the paper's brightness), on the same grid.
 *
 *  Light and print are told apart by their edges. The light changes
 *  softly, even at a shadow's edge (a phone or hand over the page throws
 *  a blurred shadow); print changes at once (a gray header cell, a black
 *  logo, a photo). So, on the paper's brightness with the writing taken
 *  out:
 *    1. every step between neighbouring cells is read as light, unless it
 *       happens within a couple of cells while the brightness on either
 *       side is level: that's print, so the light is taken as the same on
 *       both sides;
 *    2. a sharp step can also be light: a hard shadow (a lamp close by),
 *       or a fold, one panel leaning away from the light. Those are told
 *       from print by where the darker part ends. Print is closed in by
 *       paper (a printer leaves a margin). Shade and a folded panel run
 *       out to the page's border. So a large, even part of the page that
 *       sharp steps cut off and that reaches the border is paper in a
 *       different light, and its step counts as light (hardShade);
 *    3. the light is rebuilt from those steps (a least-squares fit, solved
 *       on a coarser grid), then set so the paper comes out at 1.0.
 *  A shadow is in the light, so it's divided out; a gray box isn't, so
 *  it stays gray. */
export type LightField = { level: Float32Array; tint: [Float32Array, Float32Array, Float32Array]; gw: number; gh: number; f: number };

export function lightField(img: ImageDataLike): LightField {
  const { data, width: w, height: h } = img;
  const f = Math.max(1, Math.round(Math.min(w, h) / 425));
  const gw = Math.ceil(w / f);
  const gh = Math.ceil(h / f);
  const N = gw * gh;
  // Per cell: the middle brightness, not the brightest pixel. In a shadow
  // a phone's grain is strong, and the brightest pixel there is grain: the
  // light would read too bright and the paper come out gray. To calm the
  // grain further (the "close" below picks maxima, which grain inflates):
  // pixels averaged in 2x2 blocks first, the middle taken over a window
  // twice the cell's size, then the middle of each 3x3 of cells. Middles
  // keep the sharp edge of print where it is; writing covering less than
  // half a window is passed over, and the close takes out the rest.
  const bw = w >> 1, bh = h >> 1;
  const bin = new Float32Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const p = (2 * y * w + 2 * x) * 4, q = p + w * 4;
      bin[y * bw + x] = (0.299 * (data[p] + data[p + 4] + data[q] + data[q + 4]) +
        0.587 * (data[p + 1] + data[p + 5] + data[q + 1] + data[q + 5]) +
        0.114 * (data[p + 2] + data[p + 6] + data[q + 2] + data[q + 6])) * 0.25;
    }
  }
  const raw = new Float32Array(N);
  const buf = new Float32Array((f + 2) * (f + 2));
  for (let gy = 0; gy < gh; gy++) {
    const y0 = Math.max(0, Math.floor((gy * f - f / 2) / 2)), y1 = Math.min(bh, Math.max(y0 + 1, Math.floor((gy * f + 1.5 * f) / 2)));
    for (let gx = 0; gx < gw; gx++) {
      const x0 = Math.max(0, Math.floor((gx * f - f / 2) / 2)), x1 = Math.min(bw, Math.max(x0 + 1, Math.floor((gx * f + 1.5 * f) / 2)));
      let k = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) buf[k++] = bin[y * bw + x];
      raw[gy * gw + gx] = k ? middle(buf, k) : 0;
    }
  }
  const top = new Float32Array(N);
  for (let gy = 0; gy < gh; gy++) {
    const r0 = (gy > 0 ? gy - 1 : 0) * gw, r1 = gy * gw, r2 = (gy < gh - 1 ? gy + 1 : gy) * gw;
    for (let gx = 0; gx < gw; gx++) {
      const xl = gx > 0 ? gx - 1 : 0, xr = gx < gw - 1 ? gx + 1 : gx;
      top[r1 + gx] = median9(raw[r0 + xl], raw[r0 + gx], raw[r0 + xr], raw[r1 + xl], raw[r1 + gx], raw[r1 + xr], raw[r2 + xl], raw[r2 + gx], raw[r2 + xr]);
    }
  }
  // Writing out: a "close" (brightest then darkest over a window) fills
  // in dark marks narrower than the window, and leaves bigger shapes, and
  // the edges of shadows, where they are.
  const wr = Math.max(2, Math.round(14 / f));
  const closed = minFilter(maxFilter(top, gw, gh, wr), gw, gh, wr);
  const lg = new Float32Array(N);
  for (let i = 0; i < N; i++) lg[i] = Math.log(Math.max(4, closed[i]));

  // 1. Steps read as light, or as print (set to zero).
  const long = 4; // cells each side for the "is it level either side" check
  const gxs = new Float32Array(N), gys = new Float32Array(N);
  // Which steps are sharp (1): print, or the hard edge of a shadow or a
  // fold. hardShade tells those apart, below.
  const sx = new Uint8Array(N), sy = new Uint8Array(N);
  let sharp = false, sharpN = 0;
  const crisp = (a: Float32Array, i: number, stride: number, at: number, len: number) => {
    // The step from cell i to the next, at position `at` along a line of `len`.
    sharp = false;
    const g = a[i + stride] - a[i];
    const lo = Math.max(0, at - long), hi = Math.min(len - 1, at + 1 + long);
    const whole = a[i + (hi - at) * stride] - a[i - (at - lo) * stride];
    if (Math.abs(whole) < 0.06) return g;
    const p = at > 0 ? a[i] - a[i - stride] : 0;
    const q = at + 2 < len ? a[i + 2 * stride] - a[i + stride] : 0;
    const near = Math.max(Math.abs(g), Math.abs(g + p), Math.abs(g + q));
    sharp = near >= 0.65 * Math.abs(whole) && Math.sign(g) === Math.sign(whole);
    return g;
  };
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw - 1; x++) { const i = y * gw + x; gxs[i] = crisp(lg, i, 1, x, gw); if (sharp) { sx[i] = 1; sharpN++; } }
  for (let y = 0; y < gh - 1; y++) for (let x = 0; x < gw; x++) { const i = y * gw + x; gys[i] = crisp(lg, i, gw, y, gh); if (sharp) { sy[i] = 1; sharpN++; } }
  // Sharp steps are print (set to zero: the light is the same both sides),
  // unless they are the edge of a hard shadow or a fold. `lift` is then how
  // much dimmer each cell's light is for it (log), put back after the fit.
  const lift = sharpN ? hardShade(lg, gxs, gys, sx, sy, gw, gh) : null;

  // 2. Rebuilt on a grid `c` times coarser (the light is smooth, and it
  // keeps the solve quick on a phone), then brought back up.
  const c = 3;
  const cw = Math.ceil(gw / c), ch = Math.ceil(gh / c);
  const cgx = new Float32Array(cw * ch), cgy = new Float32Array(cw * ch);
  // The coarse step is the sum of the fine steps along a line through the
  // block's middle row (or column): the fine choices carry over.
  for (let Y = 0; Y < ch; Y++) {
    const y = Math.min(gh - 1, Y * c + (c >> 1));
    for (let X = 0; X < cw - 1; X++) {
      let s = 0;
      for (let x = X * c + (c >> 1); x < Math.min(gw - 1, (X + 1) * c + (c >> 1)); x++) s += gxs[y * gw + x];
      cgx[Y * cw + X] = s;
    }
  }
  for (let X = 0; X < cw; X++) {
    const x = Math.min(gw - 1, X * c + (c >> 1));
    for (let Y = 0; Y < ch - 1; Y++) {
      let s = 0;
      for (let y = Y * c + (c >> 1); y < Math.min(gh - 1, (Y + 1) * c + (c >> 1)); y++) s += gys[y * gw + x];
      cgy[Y * cw + X] = s;
    }
  }
  const start = new Float32Array(cw * ch);
  for (let Y = 0; Y < ch; Y++) for (let X = 0; X < cw; X++) {
    const i = Math.min(gh - 1, Y * c + (c >> 1)) * gw + Math.min(gw - 1, X * c + (c >> 1));
    start[Y * cw + X] = lg[i] - (lift ? lift[i] : 0);
  }
  const coarse = integrate(cgx, cgy, cw, ch, start);

  // Back to the fine grid, and set so the paper is 1.0: the brightest
  // common level of (paper over light) is paper.
  const L = new Float32Array(N);
  for (let y = 0; y < gh; y++) {
    const fy = Math.min(ch - 1, Math.max(0, (y - (c >> 1)) / c));
    const y0 = fy | 0, y1 = Math.min(ch - 1, y0 + 1), ty = fy - y0;
    for (let x = 0; x < gw; x++) {
      const fx = Math.min(cw - 1, Math.max(0, (x - (c >> 1)) / c));
      const x0 = fx | 0, x1 = Math.min(cw - 1, x0 + 1), tx = fx - x0;
      const a = coarse[y0 * cw + x0] + (coarse[y0 * cw + x1] - coarse[y0 * cw + x0]) * tx;
      const b = coarse[y1 * cw + x0] + (coarse[y1 * cw + x1] - coarse[y1 * cw + x0]) * tx;
      L[y * gw + x] = a + (b - a) * ty;
    }
  }
  if (lift) {
    // A hard shadow's or a fold's own step goes back in here, at the cell
    // it happens: the fit above is smooth and would smear it. What the
    // coarse fit rounded off beside the edge is sharpened first.
    sharpen(L, gxs, gys, lift, gw, gh);
    for (let i = 0; i < N; i++) L[i] += lift[i];
  }
  const hist = new Uint32Array(512);
  for (let i = 0; i < N; i++) { const v = Math.round((lg[i] - L[i]) * 100) + 256; hist[v < 0 ? 0 : v > 511 ? 511 : v]++; }
  const off = (percentile(hist, N, 0.85) - 256) / 100;
  const level = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    // The light is never dimmer than the paper's own brightness there.
    level[i] = Math.max(closed[i], Math.exp(L[i] + off));
  }
  if (lift) {
    // Except along a hard edge. There both lights fall inside one cell,
    // and between two cells the light is blended, so paper just inside
    // the shade would be read under too bright a light and leave a gray
    // line down the edge. Paper beside the edge takes the dimmer light:
    // both sides then come out white. Print there keeps its own.
    for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
      const i = y * gw + x;
      let lo = L[i], edge = false;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= gh) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= gw) continue;
          const j = yy * gw + xx;
          if (lift[j] !== lift[i]) { edge = true; if (L[j] < lo) lo = L[j]; }
        }
      }
      if (edge && closed[i] >= 0.9 * Math.exp(L[i] + off)) level[i] = Math.exp(lo + off);
    }
  }

  // The light's color: each channel's share of brightness on the paper,
  // averaged widely (it changes slowly), leaving out colored print such
  // as highlighter.
  const sums = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  const cnt = new Float32Array(N);
  for (let gy = 0; gy < gh; gy++) {
    const y1 = Math.min(h, (gy + 1) * f);
    for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx;
      const x1 = Math.min(w, (gx + 1) * f);
      const bar = 0.9 * top[i];
      for (let y = gy * f; y < y1; y++) {
        for (let x = gx * f, p = (y * w + x) * 4; x < x1; x++, p += 4) {
          const l = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          if (l < bar || l < 8) continue;
          const inv = 1 / l;
          sums[0][i] += data[p] * inv; sums[1][i] += data[p + 1] * inv; sums[2][i] += data[p + 2] * inv; cnt[i]++;
        }
      }
    }
  }
  const paper = new Float32Array(N);
  const share: Float32Array[] = [new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  for (let i = 0; i < N; i++) {
    if (cnt[i] > 0 && closed[i] >= 0.9 * level[i]) {
      paper[i] = 1;
      for (let k = 0; k < 3; k++) share[k][i] = sums[k][i] / cnt[i];
    }
  }
  // The usual paper color, then cells far from it (colored print) left out.
  const med = [0, 1, 2].map((k) => medianOf(share[k], paper));
  for (let i = 0; i < N; i++) {
    if (!paper[i]) continue;
    let d = 0;
    for (let k = 0; k < 3; k++) d = Math.max(d, Math.abs(share[k][i] - med[k]));
    if (d > 0.07) paper[i] = 0;
  }
  const r = Math.max(2, Math.round(gw / 12));
  const tint = [0, 1, 2].map((k) => {
    const m = windowMean(share[k], paper, gw, gh, r);
    for (let i = 0; i < N; i++) if (Number.isNaN(m[i])) m[i] = med[k];
    return m;
  }) as [Float32Array, Float32Array, Float32Array];
  return { level, tint, gw, gh, f };
}

/** The most a sharp step may dim the light and still be a shadow (log:
 *  down to about 30% of the light beside it). Darker than that is print. */
const SHADE_DEEPEST = 1.2;
/** How even paper in one light is, cell to cell (log), with its writing
 *  taken out. A picture is rougher, and is never read as shade. */
const SHADE_EVEN = 0.03;
/** A step this big between two cells (log) parts them, sharp by the test
 *  above or not. Where a shadow's edge meets print, that test sees two
 *  edges at once and passes neither; where the edge turns soft, it sees
 *  none. Either way the shade would join the lit paper through the gap.
 *  Light that only drifts across a page changes far less than this from
 *  one cell to the next. */
const SHADE_CUT = 0.012;

/** Tells the hard edge of a shadow or a fold from print, among the sharp
 *  steps (sx, sy: 1 where the step from a cell to the one on its right,
 *  or below, is sharp).
 *
 *  The sharp steps, and any step too big for drifting light, cut the page
 *  into parts. A part that is large, even, and reaches the page's border
 *  is paper in its own light: lit paper, paper in a hard shadow, the far
 *  panel of a fold. Anything else is print (a gray box, a logo, a thick
 *  rule, a picture), closed in by the paper it is printed on, and takes
 *  the light of the paper around it. So does a straight strip right
 *  across the page (a shaded table row the crop cut through).
 *
 *  A step between two parts of paper is light when it is about as deep
 *  all along their shared edge. Its size comes back as each cell's `lift`
 *  (log, 0 for the largest part), and only what is left of it stays in
 *  the steps, so the smooth fit never has to follow a hard edge. Every
 *  other sharp step is set to zero, as print. Returns null when no hard
 *  light edge is found: then every sharp step is print, and the page
 *  comes out exactly as it did before this was added.
 *
 *  Known limits: a gray band printed out to the page's edge on three
 *  sides reads as a folded panel and comes out white; a hard edge whose
 *  shadow thins to nothing along its length stays gray. */
function hardShade(lg: Float32Array, gxs: Float32Array, gys: Float32Array, sx: Uint8Array, sy: Uint8Array, gw: number, gh: number): Float32Array | null {
  const N = gw * gh;
  const allPrint = () => {
    for (let i = 0; i < N; i++) { if (sx[i]) gxs[i] = 0; if (sy[i]) gys[i] = 0; }
    return null;
  };
  // The parts: cells joined by steps that are neither sharp nor big.
  const cutX = new Uint8Array(N), cutY = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    cutX[i] = sx[i] || Math.abs(gxs[i]) > SHADE_CUT ? 1 : 0;
    cutY[i] = sy[i] || Math.abs(gys[i]) > SHADE_CUT ? 1 : 0;
  }
  const part = new Int32Array(N).fill(-1);
  const area: number[] = [], rim: number[] = [], rough: number[] = [], strip: boolean[] = [];
  const stack = new Int32Array(N);
  for (let s = 0; s < N; s++) {
    if (part[s] >= 0) continue;
    const k = area.length;
    let top = 0, a = 0, r = 0, sum = 0, n = 0;
    let xa = gw, xb = -1, ya = gh, yb = -1;
    stack[top++] = s; part[s] = k;
    while (top) {
      const i = stack[--top];
      const x = i % gw, y = (i / gw) | 0;
      a++;
      if (x < xa) xa = x;
      if (x > xb) xb = x;
      if (y < ya) ya = y;
      if (y > yb) yb = y;
      if (x === 0 || y === 0 || x === gw - 1 || y === gh - 1) r++;
      if (x < gw - 1 && !cutX[i]) { sum += Math.abs(gxs[i]); n++; if (part[i + 1] < 0) { part[i + 1] = k; stack[top++] = i + 1; } }
      if (x > 0 && !cutX[i - 1] && part[i - 1] < 0) { part[i - 1] = k; stack[top++] = i - 1; }
      if (y < gh - 1 && !cutY[i]) { sum += Math.abs(gys[i]); n++; if (part[i + gw] < 0) { part[i + gw] = k; stack[top++] = i + gw; } }
      if (y > 0 && !cutY[i - gw] && part[i - gw] < 0) { part[i - gw] = k; stack[top++] = i - gw; }
    }
    area.push(a); rim.push(r); rough.push(n ? sum / n : 0);
    // A straight strip from one side of the page to the other, square to
    // it, with paper beyond both its long sides: a printed band the crop
    // cut through (a table's shaded row). A shadow lies at a slant.
    const full = a >= 0.9 * (xb - xa + 1) * (yb - ya + 1);
    const across = xa <= 1 && xb >= gw - 2 && ya > 1 && yb < gh - 2;
    const down = ya <= 1 && yb >= gh - 2 && xa > 1 && xb < gw - 2;
    strip.push(full && (across || down));
  }
  const K = area.length;
  if (K < 2) return allPrint();
  // Paper in its own light: large, even, and out to the border.
  const minArea = Math.max(60, 0.015 * N);
  const open = new Uint8Array(K);
  let opens = 0, ref = -1;
  for (let k = 0; k < K; k++) {
    if (area[k] >= minArea && rim[k] >= 8 && rough[k] <= SHADE_EVEN && !strip[k]) {
      open[k] = 1; opens++;
      if (ref < 0 || area[k] > area[ref]) ref = k;
    }
  }
  if (opens < 2) return allPrint();
  // The step between each two such parts that meet: the middle of the
  // steps across their shared edge (the higher-numbered part less the
  // lower). They meet side by side, or across the few half-lit cells of
  // the edge itself (a shadow's edge is a few pixels wide in a photo).
  const edges = new Map<number, number[]>();
  const reach = 4;
  const look = (i: number, a: number, stride: number, room: number) => {
    for (let k = 1; k <= reach && k <= room; k++) {
      const j = i + k * stride;
      const b = part[j];
      if (b === a) return;
      if (!open[b]) { if (area[b] >= minArea) return; continue; }
      const key = a < b ? a * K + b : b * K + a;
      let list = edges.get(key);
      if (!list) edges.set(key, (list = []));
      list.push(a < b ? lg[j] - lg[i] : lg[i] - lg[j]);
      return;
    }
  };
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    const a = part[i];
    if (!open[a]) continue;
    look(i, a, 1, gw - 1 - x);
    look(i, a, gw, gh - 1 - y);
  }
  const links: Array<[number, number, number]> = [];
  for (const [key, list] of edges) {
    if (list.length < 6) continue;
    list.sort((p, q) => p - q);
    const d = list[list.length >> 1];
    if (Math.abs(d) < 0.06 || Math.abs(d) > SHADE_DEEPEST) continue;
    // A shadow is about as deep all along its edge. A picture's edge is
    // not (light here, dark there), and stays print.
    const spread = list[(list.length * 3) >> 2] - list[list.length >> 2];
    if (spread > Math.max(0.08, 0.3 * Math.abs(d))) continue;
    links.push([Math.floor(key / K), key % K, d]);
  }
  if (!links.length) return allPrint();
  // Each part's light against the largest part's, walking out from it.
  const off = new Float32Array(K);
  const lit = new Uint8Array(K);
  lit[ref] = 1;
  let grew = true, lights = 1;
  while (grew) {
    grew = false;
    for (const [a, b, d] of links) {
      if (lit[a] && !lit[b]) { off[b] = off[a] + d; lit[b] = 1; lights++; grew = true; }
      else if (lit[b] && !lit[a]) { off[a] = off[b] - d; lit[a] = 1; lights++; grew = true; }
    }
  }
  if (lights < 2) return allPrint();
  // Print takes the light of the paper round it: the part it shares the
  // most edge with. A sliver along a shadow's edge, between two lights
  // about equally, takes the dimmer (the paper there then comes out
  // white, where the brighter would leave a gray line).
  const host = new Int32Array(K).fill(-1);
  for (let k = 0; k < K; k++) if (lit[k]) host[k] = k;
  const beside = new Map<number, Map<number, number>>();
  const touch = (a: number, b: number) => {
    if (a === b) return;
    if (!lit[a]) { let m = beside.get(a); if (!m) beside.set(a, (m = new Map())); m.set(b, (m.get(b) ?? 0) + 1); }
    if (!lit[b]) { let m = beside.get(b); if (!m) beside.set(b, (m = new Map())); m.set(a, (m.get(a) ?? 0) + 1); }
  };
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (cutX[i] && x < gw - 1) touch(part[i], part[i + 1]);
    if (cutY[i] && y < gh - 1) touch(part[i], part[i + gw]);
  }
  let waiting = true;
  while (waiting) {
    waiting = false;
    for (const [k, near] of beside) {
      if (host[k] >= 0) continue;
      const by = new Map<number, number>();
      for (const [n, cnt] of near) { const h = host[n]; if (h >= 0) by.set(h, (by.get(h) ?? 0) + cnt); }
      if (!by.size) continue;
      let best = -1, bestN = 0, next = -1, nextN = 0;
      for (const [h, cnt] of by) {
        if (cnt > bestN) { next = best; nextN = bestN; best = h; bestN = cnt; }
        else if (cnt > nextN) { next = h; nextN = cnt; }
      }
      host[k] = next >= 0 && nextN >= 0.6 * bestN && off[next] < off[best] ? next : best;
      waiting = true;
    }
  }
  // The steps. A sharp one between two lights keeps what is left once the
  // edge's own step is taken out (a shadow a little deeper at one end);
  // any other sharp one is print, zero. A big step the test did not call
  // sharp stays light, as it always was, less the edge's step where it
  // crosses from one light into another (the lift carries that part).
  const left = (a: number, b: number, g: number, wasSharp: number) => {
    const ha = host[a], hb = host[b];
    const across = ha >= 0 && hb >= 0 && ha !== hb ? off[hb] - off[ha] : 0;
    if (!wasSharp) return g - across;
    if (a === b || !lit[a] || !lit[b]) return 0;
    const r = g - across;
    return r > 0.2 ? 0.2 : r < -0.2 ? -0.2 : r;
  };
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if (cutX[i]) gxs[i] = x < gw - 1 ? left(part[i], part[i + 1], gxs[i], sx[i]) : 0;
    if (cutY[i]) gys[i] = y < gh - 1 ? left(part[i], part[i + gw], gys[i], sy[i]) : 0;
  }
  const lift = new Float32Array(N);
  for (let i = 0; i < N; i++) { const h = host[part[i]]; if (h >= 0) lift[i] = off[h]; }
  return lift;
}

/** Beside a hard light edge the coarse fit is too smooth (it is solved on
 *  a grid three times coarser). This brings the cells near the edge to
 *  the fine steps' own least-squares answer: a few passes back and forth,
 *  each cell set from its neighbours and the steps to them. Cells away
 *  from the edge stay as they are. */
function sharpen(u: Float32Array, gxs: Float32Array, gys: Float32Array, lift: Float32Array, gw: number, gh: number): void {
  const N = gw * gh;
  const R = 6;
  const edge = new Float32Array(N);
  let any = false;
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
    const i = y * gw + x;
    if ((x < gw - 1 && lift[i + 1] !== lift[i]) || (y < gh - 1 && lift[i + gw] !== lift[i])) { edge[i] = 1; any = true; }
  }
  if (!any) return;
  const near = maxFilter(edge, gw, gh, R);
  const cells: number[] = [];
  for (let i = 0; i < N; i++) if (near[i] > 0) cells.push(i);
  const set = (i: number) => {
    const x = i % gw, y = (i / gw) | 0;
    let s = 0, n = 0;
    if (x > 0) { s += u[i - 1] + gxs[i - 1]; n++; }
    if (x < gw - 1) { s += u[i + 1] - gxs[i]; n++; }
    if (y > 0) { s += u[i - gw] + gys[i - gw]; n++; }
    if (y < gh - 1) { s += u[i + gw] - gys[i]; n++; }
    if (n) u[i] = s / n;
  };
  for (let pass = 0; pass < 12; pass++) {
    for (let k = 0; k < cells.length; k++) set(cells[k]);
    for (let k = cells.length - 1; k >= 0; k--) set(cells[k]);
  }
}

/** Each pixel's brightness over the light that falls on it, read from the
 *  light field with bilinear blending. */
function ratioOf(data: Uint8ClampedArray, w: number, h: number, light: LightField): Float32Array {
  const { level, gw, gh, f } = light;
  const out = new Float32Array(w * h);
  const gx0 = new Int32Array(w), gx1 = new Int32Array(w), gfx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / f - 0.5));
    gx0[x] = gx | 0;
    gx1[x] = Math.min(gw - 1, gx0[x] + 1);
    gfx[x] = gx - gx0[x];
  }
  const grid = level;
  for (let y = 0, i = 0; y < h; y++) {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / f - 0.5));
    const r0 = (gy | 0) * gw;
    const r1 = Math.min(gh - 1, (gy | 0) + 1) * gw;
    const fy = gy - (gy | 0);
    for (let x = 0; x < w; x++, i++) {
      const a = grid[r0 + gx0[x]] + (grid[r0 + gx1[x]] - grid[r0 + gx0[x]]) * gfx[x];
      const b = grid[r1 + gx0[x]] + (grid[r1 + gx1[x]] - grid[r1 + gx0[x]]) * gfx[x];
      const lv = a + (b - a) * fy;
      const p = i * 4;
      const v = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
      out[i] = v / (lv > 4 ? lv : 4);
    }
  }
  return out;
}

/** The light and its three colors, blended down to one row of the page at
 *  a time: `at(y)` fills `row` for row y. Across the row, for pixel x:
 *  `row[x0[x] + c] + (row[x1[x] + c] - row[x0[x] + c]) * fx[x]`, with c = 0
 *  for the light and 1, 2, 3 for its red, green and blue. */
type LightRows = { row: Float32Array; x0: Int32Array; x1: Int32Array; fx: Float32Array; at: (y: number) => void };

function lightRows(w: number, light: LightField): LightRows {
  const { level, tint, gw, gh, f } = light;
  // One grid holding the light and its three colors side by side.
  const G = new Float32Array(level.length * 4);
  for (let i = 0; i < level.length; i++) {
    G[4 * i] = level[i];
    G[4 * i + 1] = level[i] * tint[0][i];
    G[4 * i + 2] = level[i] * tint[1][i];
    G[4 * i + 3] = level[i] * tint[2][i];
  }
  const x0 = new Int32Array(w), x1 = new Int32Array(w), fx = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const gx = Math.min(gw - 1, Math.max(0, (x + 0.5) / f - 0.5));
    x0[x] = (gx | 0) * 4;
    x1[x] = Math.min(gw - 1, (gx | 0) + 1) * 4;
    fx[x] = gx - (gx | 0);
  }
  const row = new Float32Array(gw * 4);
  const at = (y: number) => {
    const gy = Math.min(gh - 1, Math.max(0, (y + 0.5) / f - 0.5));
    const r0 = (gy | 0) * gw * 4;
    const r1 = Math.min(gh - 1, (gy | 0) + 1) * gw * 4;
    const fy = gy - (gy | 0);
    for (let k = 0; k < gw * 4; k++) row[k] = G[r0 + k] + (G[r1 + k] - G[r0 + k]) * fy;
  };
  return { row, x0, x1, fx, at };
}

/** Each pixel's brightness over the light that falls on it, as one plane. */
function brightnessOver(data: Uint8ClampedArray, w: number, h: number, rows: LightRows): Float32Array {
  const { row, x0, x1, fx } = rows;
  const out = new Float32Array(w * h);
  for (let y = 0, i = 0, p = 0; y < h; y++) {
    rows.at(y);
    for (let x = 0; x < w; x++, i++, p += 4) {
      const a = x0[x];
      let l0 = row[a] + (row[x1[x]] - row[a]) * fx[x];
      if (l0 < 4) l0 = 4;
      out[i] = (0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]) / l0;
    }
  }
  return out;
}

/** Desk showing at the rim. A printed page has a blank margin, so what
 *  is darker than paper and touches the picture's border, within its
 *  outer 1.2%, is not print: it's a sliver of desk (or the page's own
 *  shadow on it) where a found edge sat a few pixels out. Those pixels
 *  are set to paper in `y` (brightness over the light: paper is about 1)
 *  and marked in the mask returned; null when there are none. */
function rimOf(y: Float32Array, w: number, h: number): Uint8Array | null {
  const band = Math.max(3, Math.round(0.012 * Math.min(w, h)));
  const stack: number[] = [];
  let mask: Uint8Array | null = null;
  const take = (x: number, yy: number) => {
    const i = yy * w + x;
    if (y[i] >= 0.9) return;
    mask ??= new Uint8Array(w * h);
    mask[i] = 1;
    y[i] = 1; // also keeps it from being taken twice
    stack.push(i);
  };
  for (let x = 0; x < w; x++) { take(x, 0); take(x, h - 1); }
  for (let yy = 1; yy < h - 1; yy++) { take(0, yy); take(w - 1, yy); }
  const inBand = (x: number, yy: number) => x < band || x >= w - band || yy < band || yy >= h - band;
  while (stack.length) {
    const i = stack.pop()!;
    const x = i % w, yy = (i / w) | 0;
    if (x > 0 && inBand(x - 1, yy)) take(x - 1, yy);
    if (x < w - 1 && inBand(x + 1, yy)) take(x + 1, yy);
    if (yy > 0 && inBand(x, yy - 1)) take(x, yy - 1);
    if (yy < h - 1 && inBand(x, yy + 1)) take(x, yy + 1);
  }
  return mask;
}

/** Camera grain, taken out where it shows. Lifting a shadow to white
 *  lifts its grain too (a phone's grain is worst in the dark), so shaded
 *  paper would come out speckled and blotchy. Two steps, both sized by
 *  the grain measured on the page itself at each light level:
 *    1. In each 9x9 window: how much of the spread is only grain? That
 *       share is smoothed away (a Lee filter). Writing spreads far more
 *       than grain and is left as it is.
 *    2. A flat patch sitting just under paper white, by less than grain
 *       alone could put it there, is set to paper. A gray fill sits
 *       further down than that and keeps its gray. */
function quietGrain(y: Float32Array, w: number, h: number, light: LightField): Float32Array {
  // The statistics at half size (2x2 pixels averaged): a quarter of the
  // work, and the window (5x5 there) covers 10x10 pixels.
  const bw = w >> 1, bh = h >> 1;
  if (bw < 8 || bh < 8) return y;
  const yb = new Float32Array(bw * bh), sq = new Float32Array(bw * bh);
  for (let by = 0, j = 0; by < bh; by++) {
    for (let bx = 0, p = 2 * by * w; bx < bw; bx++, p += 2, j++) {
      const a = (y[p] + y[p + 1] + y[p + w] + y[p + w + 1]) * 0.25;
      yb[j] = a;
      sq[j] = a * a;
    }
  }
  const m = boxMean(yb, bw, bh, 2);
  const q = boxMean(sq, bw, bh, 2);
  // Grain: the median spread over windows that are plain paper (mean near 1).
  const grain = paperByLight(w, h, light, (x, yy, L) => {
    const j = Math.min(bh - 1, yy >> 1) * bw + Math.min(bw - 1, x >> 1);
    if (m[j] < 0.9 || m[j] > 1.1) return -1;
    const v = q[j] - m[j] * m[j];
    return Math.sqrt(v > 0 ? v : 0) * L;
  }, 0.5);
  if (!grain) return y;
  const noise = perCell(light, grain);
  const { gw, gh, f } = light;
  const cellX = new Int32Array(w), binX = new Int32Array(w);
  for (let x = 0; x < w; x++) { cellX[x] = Math.min(gw - 1, (x / f) | 0); binX[x] = Math.min(bw - 1, x >> 1); }
  const out = new Float32Array(w * h);
  for (let yy = 0, i = 0; yy < h; yy++) {
    const row = Math.min(gh - 1, (yy / f) | 0) * gw;
    const brow = Math.min(bh - 1, yy >> 1) * bw;
    for (let x = 0; x < w; x++, i++) {
      const j = brow + binX[x];
      const mean = m[j];
      const v = q[j] - mean * mean;
      const g = noise[row + cellX[x]];
      const nv = g * g;
      // A window spreads up to about 1.5x the median for grain alone.
      const k = v > 1.5 * nv ? (v - 1.5 * nv) / v : 0;
      let o = mean + k * (y[i] - mean);
      // 2. Flat, and under white by less than grain could put it: paper
      // (eased in, not a cut).
      const under = 1 - mean, reach = SNAP * g;
      if (under > 0 && under < reach) o += (1 - under / reach) * (1 - k) * under;
      out[i] = o;
    }
  }
  return out;
}

/** How far under white a flat patch can sit and still be taken as paper,
 *  in units of the measured grain (see quietGrain). */
const SNAP = 2.5;

/** One measure of plain paper for each of 8 bands of light (32 levels
 *  each): the `share` point of what `stat` gives for a pixel (in pixel
 *  levels, or below 0 to pass it over), over every second pixel and row. A band
 *  with too little paper carries on the trend of the two nearest that
 *  have it (grain grows in the dark), within 1x to 2x of the nearest.
 *  Null when no band has enough. */
function paperByLight(w: number, h: number, light: LightField, stat: (x: number, y: number, L: number) => number, share: number): Float32Array | null {
  const { level, gw, gh, f } = light;
  const BANDS = 8, BINS = 640, BIN = 0.1;
  const hist = new Uint32Array(BANDS * BINS);
  const count = new Uint32Array(BANDS);
  for (let yy = 2; yy < h - 2; yy += 2) {
    const row = Math.min(gh - 1, (yy / f) | 0) * gw;
    for (let x = 2; x < w - 2; x += 2) {
      const lv = level[row + Math.min(gw - 1, (x / f) | 0)];
      const L = lv > 4 ? lv : 4;
      const s = stat(x, yy, L);
      if (s < 0) continue;
      const b = Math.min(BANDS - 1, (L / 32) | 0);
      hist[b * BINS + Math.min(BINS - 1, (s / BIN) | 0)]++;
      count[b]++;
    }
  }
  const out = new Float32Array(BANDS).fill(NaN);
  for (let b = 0; b < BANDS; b++) {
    if (count[b] >= 2000) out[b] = (percentile(hist.subarray(b * BINS, (b + 1) * BINS), count[b], share) + 0.5) * BIN;
  }
  const known: number[] = [];
  for (let b = 0; b < BANDS; b++) if (!Number.isNaN(out[b])) known.push(b);
  if (!known.length) return null;
  for (let b = 0; b < BANDS; b++) {
    if (!Number.isNaN(out[b])) continue;
    const near = b < known[0] ? known.slice(0, 2) : known.slice(-2).reverse();
    const g0 = out[near[0]];
    if (near.length < 2) { out[b] = g0; continue; }
    const est = g0 + ((g0 - out[near[1]]) / (near[0] - near[1])) * (b - near[0]);
    out[b] = Math.min(2 * g0, Math.max(g0, est));
  }
  return out;
}

/** A per-band measure (pixel levels) for each light cell, as a ratio to
 *  that cell's light (blended between bands). */
function perCell(light: LightField, bands: Float32Array): Float32Array {
  const { level } = light;
  const B = bands.length;
  const out = new Float32Array(level.length);
  for (let c = 0; c < level.length; c++) {
    const L = level[c] > 4 ? level[c] : 4;
    const t = Math.min(B - 1, Math.max(0, L / 32 - 0.5));
    const b0 = t | 0, b1 = Math.min(B - 1, b0 + 1);
    out[c] = (bands[b0] + (bands[b1] - bands[b0]) * (t - b0)) / L;
  }
  return out;
}

/** Color speckle from the shadows: grain differs a little from channel to
 *  channel, so a lifted shadow on plain paper comes out with faint pink,
 *  green and blue blotches. For each light cell, how much color is only
 *  that noise, for the light that fell there: twice the 80% point of the
 *  color on plain paper. Null when the page has too little plain paper. */
function colorNoise(yr: Float32Array, data: Uint8ClampedArray, w: number, h: number, light: LightField, rows: LightRows): Float32Array | null {
  const { row, x0, x1, fx } = rows;
  let have = -1; // the row of the page that `row` is blended for
  const bands = paperByLight(w, h, light, (x, yy, L) => {
    const i = yy * w + x;
    const y = yr[i];
    if (y < 0.85 || y > 1.15) return -1;
    // Each color over its light, worked out for the sampled pixel only.
    if (have !== yy) { rows.at(yy); have = yy; }
    const p = i * 4, g0 = x0[x], g1 = x1[x], gf = fx[x];
    let l1 = row[g0 + 1] + (row[g1 + 1] - row[g0 + 1]) * gf;
    let l2 = row[g0 + 2] + (row[g1 + 2] - row[g0 + 2]) * gf;
    let l3 = row[g0 + 3] + (row[g1 + 3] - row[g0 + 3]) * gf;
    if (l1 < 4) l1 = 4;
    if (l2 < 4) l2 = 4;
    if (l3 < 4) l3 = 4;
    const a = Math.abs(Math.fround(data[p] / l1) - y), b = Math.abs(Math.fround(data[p + 1] / l2) - y), c = Math.abs(Math.fround(data[p + 2] / l3) - y);
    return (a > b ? (a > c ? a : c) : b > c ? b : c) * L;
  }, 0.8);
  if (!bands) return null;
  const cell = perCell(light, bands);
  for (let i = 0; i < cell.length; i++) cell[i] *= 2;
  return cell;
}

/** A light unsharp mask (a 3x3 blur taken twice, then 0.6 of the
 *  difference added back): text from a phone photo reads crisper. The
 *  blur is done as one 5-tap pass each way (weights 1 2 3 2 1, which is
 *  the 3-wide mean taken twice). */
function sharpenRatio(v: Float32Array, w: number, h: number): Float32Array {
  const o = new Float32Array(v.length);
  // The blur across is only needed for the five rows around the one being
  // written, so those are kept in a ring (row y in slot y % 5) and not as
  // a second full-size plane.
  const ring = new Float32Array(5 * w);
  const ninth = 1 / 9;
  let have = -1; // the last row blurred across so far
  for (let y = 0; y < h; y++) {
    const last = y + 2 < h ? y + 2 : h - 1;
    while (have < last) {
      have++;
      const src = have * w, slot = (have % 5) * w;
      for (let x = 0; x < w; x++) {
        const a = src + (x > 1 ? x - 2 : 0), b = src + (x > 0 ? x - 1 : 0), c = src + (x < w - 1 ? x + 1 : w - 1), d = src + (x < w - 2 ? x + 2 : w - 1);
        ring[slot + x] = (v[a] + v[d] + 2 * (v[b] + v[c]) + 3 * v[src + x]) * ninth;
      }
    }
    const r = y * w, m = (y % 5) * w;
    const a = ((y > 1 ? y - 2 : 0) % 5) * w, b = ((y > 0 ? y - 1 : 0) % 5) * w, c = ((y < h - 1 ? y + 1 : h - 1) % 5) * w, d = ((y < h - 2 ? y + 2 : h - 1) % 5) * w;
    for (let x = 0; x < w; x++) {
      const blur = (ring[a + x] + ring[d + x] + 2 * (ring[b + x] + ring[c + x]) + 3 * ring[m + x]) * ninth;
      o[r + x] = v[r + x] + 0.6 * (v[r + x] - blur);
    }
  }
  return o;
}

/** Least-squares fit of a surface to given steps between neighbours
 *  (gx: from each cell to its right; gy: to the one below), by conjugate
 *  gradients from a starting guess. */
function integrate(gx: Float32Array, gy: Float32Array, w: number, h: number, start: Float32Array): Float32Array {
  const n = w * h;
  // Normal equations: (sum over neighbours of (u_i - u_j)) = div terms.
  const b = new Float64Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (x < w - 1) { b[i] -= gx[i]; b[i + 1] += gx[i]; }
    if (y < h - 1) { b[i] -= gy[i]; b[i + w] += gy[i]; }
  }
  const A = (u: Float64Array, out: Float64Array) => {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      let s = 0;
      if (x > 0) s += u[i] - u[i - 1];
      if (x < w - 1) s += u[i] - u[i + 1];
      if (y > 0) s += u[i] - u[i - w];
      if (y < h - 1) s += u[i] - u[i + w];
      out[i] = s;
    }
  };
  const u = Float64Array.from(start);
  const r = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  A(u, Ap);
  let rr = 0;
  for (let i = 0; i < n; i++) { r[i] = b[i] - Ap[i]; p[i] = r[i]; rr += r[i] * r[i]; }
  const stop = 1e-8 * n;
  for (let it = 0; it < 400 && rr > stop; it++) {
    A(p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (pAp <= 0) break;
    const a = rr / pAp;
    let rr2 = 0;
    for (let i = 0; i < n; i++) { u[i] += a * p[i]; r[i] -= a * Ap[i]; rr2 += r[i] * r[i]; }
    const beta = rr2 / rr;
    rr = rr2;
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * p[i];
  }
  return Float32Array.from(u);
}

function maxFilter(v: Float32Array, w: number, h: number, r: number): Float32Array { return rankFilter(v, w, h, r, true); }
function minFilter(v: Float32Array, w: number, h: number, r: number): Float32Array { return rankFilter(v, w, h, r, false); }
/** Separable square max (or min) over a (2r+1) window, clipped at edges. */
function rankFilter(v: Float32Array, w: number, h: number, r: number, max: boolean): Float32Array {
  const t = new Float32Array(v.length), o = new Float32Array(v.length);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      let m = v[row + x];
      for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) { const q = v[row + k]; if (max ? q > m : q < m) m = q; }
      t[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let m = t[y * w + x];
      for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) { const q = t[k * w + x]; if (max ? q > m : q < m) m = q; }
      o[y * w + x] = m;
    }
  }
  return o;
}

/** The middle of the masked values, which run 0 to 3 here (a channel's
 *  share of brightness), to the nearest 0.001: a histogram, not a sort,
 *  so it stays quick on a phone. */
function medianOf(v: Float32Array, mask: Float32Array): number {
  const BINS = 3000;
  const hist = new Uint32Array(BINS + 1);
  let n = 0;
  for (let i = 0; i < v.length; i++) {
    if (!mask[i]) continue;
    const b = Math.round(v[i] * 1000);
    hist[b < 0 ? 0 : b > BINS ? BINS : b]++;
    n++;
  }
  if (!n) return 1;
  return percentile(hist, n, 0.5) / 1000;
}

/** Weighted box mean over a (2r+1) square window, clipped at the edges,
 *  from two integral images. NaN where the window has no weight. */
function windowMean(v: Float32Array, wt: Float32Array, w: number, h: number, r: number): Float32Array {
  const W1 = w + 1;
  const sv = new Float64Array(W1 * (h + 1));
  const sw = new Float64Array(W1 * (h + 1));
  for (let y = 0; y < h; y++) {
    let rv = 0, rw = 0;
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      rv += v[i] * wt[i];
      rw += wt[i];
      const j = (y + 1) * W1 + x + 1;
      sv[j] = sv[j - W1] + rv;
      sw[j] = sw[j - W1] + rw;
    }
  }
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r) * W1;
    const y1 = Math.min(h, y + r + 1) * W1;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(w, x + r + 1);
      const tw = sw[y1 + x1] - sw[y0 + x1] - sw[y1 + x0] + sw[y0 + x0];
      const tv = sv[y1 + x1] - sv[y0 + x1] - sv[y1 + x0] + sv[y0 + x0];
      out[y * w + x] = tw > 0.5 ? tv / tw : NaN;
    }
  }
  return out;
}

/** The middle of nine values (a fixed set of 19 swaps). */
function median9(a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number): number {
  let t: number;
  if (b > c) { t = b; b = c; c = t; } if (e > f) { t = e; e = f; f = t; } if (h > i) { t = h; h = i; i = t; }
  if (a > b) { t = a; a = b; b = t; } if (d > e) { t = d; d = e; e = t; } if (g > h) { t = g; g = h; h = t; }
  if (b > c) { t = b; b = c; c = t; } if (e > f) { t = e; e = f; f = t; } if (h > i) { t = h; h = i; i = t; }
  if (a > d) { d = a; } if (f > i) { f = i; }
  if (e > h) { t = e; e = h; h = t; }
  if (d > g) { g = d; } if (b > e) { e = b; } if (c > f) { c = f; }
  if (e > h) { e = h; }
  if (g > e) { t = g; g = e; e = t; }
  if (e > c) { e = c; }
  return g > e ? g : e;
}

/** The middle value of the first n in buf (reorders them). */
function middle(buf: Float32Array, n: number): number {
  const want = n >> 1;
  let lo = 0, hi = n - 1;
  while (lo < hi) {
    const pivot = buf[(lo + hi) >> 1];
    let i = lo, j = hi;
    while (i <= j) {
      while (buf[i] < pivot) i++;
      while (buf[j] > pivot) j--;
      if (i <= j) { const t = buf[i]; buf[i] = buf[j]; buf[j] = t; i++; j--; }
    }
    if (want <= j) hi = j;
    else if (want >= i) lo = i;
    else break;
  }
  return buf[want];
}

/** The value below which `share` of the counted values fall. */
function percentile(hist: Uint32Array, total: number, share: number): number {
  const target = total * share;
  let run = 0;
  for (let v = 0; v < hist.length; v++) {
    run += hist[v];
    if (run > target) return v;
  }
  return hist.length - 1;
}
