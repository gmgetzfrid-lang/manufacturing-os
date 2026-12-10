import { describe, it, expect } from "vitest";
import { readingOrder } from "@/lib/formFields";

// Made-up boxes: PDF points from the page's bottom-left, so a bigger y is higher up.
const box = (page: number, x: number, y: number, h = 20) => ({ page, x, y, h });
const g = (key: string, ...boxes: Array<ReturnType<typeof box>>) => ({ key, boxes });
const keys = (gs: Array<{ key: string }>) => gs.map((x) => x.key);

describe("readingOrder", () => {
  it("reads top to bottom, then page by page", () => {
    const out = readingOrder([g("p2-top", box(1, 50, 700)), g("low", box(0, 50, 100)), g("high", box(0, 50, 700)), g("mid", box(0, 50, 400))]);
    expect(keys(out)).toEqual(["high", "mid", "low", "p2-top"]);
  });

  it("reads a row left to right, even when the tops differ by a few points", () => {
    const out = readingOrder([g("right", box(0, 400, 602)), g("left", box(0, 100, 600)), g("next row", box(0, 100, 560))]);
    expect(keys(out)).toEqual(["left", "right", "next row"]);
  });

  it("places an answer shown in more than one place by its first place", () => {
    const radio = g("medium", box(0, 300, 300), box(0, 100, 500), box(0, 200, 300));
    const out = readingOrder([g("pressure", box(0, 100, 400)), radio, g("date", box(0, 100, 650))]);
    expect(keys(out)).toEqual(["date", "medium", "pressure"]);
  });

  it("keeps an answer with no place, last", () => {
    const out = readingOrder([g("nowhere"), g("a", box(0, 10, 10))]);
    expect(keys(out)).toEqual(["a", "nowhere"]);
  });
});
