// lib/__tests__/pageCanvas.test.ts
import { describe, it, expect } from "vitest";
import { MAX_CANVAS_AREA, MAX_CANVAS_SIDE, pageCanvasRatio } from "@/lib/pageCanvas";

// A letter page is 8.5 by 11: its height for a width on screen.
const tall = (w: number) => Math.round((w * 11) / 8.5);

describe("pageCanvasRatio", () => {
  it("keeps the screen's own sharpness while the page is small", () => {
    expect(pageCanvasRatio(414, tall(414), 3)).toBe(3);
    expect(pageCanvasRatio(860, tall(860), 3)).toBe(3);
    expect(pageCanvasRatio(900, tall(900), 1)).toBe(1);
  });

  it("draws a letter page at the top zoom on a big phone under both limits", () => {
    const w = 1290;
    const h = tall(w);
    const r = pageCanvasRatio(w, h, 3);
    expect(r).toBeLessThan(3);
    expect(Math.floor(w * r)).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    expect(Math.floor(h * r)).toBeLessThanOrEqual(MAX_CANVAS_SIDE);
    expect(w * r * h * r).toBeLessThanOrEqual(MAX_CANVAS_AREA);
  });

  it("holds a wide page to its long side", () => {
    expect(pageCanvasRatio(2400, 300, 3)).toBeCloseTo(MAX_CANVAS_SIDE / 2400, 6);
  });

  it("holds a big square page to the most a phone draws", () => {
    const r = pageCanvasRatio(2000, 2000, 3);
    expect(r).toBeCloseTo(2, 6);
    expect(2000 * r * 2000 * r).toBeLessThanOrEqual(MAX_CANVAS_AREA + 1);
  });

  it("never gives a ratio that can't be drawn", () => {
    expect(pageCanvasRatio(0, 0, 0)).toBe(1);
    expect(pageCanvasRatio(400, 500, Number.NaN)).toBe(1);
    expect(pageCanvasRatio(Number.NaN, Number.NaN, 2)).toBe(2);
  });
});
