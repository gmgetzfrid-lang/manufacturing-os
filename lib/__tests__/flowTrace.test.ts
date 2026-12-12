import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { layTrace, traceLayout, traceTimes, type FlowEdge, type Pt, type TraceLayout } from "@/lib/flowLayout";
import { flowTally, flowTallyWords, numberUnits, placeThings, tagKey, unitFlow, unitShort, type UnitPfd, type PfdItemRow } from "@/lib/pfdMaps";
import { traceWords } from "@/components/home/FlowTraceBar";
import { flowInput, flowPlan, type IslandFlows } from "@/lib/mapGather";
import type { GlobeInfo } from "@/lib/estate3d";

// Made-up tags only: nothing here comes from a real drawing.
const e = (a: string, b: string, stream = "s"): FlowEdge => ({ a, b, stream });
const ids = (edges: FlowEdge[]) => [...new Set(edges.flatMap((x) => [x.a, x.b]))];
const lay = (edges: FlowEdge[], mixes: (id: string) => boolean = (id) => id.startsWith("C") || id.startsWith("D")) => traceLayout(ids(edges), edges, { mixes });

/** How near the segment p-q passes the spot c. */
function near(p: Pt, q: Pt, c: Pt): number {
  const dx = q.col - p.col, dy = q.row - p.row, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((c.col - p.col) * dx + (c.row - p.row) * dy) / l2)) : 0;
  return Math.hypot(p.col + dx * t - c.col, p.row + dy * t - c.row);
}
/** The stretches of each line the map draws (a carried line's jump is not drawn). */
function drawn(L: TraceLayout) {
  const out: Array<{ k: string; p: Pt; q: Pt }> = [];
  for (const [k, l] of L.lines) {
    const way = [L.at.get(l.a)!, ...l.via, L.at.get(l.b)!];
    for (let i = 1; i < way.length; i++) if (i - 1 !== l.gap) out.push({ k, p: way[i - 1], q: way[i] });
  }
  return out;
}
/** Every line clear of every piece it doesn't join. */
function clearOfPieces(L: TraceLayout) {
  for (const { k, p, q } of drawn(L)) {
    const l = L.lines.get(k)!;
    for (const [id, c] of L.at) if (id !== l.a && id !== l.b) expect(near(p, q, c), `${k} passes ${id}`).toBeGreaterThan(0.3);
  }
}
/** No two lines cross (lines that meet at a piece don't count). */
function noCrossings(L: TraceLayout) {
  const o = (a: Pt, b: Pt, c: Pt) => (b.col - a.col) * (c.row - a.row) - (b.row - a.row) * (c.col - a.col);
  const same = (a: Pt, b: Pt) => Math.hypot(a.col - b.col, a.row - b.row) < 0.05;
  const S = drawn(L);
  for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length; j++) {
    const s = S[i], t = S[j];
    if (s.k === t.k || same(s.p, t.p) || same(s.p, t.q) || same(s.q, t.p) || same(s.q, t.q)) continue;
    const x = o(t.p, t.q, s.p) * o(t.p, t.q, s.q) < 0 && o(s.p, s.q, t.p) * o(s.p, s.q, t.q) < 0;
    expect(x, `${s.k} crosses ${t.k}`).toBe(false);
  }
}
/** Each line straight from piece to piece: no corners, unless it is carried
 *  across (a stub out of each end) or meets a pair between its two pieces.
 *  Never two paths side by side. */
function straight(L: TraceLayout) {
  const paired = new Set(L.pairs.flat());
  for (const [k, l] of L.lines) {
    if (paired.has(l.a) || paired.has(l.b)) continue;
    if (l.gap !== undefined) expect(l.via, k).toHaveLength(2);
    else expect(l.via, k).toEqual([]);
  }
}
const check = (L: TraceLayout) => { noCrossings(L); clearOfPieces(L); straight(L); };

