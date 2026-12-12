// The risky paths of the scan code, each run once: the whole chain the
// scanner runs on a page (flattenPage) on a bowed, slanted, shaded photo;
// bent left and right edges; the edge trim; a pale desk; a page running
// off the photo; a thumb over an edge; a mended corner. Synthetic
// pictures only, drawn here.
import { describe, expect, it } from "vitest";
import { type EdgeHits, findPage, mendCorners } from "../detect";
import type { ImageDataLike } from "../enhance";
import { type Pt, type Quad, polygonArea } from "../geometry";
import { STRAIGHT, type Bows, bowFromPoints, insetFrame, sidePoint, warpCurved } from "../bend";
import { flattenPage } from "../flatten";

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

/** Repeatable noise, so a failure can be rerun. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

const near = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const lumAt = (img: ImageDataLike, x: number, y: number) => {
  const p = (y * img.width + x) * 4;
  return 0.299 * img.data[p] + 0.587 * img.data[p + 1] + 0.114 * img.data[p + 2];
};
/** The darkest row within `r` of y in a 5 px wide column at x: where a
 *  ruled line running across sits. */
function lineAt(img: ImageDataLike, x: number, y: number, r: number): number {
  let best = Infinity, at = y;
  for (let yy = Math.max(0, y - r); yy <= Math.min(img.height - 1, y + r); yy++) {
    let s = 0;
    for (let dx = -2; dx <= 2; dx++) s += lumAt(img, Math.min(img.width - 1, Math.max(0, x + dx)), yy);
    if (s < best) { best = s; at = yy; }
  }
  return at;
}
/** The darkest column within `r` of x in a 5 px tall strip at y: where a
 *  ruled line running down sits. */
function colAt(img: ImageDataLike, x: number, y: number, r: number): number {
  let best = Infinity, at = x;
  for (let xx = Math.max(0, x - r); xx <= Math.min(img.width - 1, x + r); xx++) {
    let s = 0;
    for (let dy = -2; dy <= 2; dy++) s += lumAt(img, xx, Math.min(img.height - 1, Math.max(0, y + dy)));
    if (s < best) { best = s; at = xx; }
  }
  return at;
}

