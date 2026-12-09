import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));

import { flowLayout } from "@/lib/flowLayout";
import { flowScene, PIECE_SIZE, SCENE, type PieceKind, type Seg, type V3 } from "@/lib/flowScene";
import { flowTally, flowTallyWords, type UnitPfd, type PfdItemRow } from "@/lib/pfdMaps";

// Made-up tags only: nothing here comes from a real drawing.
const kindOf = (id: string): PieceKind => (id.startsWith("P") ? "pump" : id.startsWith("C") ? "column" : id.startsWith("T") ? "tank" : id.startsWith("D") ? "vessel" : "exchanger");
const e = (a: string, b: string, key = `${a}>${b}`) => ({ key, a, b });

const bez = (g: Seg, t: number): V3 => {
  const u = 1 - t;
  const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1, 2].map((k) => g.reduce((s, p, i) => s + p[k] * w[i], 0)) as V3;
};

describe("flowLayout", () => {
  it("lays a run in series on one row, left to right", () => {
    const L = flowLayout(["A", "B", "C"], [{ a: "A", b: "B" }, { a: "B", b: "C" }]);
    const [a, b, c] = ["A", "B", "C"].map((id) => L.at.get(id)!);
    expect([a.col, b.col, c.col]).toEqual([0, 1, 2]);
    expect(new Set([a.row, b.row, c.row]).size).toBe(1);
  });

  it("runs a loop back instead of forward", () => {
    const L = flowLayout(["A", "B", "C"], [{ a: "A", b: "B" }, { a: "B", b: "C" }, { a: "C", b: "A" }]);
    expect(L.routes.get("A>B")?.back).toBe(false);
    // The line that closes the loop gets no forward route...
    expect(L.routes.get("C>A")?.back ?? true).toBe(true);
    // ...so the scene arches it over the top.
    const S = flowScene([e("A", "B"), e("B", "C"), e("C", "A")], kindOf);
    expect(S.pipes.find((p) => p.a === "C")?.back).toBe(true);
    expect(S.pipes.filter((p) => p.back).length).toBe(1);
  });

  it("stands a separate run apart from the first", () => {
    const L = flowLayout(["A", "B", "C", "X", "Y"], [{ a: "A", b: "B" }, { a: "B", b: "C" }, { a: "X", b: "Y" }]);
    const main = ["A", "B", "C"].map((id) => L.at.get(id)!);
    const other = ["X", "Y"].map((id) => L.at.get(id)!);
    const clash = other.some((o) => main.some((m) => m.col === o.col && Math.abs(m.row - o.row) < 1));
    expect(clash).toBe(false);
  });
});

describe("flowScene", () => {
  // A small unit: a feed pump, a train of exchangers that splits and joins,
  // a column with a reflux drum, a long bypass and a separate pair.
  const flows = [
    e("P-1", "E-1"), e("E-1", "E-2"), e("E-1", "E-3"), e("E-2", "E-4"), e("E-3", "E-4"),
    e("E-4", "C-1"), e("C-1", "E-5"), e("E-5", "D-1"), e("D-1", "C-1"), e("D-1", "P-2"),
    e("P-1", "C-1"), e("C-1", "T-1"), e("E-9", "T-9"),
    e("P-1", "E-1", "again"), e("E-2", "E-2"),
  ];
  const S = flowScene(flows, kindOf);

  it("draws each pair and way once, and no line to itself", () => {
    expect(S.pipes.length).toBe(13);
    expect(S.pipes.some((p) => p.a === p.b)).toBe(false);
  });

  it("arches a line that runs back over the top", () => {
    const back = S.pipes.find((p) => p.a === "D-1" && p.b === "C-1")!;
    expect(back.back).toBe(true);
    const peak = Math.max(...back.segs.flatMap((g) => [0.25, 0.5, 0.75].map((t) => bez(g, t)[1])));
    expect(peak).toBeGreaterThan(PIECE_SIZE.column.h);
  });

  it("leaves a piece from its right side and enters the next from its left", () => {
    for (const p of S.pipes.filter((q) => !q.back)) {
      const A = S.pieces.get(p.a)!, B = S.pieces.get(p.b)!;
      const first = p.segs[0][0], last = p.segs[p.segs.length - 1][3];
      expect(first[0]).toBeCloseTo(A.x + PIECE_SIZE[A.kind].hx, 5);
      expect(last[0]).toBeCloseTo(B.x - PIECE_SIZE[B.kind].hx, 5);
      expect(first[1]).toBeCloseTo(SCENE.RUN, 5);
      expect(last[1]).toBeCloseTo(SCENE.RUN, 5);
    }
  });

  it("never runs a pipe through a piece", () => {
    for (const p of S.pipes.filter((q) => !q.back)) {
      for (const g of p.segs) for (let i = 1; i < 20; i++) {
        const [x, y, z] = bez(g, i / 20);
        for (const q of S.pieces.values()) {
          if (q.id === p.a || q.id === p.b) continue;
          const s = PIECE_SIZE[q.kind];
          const inside = Math.abs(x - q.x) < s.hx && Math.abs(z - q.z) < s.hz && y < s.h;
          expect(inside, `${p.key} passes through ${q.id}`).toBe(false);
        }
      }
    }
  });

  it("is level where it runs straight and bows up only where it moves across", () => {
    const straight = S.pipes.find((p) => p.a === "E-5" && p.b === "D-1")!;
    const A = S.pieces.get("E-5")!, B = S.pieces.get("D-1")!;
    if (A.z === B.z) for (const g of straight.segs) for (const q of g) expect(q[1]).toBeCloseTo(SCENE.RUN, 5);
    for (const p of S.pipes.filter((q) => !q.back)) for (const g of p.segs) for (const q of g) expect(q[1]).toBeLessThanOrEqual(SCENE.RUN + SCENE.BOW_MAX / 0.75 + 1e-6);
  });

  it("frames everything it draws", () => {
    const [x0, z0, x1, z1] = S.box;
    for (const p of S.pieces.values()) { expect(p.x).toBeGreaterThanOrEqual(x0); expect(p.x).toBeLessThanOrEqual(x1); expect(p.z).toBeGreaterThanOrEqual(z0); expect(p.z).toBeLessThanOrEqual(z1); }
    expect(S.top).toBeGreaterThanOrEqual(PIECE_SIZE.column.h);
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

  it("counts lines the way the view draws them", () => {
    const t = flowTally([pfd], assetOf, new Set(["A", "B", "C"]));
    expect(t).toEqual({ links: 7, drawn: 2, wrong: 1, shut: 1, away: 1, unknown: 1 });
  });

  it("says what is drawn and why the rest is not", () => {
    const t = flowTally([pfd], assetOf, new Set(["A", "B", "C"]));
    expect(flowTallyWords(t)).toBe("2 of 7 lines drawn. Not drawn: 1 closed or out of service, 1 to another unit, 1 to a tag not in the registry, 1 marked wrong.");
  });
});