describe("traceLayout", () => {
  it("lays a run in series on one straight row, evenly spaced", () => {
    const L = lay([e("P1", "X1"), e("X1", "X2"), e("X2", "C1")]);
    const at = ["P1", "X1", "X2", "C1"].map((id) => L.at.get(id)!);
    const steps = at.slice(1).map((p, i) => p.col - at[i].col);
    expect(steps.every((d) => d > 0 && d === steps[0])).toBe(true);
    expect(new Set(at.map((p) => p.row)).size).toBe(1);
    expect(L.start).toEqual(["P1"]);
    check(L);
  });

  it("starts at the feed the most of the unit is downstream of, its spare stacked with it", () => {
    const L = lay([e("P1", "X1"), e("P1A", "X1"), e("X1", "X2"), e("X2", "C1"), e("P9", "C1")]);
    expect(L.start.slice().sort()).toEqual(["P1", "P1A"]);
    expect(L.pairs).toEqual([["P1", "P1A"]]);
    const a = L.at.get("P1")!, b = L.at.get("P1A")!;
    expect(a.col).toBe(b.col);
    expect(Math.abs(a.row - b.row)).toBe(1);
    expect(a.col).toBeLessThan(L.at.get("X1")!.col);
    noCrossings(L);
  });

  it("splits into two and joins again, every line straight", () => {
    const L = lay([e("P1", "X1"), e("P1", "H1"), e("X1", "C1"), e("H1", "C1")]);
    const a = L.at.get("X1")!, b = L.at.get("H1")!, c = L.at.get("C1")!;
    expect(Math.abs(a.row - b.row)).toBeGreaterThanOrEqual(1);
    expect(c.col).toBeGreaterThan(Math.max(a.col, b.col));
    expect(L.at.get("P1")!.col).toBeLessThan(Math.min(a.col, b.col));
    for (const l of L.lines.values()) expect(l.via).toEqual([]);
    check(L);
  });

  it("follows a stream through an exchanger, not into its other side", () => {
    // Crude: P1 > X1 > C1. The tower's bottoms come back through X1's
    // other side and on to Y1.
    const L = lay([e("P1", "X1", "crude"), e("X1", "C1", "crude"), e("C1", "X1", "resid"), e("X1", "Y1", "resid")]);
    const row = ["P1", "X1", "C1"].map((id) => L.at.get(id)!);
    expect(row[0].col).toBeLessThan(row[1].col);
    expect(row[1].col).toBeLessThan(row[2].col);
    expect(L.lines.get("C1>X1")!.kind).toBe("back");
    const T = traceTimes(L);
    expect(T.lit.get("Y1")!).toBeGreaterThan(T.lit.get("C1")!);
    check(L);
  });

  it("carries a line back over the pieces between, never through them", () => {
    const L = lay([e("P1", "X1"), e("X1", "X2"), e("X2", "X3"), e("X3", "D1"), e("D1", "X1"), e("D1", "X4")]);
    expect(L.lines.get("D1>X1")!.kind).toBe("back");
    check(L);
  });

  it("draws a flow that can't lie flat with as few lines carried as it must", () => {
    // Three pieces each to the same three others (all of different kinds,
    // so none pair up): no flat drawing has every line, so at least one is
    // carried, and nothing crosses.
    const edges = ["A1", "H1", "K1"].flatMap((a) => ["B1", "E1", "F1"].map((b) => e(a, b)));
    const L = lay([e("P1", "A1"), e("P1", "H1"), e("P1", "K1"), ...edges]);
    const carried = [...L.lines.values()].filter((l) => l.gap !== undefined);
    expect(carried.length).toBeGreaterThanOrEqual(1);
    expect(carried.length).toBeLessThanOrEqual(3);
    check(L);
  });

  it("keeps a larger unit with recycles straight and uncrossed, the same every time", () => {
    const edges = [
      e("P1", "X1", "f"), e("X1", "X2", "f"), e("X2", "H1", "f"), e("H1", "C1", "f"),
      e("C1", "P2", "b"), e("P2", "X2", "b"), e("X2", "X1", "b"), e("X1", "T1", "b"),
      e("C1", "D1", "o"), e("D1", "P3", "o"), e("P3", "C1", "r"), e("P3", "T2", "o"),
      e("C1", "P4", "s"), e("P4", "X3", "s"), e("X3", "C1", "s"), e("P9", "D1", "w"),
    ];
    const L = lay(edges);
    check(L);
    const again = lay(edges);
    expect([...again.at]).toEqual([...L.at]);
  });
  it("starts where the flow comes in from outside, though another feed reaches more", () => {
    const edges = [e("IN", "P1"), e("P1", "E1"), e("E1", "E2"), e("E2", "E3"), e("F2", "P2"), e("P2", "E1"), e("F2", "K1"), e("K1", "K2"), e("K2", "K3"), e("K3", "E3")];
    expect(lay(edges).start).toEqual(["F2"]);
    const L = traceLayout(ids(edges), edges, { inlet: (id) => id === "IN" });
    expect(L.start[0]).toBe("IN");
    check(L);
  });

  it("puts a run apart inside the picture, by its neighbours on the drawing, not under it all", () => {
    const main = [e("A1", "A2"), e("A2", "A3"), e("A3", "A4"), e("A4", "A5"), e("A5", "A6")];
    const edges = [...main, e("B1", "B2")];
    const spot: Record<string, readonly [number, number, number]> = {
      A1: [1, 0, 100], A2: [1, 100, 100], A3: [1, 200, 100], A4: [1, 300, 100], A5: [1, 400, 100], A6: [1, 500, 100],
      B1: [1, 200, 160], B2: [1, 300, 160],
    };
    const L = traceLayout(ids(edges), edges, { hint: (id) => spot[id] ?? null });
    const a3 = L.at.get("A3")!, b1 = L.at.get("B1")!, b2 = L.at.get("B2")!;
    const rows = ["A1", "A2", "A3", "A4", "A5", "A6"].map((id) => L.at.get(id)!.row);
    // Beside the run's own pieces, within its length, near A3.
    expect(Math.abs(b1.col - a3.col)).toBeLessThanOrEqual(3);
    expect(Math.max(b1.row, b2.row) - Math.max(...rows)).toBeLessThanOrEqual(2.5);
    expect(L.cols).toBe(L.at.get("A6")!.col + 1);
    check(L);
  });

  it("runs a line out of a pump pair level first, clear of the pump over and under", () => {
    // The pair feeds one piece far up the picture.
    const edges = [e("F1", "P5"), e("F1", "P5A"), e("P5", "E1"), e("P5A", "E1"), e("E1", "E2"), e("E2", "E3"), e("P5", "E9"), e("P5A", "E9"), e("E9", "E8"), e("E8", "E3")];
    const L = traceLayout(ids(edges), edges, { mixes: () => false });
    expect(L.pairs.map((p) => p.slice().sort())).toEqual([["P5", "P5A"]]);
    clearOfPieces(L);
    noCrossings(L);
  });
});

