import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { traceLayout, traceTimes, type FlowEdge, type Pt, type TraceLayout } from "@/lib/flowLayout";
import { flowTally, flowTallyWords, type UnitPfd, type PfdItemRow } from "@/lib/pfdMaps";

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
  });
});

describe("flowTally", () => {
  const item = (key: string, from: string, to: string, extra: Partial<{ nc: boolean; oos: boolean }> = {}, verdict: PfdItemRow["verdict"] = null): PfdItemRow => ({
    id: key, map_id: "m", org_id: "o", key, kind: "link", added: false, verdict, note: null, checked_by: null, checked_by_name: null, checked_at: null,
    data: { from, to, color: "#000000", undirected: false, nc: !!extra.nc, oos: !!extra.oos } as unknown as PfdItemRow["data"],
  });
  const pfd = { map: { id: "m" }, items: [
    item("1", "a", "b"), item("2", "a", "b"), item("3", "b", "c"),
    item("4", "b", "c", { nc: true }), item("5", "c", "x"), item("6", "c", "zz"), item("7", "a", "c", {}, "wrong"),
  ] } as unknown as UnitPfd;
  const assetOf = () => new Map([["a", "A"], ["b", "B"], ["c", "C"], ["x", "X"]]);

  it("counts lines the way the map draws them", () => {
    const t = flowTally([pfd], assetOf, new Set(["A", "B", "C"]));
    expect(t).toEqual({ links: 7, drawn: 2, wrong: 1, shut: 1, away: 1, unknown: 1 });
  });

  it("says what is drawn and why the rest is not", () => {
    const t = flowTally([pfd], assetOf, new Set(["A", "B", "C"]));
    expect(flowTallyWords(t)).toBe("2 of 7 lines drawn. Not drawn: 1 closed or out of service, 1 to another unit, 1 to a tag not in the registry, 1 marked wrong.");
  });
});
