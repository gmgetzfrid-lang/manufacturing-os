import { describe, it, expect } from "vitest";
import { pagePrims, type Prim, type Pt } from "@/lib/pfd/vectors";
import type { Word } from "@/lib/pfd/words";
import { sortParts, layerKind } from "@/lib/pfd/parts";
import { readPage, asTag, tagsOf, toFrom, streamName } from "@/lib/pfd/read";
import { mergeBook } from "@/lib/pfd/book";
import {
  canVerifyPfd, isPfdDoc, pfdProgress, progressWords, checkOrder, claimWords, claimDoubt, bookItems, sameData, pfdsChecked, carryOver, thingName,
  type UnitPfd, type PfdItemRow,
} from "@/lib/pfdMaps";

// The PFD reader on a made-up sheet (no real drawing): three pieces of
// equipment in series with arrows on the pipe, a normally closed bypass
// around the middle one, a pipe whose note says "TO P-9" though an arrow
// on it points back, and one pump symbol labelled for two pumps.

const box = (ps: Pt[]): [number, number, number, number] => [
  Math.min(...ps.map((p) => p[0])), Math.min(...ps.map((p) => p[1])), Math.max(...ps.map((p) => p[0])), Math.max(...ps.map((p) => p[1])),
];
const prim = (layer: string, paint: Prim["paint"], paths: Pt[][], closed: boolean[], color = "#1f4e9c", width = 0.7): Prim =>
  ({ layer, paint, color, width, paths, closed, box: box(paths.flat()) });
/** A vessel or exchanger: a twelve-sided circle on the equipment layer. */
const circle = (cx: number, cy: number, r: number): Prim => {
  const ps: Pt[] = Array.from({ length: 12 }, (_, i) => [cx + r * Math.cos((i * Math.PI) / 6), cy + r * Math.sin((i * Math.PI) / 6)] as Pt);
  return prim("EQUIPMENT", "stroke", [ps], [true], "#000000");
};
/** A run of pipe on a stream's layer. */
const pipe = (pts: Pt[], layer = "300 FEED"): Prim => prim(layer, "stroke", [pts], [false]);
/** A filled arrowhead, tip at `tip`, pointing along (dx, dy). */
const arrow = (tip: Pt, dx: number, dy: number, layer = "300 FEED"): Prim => {
  const bx = tip[0] - dx * 8, by = tip[1] - dy * 8;
  return prim(layer, "fill", [[tip, [bx - dy * 2.5, by + dx * 2.5], [bx + dy * 2.5, by - dx * 2.5]]], [true]);
};
/** A gate valve's bow tie. */
const bowtie = (cx: number, cy: number): Prim =>
  prim("VALVES", "stroke", [[[cx - 6, cy - 4], [cx + 6, cy + 4], [cx + 6, cy - 4], [cx - 6, cy + 4]]], [true], "#000000");
const word = (text: string, x: number, y: number): Word => ({ box: [x, y, x + text.length * 3.2, y + 5], strokes: [], text, conf: 90 });

function sheet({ stubArrows = true } = {}) {
  const prims: Prim[] = [
    circle(100, 100, 10), circle(200, 100, 10), circle(300, 100, 12), circle(300, 170, 8),
    // P-1 -> X-2 -> V-3, arrows on both runs. The runs are split where the
    // bypass leaves and joins.
    pipe([[110, 100], [130, 100]]), pipe([[130, 100], [190, 100]]), arrow([160, 100], 1, 0),
    pipe([[210, 100], [270, 100]]), pipe([[270, 100], [288, 100]]), arrow([250, 100], 1, 0),
    // Arrows on the short runs between the equipment and the bypass tees.
    ...(stubArrows ? [arrow([128, 100], 1, 0), arrow([286, 100], 1, 0)] : []),
    // The bypass round X-2, through a normally closed valve.
    pipe([[130, 100], [130, 70], [194, 70]]), bowtie(200, 70), pipe([[206, 70], [270, 70], [270, 100]]),
    // V-3's bottom to the pump pair below it.
    pipe([[300, 112], [300, 162]]), arrow([300, 140], 0, 1),
    // V-3's side to a pipe end noted "TO P-9"; its arrow points back.
    pipe([[312, 100], [400, 100]], "400 SIDE DRAW"), arrow([340, 100], -1, 0, "400 SIDE DRAW"),
  ];
  const words: Word[] = [
    word("P-1", 95, 113), word("X-2", 195, 113), word("V-3", 315, 84), word("P-6/6A", 312, 168),
    word("NC", 197, 76), word("X-2", 195, 50), word("BYPASS", 190, 57),
    word("TO", 405, 97), word("P-9", 415, 97),
  ];
  return { prims, words };
}

