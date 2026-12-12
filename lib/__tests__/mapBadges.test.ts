import { describe, it, expect } from "vitest";
import { BADGE_DRAWN, BADGE_H, badgeRank, badgeSpots, badgeText, badgeWidth, type MapBadge } from "@/lib/mapBadges";

type Point = [number, number, number];

/** A made-up map: each id's point on screen as [x, y, radius], or null when
 *  it can't show (off the map, folded away). */
function mapOf(points: Record<string, Point | null>) {
  const ids = Object.keys(points);
  return {
    pointOf: (id: string) => (points[id] ? ids.indexOf(id) : -1),
    x: ids.map((id) => points[id]?.[0] ?? 0),
    y: ids.map((id) => points[id]?.[1] ?? 0),
    r: ids.map((id) => points[id]?.[2] ?? 0),
  };
}
const every = () => true;
function spotsOf(badges: Map<string, MapBadge>, W: number, points: Record<string, Point | null>, drawn: (id: string) => boolean = every) {
  const m = mapOf(points);
  return badgeSpots(badges, W, drawn, m.pointOf, m.x, m.y, m.r);
}
/** Points one under another, far enough apart that no bubble touches the
 *  next. */
function column(ids: string[]): Record<string, Point> {
  const out: Record<string, Point> = {};
  ids.forEach((id, k) => { out[id] = [100, 40 + k * 40, 10]; });
  return out;
}
/** One bubble per id, the first the most urgent. */
function gaps(ids: string[]): Map<string, MapBadge> {
  return new Map(ids.map((id, k): [string, MapBadge] => [id, { n: 20 - k, sev: "gap" }]));
}

describe("badgeText", () => {
  it("says what the count is of", () => {
    expect(badgeText(1, "late")).toBe("1 needs you");
    expect(badgeText(3, "turn")).toBe("3 need you");
    expect(badgeText(1, "gap")).toBe("1 gap");
    expect(badgeText(2, "gap")).toBe("2 gaps");
    expect(badgeText(4, "changed")).toBe("4 changed");
    expect(badgeText(1, "out")).toBe("1 in work");
    expect(badgeText(1, "draft")).toBe("1 in work");
  });

  it("stops at 999+", () => {
    expect(badgeText(999, "gap")).toBe("999 gaps");
    expect(badgeText(1200, "gap")).toBe("999+ gaps");
  });
});

describe("badgeRank", () => {
  it("puts late first, then your turn, gaps, changed, the rest", () => {
    const sevs = ["draft", "changed", "late", "out", "gap", "turn"] as const;
    const ranked = [...sevs].sort((a, b) => badgeRank({ n: 1, sev: a }) - badgeRank({ n: 1, sev: b }));
    expect(ranked).toEqual(["late", "turn", "gap", "changed", "out", "draft"]);
  });

  it("puts the bigger count first within a kind, never ahead of a more urgent kind", () => {
    expect(badgeRank({ n: 9, sev: "gap" })).toBeLessThan(badgeRank({ n: 2, sev: "gap" }));
    expect(badgeRank({ n: 1, sev: "late" })).toBeLessThan(badgeRank({ n: 5000, sev: "turn" }));
  });
});

describe("badgeSpots", () => {
  it("has nothing to place without badges", () => {
    const m = mapOf({});
    expect(badgeSpots(undefined, 1000, every, m.pointOf, m.x, m.y, m.r).size).toBe(0);
    expect(spotsOf(new Map<string, MapBadge>(), 1000, {}).size).toBe(0);
  });

  it("puts a bubble beside its point", () => {
    const spots = spotsOf(new Map<string, MapBadge>([["E-101", { n: 3, sev: "gap" }]]), 1000, { "E-101": [100, 200, 10] });
    expect(spots.get("E-101")).toEqual([113, 200 - BADGE_H / 2, badgeWidth(3, "gap")]);
  });

  it("gives a crowded spot to the more urgent one", () => {
    const badges = new Map<string, MapBadge>([["P-101", { n: 5, sev: "changed" }], ["E-101", { n: 1, sev: "late" }]]);
    const spots = spotsOf(badges, 1000, { "P-101": [104, 204, 10], "E-101": [100, 200, 10] });
    expect([...spots.keys()]).toEqual(["E-101"]);
  });

  it("leaves out a bubble that would run off the map", () => {
    const badges = new Map<string, MapBadge>([["E-101", { n: 2, sev: "gap" }], ["P-101", { n: 2, sev: "gap" }]]);
    // One too far right for its words to fit, one too near the top.
    const spots = spotsOf(badges, 320, { "E-101": [300, 100, 10], "P-101": [100, 4, 10] });
    expect(spots.size).toBe(0);
  });

  it("shows only the few most urgent on a phone, more on a wider map", () => {
    const ids = ["E-101", "E-102", "E-103", "E-104", "P-101", "P-102", "P-103", "P-104"];
    expect([...spotsOf(gaps(ids), 320, column(ids)).keys()]).toEqual(ids.slice(0, 4));
    expect([...spotsOf(gaps(ids), 700, column(ids)).keys()]).toEqual(ids.slice(0, 6));
    expect(spotsOf(gaps(ids), 1000, column(ids)).size).toBe(8);
  });

  it("gives no spot to a bubble that has no element to show it in", () => {
    // Zoomed in on a quiet corner: the most urgent bubble on screen ranks
    // past the ones that got an element. It must not take one of the few
    // spots with nothing to draw there.
    const ids = ["Unit 100", "E-101", "E-102", "P-101", "P-102"];
    const spots = spotsOf(gaps(ids), 320, column(ids), (id) => id !== "Unit 100");
    expect([...spots.keys()]).toEqual(["E-101", "E-102", "P-101", "P-102"]);
  });

  it("holds no room for a bubble that has no element", () => {
    const badges = new Map<string, MapBadge>([["Unit 100", { n: 9, sev: "late" }], ["E-101", { n: 1, sev: "changed" }]]);
    const spots = spotsOf(badges, 1000, { "Unit 100": [100, 200, 10], "E-101": [102, 202, 10] }, (id) => id === "E-101");
    expect([...spots.keys()]).toEqual(["E-101"]);
  });

  it("skips a bubble whose point can't show now", () => {
    const badges = new Map<string, MapBadge>([["E-101", { n: 4, sev: "late" }], ["P-101", { n: 1, sev: "gap" }]]);
    const spots = spotsOf(badges, 1000, { "E-101": null, "P-101": [100, 200, 10] });
    expect([...spots.keys()]).toEqual(["P-101"]);
  });

  it("makes an element for at least as many bubbles as can show at once", () => {
    expect(BADGE_DRAWN).toBeGreaterThanOrEqual(30);
  });
});