describe("flattenPage: the chain the scanner runs on a page", () => {
  // A 900 x 1200 photo of a page turned 8 degrees on a dark desk. The page
  // is bowed off the desk: its top and bottom edges, and the ruled lines
  // between them, all rise 36 px in the middle. A soft shadow dims its
  // right side to 55%.
  const W = 900, H = 1200, cx = 450, cy = 600, pw = 620, ph = 800, RISE = 36;
  const turn = (8 * Math.PI) / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const at = (u: number, v: number): Pt => ({ x: cx + u * cos - v * sin, y: cy + u * sin + v * cos });
  const rise = (u: number) => RISE * Math.sin((Math.PI * (u + pw / 2)) / pw);
  const shade = (u: number) => 1 - 0.45 / (1 + Math.exp(-(u - 100) / 40));
  const fr = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
  // Painted once and shared: nothing changes it.
  let shot: ImageDataLike | null = null;
  const photo = (): ImageDataLike => {
    if (shot) return shot;
    const rand = rng(7);
    shot = paint(W, H, (x, y) => {
      const dx = x - cx, dy = y - cy;
      const u = dx * cos + dy * sin, v = -dx * sin + dy * cos;
      const n = (rand() - 0.5) * 6;
      // How far down the page, following its bend: 0 on the top edge, 1 on the bottom.
      const f = (v + rise(u) + ph / 2) / ph;
      if (Math.abs(u) > pw / 2 || f < 0 || f > 1) return [40 + n, 40 + n, 42 + n];
      const g = (fr.some((k) => Math.abs(f - k) * ph < 1.5) ? 30 : 238) * shade(u) + n;
      return [g, g, g];
    });
    return shot;
  };
  const quad: Quad = [at(-pw / 2, -ph / 2), at(pw / 2, -ph / 2), at(pw / 2, ph / 2), at(-pw / 2, ph / 2)];
  const along = (v0: number): Pt[] => Array.from({ length: 81 }, (_, i) => { const u = -pw / 2 + (pw * i) / 80; return at(u, v0 - rise(u)); });
  const bows: Bows = [bowFromPoints(quad, 0, along(-ph / 2)), null, bowFromPoints(quad, 2, along(ph / 2)), null];
  /** How far the ruled lines stray from straight across the flattened page, in px. */
  const wobble = (img: ImageDataLike) => {
    const offs: number[] = [];
    for (const k of fr) {
      const ys = [110, 270, 430, 541, 650, 810, 970].map((x) => lineAt(img, x, Math.round(k * (img.height - 1)), 90));
      const m = mean(ys);
      offs.push(...ys.map((y) => Math.abs(y - m)));
    }
    return Math.max(...offs);
  };
  /** Mean brightness of a patch of plain paper between two ruled lines. */
  const patch = (img: ImageDataLike, x0: number, x1: number) => {
    const v: number[] = [];
    for (let y = 470; y < 580; y += 4) for (let x = x0; x < x1; x += 4) v.push(lumAt(img, x, y));
    return mean(v);
  };

  it("squares up a bowed, slanted, shaded page at the size it covers, with straight lines and white paper", () => {
    const { flat, clean } = flattenPage(photo(), quad, bows, "bw");
    // 800 px tall in the photo: the smallest size (1400 on the long side), letter shaped.
    expect([flat.width, flat.height]).toEqual([1082, 1400]);
    expect([clean.width, clean.height]).toEqual([1082, 1400]);
    // The ruled lines run straight; squared up by the corners alone they still bow.
    expect(wobble(flat)).toBeLessThanOrEqual(6);
    expect(wobble(warpCurved(photo(), quad, STRAIGHT, 1082, 1400))).toBeGreaterThan(15);
    // The shadow is there before cleaning and gone after; lit paper is white too.
    expect(patch(flat, 880, 1040)).toBeLessThan(165);
    expect(patch(clean, 880, 1040)).toBeGreaterThan(235);
    expect(patch(clean, 120, 320)).toBeGreaterThan(235);
  });

  it("runs from what the finder finds: its corners and bends flatten the same page", () => {
    const found = findPage(photo());
    expect(found.confident).toBe(true);
    const diag = Math.hypot(W, H);
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], quad[i])).toBeLessThan(diag * 0.04);
    expect(found.bows.some(Boolean)).toBe(true);
    const { flat } = flattenPage(photo(), found.quad, found.bows, "bw");
    expect([flat.width, flat.height]).toEqual([1082, 1400]);
    expect(wobble(flat)).toBeLessThan(12);
  });

  it("takes a flat page through the plain warp: the same picture as the curved one gives, within a level", () => {
    // The same corners with no bends, as most pages are. "photo" keeps the clean quick.
    const { flat } = flattenPage(photo(), quad, STRAIGHT, "photo");
    expect([flat.width, flat.height]).toEqual([1082, 1400]);
    // The curved warp with straight edges and the same hair (0.5%) trimmed.
    const frame = insetFrame(quad, STRAIGHT, 0.005);
    const curved = warpCurved(photo(), frame.quad, frame.bows, flat.width, flat.height);
    let worst = 0;
    for (let i = 0; i < flat.data.length; i++) worst = Math.max(worst, Math.abs(flat.data[i] - curved.data[i]));
    expect(worst).toBeLessThanOrEqual(1);
  });
});