describe("traceTimes", () => {
  it("reaches each piece a step a column, both sides of a split at once", () => {
    const L = lay([e("P1", "X1"), e("P1", "X2"), e("X1", "C1"), e("X2", "C1")]);
    const T = traceTimes(L);
    expect(T.lit.get("P1")).toBe(0);
    expect(T.lit.get("X1")).toBe(T.lit.get("X2"));
    expect(T.lit.get("C1")!).toBeGreaterThan(T.lit.get("X1")!);
    // Each line once.
    expect(T.go.size).toBe(4);
  });

  it("tours the start's trace first, then each feed of its own", () => {
    const L = lay([e("P1", "X1"), e("X1", "X2"), e("X2", "C1"), e("P9", "C1")]);
    const T = traceTimes(L);
    expect(T.tour[0].from).toEqual(["P1"]);
    expect(T.tour.some((t) => t.from.includes("P9"))).toBe(true);
    // One at a time: each trace sets off after the one before ends.
    for (let k = 1; k < T.tour.length; k++) expect(T.tour[k].t0).toBeGreaterThan(T.tour[k - 1].t1);
    expect(T.end).toBeGreaterThanOrEqual(T.tour[T.tour.length - 1].t1);
  });

  it("from a picked piece, only what is downstream of it", () => {
    const L = lay([e("P1", "X1"), e("X1", "X2"), e("X2", "C1"), e("P9", "C1")]);
    const T = traceTimes(L, ["X2"]);
    expect(T.lit.get("X2")).toBe(0);
    expect(T.lit.has("C1")).toBe(true);
    expect(T.lit.has("P1")).toBe(false);
    expect(T.lit.has("P9")).toBe(false);
    expect(T.tour).toHaveLength(1);
    expect(T.to).toBeUndefined();
  });

  it("from a picked end nothing flows out of, what feeds it, from the column it's drawn off", () => {
    // P1 feeds a column; its side draw runs through a pump and a cooler out
    // to storage (OUT); P9 feeds something else.
    const L = lay([e("P1", "E1", "feed"), e("E1", "C1", "feed"), e("C1", "P2", "draw"), e("P2", "X1", "draw"), e("X1", "OUT", "cool"), e("C1", "X2", "tops"), e("X2", "D1", "tops"), e("D1", "C1", "reflux"), e("P9", "X3")]);
    const T = traceTimes(L, ["OUT"]);
    expect(T.to).toEqual(["OUT"]);
    expect(T.tour).toHaveLength(1);
    expect(T.tour[0].from).toEqual(["C1"]);
    expect(T.lit.get("C1")).toBe(0);
    // The draw's own path, not what feeds the column, nor anything else.
    for (const id of ["P2", "X1", "OUT"]) expect(T.lit.has(id), id).toBe(true);
    for (const id of ["P1", "E1", "X2", "D1", "P9", "X3"]) expect(T.lit.has(id), id).toBe(false);
    expect(T.lit.get("OUT")!).toBeGreaterThan(T.lit.get("X1")!);
    expect(T.go.size).toBe(3);
  });

  it("from a picked end with no column on the way, as far back as it goes, every line that leads to it", () => {
    // Streams change on the way: every line to OUT still runs.
    const L = lay([e("P1", "X1", "a"), e("X1", "X2", "b"), e("X1", "X3", "a"), e("X2", "OUT", "c"), e("X3", "OUT", "d"), e("P9", "X4")]);
    const T = traceTimes(L, ["OUT"]);
    expect(T.tour[0].from).toEqual(["P1"]);
    for (const id of ["X1", "X2", "X3", "OUT"]) expect(T.lit.has(id), id).toBe(true);
    for (const id of ["P9", "X4"]) expect(T.lit.has(id), id).toBe(false);
    expect(T.go.size).toBe(5);
  });

  it("from a picked end, back along its own stream through an exchanger, not the other side's", () => {
    // Feed in through the tubes of X1; the side draw through its shell
    // and out to storage.
    const L = lay([e("P1", "X1", "feed"), e("X1", "C1", "feed"), e("C1", "P2", "draw"), e("P2", "X1", "draw"), e("X1", "OUT", "draw")]);
    const T = traceTimes(L, ["OUT"]);
    expect(T.tour[0].from).toEqual(["C1"]);
    for (const id of ["C1", "P2", "X1", "OUT"]) expect(T.lit.has(id), id).toBe(true);
    expect(T.lit.has("P1")).toBe(false);
    expect(T.go.has("P1>X1")).toBe(false);
    expect(T.go.has("X1>C1")).toBe(false);
  });

  it("from a picked drum nothing flows out of, what feeds the drum", () => {
    const L = lay([e("P1", "X1"), e("X1", "D1"), e("P9", "X4")]);
    const T = traceTimes(L, ["D1"]);
    expect(T.to).toEqual(["D1"]);
    expect(T.tour[0].from).toEqual(["P1"]);
    expect(T.lit.has("D1")).toBe(true);
  });

  it("from a picked piece in a loop with nothing coming in, from the farthest back", () => {
    const L = lay([e("A1", "B1"), e("B1", "A1"), e("B1", "OUT")]);
    const T = traceTimes(L, ["OUT"]);
    expect(T.to).toEqual(["OUT"]);
    expect(T.tour[0].from).toEqual(["A1"]);
    expect(T.lit.has("OUT")).toBe(true);
  });
});