describe("PFD reader on a made-up sheet", () => {
  const { prims, words } = sheet();
  const parts = sortParts(prims);
  const page = readPage(1, [612, 396], parts, words);
  const link = (from: string, to: string) => page.links.find((l) => l.from === `tag:${from}` && l.to === `tag:${to}`);

  it("finds the pieces", () => {
    expect(parts.bodies.filter((b) => b.kind === "equipment")).toHaveLength(4);
    expect(parts.bodies.filter((b) => b.kind === "valve" && b.bowtie)).toHaveLength(1);
    expect(parts.arrows.length).toBeGreaterThanOrEqual(4);
  });

  it("reads the series flow the way the arrows point, with its stream", () => {
    const a = link("P-1", "X-2"), b = link("X-2", "V-3");
    expect(a).toBeTruthy(); expect(b).toBeTruthy();
    expect(a!.sure && b!.sure).toBe(true);
    expect(a!.stream).toBe("FEED");
    expect(link("X-2", "P-1")).toBeUndefined();
  });

  it("calls a flow a guess where a run of it has no arrow", () => {
    const bare = sheet({ stubArrows: false });
    const p = readPage(1, [612, 396], sortParts(bare.prims), bare.words);
    const l = p.links.find((x) => x.from === "tag:P-1" && x.to === "tag:X-2");
    expect(l).toBeTruthy();
    expect(l!.sure).toBe(false);
    expect(l!.undirected).toBe(false);
  });

  it("keeps the normally closed bypass out of the flow, as X-2's bypass", () => {
    expect(page.links.some((l) => l.nc)).toBe(false);
    expect(link("P-1", "V-3")).toBeUndefined();
    expect(page.bypasses.map((b) => b.tags)).toEqual([["X-2"]]);
  });

  it("feeds both pumps a pair label names", () => {
    expect(link("V-3", "P-6")).toBeTruthy();
    expect(link("V-3", "P-6A")).toBeTruthy();
  });

  it("lets a TO note beat an arrow pointing back, and says it's a guess", () => {
    const l = link("V-3", "P-9");
    expect(l).toBeTruthy();
    expect(l!.sure).toBe(false);
    expect(l!.stream).toBe("SIDE DRAW");
    expect(link("P-9", "V-3")).toBeUndefined();
  });

  it("merges into a book whose claims keep their keys", () => {
    const book = mergeBook([page]);
    expect(book.links.map((l) => l.key)).toContain("tag:P-1>tag:X-2");
    const items = bookItems(book);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(items.filter((i) => i.kind === "bypass")).toHaveLength(1);
  });

  it("keeps each sheet's size, so a claim on a big sheet is cut from the right place", () => {
    const big = { ...page, page: 2, size: [2448, 1584] as [number, number] };
    const book = mergeBook([page, big]);
    expect(book.sizes?.[page.page]).toEqual(page.size);
    expect(book.sizes?.[2]).toEqual([2448, 1584]);
  });
});

describe("PFD page points", () => {
  // One stroke from (10, 20) to (110, 20) in the page's own units, on a
  // page 200 wide and 100 tall.
  const OPS = { save: 1, restore: 2, transform: 3, constructPath: 4, stroke: 5, closeStroke: 6, fill: 7, eoFill: 8, fillStroke: 9, eoFillStroke: 10, closeFillStroke: 11, closeEOFillStroke: 12, setStrokeRGBColor: 13, setFillRGBColor: 14, setLineWidth: 15, endPath: 16 };
  // pdf.js 5 packs a path as [paint op, [draw ops and points], box]: move to 0, line to 1.
  const ops = { fnArray: [OPS.constructPath], argsArray: [[OPS.stroke, [[0, 10, 20, 1, 110, 20]], null]] };
  const ends = (upright?: number[]) => pagePrims(ops, OPS, [0, 0, 200, 100], () => null, undefined, upright).flatMap((p) => p.paths.flat());
  it("places an unturned page's points from its top left, with or without the page's transform", () => {
    expect(ends()).toEqual([[10, 80], [110, 80]]);
    expect(ends([1, 0, 0, -1, 0, 100])).toEqual([[10, 80], [110, 80]]);
  });
  it("reads a page stored turned 90 degrees upright", () => {
    // pdf.js gives a /Rotate 90 page of 200 x 100 the transform
    // [0, 1, 1, 0, 0, 0]: it is looked at 100 wide and 200 tall.
    expect(ends([0, 1, 1, 0, 0, 0])).toEqual([[20, 10], [20, 110]]);
  });
});

