// Shadows and curved pages: the scanner finds a page whose corner is in
// shade, follows a bent edge, flattens a bowed page, evens out wavy lines,
// and cleans a shadowed page to white paper in black and white AND in
// color, keeping gray fills gray and red stamps red. Synthetic pictures
// only, drawn here.
import { describe, expect, it } from "vitest";
import { findPage } from "../detect";
import { toColor, toDocument, type ImageDataLike } from "../enhance";
import { type Pt, type Quad, homography, applyH } from "../geometry";
import { warp } from "../enhance";
import { BOW_N, STRAIGHT, type Bows, bowAt, bowFromPoints, carryBows, curvedOutputSize, dragBow, holdEdges, moveCorner, sidePoint, straighten, tidyBows, warpCurved } from "../bend";
import { orderQuad } from "../geometry";
import { pageLongSide } from "../bend";

function paint(w: number, h: number, fn: (x: number, y: number) => [number, number, number]): ImageDataLike {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b] = fn(x, y);
      const p = (y * w + x) * 4;
      data[p] = r; data[p + 1] = g; data[p + 2] = b; data[p + 3] = 255;
    }
  }
  return { data, width: w, height: h };
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const lumAt = (img: ImageDataLike, x: number, y: number) => {
  const p = (Math.round(y) * img.width + Math.round(x)) * 4;
  return 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2];
};
/** The darkest row within `r` of y in a 5 px wide column at x: where a
 *  ruled line sits. */
function lineAt(img: ImageDataLike, x: number, y: number, r: number): number {
  let best = Infinity, at = y;
  for (let yy = Math.max(0, y - r); yy <= Math.min(img.height - 1, y + r); yy++) {
    let s = 0;
    for (let dx = -2; dx <= 2; dx++) s += lumAt(img, Math.min(img.width - 1, Math.max(0, x + dx)), yy);
    if (s < best) { best = s; at = yy; }
  }
  return at;
}

// ── finding the page ────────────────────────────────────────────────

describe("findPage with shadows and bends", () => {
  // A 600 x 800 photo of a page turned 12 degrees, lines of dark text on it.
  const W = 600, H = 800;
  const cx = 300, cy = 410, pw = 400, ph = 520;
  const a = (12 * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  const corner = (u: number, v: number): Pt => ({ x: cx + u * cos - v * sin, y: cy + u * sin + v * cos });
  const truth: Quad = [corner(-pw / 2, -ph / 2), corner(pw / 2, -ph / 2), corner(pw / 2, ph / 2), corner(-pw / 2, ph / 2)];
  const diag = Math.hypot(W, H);

  /** desk(x, y) for the background; shade(u, v) dims the paper (1 = lit). */
  const photo = (desk: [number, number, number], shade: (u: number, v: number) => number) => {
    const rand = rng(11);
    return paint(W, H, (x, y) => {
      const dx = x - cx, dy = y - cy;
      const u = dx * cos + dy * sin;
      const v = -dx * sin + dy * cos;
      const n = (rand() - 0.5) * 8;
      if (Math.abs(u) > pw / 2 || Math.abs(v) > ph / 2) return [desk[0] + n, desk[1] + n, desk[2] + n];
      const inText = Math.abs(u) < pw / 2 - 40 && v > -ph / 2 + 40 && v < ph / 2 - 40 && ((v + ph) % 28) < 5;
      const g = (inText ? 30 : 235) * shade(u, v) + n;
      return [g, g, g];
    });
  };
  // A soft shadow over the bottom right quarter, down to 45% of the light.
  const shadow = (u: number, v: number) => {
    const d = (u / pw) * 0.8 + (v / ph) * 0.6 - 0.45;
    return 1 - 0.55 / (1 + Math.exp(-d / 0.05));
  };

  it("leaves a flat page's edges straight", () => {
    const found = findPage(photo([40, 40, 42], () => 1));
    expect(found.confident).toBe(true);
    expect(found.bows).toEqual(STRAIGHT);
  });

  it("keeps a corner that's in shadow, on a brown desk", () => {
    const found = findPage(photo([95, 68, 45], shadow));
    expect(found.confident).toBe(true);
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], truth[i])).toBeLessThan(diag * 0.02);
  });

  it("finds a corner lost in shade on a gray desk by carrying its sides on", () => {
    // The shaded paper fades right through the desk's own gray, so there
    // is no step to stop at: only the page's straight sides give it away.
    const found = findPage(photo([140, 140, 140], shadow));
    expect(found.confident).toBe(true);
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], truth[i])).toBeLessThan(diag * 0.03);
  });

  // Not run yet (skipped): the same page with a hard-edged shadow, on a gray
  // desk. The finder makes the same bet as the light map, that a shadow's
  // edge is soft. Take `.skip` off to see what it does today.
  it.skip("keeps a corner under a hard-edged shadow on a gray desk", () => {
    const hard = (u: number, v: number) => ((u / pw) * 0.8 + (v / ph) * 0.6 - 0.45 > 0 ? 0.45 : 1);
    const found = findPage(photo([140, 140, 140], hard));
    expect(found.confident).toBe(true);
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], truth[i])).toBeLessThan(diag * 0.03);
  });

  it("follows a bowed top edge", () => {
    // A page from (100, 100) to (500, 700) whose top edge bows up 25 px.
    const top = (x: number) => 100 - 25 * Math.sin((Math.PI * (x - 100)) / 400);
    const img = paint(W, H, (x, y) => (x >= 100 && x <= 500 && y >= top(x) && y <= 700 ? [235, 235, 235] : [40, 40, 42]));
    const found = findPage(img);
    expect(found.confident).toBe(true);
    expect(found.bows[0]).not.toBeNull();
    expect(Math.abs(bowAt(found.bows[0], 0.5) - 25)).toBeLessThan(5);
    expect(found.bows[1]).toBeNull();
    expect(found.bows[2]).toBeNull();
    expect(found.bows[3]).toBeNull();
  });
});