describe("bent left and right edges", () => {
  it("flattens a page bowed sideways so its upright lines come out straight", () => {
    // The bowed page of shadows-and-curves turned on its side: the left edge
    // bows out 30 px, the right edge bows the same way, and the upright
    // ruled lines between them follow the bend.
    const W = 400, H = 500;
    const q: Quad = [{ x: 60, y: 50 }, { x: 340, y: 50 }, { x: 340, y: 450 }, { x: 60, y: 450 }];
    const bend = (y: number) => 30 * Math.sin((Math.PI * (y - 50)) / 400);
    const left = (y: number) => 60 - bend(y), right = (y: number) => 340 - bend(y);
    const fr = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9];
    const img = paint(W, H, (x, y) => {
      if (y < 50 || y > 450 || x < left(y) || x > right(y)) return [40, 40, 42];
      const f = (x - left(y)) / (right(y) - left(y));
      return fr.some((g) => Math.abs(f - g) * 280 < 1.6) ? [20, 20, 20] : [240, 240, 240];
    });
    const pts = (fx: (y: number) => number): Pt[] => Array.from({ length: 81 }, (_, i) => { const y = 50 + 5 * i; return { x: fx(y), y }; });
    const bows: Bows = [null, bowFromPoints(q, 1, pts(right)), null, bowFromPoints(q, 3, pts(left))];
    expect(bows[1]).not.toBeNull();
    expect(bows[3]).not.toBeNull();
    const wobble = (out: ImageDataLike) => {
      const offs: number[] = [];
      for (const g of fr) {
        const xs = [40, 100, 160, 200, 240, 300, 360].map((y) => colAt(out, Math.round(g * 279), y, 40));
        const m = mean(xs);
        offs.push(...xs.map((x) => Math.abs(x - m)));
      }
      return Math.max(...offs);
    };
    expect(wobble(warpCurved(img, q, STRAIGHT, 280, 400))).toBeGreaterThan(10); // squared up by corners only, the lines still bow
    expect(wobble(warpCurved(img, q, bows, 280, 400))).toBeLessThanOrEqual(2);
  });
});

describe("the edge trim", () => {
  it("keeps each bend: every point of every edge moves toward the middle by the same share", () => {
    const slant: Quad = [{ x: 80, y: 90 }, { x: 470, y: 130 }, { x: 440, y: 620 }, { x: 60, y: 580 }];
    const bows: Bows = [[4, 9, 13, 15, 13, 9, 4], null, [-3, -7, -10, -12, -10, -7, -3], [2, 5, 8, 6, 3, 1, 0]];
    const frame = insetFrame(slant, bows, 0.005);
    const cx = (80 + 470 + 440 + 60) / 4, cy = (90 + 130 + 620 + 580) / 4;
    for (let k = 0; k < 4; k++) {
      for (const t of [0, 0.125, 0.3, 0.5, 0.8, 1]) {
        const p = sidePoint(slant, bows, k, t), got = sidePoint(frame.quad, frame.bows, k, t);
        expect(got.x).toBeCloseTo(p.x + (cx - p.x) * 0.005, 6);
        expect(got.y).toBeCloseTo(p.y + (cy - p.y) * 0.005, 6);
      }
    }
    // A straight edge stays straight.
    expect(frame.bows[1]).toBeNull();
  });
});

describe("mendCorners", () => {
  /** Hits at the finder's 47 spots along from -> to, where `keep` says the edge was sharp. */
  const hitsOn = (from: Pt, to: Pt, keep: (j: number) => boolean): EdgeHits => {
    const out: EdgeHits = [];
    for (let j = 1; j < 48; j++) {
      if (!keep(j)) continue;
      const t = j / 48;
      out.push({ t, p: { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t } });
    }
    return out;
  };
  const all = () => true;
  const page: Quad = [{ x: 100, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 700 }, { x: 100, y: 700 }];

  it("takes back a corner cut off in shade: the two sharp sides carried on to where they cross", () => {
    // The found quad cuts the bottom right corner off; the page's real right
    // and bottom edges are sharp only away from that corner.
    const cut: Quad = [page[0], page[1], { x: 470, y: 650 }, page[3]];
    const hits = [
      hitsOn(page[0], page[1], all),
      hitsOn(page[1], { x: 500, y: 650 }, (j) => j <= 30),
      hitsOn({ x: 470, y: 700 }, page[3], (j) => j >= 20),
      hitsOn(page[3], page[0], all),
    ];
    const mended = mendCorners(cut, hits, 600, 800);
    expect(mended).not.toBeNull();
    if (!mended) return;
    expect(mended[2].x).toBeCloseTo(500, 6);
    expect(mended[2].y).toBeCloseTo(700, 6);
    for (const k of [0, 1, 3]) expect(mended[k]).toEqual(cut[k]);
    expect(polygonArea(mended)).toBeGreaterThan(polygonArea(cut));
  });

  it("never moves a corner inward, and leaves a page that is sharp all round alone", () => {
    // The right side's sharp stretch sits 10 px inside the found side, and
    // neither side is sharp next to the bottom right corner: the crossing
    // would pull that corner in, so the quad is left as found.
    const hits = [
      hitsOn(page[0], page[1], all),
      hitsOn({ x: 490, y: 100 }, { x: 490, y: 700 }, (j) => j <= 33),
      hitsOn(page[2], page[3], (j) => j >= 15),
      hitsOn(page[3], page[0], all),
    ];
    expect(mendCorners(page, hits, 600, 800)).toBeNull();
    const sharp = [0, 1, 2, 3].map((k) => hitsOn(page[k], page[(k + 1) % 4], all));
    expect(mendCorners(page, sharp, 600, 800)).toBeNull();
  });
});