describe("PFD words", () => {
  it("reads tags, pairs and notes", () => {
    expect(asTag("E-101A")).toBe("E-101A");
    expect(asTag("FV-111")).toBeNull();
    expect(tagsOf("P-103/103A")).toEqual(["P-103", "P-103A"]);
    expect(tagsOf("E-101A/B")).toEqual(["E-101A", "E-101B"]);
    expect(toFrom("OVERHEAD VAPOR FROM V-201")).toEqual({ dir: "from", tags: ["V-201"] });
    expect(toFrom("TO P-104/105")).toEqual({ dir: "to", tags: ["P-104", "P-105"] });
    // "FM." is how many sheets write FROM.
    expect(toFrom("REFLUX FM. E-101")).toEqual({ dir: "from", tags: ["E-101"] });
    expect(toFrom("FM P-110")).toEqual({ dir: "from", tags: ["P-110"] });
  });
  it("names a stream from its CAD layer", () => {
    expect(streamName("400 SIDE DRAW")).toBe("SIDE DRAW");
    expect(streamName("P-GASOIL")).toBe("GASOIL");
    expect(streamName("LINES")).toBeNull();
    expect(layerKind("VALVES")).toBe("valve");
    expect(layerKind("400 SIDE DRAW")).toBe("line");
  });
});