describe("traceWords", () => {
  const label = (id: string) => id;
  it("says a pick's trace runs downstream, an end's upstream", () => {
    expect(traceWords({ from: ["P-101"], i: 0, n: 1, picked: true, done: false }, label)).toEqual({ head: "Tracing from P-101", sub: "What it feeds, downstream" });
    expect(traceWords({ from: ["P-101"], i: 0, n: 1, picked: true, done: true }, label)).toEqual({ head: "Every line traced", sub: "Downstream of P-101" });
    expect(traceWords({ from: ["FEED FROM STORAGE"], i: 0, n: 1, picked: true, to: ["PRODUCT TO STORAGE"], done: false }, label)).toEqual({ head: "Tracing what feeds PRODUCT TO STORAGE", sub: "Where it comes from, upstream" });
    expect(traceWords({ from: ["FEED FROM STORAGE"], i: 0, n: 1, picked: true, to: ["PRODUCT TO STORAGE"], done: true }, label)).toEqual({ head: "Every line traced", sub: "Upstream of PRODUCT TO STORAGE" });
  });
  it("names the way a drawing's note already says it", () => {
    expect(traceWords({ from: ["FEED FROM STORAGE"], i: 0, n: 3, picked: false, done: false }, label)).toEqual({ head: "Tracing FEED FROM STORAGE", sub: "1 of 3: the main line" });
  });
  it("says so when a picked piece has no open line to run", () => {
    expect(traceWords({ from: ["V-105"], i: 0, n: 0, picked: true, none: true, done: true }, label)).toEqual({ head: "Nothing runs from V-105", sub: "No open line: closed, out of service, or not read" });
  });
});

// Owner, Dec 9: "i still cant have certain things on its own linear plan
// ... it all needs to be a whole". A piece whose only line is closed, one
// on the drawing with no line read, a drawn pump's spare: each stands in
// the picture, by what it's tied to or where the drawing has it.
describe("closed lines and pieces with no line, in the picture", () => {
  it("lays a closed line's lone piece by the piece it's tied to; the trace never runs it", () => {
    const L = lay([e("P1", "X1"), e("X1", "C1"), { a: "C1", b: "V9", stream: "s", shut: true }]);
    expect(L.lines.get("C1>V9")?.shut).toBe(true);
    expect(L.lines.get("X1>C1")?.shut).toBeUndefined();
    // In the run, straight on from C1 with nothing between: where an open
    // line would put it.
    const open = lay([e("P1", "X1"), e("X1", "C1"), e("C1", "V9")]);
    expect(L.at.get("V9")).toEqual(open.at.get("V9"));
    expect(L.lines.get("C1>V9")?.via).toEqual([]);
    check(L);
    const T = traceTimes(L);
    expect(T.go.has("C1>V9")).toBe(false);
    expect(T.lit.has("V9")).toBe(false);
    expect(T.lit.has("C1")).toBe(true);
    // Picked: nothing runs from it.
    const P = traceTimes(L, ["V9"]);
    expect(P.tour).toHaveLength(0);
    expect(P.go.size).toBe(0);
  });

  it("an open line wins over a closed one the same way", () => {
    const L = lay([{ a: "P1", b: "X1", stream: "s", shut: true }, e("P1", "X1"), e("X1", "C1")]);
    expect(L.lines.get("P1>X1")?.shut).toBeUndefined();
    expect(traceTimes(L).go.has("P1>X1")).toBe(true);
  });

  it("puts a piece with no line where the drawing has it, inside the picture", () => {
    const spots: Record<string, [number, number, number]> = { P1: [1, 0, 0], X1: [1, 10, 0], X2: [1, 20, 0], C1: [1, 30, 0], X7: [1, 11, 4] };
    const run = [e("P1", "X1"), e("X1", "X2"), e("X2", "C1")], opts = { hint: (id: string) => spots[id] ?? null, mixes: (id: string) => id.startsWith("C") };
    const L = traceLayout(["P1", "X1", "X2", "C1", "X7"], run, opts), L0 = traceLayout(["P1", "X1", "X2", "C1"], run, opts);
    const x1 = L.at.get("X1")!, x7 = L.at.get("X7")!;
    // By X1, its nearest on the drawing: not a row of its own under it all,
    // nor a column of its own after it.
    expect(Math.abs(x7.col - x1.col)).toBeLessThanOrEqual(1);
    expect(Math.abs(x7.row - x1.row)).toBeLessThanOrEqual(2);
    expect(L.cols).toBe(L0.cols);
    for (const id of ["P1", "X1", "X2", "C1"]) expect(L.at.get(id), id).toEqual(L0.at.get(id));
    expect(traceTimes(L).lit.has("X7")).toBe(false);
  });

  it("stands a piece tied to another by it, wherever the drawing has it", () => {
    const spots: Record<string, [number, number, number]> = { P1: [1, 0, 0], X1: [1, 10, 0], X2: [1, 20, 0], C1: [1, 30, 0], Y9: [1, 0, 40] };
    const run = [e("P1", "X1"), e("X1", "X2"), e("X2", "C1")];
    // Drawn nearest P1, but tied to C1 (the nearest of its kind, say).
    const L = traceLayout(["P1", "X1", "X2", "C1", "Y9"], run, { hint: (id) => spots[id] ?? null, by: (id) => (id === "Y9" ? "C1" : null) });
    const c1 = L.at.get("C1")!, y9 = L.at.get("Y9")!;
    expect(Math.hypot(y9.col - c1.col, y9.row - c1.row)).toBeLessThanOrEqual(1.6);
  });

  it("puts pieces tied to nothing by the middle of the picture, never in a row under it", () => {
    // Owner, Dec 10: "you can not pull things out and stick them on the bottom".
    const run = [e("P1", "X1"), e("X1", "X2"), e("X2", "X3"), e("X3", "C1")];
    const L = traceLayout([...ids(run), "K7", "K8", "K9"], run);
    const on = ids(run).map((id) => L.at.get(id)!);
    const cols = on.map((p) => p.col), rows = on.map((p) => p.row);
    const mid = { col: (Math.min(...cols) + Math.max(...cols)) / 2, row: (Math.min(...rows) + Math.max(...rows)) / 2 };
    for (const id of ["K7", "K8", "K9"]) {
      const k = L.at.get(id)!;
      expect(Math.hypot(k.col - mid.col, k.row - mid.row), id).toBeLessThanOrEqual(2.5);
      expect(k.row, id).toBeLessThanOrEqual(Math.max(...rows) + 1.2);
    }
  });
});