describe("findPage on awkward photos", () => {
  const W = 600, H = 800, diag = Math.hypot(W, H);
  /** A blank sheet pw x ph turned 12 degrees about (cx, cy). */
  const turned = (cx: number, cy: number, pw: number, ph: number) => {
    const a = (12 * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
    const corner = (u: number, v: number): Pt => ({ x: cx + u * cos - v * sin, y: cy + u * sin + v * cos });
    const on = (x: number, y: number) => {
      const dx = x - cx, dy = y - cy;
      return Math.abs(dx * cos + dy * sin) <= pw / 2 && Math.abs(-dx * sin + dy * cos) <= ph / 2;
    };
    const quad: Quad = [corner(-pw / 2, -ph / 2), corner(pw / 2, -ph / 2), corner(pw / 2, ph / 2), corner(-pw / 2, ph / 2)];
    return { on, quad };
  };

  it("finds a page on a pale desk of its own color (the paper must not spread over the desk)", () => {
    const page = turned(300, 410, 400, 520);
    const rand = rng(23);
    const img = paint(W, H, (x, y) => {
      const v = (page.on(x, y) ? 235 : 205) + (rand() - 0.5) * 8;
      return [v, v, v];
    });
    const found = findPage(img);
    expect(found.confident).toBe(true);
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], page.quad[i])).toBeLessThan(diag * 0.03);
  });

  it("keeps a page that runs off the bottom of the photo: its lower corners sit on the photo's edge", () => {
    const page = turned(300, 560, 400, 620);
    const img = paint(W, H, (x, y) => (page.on(x, y) ? [235, 235, 235] : [40, 40, 42]));
    const found = findPage(img);
    expect(found.confident).toBe(true);
    // What shows of the page: its two top corners, and where its sides leave the photo.
    const [tl, tr, br, bl] = page.quad;
    const cut = (a: Pt, b: Pt): Pt => ({ x: a.x + ((b.x - a.x) * (H - 1 - a.y)) / (b.y - a.y), y: H - 1 });
    const shown: Quad = [tl, tr, cut(tr, br), cut(tl, bl)];
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], shown[i])).toBeLessThan(diag * 0.03);
    expect(found.quad[2].y).toBeGreaterThan(H - 4);
    expect(found.quad[3].y).toBeGreaterThan(H - 4);
    // The side along the photo's edge has no paper edge to follow: no bend.
    expect(found.bows[2]).toBeNull();
  });

  it("a thumb over the bottom edge doesn't bend the edge or move a corner", () => {
    // A page from (100, 100) to (500, 700). A thumb comes up from the bottom
    // of the photo over the page's bottom edge, 30 px wide, 40 px onto the paper.
    const thumb = (x: number, y: number) => x >= 310 && x < 340 && y >= 660;
    const img = paint(W, H, (x, y) => (thumb(x, y) ? [150, 100, 80] : x >= 100 && x <= 500 && y >= 100 && y <= 700 ? [235, 235, 235] : [40, 40, 42]));
    const found = findPage(img);
    expect(found.confident).toBe(true);
    const truth: Quad = [{ x: 100, y: 100 }, { x: 500, y: 100 }, { x: 500, y: 700 }, { x: 100, y: 700 }];
    for (let i = 0; i < 4; i++) expect(near(found.quad[i], truth[i])).toBeLessThan(diag * 0.02);
    expect(found.bows).toEqual(STRAIGHT);
  });
});