describe("PFD map helpers", () => {
  it("lets engineers, managers, admins and document control check", () => {
    expect(canVerifyPfd(["Engineer-1"])).toBe(true);
    expect(canVerifyPfd(["Manager"])).toBe(true);
    expect(canVerifyPfd(["DocCtrl"])).toBe(true);
    expect(canVerifyPfd(["Viewer", "Contractor"])).toBe(false);
  });
  it("knows a PFD by its name or its drawing type", () => {
    expect(isPfdDoc(["1000-D 0001", "10 - Example Unit PFD Book"])).toBe(true);
    expect(isPfdDoc(["X-100", "Process Flow Diagram"])).toBe(true);
    expect(isPfdDoc(["EP 12-2-3D65", "DP Flow – Above Taps"])).toBe(false);
    expect(isPfdDoc(["1000-D 0002", "Sheet 1"], "PFD")).toBe(true);
  });

  const item = (key: string, data: object, verdict: PfdItemRow["verdict"] = null, kind: PfdItemRow["kind"] = "link"): PfdItemRow =>
    ({ id: key, map_id: "m1", org_id: "o1", key, kind, data, added: false, verdict, note: null, checked_by: null, checked_by_name: null, checked_at: null, created_at: "" } as PfdItemRow);
  const seen = (x: number) => [{ page: 1, box: [x, 0, x + 1, 1] }];
  const pfd: UnitPfd = {
    map: { id: "m1", org_id: "o1", unit_code: "20", document_id: "d1", version_id: null, revision: "0", reader: "r", book: { reader: "r", pages: 1, things: [
      { key: "tag:P-1", kind: "equipment", tag: "P-1", name: null, drawn: true, seen: [] },
      { key: "tag:X-2", kind: "equipment", tag: "X-2", name: "FEED EXCHANGER", drawn: true, seen: [] },
      { key: "tag:V-3", kind: "equipment", tag: "V-3", name: null, drawn: true, seen: [] },
    ], groups: [] }, status: "unverified", created_by: "u1", created_by_name: null, created_at: "", updated_at: "", verified_at: null } as unknown as UnitPfd["map"],
    items: [
      item("a", { key: "a", from: "tag:P-1", to: "tag:X-2", color: "#1f4e9c", stream: "FEED", undirected: false, sure: true, nc: false, oos: false, seen: seen(50) }, "right"),
      item("b", { key: "b", from: "tag:X-2", to: "tag:V-3", color: "#1f4e9c", stream: null, undirected: false, sure: false, nc: false, oos: false, seen: seen(10) }),
      item("c", { key: "c", from: "tag:V-3", to: "tag:P-1", color: "#000000", stream: null, undirected: false, sure: true, nc: false, oos: false, seen: seen(5) }, "wrong"),
      item("d", { key: "d", tag: "X-2", seen: seen(1) }, null, "bypass"),
    ],
  };

  it("tells the same claim from a changed one whatever order its keys come back in", () => {
    // The database hands a claim's keys back in its own order.
    expect(sameData({ key: "a", from: "x", seen: [{ page: 1, box: [1, 2, 3, 4] }], nc: false }, { nc: false, seen: [{ box: [1, 2, 3, 4], page: 1 }], from: "x", key: "a" })).toBe(true);
    expect(sameData({ a: 1, b: undefined }, { a: 1 })).toBe(true);
    expect(sameData({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(sameData({ a: 1 }, { a: 1, b: 2 })).toBe(false);
  });
  it("calls a unit's flow checked only when every claim of every map is", () => {
    expect(pfdsChecked([])).toBe(false);
    expect(pfdsChecked([{ items: [] }])).toBe(false);
    expect(pfdsChecked([pfd])).toBe(false);
    const done = pfd.items.map((i) => ({ ...i, verdict: i.verdict ?? ("right" as const) }));
    expect(pfdsChecked([{ items: done }])).toBe(true);
    // The last open claim of a second map keeps the unit unverified.
    expect(pfdsChecked([{ items: done }, { items: [pfd.items[1]] }])).toBe(false);
  });
  it("moves a check to the claim's new key when a second read names the same line's end another way", () => {
    const things = (endKey: string) => [
      { key: "tag:P-1", kind: "equipment" as const, tag: "P-1", name: null, oos: false, drawn: true, seen: [] },
      { key: endKey, kind: "end" as const, tag: null, name: "PRODUCT TO STORAGE", oos: false, drawn: false, seen: [{ page: 2, box: [0, 0, 1, 1] as [number, number, number, number] }] },
    ];
    const link = (key: string, to: string) => ({ key, from: "tag:P-1", to, color: "#000000", stream: null, undirected: false, sure: true, nc: false, oos: false, seen: [{ page: 2, box: [0, 0, 1, 1] }] });
    const had = [item("tag:P-1>end:2:100007", link("tag:P-1>end:2:100007", "end:2:100007"), "right")];
    const freshKey = "tag:P-1>end:2:PRODUCT-TO-STORAGE";
    const fresh = [{ key: freshKey, kind: "link" as const, data: link(freshKey, "end:2:PRODUCT-TO-STORAGE") as never }];
    const moved = carryOver(had, things("end:2:100007"), fresh, things("end:2:PRODUCT-TO-STORAGE"));
    expect(moved.map(([o, n]) => [o.key, n.key])).toEqual([["tag:P-1>end:2:100007", freshKey]]);
    // An unchecked claim is not carried (the new read's own row stands).
    expect(carryOver([{ ...had[0], verdict: null }], things("end:2:100007"), fresh, things("end:2:PRODUCT-TO-STORAGE"))).toEqual([]);
    // Two new claims that say the same thing: no guess is made.
    expect(carryOver(had, things("end:2:100007"), [...fresh, { ...fresh[0], key: `${freshKey}#2` }], things("end:2:PRODUCT-TO-STORAGE"))).toEqual([]);
  });
  it("never shows a line end by its raw key", () => {
    expect(thingName({ things: [] }, "end:2:100007")).toBe("a line end not in the latest read");
    expect(thingName({ things: [] }, "tag:E-101")).toBe("E-101");
  });
  it("counts what's checked and orders what's next", () => {
    expect(pfdProgress(pfd.items)).toEqual({ total: 4, checked: 2, right: 1, wrong: 1 });
    expect(progressWords(pfdProgress(pfd.items))).toMatch(/2 of 4/);
    expect(checkOrder(pfd.items)[0].verdict).toBeNull();
    expect(claimWords(pfd.map.book, pfd.items[1])).toMatch(/X-2.*V-3/);
    expect(claimDoubt(pfd.items[1])).toBeTruthy();
  });
});