describe("a unit's pieces with no open line", () => {
  const link = (key: string, from: string, to: string, extra: Partial<{ nc: boolean; oos: boolean }> = {}): PfdItemRow => ({
    id: key, map_id: "m", org_id: "o", key, kind: "link", added: false, verdict: null, note: null, checked_by: null, checked_by_name: null, checked_at: null,
    data: { key, from, to, color: "#1f4e9c", stream: null, undirected: false, sure: true, nc: !!extra.nc, oos: !!extra.oos, seen: [] } as unknown as PfdItemRow["data"],
  });
  const thing = (tag: string, x: number, number?: string) => ({ key: `tag:${tag}`, kind: "equipment", tag, name: null, oos: false, drawn: true, seen: [{ page: 1, box: [x, 10, x + 2, 12] }], ...(number ? { number } : {}) });
  // Not on the drawing: V-108, C-109, and a second E-102 (the registry has
  // it twice; the drawing's, by its number, is the first).
  const site = [
    { id: "p", tag: "P-101", code: "1026.01", unit: "10" }, { id: "pa", tag: "P-101A", code: "1026.02", unit: "10" },
    { id: "e", tag: "E-102", code: "1030.01", unit: "10" }, { id: "v", tag: "V-103", code: "1010.01", unit: "10" },
    { id: "x", tag: "X-104", code: "1030.02", unit: "10" }, { id: "v5", tag: "V-105", code: "1010.02", unit: "10" },
    { id: "c9", tag: "C-109", code: "1015.01", unit: "10" }, { id: "v8", tag: "V-108", code: "1010.08", unit: "10" },
    { id: "e2", tag: "E-102", code: "1031.07", unit: "10" },
  ];
  const things = [thing("P-101", 0), thing("E-102", 10, "1030.01"), thing("V-103", 20), thing("X-104", 30), thing("V-105", 40)];
  const pfd = { map: { id: "m", unit_code: "10", book: { things } }, items: [
    link("1", "tag:P-101", "tag:E-102"), link("2", "tag:E-102", "tag:V-103"),
    // V-105's one line is out of service; E-102 to V-103 also runs through a
    // closed valve, beside the open line.
    link("3", "tag:V-103", "tag:V-105", { oos: true }), link("4", "tag:E-102", "tag:V-103", { nc: true }),
  ] } as unknown as UnitPfd;
  const assetOf = placeThings(things as never, "10", site);
  const byId = new Map(site.map((a) => [a.id, a]));
  const flow = unitFlow(pfd, { assetOf, own: new Set(site.map((a) => a.id)), piece: (id) => { const p = byId.get(id); return p ? { tag: p.tag, unit: p.unit } : null; } });

  it("draws a closed line only where it's the one line a piece has, dotted", () => {
    expect(flow.lines.filter((l) => l.shut)).toEqual([expect.objectContaining({ a: "asset:v", b: "asset:v5", shut: "oos" })]);
    expect(flow.tally).toEqual({ links: 4, drawn: 3, out: 0, shut: 1, dotted: 1, wrong: 0, apart: 0 });
    expect(flowTallyWords(flow.tally)).toBe("3 of 4 lines drawn, 1 of them closed or out of service, drawn dotted. Not drawn: 1 more closed or out of service.");
  });
  it("stands every piece with no line by something, none apart", () => {
    const of = (id: string) => flow.alone.find((a) => a.id === id);
    // On the drawing: where it has it.
    expect(of("asset:x")).toEqual({ id: "asset:x", at: [1, 31, 11] });
    // A spare the drawing doesn't show: by its pump.
    expect(of("asset:pa")).toEqual({ id: "asset:pa", at: [1, 1, 11], by: "asset:p", why: "spare" });
    // The registry's second E-102: by the one drawn.
    expect(of("asset:e2")).toEqual({ id: "asset:e2", at: [1, 11, 11], by: "asset:e", why: "same" });
    // Not on the drawing: by the nearest tag of its kind on the flow (V-105,
    // not V-103).
    expect(of("asset:v8")).toEqual({ id: "asset:v8", at: [1, 41, 11], by: "asset:v5", why: "kind" });
    // Nothing of its kind on the flow: tied to nothing, still in the picture.
    expect(of("asset:c9")).toEqual({ id: "asset:c9", at: null, why: "none" });
    expect(flow.alone).toHaveLength(5);
    expect(flow).not.toHaveProperty("off");
  });
});