// ── bent edges ──────────────────────────────────────────────────────

describe("bend", () => {
  const q: Quad = [{ x: 50, y: 60 }, { x: 450, y: 60 }, { x: 450, y: 340 }, { x: 50, y: 340 }];

  it("reads a bow back from points along an edge, and drawing follows it", () => {
    const pts = Array.from({ length: 81 }, (_, i) => ({ x: 50 + 5 * i, y: 60 - 30 * Math.sin((Math.PI * i) / 80) }));
    const bow = bowFromPoints(q, 0, pts);
    expect(bow).toHaveLength(BOW_N);
    const bows: Bows = [bow, null, null, null];
    expect(sidePoint(q, bows, 0, 0)).toEqual(q[0]);
    const mid = sidePoint(q, bows, 0, 0.5);
    expect(Math.abs(mid.x - 250)).toBeLessThan(0.5);
    expect(Math.abs(mid.y - 30)).toBeLessThan(0.5);
    // The page is wider along the bent edge than between its corners.
    expect(curvedOutputSize(q, bows, 1000).w).toBeGreaterThanOrEqual(curvedOutputSize(q, STRAIGHT, 1000).w);
  });

  it("moves an edge's middle to where it's dragged, corners fixed, and calls a tiny bend straight", () => {
    const bows = dragBow(q, STRAIGHT, 1, { x: 480, y: 200 }); // right edge out 30 px
    const mid = sidePoint(q, bows, 1, 0.5);
    expect(Math.abs(mid.x - 480)).toBeLessThan(0.01);
    expect(sidePoint(q, bows, 1, 1)).toEqual(q[2]);
    // Dragged along the edge only: no bend.
    expect(dragBow(q, STRAIGHT, 1, { x: 450, y: 120 })[1]).toBeNull();
    expect(tidyBows([[0.5, 1, 1.5, 1, 0.5, 0, 0], null, null, null])).toEqual(STRAIGHT);
  });

  it("takes a bend off, whatever its shape, when its middle is dragged back onto the line", () => {
    // A lopsided bend, as the finder can give: most of it near one corner.
    const lop: Bows = [[14, 22, 18, 9, 4, 2, 1], null, null, null];
    expect(dragBow(q, lop, 0, { x: 250, y: 60 })).toEqual(STRAIGHT);
    // The editor passes a wider snap (a few px on screen): 8 px off the line is still straight.
    expect(dragBow(q, lop, 0, { x: 250, y: 52 }, 10)[0]).toBeNull();
    // Dragged clear of the snap, the bend stays and its middle sits where it was put.
    const kept = dragBow(q, lop, 0, { x: 250, y: 52 });
    expect(kept[0]).not.toBeNull();
    expect(Math.abs(sidePoint(q, kept, 0, 0.5).y - 52)).toBeLessThan(0.01);
  });

  it("keeps the bends when the corners are put back in order (copied, or turned round), drops them when crossed", () => {
    const bows: Bows = [[1, 5, 9, 12, 9, 5, 1], null, [-3, -6, -9, -10, -9, -6, -3], null];
    // Put in order: new point objects, same places: the bends stay.
    expect(carryBows(q, bows, orderQuad(q))).toEqual(bows);
    // Handed over turned round by one corner: each edge keeps its own bend.
    const turned = [q[1], q[2], q[3], q[0]] as Quad;
    const tb: Bows = [bows[1], bows[2], bows[3], bows[0]];
    expect(carryBows(turned, tb, orderQuad(turned))).toEqual(bows);
    // Two corners swapped (dragged past each other): the bends go.
    const crossed = [q[0], q[2], q[1], q[3]] as Quad;
    expect(carryBows(crossed, bows, orderQuad(crossed))).toEqual(STRAIGHT);
  });

  it("keeps a bent edge on the paper when one of its corners is moved", () => {
    // The top edge bows up 30 px; the other three are straight.
    const pts = Array.from({ length: 81 }, (_, i) => ({ x: 50 + 5 * i, y: 60 - 30 * Math.sin((Math.PI * i) / 80) }));
    const bows: Bows = [bowFromPoints(q, 0, pts), null, null, null];
    /** How far the top edge as first drawn (on the paper), at t along it, is from the top edge of `quad` and `bw`. */
    const off = (quad: Quad, bw: Bows, t: number) => {
      const p = sidePoint(q, bows, 0, t);
      let best = Infinity;
      for (let j = 0; j <= 1000; j++) best = Math.min(best, near(p, sidePoint(quad, bw, 0, j / 1000)));
      return best;
    };
    // The top right corner is moved 40 px (24 right, 32 up).
    const to = { x: 474, y: 28 };
    const moved = moveCorner(q, bows, 1, to);
    expect(moved.quad[1]).toEqual(to);
    for (const t of [0.125, 0.25, 0.375, 0.5, 0.625]) expect(off(moved.quad, moved.bows, t)).toBeLessThan(2);
    // Only carried along with the corner (the old way), the middle of the edge leaves the paper.
    const carried = q.slice() as Quad;
    carried[1] = to;
    expect(off(carried, bows, 0.5)).toBeGreaterThan(10);
    // The straight edge at that corner stays straight, and a page with no bends gets none.
    expect(moved.bows[1]).toBeNull();
    expect(moveCorner(q, STRAIGHT, 1, to).bows).toEqual(STRAIGHT);
    // A drag is many small moves, each fitted from the edges as they were
    // when it began: it ends exactly where one move ends.
    const held = holdEdges(q, bows, 1);
    let drag = { quad: q, bows };
    for (let s = 1; s <= 8; s++) drag = moveCorner(drag.quad, drag.bows, 1, { x: 450 + 3 * s, y: 60 - 4 * s }, held);
    expect(drag).toEqual(moved);
    // Arrow keys fit from the edge as last drawn: forty presses on, it is still on the paper.
    let keys = { quad: q, bows };
    for (let s = 1; s <= 40; s++) keys = moveCorner(keys.quad, keys.bows, 1, { x: 450 + s, y: 60 - s });
    for (const t of [0.125, 0.25, 0.375, 0.5]) expect(off(keys.quad, keys.bows, t)).toBeLessThan(2);
  });

  it("sizes a page by the pixels it covers in the photo, between 1400 and 2200 on its long side", () => {
    // A small page (400 x 280 px in the photo) is not blown up to 2200.
    expect(pageLongSide(q, STRAIGHT)).toBe(1400);
    expect(curvedOutputSize(q, STRAIGHT, pageLongSide(q, STRAIGHT))).toEqual({ w: 1400, h: 980 });
    // In between, the long side is the page's own longest edge, measured along a bend.
    const mid: Quad = [{ x: 100, y: 100 }, { x: 1400, y: 100 }, { x: 1400, y: 1900 }, { x: 100, y: 1900 }];
    expect(pageLongSide(mid, STRAIGHT)).toBe(1800);
    const bowed = pageLongSide(mid, [null, [20, 40, 55, 60, 55, 40, 20], null, null]);
    expect(bowed).toBeGreaterThan(1800);
    expect(bowed).toBeLessThan(1830);
    // A page that fills the frame still comes out at 2200.
    const full: Quad = [{ x: 0, y: 0 }, { x: 2000, y: 0 }, { x: 2000, y: 2600 }, { x: 0, y: 2600 }];
    expect(pageLongSide(full, STRAIGHT)).toBe(2200);
  });

  it("with straight edges, flattens exactly like the plain perspective warp", () => {
    const W = 401, H = 301;
    const img = paint(W, H, (x, y) => [Math.round((x * 255) / (W - 1)), Math.round((y * 255) / (H - 1)), 0]);
    const quad: Quad = [{ x: 50, y: 40 }, { x: 350, y: 60 }, { x: 330, y: 260 }, { x: 70, y: 240 }];
    const a = warp(img, quad, 201, 151);
    const b = warpCurved(img, quad, STRAIGHT, 201, 151);
    let worst = 0;
    for (let i = 0; i < a.data.length; i++) worst = Math.max(worst, Math.abs(a.data[i] - b.data[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });

  it("flattens a bowed page so its ruled lines come out straight", () => {
    // Top edge bows up 30 px, the bottom bows up too; ruled lines between
    // follow the bend, as on a page bowed off the desk.
    const W = 500, H = 400;
    const bend = (x: number) => 30 * Math.sin((Math.PI * (x - 50)) / 400);
    const top = (x: number) => 60 - bend(x), bot = (x: number) => 340 - bend(x);
    const fr = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
    const img = paint(W, H, (x, y) => {
      if (x < 50 || x > 450 || y < top(x) || y > bot(x)) return [40, 40, 42];
      const f = (y - top(x)) / (bot(x) - top(x));
      return fr.some((g) => Math.abs(f - g) * 280 < 1.6) ? [20, 20, 20] : [240, 240, 240];
    });
    const pts = (fy: (x: number) => number, from: number, to: number) => Array.from({ length: 81 }, (_, i) => { const x = from + ((to - from) * i) / 80; return { x, y: fy(x) }; });
    const bows: Bows = [bowFromPoints(q, 0, pts(top, 50, 450)), null, bowFromPoints(q, 2, pts(bot, 450, 50)), null];
    const flat = warpCurved(img, q, bows, 400, 280);
    const straightFlat = warpCurved(img, q, STRAIGHT, 400, 280);
    const wobble = (out: ImageDataLike) => {
      const offs: number[] = [];
      for (const g of fr) {
        const ys = [40, 100, 160, 200, 240, 300, 360].map((x) => lineAt(out, x, Math.round(g * 279), 40));
        const m = mean(ys);
        offs.push(...ys.map((y) => Math.abs(y - m)));
      }
      return Math.max(...offs);
    };
    expect(wobble(straightFlat)).toBeGreaterThan(10); // squared up by corners only, the lines still bow
    expect(wobble(flat)).toBeLessThanOrEqual(1.5);
  });

  it("evens out lines that still wave inside a page, and leaves straight ones alone", () => {
    const W = 800, H = 1000;
    const wave = (x: number) => 12 * Math.sin((2 * Math.PI * x) / 800);
    const rows = Array.from({ length: 18 }, (_, i) => 80 + i * 48);
    const draw = (dy: (x: number) => number) =>
      paint(W, H, (x, y) => (rows.some((r) => Math.abs(y - (r + dy(x))) < 1.6) ? [25, 25, 25] : [245, 245, 245]));
    const wavy = draw(wave);
    const out = straighten(wavy);
    const wobble = (img: ImageDataLike) => {
      const offs: number[] = [];
      for (const r of rows.slice(2, -2)) {
        const ys = Array.from({ length: 14 }, (_, i) => lineAt(img, 50 + i * 50, r, 20));
        const m = mean(ys);
        offs.push(...ys.map((y) => Math.abs(y - m)));
      }
      return mean(offs);
    };
    expect(wobble(wavy)).toBeGreaterThan(6);
    expect(wobble(out)).toBeLessThan(1.5);
    const flat = draw(() => 0);
    expect(straighten(flat)).toBe(flat);
  });
});

// ── the light ───────────────────────────────────────────────────────

describe("shadows out, print kept", () => {
  // A 500 x 650 page under warm light with a soft shadow from the right
  // (down to 50%), a gray header band (paper x 0.62), lines of ink and a
  // red stamp block.
  const W = 500, H = 650;
  const isInk = (x: number, y: number) => x >= 40 && x < 460 && y % 40 >= 20 && y % 40 < 23 && y > 200;
  const isGray = (x: number, y: number) => x >= 60 && x < 440 && y >= 80 && y < 150;
  const isRed = (x: number, y: number) => x >= 320 && x < 420 && y >= 520 && y < 600;
  const page = () => {
    const rand = rng(5);
    return paint(W, H, (x, y) => {
      const light = 1 - 0.5 / (1 + Math.exp(-(x - 330) / 25)) - (0.1 * y) / H;
      const warm = [1, 0.92, 0.76];
      let base: [number, number, number] = [240, 240, 240];
      if (isGray(x, y)) base = [150, 150, 150];
      if (isInk(x, y)) base = [35, 35, 35];
      if (isRed(x, y)) base = [205, 35, 40];
      const n = (rand() - 0.5) * 6;
      return [base[0] * light * warm[0] + n, base[1] * light * warm[1] + n, base[2] * light * warm[2] + n];
    });
  };
  const sample = (img: ImageDataLike, pick: (x: number, y: number) => boolean, step = 3) => {
    const r: number[] = [], g: number[] = [], b: number[] = [];
    for (let y = 0; y < H; y += step) for (let x = 0; x < W; x += step) {
      if (!pick(x, y)) continue;
      const p = (y * W + x) * 4;
      r.push(img.data[p]); g.push(img.data[p + 1]); b.push(img.data[p + 2]);
    }
    return [mean(r), mean(g), mean(b)];
  };
  // Paper well clear of print, both in the light and in the shadow.
  const clear = (x: number, y: number) => x > 12 && x < W - 12 && y > 12 && y < H - 12
    && !isGray(x, y) && !isRed(x, y) && !(y > 196 && y % 40 >= 14 && y % 40 < 29)
    && !(x >= 50 && x < 450 && y >= 70 && y < 160) && !(x >= 310 && x < 430 && y >= 510 && y < 610);

  it("color: the paper comes out white and neutral in light and shadow, gray stays gray, red stays red", () => {
    const out = toColor(page());
    const lit = sample(out, (x, y) => clear(x, y) && x < 250);
    const shaded = sample(out, (x, y) => clear(x, y) && x > 420);
    for (const p of [lit, shaded]) {
      expect(Math.min(...p)).toBeGreaterThan(238);
      expect(Math.max(...p) - Math.min(...p)).toBeLessThan(10);
    }
    const gray = sample(out, (x, y) => isGray(x + 0, y) && x > 70 && x < 430 && y > 90 && y < 140);
    expect(gray[0]).toBeGreaterThan(120);
    expect(gray[0]).toBeLessThan(200);
    expect(Math.max(...gray) - Math.min(...gray)).toBeLessThan(14);
    const red = sample(out, (x, y) => isRed(x, y) && x > 330 && x < 410 && y > 530 && y < 590);
    expect(red[0]).toBeGreaterThan(170);
    expect(red[1]).toBeLessThan(110);
    expect(red[2]).toBeLessThan(110);
  });

  it("black and white: white paper in the shadow too, and the gray header kept", () => {
    const out = toDocument(page());
    const shaded = sample(out, (x, y) => clear(x, y) && x > 420);
    expect(shaded[0]).toBeGreaterThan(240);
    const gray = sample(out, (x, y) => isGray(x, y) && x > 70 && x < 430 && y > 90 && y < 140);
    expect(gray[0]).toBeGreaterThan(110);
    expect(gray[0]).toBeLessThan(215);
  });

  // A phone's grain is worst in the dark. Lifting a deep shadow to white
  // lifts that grain too: taking "the brightest pixel nearby" as the paper
  // would read the grain as light and leave the shaded paper gray and
  // speckled, with color blotches. A full-size page (so the light map
  // works at its real cell size), shaded to 27% on the right, grain
  // growing as the light falls and partly different per color.
  describe("a deep, grainy shadow", () => {
    const GW = 1250, GH = 1625;
    const lightAt = (x: number, y: number) => 1 - 0.73 / (1 + Math.exp(-(x - 800) / 60)) - (0.06 * y) / GH;
    const gInk = (x: number, y: number) => x >= 100 && x < 1150 && y % 100 >= 50 && y % 100 < 57 && y > 500;
    const gGray = (x: number, y: number) => x >= 150 && x < 1100 && y >= 200 && y < 375;
    const gRed = (x: number, y: number) => x >= 950 && x < 1130 && y >= 1300 && y < 1500;
    const grainy = () => {
      const rand = rng(11);
      return paint(GW, GH, (x, y) => {
        const light = lightAt(x, y);
        const warm = [1, 0.92, 0.76];
        let base: [number, number, number] = [240, 240, 240];
        if (gGray(x, y)) base = [150, 150, 150];
        if (gInk(x, y)) base = [35, 35, 35];
        if (gRed(x, y)) base = [205, 35, 40];
        const amp = 10 + 22 * (1 - light);
        const n = (rand() - 0.5) * amp;
        return [0, 1, 2].map((k) => base[k] * light * warm[k] + n + (rand() - 0.5) * amp * 0.4) as [number, number, number];
      });
    };
    // Paper well clear of print, in the darkest third.
    const shadedPaper = (x: number, y: number) => x > 960 && x < GW - 20 && y > 20 && y < GH - 20
      && !(y >= 180 && y < 395) && !(y > 480 && y % 100 >= 36 && y % 100 < 71) && !(x >= 930 && y >= 1280 && y < 1520);
    const stats = (img: ImageDataLike, pick: (x: number, y: number) => boolean) => {
      let n = 0, dirty = 0, tint = 0;
      const sum = [0, 0, 0];
      for (let y = 0; y < GH; y += 3) for (let x = 0; x < GW; x += 3) {
        if (!pick(x, y)) continue;
        const p = (y * GW + x) * 4;
        const r = img.data[p], g = img.data[p + 1], b = img.data[p + 2];
        sum[0] += r; sum[1] += g; sum[2] += b;
        if (0.299 * r + 0.587 * g + 0.114 * b < 225) dirty++;
        tint += Math.max(r, g, b) - Math.min(r, g, b);
        n++;
      }
      return { mean: sum.map((v) => v / n), dirty: dirty / n, tint: tint / n };
    };

    it("color: shaded paper comes out white, not gray, speckled or tinted; gray and red are kept", () => {
      const out = toColor(grainy());
      const paper = stats(out, shadedPaper);
      expect(Math.min(...paper.mean)).toBeGreaterThan(244);
      expect(paper.dirty).toBeLessThan(0.02);
      expect(paper.tint).toBeLessThan(4);
      // The gray band reads the same gray in the light and in the shadow.
      const lit = stats(out, (x, y) => gGray(x, y) && x > 180 && x < 600 && y > 230 && y < 345).mean;
      const dark = stats(out, (x, y) => gGray(x, y) && x > 960 && x < 1070 && y > 230 && y < 345).mean;
      expect(lit[1]).toBeGreaterThan(120);
      expect(lit[1]).toBeLessThan(200);
      expect(Math.abs(lit[1] - dark[1])).toBeLessThan(22);
      const red = stats(out, (x, y) => gRed(x, y) && x > 975 && x < 1105 && y > 1325 && y < 1475).mean;
      expect(red[0]).toBeGreaterThan(170);
      expect(red[1]).toBeLessThan(120);
      expect(red[2]).toBeLessThan(120);
    });

    it("black and white: shaded paper comes out white, and the ruled lines stay dark", () => {
      const out = toDocument(grainy());
      const paper = stats(out, shadedPaper);
      expect(paper.mean[0]).toBeGreaterThan(246);
      expect(paper.dirty).toBeLessThan(0.02);
      const ink = stats(out, (x, y) => x > 980 && x < 1120 && y > 500 && y % 100 >= 52 && y % 100 < 55 && !(y >= 1280 && y < 1520)).mean;
      expect(ink[0]).toBeLessThan(90);
    });
  });

  // A shadow with a hard edge (something near the paper under the sun or a
  // single LED) and the step at a fold in slanted light. A step that sharp
  // looks like print, so the light map tells the two apart by where the
  // darker part ends: shade and a folded panel run out to the page's
  // border, print is closed in by paper. Full size, so the light map works
  // at its real cell size.
  describe("a hard shadow edge and a fold", () => {
    const HW = 1250, HH = 1625;
    const hInk = (x: number, y: number) => x >= 100 && x < 1150 && y % 100 >= 50 && y % 100 < 57 && y > 500;
    const hGray = (x: number, y: number) => x >= 150 && x < 1100 && y >= 200 && y < 375;
    /** A page with a gray header, ruled lines and a little grain; `light`
     *  dims it (1 = lit); `more` adds print (a brightness, or null). */
    const sheet = (light: (x: number, y: number) => number, more?: (x: number, y: number) => number | null) => {
      const rand = rng(17);
      return paint(HW, HH, (x, y) => {
        const extra = more ? more(x, y) : null;
        const base = extra !== null ? extra : hInk(x, y) ? 35 : hGray(x, y) ? 150 : 240;
        const v = base * light(x, y) + (rand() - 0.5) * 6;
        return [v, v, v];
      });
    };
    const lit = () => 1;
    const ramp = (d: number, wide: number) => Math.min(1, Math.max(0, d / wide + 0.5));
    // Shade to 55% past a slanted line, the edge 2 px wide.
    const hardShadow = (x: number, y: number) => 1 - 0.45 * ramp(x - 0.5 * y - 400, 2);
    // The same, the edge 6 px wide: what a phone's lens makes of a hard edge.
    const blurredEdge = (x: number, y: number) => 1 - 0.45 * ramp(x - 0.5 * y - 400, 6);
    // Hard at the top, soft by the bottom (the thing casting it lifts off the page).
    const hardToSoft = (x: number, y: number) => 1 - 0.45 * ramp(x - 0.5 * y - 400, 2 + 50 * Math.min(1, Math.max(0, (y - 500) / 1000)));
    // Folded across the middle: the lower panel leans away from the light, at 80%.
    const fold = (_x: number, y: number) => (y >= 820 ? 0.8 : 1);
    /** Mean brightness where `pick` says, on a 5 px grid. */
    const meanOf = (img: ImageDataLike, pick: (x: number, y: number) => boolean) => {
      const v: number[] = [];
      for (let y = 30; y < HH - 30; y += 5) {
        for (let x = 30; x < HW - 30; x += 5) {
          if (!pick(x, y)) continue;
          const p = (y * HW + x) * 4;
          v.push(0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2]);
        }
      }
      return mean(v);
    };
    /** Mean brightness of plain paper where `pick` says, clear of the print. */
    const paperMean = (img: ImageDataLike, pick: (x: number, y: number) => boolean) =>
      meanOf(img, (x, y) => !((y >= 180 && y < 395) || (y > 480 && y % 100 >= 36 && y % 100 < 71)) && pick(x, y));
    // Well inside the shade, away from its edge.
    const inShadow = (x: number, y: number) => x - 0.5 * y > 460;
    const lowerPanel = (_x: number, y: number) => y > 880;

    it("color: paper under a hard-edged shadow comes out white", () => {
      expect(paperMean(toColor(sheet(hardShadow)), inShadow)).toBeGreaterThan(238);
    });

    it("black and white: paper under a hard-edged shadow comes out white", () => {
      expect(paperMean(toDocument(sheet(hardShadow)), inShadow)).toBeGreaterThan(238);
    });

    it("color: the darker panel of a folded page comes out white", () => {
      expect(paperMean(toColor(sheet(fold)), lowerPanel)).toBeGreaterThan(238);
    });

    it("black and white: the darker panel of a folded page comes out white", () => {
      expect(paperMean(toDocument(sheet(fold)), lowerPanel)).toBeGreaterThan(238);
    });

    it("the gray header reads one gray on both sides of a hard shadow", () => {
      const out = toColor(sheet(hardShadow));
      // The edge crosses the header near x = 545.
      const inLight = meanOf(out, (x, y) => y >= 230 && y < 345 && x >= 200 && x < 440);
      const inShade = meanOf(out, (x, y) => y >= 230 && y < 345 && x >= 660 && x < 1050);
      for (const v of [inLight, inShade]) {
        expect(v).toBeGreaterThan(120);
        expect(v).toBeLessThan(200);
      }
      expect(Math.abs(inLight - inShade)).toBeLessThan(14);
    });

    it("no gray line is left along the hard edge", () => {
      const out = toColor(sheet(hardShadow));
      // Paper within 8 px of the edge, clear of the print.
      let seen = 0, gray = 0;
      for (let y = 420; y < HH - 30; y++) {
        if (y > 480 && y % 100 >= 36 && y % 100 < 71) continue;
        const at = Math.round(0.5 * y + 400);
        for (let x = at - 8; x <= at + 8; x++) {
          const p = (y * HW + x) * 4;
          seen++;
          if (out.data[p] < 225) gray++;
        }
      }
      expect(gray / seen).toBeLessThan(0.06);
    });

    it("a shadow edge a few pixels soft comes out white too", () => {
      expect(paperMean(toColor(sheet(blurredEdge)), inShadow)).toBeGreaterThan(238);
    });

    it("a shadow hard at one end and soft at the other comes out white", () => {
      expect(paperMean(toColor(sheet(hardToSoft)), (x, y) => x - 0.5 * y > 500)).toBeGreaterThan(238);
    });

    // What must not be taken for shade.
    it("a gray band printed right across the page stays gray", () => {
      const out = toColor(sheet(lit, (_x, y) => (y >= 1000 && y < 1080 ? 172 : null)));
      const band = meanOf(out, (_x, y) => y >= 1015 && y < 1065);
      expect(band).toBeGreaterThan(140);
      expect(band).toBeLessThan(215);
    });

    it("a black bar at the page's bottom edge stays dark", () => {
      const out = toColor(sheet(lit, (_x, y) => (y >= HH - 70 ? 45 : null)));
      expect(meanOf(out, (_x, y) => y >= HH - 60 && y < HH - 32)).toBeLessThan(100);
    });

    it("a picture at the page's edge keeps its shades", () => {
      const picture = (x: number, y: number) =>
        x >= 880 && y >= 400 && y < 800 ? 100 + 45 * Math.sin(x / 23) * Math.cos(y / 31) + 20 * Math.sin((x + y) / 7) : null;
      const out = toColor(sheet(lit, picture));
      expect(meanOf(out, (x, y) => x >= 900 && y >= 420 && y < 780)).toBeLessThan(140);
    });
  });

  it("sets a sliver of desk at the rim to paper, and leaves print near the edge alone", () => {
    // A lit page whose found bottom edge sat 6 px low over half its width
    // (dark desk shows there), and a ruled line that runs out to the left edge.
    const SW = 1000, SH = 1300;
    const desk = (x: number, y: number) => y >= SH - 6 && x > 200 && x < 700;
    const rule = (x: number, y: number) => y >= 600 && y < 604 && x < 500;
    const rand = rng(3);
    const img = paint(SW, SH, (x, y) => {
      const n = (rand() - 0.5) * 6;
      const v = desk(x, y) ? 60 : rule(x, y) ? 40 : 235;
      return [v + n, v * 0.95 + n, v * 0.85 + n];
    });
    for (const out of [toColor(img), toDocument(img)]) {
      for (const x of [250, 450, 650]) for (const y of [SH - 1, SH - 3, SH - 6]) expect(lumAt(out, x, y)).toBeGreaterThan(240);
      expect(lumAt(out, 300, 601)).toBeLessThan(110);
      expect(lumAt(out, 40, 601)).toBeLessThan(110);
    }
  });

  it("homography helper still maps corners (sanity for the curved warp)", () => {
    const rect: Quad = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    const H2 = homography(rect, rect);
    expect(applyH(H2, { x: 3, y: 7 }).x).toBeCloseTo(3, 6);
  });
});
