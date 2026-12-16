// A point's name sits by its own symbol and clear of every other one
// (owner, Dec 15: "there are multiple icons ... things reads strange": a
// name on or against another thing's symbol reads as that thing's name).

import { describe, it, expect } from "vitest";
import { NAME_CLEAR, NAME_ENTER, NAME_GAP, NAME_RUN, boxGap, nameOffX, nameOffY, nameSpots, spotAt, spotTier } from "@/lib/mapNames";

/** The name's box for spot k: a symbol of radius r at (0, 0), screen y down. */
function box(k: number, r: number, w: number, h: number) {
  const cx = nameOffX(k, r + NAME_GAP, w / 2, 0), cy = -nameOffY(k, r + NAME_GAP, h / 2);
  return { x0: cx - w / 2, y0: cy - h / 2, x1: cx + w / 2, y1: cy + h / 2 };
}

describe("a name's spots", () => {
  it("every spot stands off its own symbol by the gap, and never lies on it", () => {
    for (const r of [6, 12, 30]) for (const [w, h] of [[34, 18], [80, 18], [150, 22]]) {
      for (let k = 0; k < nameSpots(w); k++) {
        const b = box(k, r, w, h);
        // Measured to the symbol's square: what a solid symbol fills. (A
        // name to the side of its symbol stands 1 px further.)
        const gap = boxGap(b.x0, b.y0, b.x1, b.y1, 0, 0, r, true);
        expect(gap).toBeCloseTo(k === 1 || k === 2 ? NAME_GAP + 1 : NAME_GAP, 9);
      }
    }
  });

  it("over, right, left, under, then running to a side over and under it", () => {
    const r = 12, w = 80, h = 18;
    const b = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => box(k, r, w, h));
    // Over and under are centred on the point; right and left level with it.
    expect((b[0].x0 + b[0].x1) / 2).toBeCloseTo(0, 9); expect(b[0].y1).toBeLessThan(-r);
    expect((b[3].x0 + b[3].x1) / 2).toBeCloseTo(0, 9); expect(b[3].y0).toBeGreaterThan(r);
    expect(b[1].x0).toBeGreaterThan(r); expect((b[1].y0 + b[1].y1) / 2).toBeCloseTo(0, 9);
    expect(b[2].x1).toBeLessThan(-r); expect((b[2].y0 + b[2].y1) / 2).toBeCloseTo(0, 9);
    // The running spots start or end a little past the point's middle, so
    // the name still reads as this point's.
    expect(b[4].x0).toBeCloseTo(-NAME_RUN, 9); expect(b[4].y1).toBeLessThan(-r);
    expect(b[5].x1).toBeCloseTo(NAME_RUN, 9); expect(b[5].y1).toBeLessThan(-r);
    expect(b[6].x0).toBeCloseTo(-NAME_RUN, 9); expect(b[6].y0).toBeGreaterThan(r);
    expect(b[7].x1).toBeCloseTo(NAME_RUN, 9); expect(b[7].y0).toBeGreaterThan(r);
    // Eight different places.
    const keys = new Set(b.map((q) => `${Math.round(q.x0)}:${Math.round(q.y0)}`));
    expect(keys.size).toBe(8);
  });

  it("a short name has the four sides only: it has nowhere to run to", () => {
    expect(nameSpots(34)).toBe(4);
    expect(nameSpots(2 * (NAME_RUN + 8))).toBe(8);
    expect(nameSpots(150)).toBe(8);
  });

  it("tries the spot it has first, then each other spot once, in order", () => {
    for (const n of [4, 8]) for (let prev = 0; prev < n; prev++) {
      const order = Array.from({ length: n }, (_, t) => spotAt(t, prev));
      expect(order[0]).toBe(prev);
      expect([...order].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, k) => k));
      expect(order.slice(1)).toEqual(Array.from({ length: n }, (_, k) => k).filter((k) => k !== prev));
    }
  });
});

describe("boxGap", () => {
  it("measures a solid symbol as its square and a ring as its circle", () => {
    // A box up and to the right of the symbol, off its corner: 20 px
    // across from its middle, 5 px up.
    const args = [20, -17, 60, -5, 0, 0, 12] as const;
    expect(boxGap(...args, true)).toBeCloseTo(20 - 12, 9);
    expect(boxGap(...args, false)).toBeCloseTo(Math.hypot(20, 5) - 12, 9);
    // And the other way: 5 px across, 20 px up.
    const tall = [5, -40, 60, -20, 0, 0, 12] as const;
    expect(boxGap(...tall, true)).toBeCloseTo(20 - 12, 9);
    expect(boxGap(...tall, false)).toBeCloseTo(Math.hypot(5, 20) - 12, 9);
  });

  it("is under 0 where the box lies on the symbol, and the clear space is 6 px", () => {
    expect(boxGap(-10, -5, 10, 5, 0, 0, 12, true)).toBeLessThan(0);
    expect(boxGap(-10, -5, 10, 5, 0, 0, 12, false)).toBeLessThan(0);
    // A name 5 px off a symbol's edge is too close; 6 px is clear.
    expect(boxGap(17, -9, 60, 9, 0, 0, 12, true)).toBeLessThan(NAME_CLEAR);
    expect(boxGap(18, -9, 60, 9, 0, 0, 12, true)).toBeGreaterThanOrEqual(NAME_CLEAR);
  });
});

describe("spotTier: which spot a name may take", () => {
  const plain = (other: number, own: number, has = false) => spotTier(other, own, has, false, false, false);

  it("clear of every symbol: the spot is taken (wider to come in than to stay)", () => {
    const enter = NAME_CLEAR + NAME_ENTER;
    expect(plain(enter, enter)).toBe(3);
    expect(plain(40, 40)).toBe(3);
    // At 6 px a name stays on the spot it has, and a new one does not come in.
    expect(plain(NAME_CLEAR, 40, true)).toBe(3);
    expect(plain(NAME_CLEAR, 40)).toBe(0);
    expect(plain(NAME_CLEAR - 0.5, 40, true)).toBe(0);
  });

  it("a plain name never lies on or against a symbol, another's or its own: it waits", () => {
    expect(plain(3, 40)).toBe(0);
    expect(plain(-4, 40)).toBe(0);
    expect(plain(40, 2)).toBe(0);
    expect(plain(40, -10)).toBe(0);
  });

  it("a group's name may lie on its own pieces, never on or against another thing's", () => {
    const group = (other: number, own: number) => spotTier(other, own, false, true, false, false);
    expect(group(20, -10)).toBe(2);
    expect(group(20, 2)).toBe(2);
    expect(group(5, -10)).toBe(0);
    expect(group(-1, 40)).toBe(0);
    expect(group(20, 20)).toBe(3);
  });

  it("what you picked and a piece on the running flow are named whatever stands round them", () => {
    const must = (other: number, own: number) => spotTier(other, own, false, false, true, false);
    expect(must(-20, 40)).toBe(1);
    expect(must(3, -5)).toBe(1);
    expect(must(30, 30)).toBe(3);
  });

  it("what you found may come close to a symbol but never lies on one", () => {
    const near = (other: number, own: number) => spotTier(other, own, false, false, false, true);
    expect(near(0, 40)).toBe(1);
    expect(near(4, 40)).toBe(1);
    expect(near(-0.5, 40)).toBe(0);
    expect(near(40, -0.5)).toBe(0);
  });

  it("on its own pieces counts before lying against another thing's symbol", () => {
    // A picked type: over its own pieces (2) beats a spot against a neighbor (1).
    expect(spotTier(20, -10, false, true, true, false)).toBeGreaterThan(spotTier(2, 20, false, true, true, false));
  });
});