describe("a unit's island laid out by its flow", () => {
  type V3 = [number, number, number];
  const inf = (kind: string, role: string, level: number, parentId: string | null) =>
    ({ kind, kindLabel: kind, docs: 0, equipment: 0, openable: false, open: false, parentId, role, family: "equipment", shape: 0, level, icon: null } as unknown as GlobeInfo);
  const pos: Record<string, V3> = { u: [0, -500, 0], pumps: [0, -1000, 0], ex: [50, -1000, 0], drums: [100, -1000, 0] };
  const info = new Map<string, GlobeInfo>([["u", inf("area", "area", 1, null)], ["pumps", inf("category", "type", 2, "u")], ["ex", inf("category", "type", 2, "u")], ["drums", inf("category", "type", 2, "u")]]);
  const nodes = [{ id: "u", label: "Unit 10" }, { id: "pumps", label: "Pumps" }, { id: "ex", label: "Exchangers" }, { id: "drums", label: "Drums" }];
  const pieces: Array<[string, string, string]> = [["p", "P-101", "pumps"], ["pa", "P-101A", "pumps"], ["e", "E-102", "ex"], ["x", "X-104", "ex"], ["v", "V-103", "drums"], ["v5", "V-105", "drums"], ["v6", "V-106", "drums"], ["c9", "C-109", "drums"]];
  pieces.forEach(([id, tag, t], k) => { pos[id] = [k * 30, -1500, 0]; info.set(id, inf("asset", "asset", 3, t)); nodes.push({ id, label: tag }); });
  const g = { pos, info, nodes };
  const spots: Record<string, V3> = { p: [1, 0, 0], pa: [1, 0, 0], e: [1, 10, 0], x: [1, 12, 5], v: [1, 20, 0], v5: [1, 30, 0] };
  const flows: IslandFlows = {
    edges: [{ a: "p", b: "e" }, { a: "e", b: "v" }, { a: "v", b: "v5", shut: true }],
    // V-106 has no spot on the drawing; C-109 isn't on it at all (in no
    // list here): both still stand in the picture.
    alone: [{ id: "x" }, { id: "pa", by: "p" }, { id: "v6" }],
    hint: (id) => spots[id] ?? null,
  };

  it("takes the closed line and every piece of the island into the picture", () => {
    const input = flowInput(g, "u", flows)!;
    expect(input.edges.find((x) => x.b === "v5")?.shut).toBe(true);
    for (const id of ["p", "pa", "e", "x", "v", "v5", "v6", "c9"]) expect(input.ids, id).toContain(id);
    expect(input.by).toEqual([["pa", "p"]]);
  });
  it("no flow from closed lines alone", () => {
    expect(flowInput(g, "u", { ...flows, edges: [{ a: "p", b: "e" }, { a: "v", b: "v5", shut: true }] })).toBeNull();
  });
  it("stands every piece in the one picture, none in a row under it, and draws the closed line dotted", () => {
    // The layout is handed in (the map works it out off the page's thread);
    // without one there is no flow island.
    expect(flowPlan(g, "u", "tower", flows)).toBeNull();
    const fp = flowPlan(g, "u", "tower", { ...flows, layout: layTrace })!;
    for (const id of ["p", "pa", "e", "x", "v", "v5", "v6", "c9"]) expect(fp.flow.layout.at.has(id), id).toBe(true);
    expect(fp.flow.lines.find((l) => l.b === "v5")?.shut).toBe(true);
    expect(fp.flow).not.toHaveProperty("notes");
    // Owner, Dec 10: "you can not pull things out and stick them on the
    // bottom". The spare by its pump; the two tied to nothing by the middle
    // of the picture, never under the open lines' pieces.
    const at = (id: string) => fp.flow.layout.at.get(id)!;
    expect(Math.hypot(at("pa").col - at("p").col, at("pa").row - at("p").row)).toBeLessThanOrEqual(1.6);
    const flowRows = ["p", "e", "v", "v5"].map((id) => at(id).row), flowCols = ["p", "e", "v", "v5"].map((id) => at(id).col);
    for (const id of ["v6", "c9"]) {
      expect(at(id).row, id).toBeLessThanOrEqual(Math.max(...flowRows) + 1.2);
      expect(at(id).col, id).toBeGreaterThanOrEqual(Math.min(...flowCols));
      expect(at(id).col, id).toBeLessThanOrEqual(Math.max(...flowCols));
    }
  });
});

