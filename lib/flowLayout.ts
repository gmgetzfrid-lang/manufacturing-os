// lib/flowLayout.ts: a unit's process flow laid out the way it runs. Pure.
//
// The unit's island lays its equipment out by type (exchangers in one
// slice, pumps in the next), so its PFD's flows ran from one side of it to
// the other and back: 94 lines across 88 pieces, all crossing (owner, Dec
// 9: "this is unreadable", "the arrangement didnt change i cant see whats
// going on"). With the flow shown, the pieces go where the flow puts them:
// each step of the flow its own column, left to right, so a line reads the
// way the stream runs; pieces fed from the same place and feeding the same
// place (a pump and its spare) stand one over the other in one column; a
// piece sits level with what feeds it where it can, so a run of pieces in
// series is a straight row. A loop (a reflux, a recycle) is the one line
// that runs back. Separate runs stand one under the other, the biggest
// first.
//
// The usual way to draw a flow sheet: break the loops, give each piece its
// step (the longest way in from a feed), order each column to keep lines
// from crossing (each piece toward the middle of its neighbors, kept when
// it crosses less), then set each piece level with its neighbors without
// two in a column closer than a row.

export interface FlowEdge { a: string; b: string }
/** Where a piece is on the drawing: sheet, then across, then down. */
export type FlowHint = (id: string) => readonly [number, number, number] | null | undefined;
export interface FlowLayout {
  /** Each piece's column (its step along the flow) and row (rows apart). */
  at: Map<string, { col: number; row: number }>;
  cols: number;
  rows: number;
  /** Where each line passes the columns it skips (col, row), from a to b,
   *  so it runs between pieces, not over them. By "a>b". A loop's line
   *  runs back (`back`). */
  routes: Map<string, { via: Array<{ col: number; row: number }>; back: boolean }>;
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export function flowLayout(ids: ReadonlyArray<string>, edges: ReadonlyArray<FlowEdge>, hint?: FlowHint): FlowLayout {
  const nodes = [...new Set(ids)];
  const has = new Set(nodes);
  const outs = new Map<string, Set<string>>(), ins = new Map<string, Set<string>>();
  for (const id of nodes) { outs.set(id, new Set()); ins.set(id, new Set()); }
  for (const e of edges) {
    if (e.a === e.b || !has.has(e.a) || !has.has(e.b)) continue;
    outs.get(e.a)!.add(e.b); ins.get(e.b)!.add(e.a);
  }
  // The drawing's own order first (sheet, across, down), then by name.
  const H = new Map(nodes.map((id) => [id, hint?.(id) ?? null]));
  const byDrawing = (a: string, b: string) => {
    const ha = H.get(a), hb = H.get(b);
    if (ha && hb) return ha[0] - hb[0] || ha[1] - hb[1] || ha[2] - hb[2] || natural.compare(a, b);
    if (ha || hb) return ha ? -1 : 1;
    return natural.compare(a, b);
  };

  // Separate runs: pieces joined by any line, either way.
  const root = new Map(nodes.map((id) => [id, id]));
  const find = (x: string): string => { let r = x; while (root.get(r) !== r) r = root.get(r)!; let y = x; while (root.get(y) !== r) { const n = root.get(y)!; root.set(y, r); y = n; } return r; };
  for (const [a, bs] of outs) for (const b of bs) { const ra = find(a), rb = find(b); if (ra !== rb) root.set(ra, rb); }
  const runs = new Map<string, string[]>();
  for (const id of [...nodes].sort(byDrawing)) { const r = find(id); const l = runs.get(r); if (l) l.push(id); else runs.set(r, [id]); }

  const boxes = [...runs.values()].map((run) => layRun(run, outs, ins, byDrawing, H));
  // The biggest run on top; smaller ones on shelves under it, side by side
  // while they fit in its width, the way the drawing's sheets read.
  boxes.sort((x, y) => y.ids - x.ids || y.cols - x.cols || byDrawing(x.first, y.first));
  const at = new Map<string, { col: number; row: number }>();
  const routes: FlowLayout["routes"] = new Map();
  const W = Math.max(1, ...boxes.map((b) => b.cols));
  let shelfY = 0, shelfH = 0, x = 0, cols = 0;
  for (const b of boxes) {
    if (x > 0 && x + b.cols > W) { shelfY += shelfH + 1.2; shelfH = 0; x = 0; }
    for (const [id, p] of b.at) at.set(id, { col: p.col + x, row: p.row + shelfY });
    for (const [k, r] of b.routes) routes.set(k, { back: r.back, via: r.via.map((p) => ({ col: p.col + x, row: p.row + shelfY })) });
    x += b.cols + 1; cols = Math.max(cols, x - 1); shelfH = Math.max(shelfH, b.rows);
  }
  return { at, cols: Math.max(cols, 0), rows: shelfY + shelfH, routes };
}

type Run = { at: Map<string, { col: number; row: number }>; cols: number; rows: number; ids: number; first: string; routes: FlowLayout["routes"] };

function layRun(run: string[], outs: Map<string, Set<string>>, ins: Map<string, Set<string>>, byDrawing: (a: string, b: string) => number, H: Map<string, readonly [number, number, number] | null>): Run {
  const inRun = new Set(run);
  // Break the loops: walk from the feeds in the drawing's order; a line
  // back to a piece still on the way is a loop, and runs back.
  const feeds = run.filter((id) => ![...ins.get(id)!].some((p) => inRun.has(p)));
  const state = new Map<string, number>();
  const fwd = new Map<string, string[]>(run.map((id) => [id, []]));
  const walk = (start: string) => {
    if (state.has(start)) return;
    const stack: Array<[string, string[]]> = [[start, [...outs.get(start)!].sort(byDrawing)]];
    state.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1];
      const nx = top[1].shift();
      if (nx === undefined) { state.set(top[0], 2); stack.pop(); continue; }
      const s = state.get(nx);
      if (s === 1) continue; // back to a piece still on the way: a loop
      fwd.get(top[0])!.push(nx);
      if (s === undefined) { state.set(nx, 1); stack.push([nx, [...outs.get(nx)!].sort(byDrawing)]); }
    }
  };
  for (const id of feeds) walk(id);
  for (const id of run) walk(id);
  const back = new Map<string, string[]>(run.map((id) => [id, []]));
  for (const [a, bs] of fwd) for (const b of bs) back.get(b)!.push(a);

  // Each piece's step: the longest way in from a feed.
  const indeg = new Map(run.map((id) => [id, back.get(id)!.length]));
  const order: string[] = [];
  const ready = run.filter((id) => indeg.get(id) === 0);
  while (ready.length) {
    ready.sort(byDrawing);
    const id = ready.shift()!;
    order.push(id);
    for (const b of fwd.get(id)!) { indeg.set(b, indeg.get(b)! - 1); if (indeg.get(b) === 0) ready.push(b); }
  }
  const step = new Map<string, number>();
  for (const id of order) step.set(id, Math.max(0, ...back.get(id)!.map((a) => step.get(a)! + 1)));
  // A feed stands just ahead of what it feeds, not out at the far left.
  for (const id of [...order].reverse()) {
    if (back.get(id)!.length || !fwd.get(id)!.length) continue;
    step.set(id, Math.max(step.get(id)!, Math.min(...fwd.get(id)!.map((b) => step.get(b)!)) - 1));
  }
  const cols = Math.max(0, ...step.values()) + 1;

  // Columns, with a stand-in where a line passes a column it skips, so
  // long lines take part in keeping lines from crossing.
  type N = { id: string; real: boolean; y0: number };
  const col: N[][] = Array.from({ length: cols }, () => []);
  const nodeOf = new Map<string, N>();
  const put = (n: N, c: number) => { col[c].push(n); nodeOf.set(n.id, n); };
  const yOf = (id: string) => { const h = H.get(id); return h ? h[0] * 1e4 + h[2] : 0; };
  for (const id of run) put({ id, real: true, y0: yOf(id) }, step.get(id)!);
  const up = new Map<string, string[]>(), down = new Map<string, string[]>();
  const link = (a: string, b: string) => { (down.get(a) ?? down.set(a, []).get(a)!).push(b); (up.get(b) ?? up.set(b, []).get(b)!).push(a); };
  let k = 0;
  const chains: Array<{ a: string; b: string; via: string[] }> = [];
  for (const [a, bs] of fwd) for (const b of bs) {
    let prev = a;
    const via: string[] = [];
    for (let c = step.get(a)! + 1; c < step.get(b)!; c++) { const d = `\u0000${k++}`; put({ id: d, real: false, y0: yOf(a) }, c); link(prev, d); prev = d; via.push(d); }
    link(prev, b);
    chains.push({ a, b, via });
  }
  for (const c of col) c.sort((x, y) => x.y0 - y.y0 || (x.real && y.real ? byDrawing(x.id, y.id) : 0));

  // Order each column toward the middle of its neighbors; keep the order
  // that crosses least.
  const idx = new Map<string, number>();
  const index = () => { for (const c of col) c.forEach((n, i) => idx.set(n.id, i)); };
  const crossings = () => {
    let x = 0;
    for (let c = 0; c + 1 < cols; c++) {
      const seg: Array<[number, number]> = [];
      for (const n of col[c]) for (const b of down.get(n.id) ?? []) seg.push([idx.get(n.id)!, idx.get(b)!]);
      for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) if ((seg[i][0] - seg[j][0]) * (seg[i][1] - seg[j][1]) < 0) x++;
    }
    return x;
  };
  index();
  let best = col.map((c) => [...c]), bestX = crossings();
  for (let it = 0; it < 16 && bestX > 0; it++) {
    const goingDown = it % 2 === 0;
    const cs = goingDown ? [...Array(cols).keys()].slice(1) : [...Array(cols).keys()].reverse().slice(1);
    for (const c of cs) {
      const near = goingDown ? up : down;
      const bary = new Map(col[c].map((n) => { const l = near.get(n.id) ?? []; return [n.id, l.length ? l.reduce((s, m) => s + idx.get(m)!, 0) / l.length : idx.get(n.id)!]; }));
      col[c].sort((x, y) => bary.get(x.id)! - bary.get(y.id)!);
      col[c].forEach((n, i) => idx.set(n.id, i));
    }
    const x = crossings();
    if (x < bestX) { bestX = x; best = col.map((c) => [...c]); }
  }
  for (let c = 0; c < cols; c++) col[c] = best[c];
  index();

  // Rows: each piece level with its neighbors where it can be, never two in
  // a column closer than a row (a passing line needs less).
  const y = new Map<string, number>();
  for (const c of col) { let v = 0; c.forEach((n, i) => { if (i) v += gap(c[i - 1], n); y.set(n.id, v); }); }
  for (let it = 0; it < 24; it++) {
    const cs = it % 2 === 0 ? [...Array(cols).keys()] : [...Array(cols).keys()].reverse();
    for (const c of cs) {
      const list = col[c];
      if (!list.length) continue;
      const want = list.map((n) => {
        const l = [...(up.get(n.id) ?? []), ...(down.get(n.id) ?? [])];
        return l.length ? l.reduce((s, m) => s + y.get(m)!, 0) / l.length : y.get(n.id)!;
      });
      // As near what each wants as the order allows: from the top, then
      // from the bottom, met half way.
      const f = want.slice(), b = want.slice();
      for (let i = 1; i < list.length; i++) f[i] = Math.max(f[i], f[i - 1] + gap(list[i - 1], list[i]));
      for (let i = list.length - 2; i >= 0; i--) b[i] = Math.min(b[i], b[i + 1] - gap(list[i], list[i + 1]));
      const v = list.map((_, i) => (f[i] + b[i]) / 2);
      for (let i = 1; i < list.length; i++) v[i] = Math.max(v[i], v[i - 1] + gap(list[i - 1], list[i]));
      list.forEach((n, i) => y.set(n.id, v[i]));
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const v of y.values()) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const at = new Map<string, { col: number; row: number }>();
  const r2 = (v: number) => Math.round(v * 100) / 100;
  for (const id of run) at.set(id, { col: step.get(id)!, row: r2(y.get(id)! - lo) });
  const routes: FlowLayout["routes"] = new Map();
  for (const ch of chains) {
    const via = ch.via.map((d) => ({ col: col.findIndex((c) => c.some((n) => n.id === d)), row: r2(y.get(d)! - lo) }));
    // A loop was laid as if it ran forward; it runs back, the same way.
    if (outs.get(ch.a)!.has(ch.b)) routes.set(`${ch.a}>${ch.b}`, { via, back: false });
    if (outs.get(ch.b)!.has(ch.a) && !routes.has(`${ch.b}>${ch.a}`)) routes.set(`${ch.b}>${ch.a}`, { via: [...via].reverse(), back: true });
  }
  return { at, cols, rows: r2(hi - lo) + 1, ids: run.length, first: [...run].sort(byDrawing)[0], routes };
}

/** Rows between two in a column: a row between pieces, less beside a
 *  passing line, less still between two passing lines (they run as one
 *  band). */
const gap = (a: { real: boolean }, b: { real: boolean }) => (a.real && b.real ? 1 : a.real || b.real ? 0.55 : 0.3);