describe("flowTally", () => {
  const item = (key: string, from: string, to: string, extra: Partial<{ nc: boolean; oos: boolean }> = {}, verdict: PfdItemRow["verdict"] = null): PfdItemRow => ({
    id: key, map_id: "m", org_id: "o", key, kind: "link", added: false, verdict, note: null, checked_by: null, checked_by_name: null, checked_at: null,
    data: { from, to, color: "#000000", undirected: false, nc: !!extra.nc, oos: !!extra.oos } as unknown as PfdItemRow["data"],
  });
  const things = [
    { key: "a", kind: "equipment", tag: "P-101" }, { key: "b", kind: "equipment", tag: "E-102" }, { key: "c", kind: "equipment", tag: "V-103" },
    { key: "x", kind: "equipment", tag: "V-109" }, { key: "zz", kind: "equipment", tag: "C-107" },
    { key: "q", kind: "equipment", tag: "P-108" }, { key: "r", kind: "equipment", tag: "P-109" },
  ];
  const pfd = { map: { id: "m", unit_code: "10", book: { things } }, items: [
    item("1", "a", "b"), item("2", "a", "b"), item("3", "b", "c"),
    item("4", "b", "c", { nc: true }), item("5", "c", "x"), item("6", "c", "zz"), item("7", "a", "c", {}, "wrong"),
    item("8", "q", "r"),
  ] } as unknown as UnitPfd;
  const ctx = () => ({ assetOf: new Map([["a", "A"], ["b", "B"], ["c", "C"], ["x", "X"]]), own: new Set(["A", "B", "C"]) });

  it("counts every line once: drawn (to the unit's pieces or outside ends), or why not", () => {
    const t = flowTally([pfd], ctx);
    expect(t).toEqual({ links: 8, drawn: 5, out: 2, shut: 1, dotted: 0, wrong: 1, apart: 1 });
  });

  it("says what is drawn and why the rest is not", () => {
    const t = flowTally([pfd], ctx);
    expect(flowTallyWords(t)).toBe("5 of 8 lines drawn, 2 of them to or from storage, other units or equipment not in the registry. Not drawn: 1 closed or out of service, 1 marked wrong, 1 not joined to the unit.");
    expect(flowTallyWords({ links: 3, drawn: 3, out: 0, shut: 0, dotted: 0, wrong: 0, apart: 0 })).toBe("All 3 lines drawn.");
    expect(flowTallyWords({ links: 10, drawn: 8, out: 2, shut: 1, dotted: 1, wrong: 1, apart: 0 })).toBe("8 of 10 lines drawn, 2 of them to or from storage, other units or equipment not in the registry; 1 closed or out of service, drawn dotted. Not drawn: 1 more closed or out of service, 1 marked wrong.");
  });
});

describe("a unit's flow, whole", () => {
  const link = (key: string, from: string, to: string, extra: Partial<{ nc: boolean; stream: string }> = {}): PfdItemRow => ({
    id: key, map_id: "m", org_id: "o", key, kind: "link", added: false, verdict: null, note: null, checked_by: null, checked_by_name: null, checked_at: null,
    data: { key, from, to, color: "#1f4e9c", stream: extra.stream ?? null, undirected: false, sure: true, nc: !!extra.nc, oos: false, seen: [] } as unknown as PfdItemRow["data"],
  });
  const thing = (key: string, kind: "equipment" | "end" | "connector", tag: string | null, name: string | null = null, number?: string) =>
    ({ key, kind, tag, name, oos: false, drawn: kind === "equipment", seen: [{ page: 1, box: [0, 0, 1, 1] }], ...(number ? { number } : {}) });
  // Unit 10's registry, and two other units' (all made up). The registry
  // writes one heater "H-011"; unit 30 has its own V-105.
  const site = [
    { id: "p1", tag: "P-101", code: "1026.01", unit: "10" }, { id: "e1", tag: "E-101", code: "1030.01", unit: "10" },
    { id: "h1", tag: "H-011", code: "1035.01", unit: "10" }, { id: "v2", tag: "V-102", code: "1010.02", unit: "10" },
    { id: "x5", tag: "E-105", code: "1010.05", unit: "10" },
    { id: "g5", tag: "V-105", code: "3010.19", unit: "30" }, { id: "g1", tag: "D-1", code: "3010.01", unit: "30" }, { id: "g2", tag: "D-2", code: "3010.02", unit: "30" },
    { id: "w1", tag: "V-201", code: "4010.01", unit: "40" }, { id: "w2", tag: "B-401", code: "4010.02", unit: "40" }, { id: "w3", tag: "B-402", code: "4010.03", unit: "40" },
  ];
  const units = [
    { code: "10", label: "Feed Unit" }, { code: "30", label: "Gas Recovery Unit (GRU)" }, { code: "40", label: "Cooling Water (Utility)" },
    { code: "90", label: "Storage" }, { code: "50", label: "Product Treater Unit (PTU)" }, { code: "60", label: "Truck Rack", onMap: false },
  ];
  const things = [
    thing("tag:P-101", "equipment", "P-101"), thing("tag:E-101", "equipment", "E-101"),
    thing("tag:H-11", "equipment", "H-11", "HEATER", "1035.01"),
    thing("tag:V-105", "equipment", "V-105", "STRIPPER TOWER", "1010.05"),
    thing("tag:V-201", "equipment", "V-201", "WATER DRUM", "4010.01"),
    thing("tag:C-7", "equipment", "C-7"),
    thing("tag:V-102", "equipment", "V-102"),
    thing("end:1:1", "end", null, "FEED FROM STORAGE"),
    thing("end:1:2", "end", null, "PRODUCT TO STORAGE"),
    thing("end:1:3", "connector", null, "NAPHTHA TO PTU"),
    thing("end:1:4", "end", null, "GAS OIL TO SALES TREATER"),
    thing("end:1:5", "end", null, "REFLUX FM. E-101"),
    thing("end:1:6", "end", null, "OFF-SPEC TO TRUCK RACK"),
  ];
  const pfd = { map: { id: "m", unit_code: "10", book: { things } }, items: [
    link("1", "end:1:1", "tag:P-101", { stream: "FEED" }), link("2", "tag:P-101", "tag:E-101"), link("3", "tag:E-101", "tag:H-11"),
    link("4", "tag:H-11", "tag:V-105"), link("5", "tag:V-105", "tag:V-201"), link("6", "tag:V-105", "tag:C-7"),
    link("7", "tag:V-105", "end:1:2"), link("8", "tag:V-105", "end:1:3"), link("9", "tag:V-105", "end:1:4"),
    link("10", "end:1:5", "tag:V-102"), link("11", "tag:V-102", "end:1:6"),
  ] } as unknown as UnitPfd;
  const assetOf = placeThings(things as never, "10", site);
  const own = new Set(site.filter((a) => a.unit === "10").map((a) => a.id));
  const byId = new Map(site.map((a) => [a.id, a]));
  const flow = unitFlow(pfd, { assetOf, own, units, numberUnit: numberUnits(site), piece: (id) => { const p = byId.get(id); return p ? { tag: p.tag, unit: p.unit } : null; } });
  const end = (id: string) => flow.ends.find((e) => e.id === id);

  it("matches by tag in the unit, leading zeros aside, and by the drawing's equipment number", () => {
    expect(tagKey("h-011")).toBe("H-11");
    expect(assetOf.get("tag:H-11")).toBe("h1");
    expect(assetOf.get("tag:V-201")).toBe("w1");
  });
  it("never takes the next unit's piece for one whose number says it is this unit's", () => {
    // 1010.05 is unit 10's; the registry's 1010.05 is an E (other letters),
    // and unit 30's V-105 is not this one.
    expect(assetOf.has("tag:V-105")).toBe(false);
    expect(end("end:m:tag:V-105")?.label).toBe("V-105 · not in the registry");
    expect(end("end:m:tag:V-105")?.line).toMatch(/STRIPPER TOWER, 1010\.05/);
  });
  it("breaks a tie when two of the unit's pieces share a tag, by how the unit numbers that kind", () => {
    const reg = [
      { id: "a", tag: "E-101", code: "1030.01", unit: "10" }, { id: "b", tag: "E-102", code: "1030.02", unit: "10" },
      { id: "c", tag: "E-110", code: "1030.10", unit: "10" }, { id: "d", tag: "E-110", code: "1010.10", unit: "10" },
      { id: "e", tag: "V-101", code: "1010.01", unit: "10" },
    ];
    expect(placeThings([{ key: "t", kind: "equipment", tag: "E-110", name: null }] as never, "10", reg).get("t")).toBe("c");
    // Split evenly: no guess.
    const even = [...reg.slice(0, 1), { id: "f", tag: "E-103", code: "1010.03", unit: "10" }, ...reg.slice(2)];
    expect(placeThings([{ key: "t", kind: "equipment", tag: "E-110", name: null }] as never, "10", even).has("t")).toBe(false);
  });
  it("reads a note that names one piece as that piece", () => {
    expect(assetOf.get("end:1:5")).toBe("e1");
    expect(flow.lines.some((l) => l.a === "asset:e1" && l.b === "asset:v2")).toBe(true);
  });
  it("draws lines out to storage and other units as ends that go there", () => {
    expect(end("end:m:end:1:1")).toMatchObject({ kind: "place", label: "FEED FROM STORAGE", storage: true, goto: "cbunit:90" });
    expect(end("end:m:end:1:2")).toMatchObject({ storage: true, goto: "cbunit:90" });
    expect(end("end:m:end:1:3")).toMatchObject({ storage: false, goto: "cbunit:50" });
    // A name that only half fits is not a match.
    expect(end("end:m:end:1:4")).toMatchObject({ goto: null, href: null, label: "GAS OIL TO SALES TREATER" });
    expect(end("end:m:asset:w1")).toMatchObject({ kind: "away", label: "V-201 · Cooling Water", goto: "asset:w1" });
    expect(end("end:m:tag:C-7")).toMatchObject({ kind: "unknown", goto: null });
    expect(flow.lines.find((l) => l.a === "end:m:end:1:1")?.b).toBe("asset:p1");
  });
  it("opens the page of a unit with no point on the map yet", () => {
    const e = end("end:m:end:1:6");
    expect(e).toMatchObject({ kind: "place", goto: null, href: "/admin/assets?unit=60" });
    expect(e?.line).toMatch(/Nothing is filed under Truck Rack yet/);
  });
  it("is one whole: every line joined to the unit is drawn", () => {
    expect(flow.tally).toEqual({ links: 11, drawn: 11, out: 8, shut: 0, dotted: 0, wrong: 0, apart: 0 });
    expect(flow.ends).toHaveLength(8);
    // E-105 is the unit's, on no drawing: it stands by E-101, the nearest
    // tag of its kind on the flow.
    expect(flow.alone).toEqual([{ id: "asset:x5", at: [1, 0.5, 0.5], by: "asset:e1", why: "kind" }]);
  });
  it("says a unit's short name", () => {
    expect(unitShort("Product Treater Unit (PTU)")).toBe("PTU");
    expect(unitShort("Cooling Water (Utility)")).toBe("Cooling Water");
    expect(unitShort("Storage")).toBe("Storage");
  });
});
