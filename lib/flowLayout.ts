// lib/flowLayout.ts: a unit's process flow laid out the way a trace runs
// through it, and when the trace reaches each piece. Pure.
//
// The owner wants to watch the flow travel: "where it travels from the
// first pump through things splitting from one trace to two traces as
// necessary", on his graph, with its straight lines, and the pieces
// arranged so it makes sense (owner, Dec 9). So the arrangement is the
// trace: the first pump (and its spare) stands in the first column, and
// every piece stands in the column of the step at which a trace started
// there first reaches it. Every line the trace takes forward then runs
// exactly one column, so the trace crosses the unit as one even wave,
// and a split fans out right where it happens.
//
// - The start: where the flow comes in from outside the unit (from
//   storage, from another unit), the one the most of the unit is
//   downstream of; with none, the first pump: of the pieces nothing feeds,
//   the one the most of the unit is downstream of (on a tie, the first on
//   the drawing), with the pieces fed from nowhere that feed the same
//   places (its spare).
// - A piece fed from somewhere else (a feed of its own) stands as many
//   columns ahead of where it joins as it is steps away, so it sets off
//   as the wave gets there and joins in step.
// - The trunk (the first pump's stream, followed through what it passes:
//   the crude through an exchanger, not into its other side) is one
//   straight row; each group of pieces off it keeps to one side of it.
// - A run not joined to the rest (pieces tied only by a closed line, a
//   piece with no line) stands inside the picture, in the first clear spot
//   by what it stands by: the piece it's tied to (a spare by its pump, a
//   piece not on the drawing by the nearest tag of its kind), else the
//   piece it is drawn nearest on the drawing (owner, Dec 9: "it all needs
//   to be a whole"; Dec 10: "you can not pull things out and stick them on
//   the bottom"). Never in a row of its own.
// - A closed or out-of-service line is laid out like any other, drawn
//   dotted, and never run by a trace.
// - Then every run is placed again so each line is straight and no two
//   lines cross (see "Straight, and no two lines crossing" below).

export interface FlowEdge {
  a: string;
  b: string;
  /** The stream it carries (as the drawing's legend names it). */
  stream?: string | null;
  /** Through a closed valve or out of service: laid out like any line,
   *  drawn dotted, and never run by a trace. */
  shut?: boolean;
}
/** Where a piece is on the drawing: sheet, then across, then down. */
export type FlowHint = (id: string) => readonly [number, number, number] | null | undefined;
export interface Pt { col: number; row: number }
export interface TraceLine {
  a: string;
  b: string;
  /** The corners between its two ends, from a to b. */
  via: Pt[];
  /** "on": forward, as the trace runs; "back": to a piece the trace has
   *  passed (round the outside). */
  kind: "on" | "back";
  stream: string;
  /** A line carried across (it can't run straight without crossing): the
   *  stretch of its way (a, ...via, b) from way[gap] to way[gap + 1] is not
   *  drawn; the two tips stand for each other. */
  gap?: number;
  /** Through a closed valve or out of service (FlowEdge.shut). */
  shut?: boolean;
}
export interface TraceLayout {
  at: Map<string, Pt>;
  /** Columns 0 to cols - 1. */
  cols: number;
  /** Rows the layout spans, lanes included (top can be under 0). */
  top: number;
  bottom: number;
  /** Where each run's trace starts. */
  start: string[];
  /** Each line, by "a>b". */
  lines: Map<string, TraceLine>;
  /** Pieces that mix what comes in (a tower, a drum): a trace leaves them
   *  on every line out. */
  mixes: Set<string>;
  /** A pump and its spare (or an exchanger's A and B shells), drawn one
   *  over the other with their lines meeting between them. */
  pairs: string[][];
}
export interface TraceOptions {
  hint?: FlowHint;
  /** A tower, a drum, a tank: what comes in leaves on every line out. */
  mixes?: (id: string) => boolean;
  /** What kind of piece it is ("P" for a pump): only two of one kind can
   *  be a pump and its spare. An empty kind never pairs. Without it, the
   *  letters the id starts with. */
  kindOf?: (id: string) => string;
  /** Where the flow comes in from outside the unit (from storage, from
   *  another unit): the trace starts at the one the most of the unit is
   *  downstream of. */
  inlet?: (id: string) => boolean;
  /** What a piece with no line stands by: a spare by its pump, a piece not
   *  on the drawing by the nearest tag of its kind. */
  by?: (id: string) => string | null | undefined;
}

const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** What a line costs, placing the pieces off the trunk: a column it skips,
 *  running within a column, running back (and each column back). */
const LONG = 1, SAME = 3.5, BACK = 4, BACK_PER = 0.6;
const r2 = (v: number) => Math.round(v * 100) / 100;


type Out = { b: string; s: string };

export function traceLayout(ids: ReadonlyArray<string>, edges: ReadonlyArray<FlowEdge>, opts: TraceOptions = {}): TraceLayout {
  const nodes = [...new Set(ids)];
  const has = new Set(nodes);
  const outs = new Map<string, Map<string, string>>(), ins = new Map<string, Set<string>>();
  for (const id of nodes) { outs.set(id, new Map()); ins.set(id, new Set()); }
  // An open line first, where a shut one runs the same way.
  const shutKeys = new Set<string>();
  for (const e of [...edges.filter((x) => !x.shut), ...edges.filter((x) => x.shut)]) {
    if (e.a === e.b || !has.has(e.a) || !has.has(e.b) || outs.get(e.a)!.has(e.b)) continue;
    outs.get(e.a)!.set(e.b, (e.stream ?? "").trim().toUpperCase()); ins.get(e.b)!.add(e.a);
    if (e.shut) shutKeys.add(`${e.a}>${e.b}`);
  }
  const H = new Map(nodes.map((id) => [id, opts.hint?.(id) ?? null]));
  const byDrawing = (a: string, b: string) => {
    const ha = H.get(a), hb = H.get(b);
    if (ha && hb) return ha[0] - hb[0] || ha[1] - hb[1] || ha[2] - hb[2] || natural.compare(a, b);
    if (ha || hb) return ha ? -1 : 1;
    return natural.compare(a, b);
  };
  const mixes = new Set(nodes.filter((id) => opts.mixes?.(id)));

  // Separate runs: pieces joined by any line, either way.
  const root = new Map(nodes.map((id) => [id, id]));
  const find = (x: string): string => { let r = x; while (root.get(r) !== r) r = root.get(r)!; let y = x; while (root.get(y) !== r) { const n = root.get(y)!; root.set(y, r); y = n; } return r; };
  for (const [a, bs] of outs) for (const b of bs.keys()) { const ra = find(a), rb = find(b); if (ra !== rb) root.set(ra, rb); }
  const runs = new Map<string, string[]>();
  for (const id of [...nodes].sort(byDrawing)) { const r = find(id); const l = runs.get(r); if (l) l.push(id); else runs.set(r, [id]); }

  const kindOf = opts.kindOf ?? ((id: string) => /^[A-Za-z]+/.exec(id)?.[0]?.toUpperCase() ?? "");
  const inlet = new Set(nodes.filter((id) => opts.inlet?.(id)));
  const boxes = [...runs.values()].map((run) => straightRun(layRun(run, outs, ins, byDrawing, H, mixes, inlet), mixes, kindOf));
  boxes.sort((x, y) => y.n - x.n || y.cols - x.cols || byDrawing(x.start[0], y.start[0]));
  const by = new Map<string, string>();
  for (const id of nodes) { const t = opts.by?.(id); if (t && t !== id && has.has(t)) by.set(id, t); }
  const L = joinRuns(boxes, H, mixes, by);
  for (const [k, l] of L.lines) if (shutKeys.has(k)) L.lines.set(k, { ...l, shut: true });
  return L;
}

/** The runs as one picture: the biggest where it is, and each other run
 *  inside it, in the first clear spot nearest what it stands by: the piece
 *  it's tied to (`by`), else the piece it is drawn nearest on the drawing,
 *  else the middle of the picture (owner, Dec 9: "i still cant have
 *  certain things on its own linear plan ... it all needs to be a whole";
 *  Dec 10: "you can not pull things out and stick them on the bottom").
 *  None stands in a row of its own. */
function joinRuns(boxes: Run[], H: Map<string, readonly [number, number, number] | null>, mixes: Set<string>, by: ReadonlyMap<string, string>): TraceLayout {
  const at = new Map<string, Pt>();
  const lines = new Map<string, TraceLine>();
  const start: string[] = [], pairs: string[][] = [];
  /** What's placed: pieces, and the drawn stretches of the lines. */
  const pts: Pt[] = [], segs: Array<[Pt, Pt]> = [];
  const put = (b: Run, x: number, y: number) => {
    pairs.push(...(b.pairs ?? []));
    for (const [id, p] of b.at) { const q = { col: r2(p.col + x), row: r2(p.row + y) }; at.set(id, q); pts.push(q); }
    for (const [k, l] of b.lines) {
      const via = l.via.map((p) => ({ col: r2(p.col + x), row: r2(p.row + y) }));
      lines.set(k, { ...l, via });
      const way = [at.get(l.a)!, ...via, at.get(l.b)!];
      for (let i = 1; i < way.length; i++) if (i - 1 !== l.gap) segs.push([way[i - 1], way[i]]);
    }
    start.push(...b.start);
  };
  const bounds = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) { x0 = Math.min(x0, p.col); x1 = Math.max(x1, p.col); y0 = Math.min(y0, p.row); y1 = Math.max(y1, p.row); }
    for (const [a, b] of segs) for (const p of [a, b]) { y0 = Math.min(y0, p.row); y1 = Math.max(y1, p.row); }
    return { x0, x1, y0, y1 };
  };
  if (!boxes.length) return { at, cols: 0, top: 0, bottom: 0, start, lines, mixes, pairs };
  put(boxes[0], 0, -boxes[0].top);
  /** Clear of everything placed: its pieces stand apart from the rest,
   *  and no line of it crosses or runs through anything placed. */
  const clear = (b: Run, x: number, y: number) => {
    const mine: Pt[] = [...b.at.values()].map((p) => ({ col: p.col + x, row: p.row + y }));
    for (const p of mine) for (const q of pts) if (Math.abs(p.col - q.col) < 1.4 && Math.abs(p.row - q.row) < 1.2) return false;
    const own: Array<[Pt, Pt]> = [];
    for (const l of b.lines.values()) {
      const way = [b.at.get(l.a)!, ...l.via, b.at.get(l.b)!].map((p) => ({ col: p.col + x, row: p.row + y }));
      for (let i = 1; i < way.length; i++) if (i - 1 !== l.gap) own.push([way[i - 1], way[i]]);
    }
    for (const [a, c] of own) {
      for (const [d, e] of segs) if (crosses(a.col, a.row, c.col, c.row, d.col, d.row, e.col, e.row)) return false;
      for (const q of pts) if (ptSeg(q.col, q.row, a.col, a.row, c.col, c.row) < NEAR + 0.2) return false;
    }
    for (const p of mine) for (const [d, e] of segs) if (ptSeg(p.col, p.row, d.col, d.row, e.col, e.row) < NEAR + 0.2) return false;
    return true;
  };
  for (const b of boxes.slice(1)) {
    // What it stands by: the piece one of its pieces is tied to, placed.
    let best: { mine: Pt; there: Pt } | null = null;
    for (const [id, p] of b.at) { const q = at.get(by.get(id) ?? ""); if (q) { best = { mine: p, there: q }; break; } }
    // Else the pair on the drawing nearest each other: one of its pieces,
    // one placed (the same sheet first).
    if (!best) {
      let near: { mine: Pt; there: Pt; d: number } | null = null;
      for (const [id, p] of b.at) {
        const h = H.get(id);
        if (!h) continue;
        for (const [o, q] of at) {
          const g = H.get(o);
          if (!g) continue;
          const d = (g[0] === h[0] ? 0 : 1e6) + Math.hypot(g[1] - h[1], g[2] - h[2]);
          if (!near || d < near.d) near = { mine: p, there: q, d };
        }
      }
      best = near;
    }
    const { x0, x1, y0, y1 } = bounds();
    // Tied to nothing: the middle of the picture.
    const to = best ?? { mine: b.at.values().next().value!, there: { col: (x0 + x1) / 2, row: (y0 + y1) / 2 } };
    const w = b.cols - 1, h = b.bottom - b.top;
    // The clear spot nearest it, looking further out till there is one.
    let spot: [number, number] | null = null;
    for (let pad = 2; !spot && pad <= 42; pad += 8) {
      const cand: Array<[number, number, number]> = [];
      for (let x = Math.floor(x0 - w - pad); x <= x1 + pad; x += GRID) for (let y = Math.floor(y0 - h - pad); y <= y1 + pad; y += GRID) {
        const d = Math.hypot(to.mine.col + x - to.there.col, to.mine.row + y - to.there.row);
        if (d >= 1.2 || !best) cand.push([x, y, d]);
      }
      cand.sort((p, q) => p[2] - q[2] || p[1] - q[1] || p[0] - q[0]);
      for (const [x, y] of cand) if (clear(b, x, y)) { spot = [x, y]; break; }
    }
    // Never found (no layout has needed it): beside the picture, level with
    // what it stands by.
    put(b, spot ? spot[0] : x1 + 2 - to.mine.col, spot ? spot[1] : to.there.row - to.mine.row);
  }
  // Columns from 0.
  const { x0, x1, y0, y1 } = bounds();
  if (x0 !== 0) {
    for (const [id, p] of at) at.set(id, { col: r2(p.col - x0), row: p.row });
    for (const [k, l] of lines) lines.set(k, { ...l, via: l.via.map((p) => ({ col: r2(p.col - x0), row: p.row })) });
  }
  return { at, cols: r2(x1 - x0) + 1, top: r2(Math.min(0, y0)), bottom: r2(y1), start, lines, mixes, pairs };
}

// ── Off the page's thread ───────────────────────────────────────────────
// Placing a unit's pieces so no two lines cross takes a moment (half a
// second on a desk, more on a phone), so the map works it out in a worker
// and keeps it: the same flow is laid out once.

/** What a layout is worked out from, plain enough to send to a worker. */
export interface TraceInput {
  ids: string[];
  edges: FlowEdge[];
  hint: Array<[string, readonly [number, number, number]]>;
  mixes: string[];
  /** Each piece's kind (TraceOptions.kindOf); a piece not listed never
   *  pairs. */
  kinds?: Array<[string, string]>;
  /** Where the flow comes in from outside (TraceOptions.inlet). */
  inlets?: string[];
  /** A piece with no line, and what it stands by (TraceOptions.by). */
  by?: Array<[string, string]>;
}
/** Bumped whenever the layout itself changes, so a kept one is not reused. */
export const TRACE_VERSION = 7;
/** The same input, the same key (a short hash of it). */
export function traceKey(x: TraceInput): string {
  const s = JSON.stringify([TRACE_VERSION, x.ids, x.edges.map((e) => [e.a, e.b, e.stream ?? "", e.shut ? 1 : 0]), x.hint, x.mixes, x.kinds ?? null, x.inlets ?? null, x.by ?? null]);
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${TRACE_VERSION}.${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`;
}
export function layTrace(x: TraceInput): TraceLayout {
  const H = new Map(x.hint), M = new Set(x.mixes), K = x.kinds ? new Map(x.kinds) : null, I = new Set(x.inlets ?? []), B = new Map(x.by ?? []);
  return traceLayout(x.ids, x.edges, { hint: (id) => H.get(id), mixes: (id) => M.has(id), ...(K ? { kindOf: (id: string) => K.get(id) ?? "" } : {}), inlet: (id) => I.has(id), by: (id) => B.get(id) });
}
/** A layout as text, to keep in the browser. */
export function packTrace(L: TraceLayout): string {
  return JSON.stringify({ at: [...L.at], lines: [...L.lines], cols: L.cols, top: L.top, bottom: L.bottom, start: L.start, mixes: [...L.mixes], pairs: L.pairs });
}
export function unpackTrace(text: string): TraceLayout | null {
  try {
    const o = JSON.parse(text) as { at: Array<[string, Pt]>; lines: Array<[string, TraceLine]>; cols: number; top: number; bottom: number; start: string[]; mixes: string[]; pairs: string[][] };
    if (!Array.isArray(o.at) || !Array.isArray(o.lines) || !Array.isArray(o.pairs)) return null;
    return { at: new Map(o.at), lines: new Map(o.lines), cols: o.cols, top: o.top, bottom: o.bottom, start: o.start, mixes: new Set(o.mixes), pairs: o.pairs };
  } catch { return null; }
}

/** The lines a trace that came in on `came` leaves a piece on: those
 *  carrying the same stream; every line out of a piece that mixes, of the
 *  start, or of one where that stream ends. */
function onward(outs: Out[], came: Set<string> | "all", mix: boolean): Out[] {
  if (came === "all" || mix) return outs;
  const same = outs.filter((o) => came.has(o.s));
  return same.length ? same : outs;
}

type Run = { at: Map<string, Pt>; lines: Map<string, TraceLine>; cols: number; top: number; bottom: number; n: number; start: string[]; pairs?: string[][] };

function layRun(run: string[], outs: Map<string, Map<string, string>>, ins: Map<string, Set<string>>, byDrawing: (a: string, b: string) => number, H: Map<string, readonly [number, number, number] | null>, mixes: Set<string>, inlet: Set<string> = new Set()): Run {
  const inRun = new Set(run);
  const outOf = (id: string): Out[] => [...outs.get(id)!].filter(([b]) => inRun.has(b)).sort((p, q) => byDrawing(p[0], q[0])).map(([b, s]) => ({ b, s }));
  const inOf = (id: string) => [...ins.get(id)!].filter((a) => inRun.has(a)).sort(byDrawing);
  const reach = (from: string[]) => {
    const seen = new Set(from), q = [...from];
    for (let i = 0; i < q.length; i++) for (const { b } of outOf(q[i])) if (!seen.has(b)) { seen.add(b); q.push(b); }
    return seen;
  };

  // Where the trace starts: the feed the most of the run is downstream of
  // (the first on the drawing on a tie), with the feeds beside it. Where
  // the flow comes in from outside (feed from storage), from there.
  const feeds = run.filter((id) => inOf(id).length === 0);
  const inlets = feeds.filter((id) => inlet.has(id));
  const pool = inlets.length ? inlets : feeds.length ? feeds : [run[0]];
  const size = new Map(pool.map((id) => [id, reach([id]).size]));
  const first = [...pool].sort((a, b) => size.get(b)! - size.get(a)! || byDrawing(a, b))[0];
  const same = (a: string, b: string) => { const x = outOf(a).map((o) => o.b), y = outOf(b).map((o) => o.b); return x.length === y.length && x.every((v, i) => v === y[i]); };
  const start = pool.filter((id) => id === first || (inOf(id).length === 0 && same(id, first)));

  // The trunk: each piece's column is the step at which a trace from the
  // start reaches it, following each stream through what it passes (the
  // crude through an exchanger, not into its other side).
  const col = new Map<string, number>();
  const trunk = new Set<string>();
  {
    const came = new Map<string, Set<string> | "all">();
    let layer = [...start];
    for (const id of layer) { col.set(id, 0); came.set(id, "all"); }
    while (layer.length) {
      const next: string[] = [];
      for (const v of layer) for (const o of onward(outOf(v), came.get(v)!, mixes.has(v))) {
        if (!col.has(o.b)) { col.set(o.b, col.get(v)! + 1); came.set(o.b, new Set([o.s])); next.push(o.b); }
        else if (col.get(o.b) === col.get(v)! + 1) { const c = came.get(o.b)!; if (c !== "all") c.add(o.s); }
        else continue;
        trunk.add(`${v}>${o.b}`);
      }
      layer = next;
    }
  }
  // The rest, off the trunk: each in the column that runs the fewest of its
  // lines backward (then the fewest long), the trunk held. Starting two
  // ways (each a column after what feeds it; each a column before what it
  // feeds) and improving a piece at a time; the better of the two.
  const fixed = new Map(col);
  const placeFrom = (forwardFirst: boolean) => {
    const c = new Map(fixed);
    const fwd = () => {
      const fq = [...c.keys()].sort((x, y) => c.get(x)! - c.get(y)!);
      for (let i = 0; i < fq.length; i++) for (const { b } of outOf(fq[i])) if (!c.has(b)) { c.set(b, c.get(fq[i])! + 1); fq.push(b); }
    };
    const bwd = () => {
      const bq = [...c.keys()].sort((x, y) => c.get(y)! - c.get(x)!);
      for (let i = 0; i < bq.length; i++) for (const a of inOf(bq[i])) if (!c.has(a)) { c.set(a, c.get(bq[i])! - 1); bq.push(a); }
    };
    for (let guard = 0; c.size < run.length && guard < run.length + 2; guard++) { if (forwardFirst) { fwd(); bwd(); } else { bwd(); fwd(); } }
    for (const id of run) if (!c.has(id)) c.set(id, 0);
    const free = run.filter((id) => !fixed.has(id));
    const lineCost = (ca: number, cb: number) => { const d = cb - ca; return d >= 1 ? (d - 1) * LONG : d === 0 ? SAME : BACK + BACK_PER * -d; };
    const costOf = (id: string, at: number) => {
      let t = 0;
      for (const { b } of outOf(id)) t += lineCost(at, c.get(b)!);
      for (const a of inOf(id)) t += lineCost(c.get(a)!, at);
      return t;
    };
    const lo = Math.min(...fixed.values()) - 2, hi = Math.max(...fixed.values()) + 2;
    for (let it = 0; it < 30; it++) {
      let moved = false;
      for (const id of free) {
        const now = c.get(id)!;
        let best = now, bestCost = costOf(id, now);
        for (let k = lo; k <= hi; k++) { const v = costOf(id, k); if (v < bestCost - 1e-9) { best = k; bestCost = v; } }
        if (best !== now) { c.set(id, best); moved = true; }
      }
      if (!moved) break;
    }
    let total = 0;
    for (const a of run) for (const { b } of outOf(a)) total += lineCost(c.get(a)!, c.get(b)!);
    return { c, total };
  };
  {
    const A = placeFrom(true), B = placeFrom(false);
    for (const [id, v] of (B.total < A.total ? B : A).c) col.set(id, v);
  }
  const onTrunk = new Set(start);
  for (const k of trunk) onTrunk.add(k.split(">")[1]);
  for (const id of run) if (!col.has(id)) col.set(id, 0);
  const lo = Math.min(...col.values());
  for (const [id, c] of col) col.set(id, c - lo);
  const cols = Math.max(...col.values()) + 1;

  // Lines forward take part in the order of each column; a line that
  // skips columns gets a stand-in in each, so it runs between pieces. The
  // trunk's lines count for more: it runs straight.
  // Each group of pieces off the trunk keeps to one side of it (over or
  // under), so no line crosses the spine: the bigger groups first, each to
  // the side with more room along its columns (on a tie, the side the
  // drawing puts it).
  const side = new Map<string, number>();
  {
    const groupOf = new Map<string, string[]>();
    for (const id of run) {
      if (onTrunk.has(id) || groupOf.has(id)) continue;
      const g = [id], seen = new Set(g);
      for (let i = 0; i < g.length; i++) for (const n of [...outOf(g[i]).map((o) => o.b), ...inOf(g[i])]) if (!onTrunk.has(n) && !seen.has(n)) { seen.add(n); g.push(n); }
      for (const n of g) groupOf.set(n, g);
    }
    const groups = [...new Set(groupOf.values())].sort((x, y) => y.length - x.length || byDrawing(x[0], y[0]));
    const load = { [-1]: new Map<number, number>(), [1]: new Map<number, number>() } as Record<number, Map<number, number>>;
    const avgY = (ids: string[]) => { const ys = ids.map((id) => H.get(id)).filter((h): h is readonly [number, number, number] => !!h).map((h) => h[0] * 1e4 + h[2]); return ys.length ? ys.reduce((p, q) => p + q, 0) / ys.length : null; };
    const trunkY = avgY([...onTrunk]);
    for (const g of groups) {
      const room = (sd: number) => g.reduce((t, id) => t + (load[sd].get(col.get(id)!) ?? 0), 0);
      const gy = avgY(g);
      const drawn = gy !== null && trunkY !== null ? (gy < trunkY ? -1 : 1) : 1;
      const sd = room(-1) < room(1) ? -1 : room(1) < room(-1) ? 1 : drawn;
      for (const id of g) { side.set(id, sd); load[sd].set(col.get(id)!, (load[sd].get(col.get(id)!) ?? 0) + 1); }
    }
  }
  type N = { id: string; real: boolean; y0: number; side: number };
  const colArr: N[][] = Array.from({ length: cols }, () => []);
  const yOf = (id: string) => { const h = H.get(id); return h ? h[0] * 1e4 + h[2] : 0; };
  // The first order: the way a walk from the start meets them (the trunk
  // first), then the drawing's.
  const met = new Map<string, number>();
  {
    const walk = (id: string) => {
      const stack = [id];
      while (stack.length) {
        const v = stack.pop()!;
        if (met.has(v)) continue;
        met.set(v, met.size);
        const next = outOf(v).map((o) => o.b).filter((b) => !met.has(b) && col.get(b)! > col.get(v)!);
        next.sort((p, q) => Number(trunk.has(`${v}>${p}`)) - Number(trunk.has(`${v}>${q}`)));
        for (const b of next) stack.push(b);
      }
    };
    for (const s of start) walk(s);
    for (const id of [...run].sort((a, b) => col.get(a)! - col.get(b)! || byDrawing(a, b))) walk(id);
  }
  for (const id of run) colArr[col.get(id)!].push({ id, real: true, y0: met.get(id)! * 1e6 + yOf(id), side: side.get(id) ?? 0 });
  const up = new Map<string, Array<[string, number]>>(), down = new Map<string, Array<[string, number]>>();
  const link = (a: string, b: string, w: number) => { (down.get(a) ?? down.set(a, []).get(a)!).push([b, w]); (up.get(b) ?? up.set(b, []).get(b)!).push([a, w]); };
  let k = 0;
  const chains: Array<{ a: string; b: string; via: string[]; s: string }> = [];
  const backs: Array<{ a: string; b: string; s: string }> = [];
  for (const a of run) for (const { b, s } of outOf(a)) {
    const ca = col.get(a)!, cb = col.get(b)!;
    if (cb <= ca) { backs.push({ a, b, s }); continue; }
    const w = trunk.has(`${a}>${b}`) ? 4 : 1;
    let prev = a;
    const via: string[] = [];
    const sd = side.get(a) ?? side.get(b) ?? -1;
    for (let c = ca + 1; c < cb; c++) { const d = `\u0000${k++}`; colArr[c].push({ id: d, real: false, y0: met.get(a)! * 1e6 + yOf(a) + 0.5, side: sd }); link(prev, d, w); prev = d; via.push(d); }
    link(prev, b, w);
    chains.push({ a, b, via, s });
  }
  for (const c of colArr) c.sort((x, y) => x.side - y.side || x.y0 - y.y0);

  // Order each column toward the middle of its neighbors; keep the order
  // that crosses least.
  const idx = new Map<string, number>();
  const index = () => { for (const c of colArr) c.forEach((n, i) => idx.set(n.id, i)); };
  const crossings = () => {
    let x = 0;
    for (let c = 0; c + 1 < cols; c++) {
      const seg: Array<[number, number, number]> = [];
      for (const n of colArr[c]) for (const [b, w] of down.get(n.id) ?? []) seg.push([idx.get(n.id)!, idx.get(b)!, w]);
      for (let i = 0; i < seg.length; i++) for (let j = i + 1; j < seg.length; j++) if ((seg[i][0] - seg[j][0]) * (seg[i][1] - seg[j][1]) < 0) x += seg[i][2] * seg[j][2];
    }
    return x;
  };
  const bary = (l: Array<[string, number]>, at: (id: string) => number, own: number) => {
    let s = 0, w = 0;
    for (const [m, wm] of l) { s += at(m) * wm; w += wm; }
    return w ? s / w : own;
  };
  index();
  let best = colArr.map((c) => [...c]), bestX = crossings();
  for (let it = 0; it < 24 && bestX > 0; it++) {
    const goingDown = it % 2 === 0;
    const cs = goingDown ? [...Array(cols).keys()].slice(1) : [...Array(cols).keys()].reverse().slice(1);
    for (const c of cs) {
      const near = goingDown ? up : down;
      const b = new Map(colArr[c].map((n) => [n.id, bary(near.get(n.id) ?? [], (m) => idx.get(m)!, idx.get(n.id)!)]));
      const pos = new Map(colArr[c].map((n, i) => [n.id, i]));
      colArr[c].sort((x, y) => x.side - y.side || b.get(x.id)! - b.get(y.id)! || pos.get(x.id)! - pos.get(y.id)!);
      colArr[c].forEach((n, i) => idx.set(n.id, i));
    }
    const x = crossings();
    if (x < bestX) { bestX = x; best = colArr.map((c) => [...c]); }
  }
  for (let c = 0; c < cols; c++) colArr[c] = best[c];
  index();

  // Rows: each piece level with what it joins where it can be (the trunk
  // most), never two in a column closer than a row (a passing line needs
  // less).
  // The trunk is the spine: one straight row (a pair either side of it),
  // its pieces together in each column, held there.
  const spine = new Map<string, number>();
  for (let c = 0; c < cols; c++) {
    const list = colArr[c];
    const mine = list.filter((n) => n.real && onTrunk.has(n.id));
    if (mine.length > 1) {
      const at0 = list.indexOf(mine[0]);
      const rest = list.filter((n) => !mine.includes(n));
      colArr[c] = [...rest.slice(0, at0), ...mine, ...rest.slice(at0)];
    }
    mine.forEach((n, i) => spine.set(n.id, i - (mine.length - 1) / 2));
  }
  index();
  const y = new Map<string, number>();
  for (const c of colArr) { let v = 0; c.forEach((n, i) => { if (i) v += gap(c[i - 1], n); y.set(n.id, v); }); }
  for (let it = 0; it < 40; it++) {
    const cs = it % 2 === 0 ? [...Array(cols).keys()] : [...Array(cols).keys()].reverse();
    for (const c of cs) {
      const list = colArr[c];
      if (!list.length) continue;
      const want = list.map((n) => spine.get(n.id) ?? bary([...(up.get(n.id) ?? []), ...(down.get(n.id) ?? [])], (m) => y.get(m)!, y.get(n.id)!));
      const f = want.slice(), b = want.slice();
      for (let i = 1; i < list.length; i++) f[i] = Math.max(f[i], f[i - 1] + gap(list[i - 1], list[i]));
      for (let i = list.length - 2; i >= 0; i--) b[i] = Math.min(b[i], b[i + 1] - gap(list[i], list[i + 1]));
      const v = list.map((n, i) => spine.get(n.id) ?? (f[i] + b[i]) / 2);
      // Out from the spine both ways, a row apart at least.
      const s0 = list.findIndex((n) => spine.has(n.id));
      if (s0 < 0) for (let i = 1; i < list.length; i++) v[i] = Math.max(v[i], v[i - 1] + gap(list[i - 1], list[i]));
      else {
        for (let i = s0 + 1; i < list.length; i++) if (!spine.has(list[i].id)) v[i] = Math.max(v[i], v[i - 1] + gap(list[i - 1], list[i]));
        for (let i = s0 - 1; i >= 0; i--) v[i] = Math.min(v[i], v[i + 1] - gap(list[i], list[i + 1]));
      }
      list.forEach((n, i) => y.set(n.id, v[i]));
    }
  }
  let ylo = Infinity, yhi = -Infinity;
  for (const c of colArr) for (const n of c) { ylo = Math.min(ylo, y.get(n.id)!); yhi = Math.max(yhi, y.get(n.id)!); }
  const at = new Map<string, Pt>();
  const rowOf = (id: string) => r2(y.get(id)! - ylo);
  for (const id of run) at.set(id, { col: col.get(id)!, row: rowOf(id) });
  const colOfDummy = new Map<string, number>();
  colArr.forEach((c, i) => c.forEach((n) => { if (!n.real) colOfDummy.set(n.id, i); }));

  const lines = new Map<string, TraceLine>();
  for (const ch of chains) lines.set(`${ch.a}>${ch.b}`, { a: ch.a, b: ch.b, kind: "on", stream: ch.s, via: ch.via.map((d) => ({ col: colOfDummy.get(d)!, row: rowOf(d) })) });

  // Lines back to a piece the trace has passed. straightRun places the
  // pieces again and draws every line straight, so no routing here.
  for (const { a, b, s } of backs) lines.set(`${a}>${b}`, { a, b, kind: "back", stream: s, via: [] });
  const top = 0, bottom = r2(yhi - ylo);
  return { at, lines, cols, top, bottom, n: run.length, start };
}

/** Rows between two in a column: a row between pieces, less beside a
 *  passing line, less still between two passing lines. */
const gap = (a: { real: boolean }, b: { real: boolean }) => (a.real && b.real ? 1 : a.real || b.real ? 0.55 : 0.3);

/** A line's length, in columns, a row counting `rowK` of a column; a
 *  line carried across counts its two stubs and a moment for the jump. */
export function lineLength(L: TraceLayout, line: TraceLine, rowK = 0.9): number {
  const pts = [L.at.get(line.a)!, ...line.via, L.at.get(line.b)!];
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += i - 1 === line.gap ? 0.5 : Math.hypot(pts[i].col - pts[i - 1].col, (pts[i].row - pts[i - 1].row) * rowK);
  return s;
}

export interface TraceTimes {
  /** When the trace reaches each piece, in steps (a step: one column). */
  lit: Map<string, number>;
  /** When the trace sets off along each line it takes, and how many steps
   *  it takes to run it. */
  go: Map<string, { t0: number; dur: number }>;
  /** The traces one after another: where each starts, and when. */
  tour: Array<{ from: string[]; t0: number; t1: number }>;
  /** The last moment anything is still on the way. */
  end: number;
  /** Picked pieces with nothing downstream (a line out to storage): the
   *  trace ran what feeds them instead, from where that comes in. */
  to?: string[];
}

/** How much faster a trace runs a line back than one forward. */
const BACK_SPEED = 2.2;
/** Steps between one trace ending and the next setting off. */
const PAUSE = 1;

/** When a trace reaches each piece and runs each line. A trace follows a
 *  stream through what it passes (onward), and runs each line once; a
 *  line forward takes a step a column, a line back runs faster.
 *
 *  From picked pieces (`from`): one trace, what's downstream of them; for
 *  picks with nothing downstream (an end out to storage, another unit),
 *  what feeds them: back along their stream to the column or drum they're
 *  drawn off (or to where it comes in), run from there. Otherwise a tour: the trace from the start; then, one after another,
 *  the trace from each feed of its own it didn't reach (the one that
 *  reaches the most next, with its spare); then from anything still not
 *  reached. Only one trace moves at a time. */
export function traceTimes(L: TraceLayout, from?: ReadonlyArray<string>, rowK = 0.9): TraceTimes {
  const picked = (from ?? []).filter((id) => L.at.has(id));
  // A closed or out-of-service line is drawn, never run.
  const lines = [...L.lines].filter(([, l]) => !l.shut);
  /** The pieces a trace can reach: those on an open line. */
  const runs = new Set(lines.flatMap(([, l]) => [l.a, l.b]));
  // A pick nothing flows out of, with something flowing in: what feeds it.
  // Back along its own stream (through an exchanger, the product's side,
  // not the feed's; where the stream's name changes, every line in), to where
  // it's made (the column or drum it's drawn off: what feeds that is the
  // column's own story) or as far back as it goes. Each piece with how many
  // lines back it is, and the lines walked.
  let up: Map<string, number> | null = null;
  const walked = new Set<string>();
  if (picked.length) {
    const into = new Map<string, Array<[string, TraceLine]>>();
    let outs = false;
    for (const [k, l] of lines) { (into.get(l.b) ?? into.set(l.b, []).get(l.b)!).push([k, l]); if (picked.includes(l.a)) outs = true; }
    if (!outs && picked.some((id) => into.has(id))) {
      up = new Map(picked.map((id) => [id, 0]));
      const need = new Map<string, Set<string> | "all">(picked.map((id) => [id, "all"]));
      const q = [...picked];
      while (q.length) {
        const b = q.shift()!, n = need.get(b)!;
        if (!picked.includes(b) && L.mixes.has(b)) continue;
        const ins = into.get(b) ?? [];
        const same = n === "all" ? ins : ins.filter(([, l]) => n.has(l.stream));
        for (const [k, l] of same.length ? same : ins) {
          walked.add(k);
          if (!up.has(l.a)) up.set(l.a, up.get(b)! + 1);
          const had = need.get(l.a);
          if (had === "all" || had?.has(l.stream)) continue;
          need.set(l.a, new Set([...(had ?? []), l.stream]));
          q.push(l.a);
        }
      }
    }
  }
  const lit = new Map<string, number>();
  const out = new Map<string, Array<[string, TraceLine]>>();
  const fed = new Set<string>();
  for (const [k, l] of lines) {
    if (up && !walked.has(k)) continue;
    (out.get(l.a) ?? out.set(l.a, []).get(l.a)!).push([k, l]); fed.add(l.b);
  }
  // A line forward to a piece still to reach: a step for the next column
  // (faster past more); a line back, or to a piece already reached, runs
  // faster too.
  const dur = (l: TraceLine, t: number) => {
    const back = l.kind === "back" || (lit.get(l.b) ?? Infinity) <= t;
    const len = lineLength(L, l, rowK);
    return back ? Math.max(0.6, len / BACK_SPEED) : Math.max(0.8, 1 + (len - 1) / BACK_SPEED);
  };
  const go = new Map<string, { t0: number; dur: number }>();
  type Ev = { t: number; id: string; came: Set<string> | "all" };
  const evs: Ev[] = [];
  const push = (e: Ev) => { let i = evs.length; while (i > 0 && evs[i - 1].t > e.t) i--; evs.splice(i, 0, e); };
  let end = 0;
  const run = () => {
    while (evs.length) {
      const { t, id, came } = evs.shift()!;
      if (!lit.has(id) || t < lit.get(id)!) lit.set(id, t);
      end = Math.max(end, t);
      // Which way the stream goes on, then only the lines not yet run.
      // (What feeds a pick runs every line that leads to it.)
      const way = onward((out.get(id) ?? []).map(([, l]) => ({ b: l.b, s: l.stream })), came, L.mixes.has(id) || !!up);
      for (const o of way) {
        const k = `${id}>${o.b}`, l = L.lines.get(k)!;
        if (go.has(k)) continue;
        const d = dur(l, t);
        go.set(k, { t0: t, dur: d });
        end = Math.max(end, t + d);
        push({ t: t + d, id: o.b, came: new Set([l.stream]) });
      }
    }
  };
  const tour: TraceTimes["tour"] = [];
  const trace = (ids: string[], t0: number) => {
    for (const id of ids) push({ t: t0, id, came: "all" });
    run();
    tour.push({ from: ids, t0, t1: end });
  };
  if (up) {
    // From where it comes in: what nothing in it feeds (in a loop, the
    // farthest back).
    const ins = [...up.keys()].filter((id) => !fed.has(id));
    const far = Math.max(...up.values());
    trace(ins.length ? ins : [...up.keys()].filter((id) => up!.get(id) === far), 0);
    return { lit, go, tour, end, to: picked };
  }
  if (from?.length) { if (picked.some((id) => runs.has(id))) trace(picked, 0); return { lit, go, tour, end }; }
  // The main run's start first (the biggest run's); a run not joined to
  // it gets a trace of its own after, as a feed in does. A piece on no
  // open line (out of service, or no line read to it) is never a trace's.
  const joined = new Set<string>(L.start.filter((id) => runs.has(id)).slice(0, 1));
  for (let grew = true; grew;) {
    grew = false;
    for (const [, l] of lines) if (joined.has(l.a) !== joined.has(l.b)) { joined.add(l.a); joined.add(l.b); grew = true; }
  }
  if (joined.size) trace(L.start.filter((id) => joined.has(id)), 0);
  const outsOf = (id: string) => (out.get(id) ?? []).map(([, l]) => l.b).sort().join("|");
  // How many lines a trace from here would run that none has yet: tried,
  // then put back.
  const tryFrom = (ids: string[]) => {
    const keepLit = new Map(lit), keepGo = new Map(go), keepEnd = end;
    for (const id of ids) push({ t: end, id, came: "all" });
    run();
    const n = go.size - keepGo.size;
    lit.clear(); for (const [k, v] of keepLit) lit.set(k, v);
    go.clear(); for (const [k, v] of keepGo) go.set(k, v);
    end = keepEnd;
    return n;
  };
  for (let guard = 0; lit.size < runs.size && guard <= runs.size; guard++) {
    const left = [...runs].filter((id) => !lit.has(id));
    const feeds = left.filter((id) => !fed.has(id));
    const pool = feeds.length ? feeds : left;
    const partners = (id: string) => pool.filter((o) => o === id || (!fed.has(o) && !fed.has(id) && outsOf(o) === outsOf(id)));
    const score = new Map(pool.map((id) => [id, tryFrom(partners(id))]));
    const best = [...pool].sort((a, b) => score.get(b)! - score.get(a)! || L.at.get(a)!.col - L.at.get(b)!.col || natural.compare(a, b))[0];
    trace(partners(best), end + PAUSE);
  }
  return { lit, go, tour, end };
}

// ── Straight, and no two lines crossing ─────────────────────────────────
// The owner, Dec 9, on lines routed round the pieces and over each other:
// "lines that cross over eachother will never work", "separating on
// diffferent linear path is unacceptable"; the graph's straight link lines
// are fine. So every line runs straight, piece to piece, and the pieces are
// moved from where the trace put them until no line crosses another or
// runs through a piece, the flow still reading on from the first pump:
// - A pump and its spare (the same lines in and out, the same streams)
//   stand together, one over the other, and their lines meet between them,
//   the way a flow sheet draws the pair.
// - Two lines between the same two pieces (in through the tubes, back
//   through the shell) share one line, an arrowhead each way.
// - A unit's flow can't always be drawn flat. A line that can't run
//   straight without crossing is drawn the way a flow sheet carries a line
//   to another part of the sheet: a short stub out of each end, the tip
//   naming the other end. As few as can be, never on the trunk.

/** Between a pump and its spare, across the flow. */
const TWIN = 1;
/** The spots pieces stand on. */
const GRID = 0.5;
/** A stub's length, for a line carried across. */
const STUB = 0.6;
/** How near a piece a straight line may pass. */
const NEAR = 0.4;
/** How far a line out of a pair steeply runs level first. */
const HEAD = 0.45;
const W_CROSS = 1000, W_NEAR = 700, W_ROOM = 900, W_DIR = 30, W_LEN = 4, W_MAIN = 10, W_ANG = 40, W_BOX = 6;

type SNode = { ids: string[]; x: number; y: number; ext: number };
type SEdge = { u: number; v: number; keys: string[]; fwd: number; main: boolean; back: boolean; cut: boolean };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const orient = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
/** Do two segments cross (touching counts)? */
function crosses(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const E = 1e-9;
  const d1 = orient(cx, cy, dx, dy, ax, ay), d2 = orient(cx, cy, dx, dy, bx, by);
  const d3 = orient(ax, ay, bx, by, cx, cy), d4 = orient(ax, ay, bx, by, dx, dy);
  if (((d1 > E && d2 < -E) || (d1 < -E && d2 > E)) && ((d3 > E && d4 < -E) || (d3 < -E && d4 > E))) return true;
  const on = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.min(px, qx) - E <= rx && rx <= Math.max(px, qx) + E && Math.min(py, qy) - E <= ry && ry <= Math.max(py, qy) + E;
  return (Math.abs(d1) <= E && on(cx, cy, dx, dy, ax, ay)) || (Math.abs(d2) <= E && on(cx, cy, dx, dy, bx, by)) || (Math.abs(d3) <= E && on(ax, ay, bx, by, cx, cy)) || (Math.abs(d4) <= E && on(ax, ay, bx, by, dx, dy));
}
function ptSeg(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(ax + dx * t - px, ay + dy * t - py);
}
/** How near a line (a to b) passes a piece standing at x, y and reaching
 *  `ext` across (a pump and its spare). */
function nearPiece(ax: number, ay: number, bx: number, by: number, x: number, y: number, ext: number): number {
  if (ext <= 0) return ptSeg(x, y, ax, ay, bx, by);
  const y0 = y - ext / 2, y1 = y + ext / 2;
  if (crosses(ax, ay, bx, by, x, y0, x, y1)) return 0;
  return Math.min(ptSeg(x, y0, ax, ay, bx, by), ptSeg(x, y1, ax, ay, bx, by), ptSeg(ax, ay, x, y0, x, y1), ptSeg(bx, by, x, y0, x, y1));
}

/** One run, its lines straight and none crossing. */
function straightRun(run: Run, mixes: Set<string>, kindOf: (id: string) => string): Run {
  const lines = [...run.lines.entries()];
  if (!lines.length) return run;
  // The trunk's stream: what the start sends on.
  const streamN = new Map<string, number>();
  for (const [, l] of lines) if (run.start.includes(l.a) && l.kind === "on") streamN.set(l.stream, (streamN.get(l.stream) ?? 0) + 1);
  const mainStream = [...streamN].sort((p, q) => q[1] - p[1])[0]?.[0] ?? null;
  // A pump and its spare, or an exchanger's A and B shells: the same kind
  // of piece, not joined to each other, the same streams in and out, and
  // (nearly) the same pieces either side.
  const ins = new Map<string, Set<string>>(), outs = new Map<string, Set<string>>(), nbr = new Map<string, Set<string>>();
  for (const id of run.at.keys()) { ins.set(id, new Set()); outs.set(id, new Set()); nbr.set(id, new Set()); }
  for (const [, l] of lines) { outs.get(l.a)!.add(l.stream); ins.get(l.b)!.add(l.stream); nbr.get(l.a)!.add(l.b); nbr.get(l.b)!.add(l.a); }
  const sameSet = (x: Set<string>, y: Set<string>) => x.size === y.size && [...x].every((v) => y.has(v));
  const twins = (a: string, b: string) => {
    if (mixes.has(a) || mixes.has(b) || !kindOf(a) || kindOf(a) !== kindOf(b) || nbr.get(a)!.has(b)) return false;
    if (!sameSet(ins.get(a)!, ins.get(b)!) || !sameSet(outs.get(a)!, outs.get(b)!)) return false;
    const na = nbr.get(a)!, nb = nbr.get(b)!;
    const both = [...na].filter((v) => nb.has(v)).length;
    return both / (na.size + nb.size - both) >= 0.75;
  };
  const nodes: SNode[] = [];
  const nodeOf = new Map<string, number>();
  for (const id of run.at.keys()) {
    if (nodeOf.has(id)) continue;
    const grp = [id];
    for (const o of run.at.keys()) if (grp.length < 3 && !nodeOf.has(o) && o !== id && grp.every((g) => twins(g, o))) grp.push(o);
    grp.sort((a, b) => run.at.get(a)!.row - run.at.get(b)!.row || natural.compare(a, b));
    for (const o of grp) nodeOf.set(o, nodes.length);
    const x = grp.reduce((t, o) => t + run.at.get(o)!.col, 0) / grp.length, y = grp.reduce((t, o) => t + run.at.get(o)!.row, 0) / grp.length;
    nodes.push({ ids: grp, x: Math.round(x / GRID) * GRID, y: Math.round((y * 1.2) / GRID) * GRID, ext: (grp.length - 1) * TWIN });
  }
  const N = nodes.length;
  // The trunk: the start's stream followed on, one straight row, each step
  // a column on (two pieces in parallel at a step: one over, one under).
  const pinY = new Float64Array(N).fill(NaN);
  /** Each trunk piece's step. */
  const spine = new Map<number, number>();
  {
    const lvl = new Map<number, number>();
    const first = [...new Set(run.start.map((id) => nodeOf.get(id)!))];
    for (const i of first) lvl.set(i, 0);
    let layer = first;
    while (layer.length) {
      const next: number[] = [];
      for (const i of layer) for (const id of nodes[i].ids) for (const [, l] of lines) {
        if (l.a !== id || l.kind !== "on" || l.stream !== mainStream) continue;
        const j = nodeOf.get(l.b)!;
        if (!lvl.has(j)) { lvl.set(j, lvl.get(i)! + 1); next.push(j); }
      }
      layer = next;
    }
    const byLvl = new Map<number, number[]>();
    for (const [i, v] of lvl) (byLvl.get(v) ?? byLvl.set(v, []).get(v)!).push(i);
    for (const [v, is] of byLvl) {
      is.sort((p, q) => nodes[p].y - nodes[q].y);
      const span = is.reduce((t, i) => t + nodes[i].ext + 1.2, -1.2);
      let y = -span / 2;
      for (const i of is) {
        const at = Math.round((y + nodes[i].ext / 2) / GRID) * GRID;
        // One piece at a step: on the row. Two in parallel: one each side,
        // free to swap.
        if (is.length === 1) pinY[i] = at; else nodes[i].y = at;
        y += nodes[i].ext + 1.2; nodes[i].x = v * 1.5;
        spine.set(i, v);
      }
    }
    // Everything else starts where the trace put it, either side of the row.
    const ys = [...lvl.keys()].map((i) => nodes[i].y), mid = ys.length ? ys.reduce((t, v) => t + v, 0) / ys.length : 0;
    nodes.forEach((nd, i) => { if (!spine.has(i)) nd.y = Math.round((nd.y - mid) / GRID) * GRID || GRID; else if (!Number.isNaN(pinY[i])) nd.y = pinY[i]; });
  }
  // The links between them: each pair once.
  const edgeAt = new Map<string, number>();
  const edges: SEdge[] = [];
  for (const [k, l] of lines) {
    const u = nodeOf.get(l.a)!, v = nodeOf.get(l.b)!;
    if (u === v) continue;
    const key = u < v ? `${u}|${v}` : `${v}|${u}`;
    let ei = edgeAt.get(key);
    if (ei === undefined) { ei = edges.length; edgeAt.set(key, ei); edges.push({ u: Math.min(u, v), v: Math.max(u, v), keys: [], fwd: 0, main: false, back: true, cut: false }); }
    const e = edges[ei];
    e.keys.push(k);
    if (l.kind === "on") { e.back = false; e.fwd += u < v ? 1 : -1; if (l.stream === mainStream) e.main = true; }
  }
  for (const e of edges) e.fwd = Math.sign(e.fwd);
  const E = edges.length;
  let along = new Set<SEdge>();
  // Which lines can't all be drawn flat: added the trunk first, then the
  // lines forward, the shortest first, then the lines back; one that can't
  // be added without a crossing somewhere is carried across.
  {
    const span = (e: SEdge) => Math.abs(nodes[e.u].x - nodes[e.v].x);
    const rank = (e: SEdge) => (e.main ? 0 : e.back ? 2 : 1);
    // The trunk runs straight across, so it parts what's over it from
    // what's under it: drawn as a frame round it (left, over, right, under).
    // Only the pieces pinned on the row are on it (two in parallel stand
    // either side).
    const onRow = [...spine].filter(([i]) => !Number.isNaN(pinY[i]));
    const steps = onRow.map(([, v]) => v);
    const lo = Math.min(...steps), hi = Math.max(...steps);
    const Lf = N, Rf = N + 1, Tf = N + 2, Bf = N + 3;
    const frame: Array<readonly [number, number]> = onRow.length > 1 ? [[Lf, Tf], [Tf, Rf], [Lf, Bf], [Bf, Rf]] : [];
    if (frame.length) for (const [i, v] of onRow) { if (v === lo) frame.push([Lf, i]); if (v === hi) frame.push([i, Rf]); }
    const flat = (es: ReadonlyArray<SEdge>) => drawsFlat(N + 4, [...frame, ...es.map((e) => [e.u, e.v] as const)]);
    // A line between two pieces on the trunk's row, not next to each
    // other, would run along the row through what's between: carried.
    along = new Set(edges.filter((e) => !e.main && !Number.isNaN(pinY[e.u]) && !Number.isNaN(pinY[e.v]) && Math.abs(spine.get(e.u)! - spine.get(e.v)!) > 1));
    for (const e of along) e.cut = true;
    // A line back across most of the unit (a return from the far end to the
    // start) boxes in everything under it: carried, as a flow sheet would.
    const cols0 = nodes.map((nd) => nd.x), wide = Math.max(...cols0) - Math.min(...cols0);
    for (const e of edges) if (e.back && !e.main && wide > 6 && Math.abs(nodes[e.u].x - nodes[e.v].x) > 0.6 * wide) { e.cut = true; along.add(e); }
    const kept: SEdge[] = [];
    for (const e of [...edges].filter((x) => !x.cut).sort((p, q) => rank(p) - rank(q) || span(p) - span(q) || p.keys[0].localeCompare(q.keys[0]))) {
      if (flat([...kept, e])) kept.push(e);
      else e.cut = true;
    }
    // Fewer carried across: two put back for one taken out, where that
    // still draws flat (never a trunk line out).
    for (let again = true, guard = 0; again && guard < 6; guard++) {
      again = false;
      const cut = edges.filter((e) => e.cut && !along.has(e));
      outer: for (let a = 0; a < cut.length; a++) for (let b = a + 1; b < cut.length; b++) {
        for (const f of kept) {
          if (f.main) continue;
          const trial = [...kept.filter((k) => k !== f), cut[a], cut[b]];
          if (!flat(trial)) continue;
          kept.splice(kept.indexOf(f), 1, cut[a], cut[b]);
          cut[a].cut = false; cut[b].cut = false; f.cut = true;
          again = true;
          break outer;
        }
      }
    }
  }
  const inc: number[][] = nodes.map(() => []);
  edges.forEach((e, i) => { inc[e.u].push(i); inc[e.v].push(i); });
  // Room it should take: about 2.4 spots a piece, a little wider than deep.
  const area = nodes.reduce((t, nd) => t + 2.4 + nd.ext * 1.2, 0);
  const steps0 = spine.size ? Math.max(...spine.values()) : 0;
  const Wt = Math.max(2, Math.sqrt(area * 1.6), 1.5 * steps0 + 2), Ht = Math.max(1, area / Wt);
  const X = new Float64Array(N), Y = new Float64Array(N);
  nodes.forEach((nd, i) => { X[i] = nd.x; Y[i] = nd.y; });

  let crossW = W_CROSS, boxK = 1;
  /** Pieces in play: hanging runs wait until the rest is placed. */
  const act = new Uint8Array(N).fill(1);
  const off = (e: SEdge) => e.cut || !act[e.u] || !act[e.v];
  const room = (i: number, j: number) => {
    if (!act[i] || !act[j]) return 0;
    const dx = Math.abs(X[i] - X[j]), dy = Math.abs(Y[i] - Y[j]);
    const hx = 0.9, hy = 0.84 + (nodes[i].ext + nodes[j].ext) / 2;
    if (dx >= hx || dy >= hy) return 0;
    return W_ROOM * (1 + Math.min((hx - dx) / hx, (hy - dy) / hy));
  };
  /** Room kept clear round a piece for the runs that hang off it. */
  const resv = new Float64Array(N);
  const near = (e: SEdge, k: number) => {
    if (off(e) || !act[k] || k === e.u || k === e.v) return 0;
    const d = nearPiece(X[e.u], Y[e.u], X[e.v], Y[e.v], X[k], Y[k], nodes[k].ext);
    if (d < NEAR) return W_NEAR * (1 + (NEAR - d) / NEAR);
    return resv[k] && d < NEAR + resv[k] ? W_NEAR * 0.9 * (1 - (d - NEAR) / resv[k]) : 0;
  };
  const nearHard = (e: SEdge, k: number) => !off(e) && act[k] && k !== e.u && k !== e.v && nearPiece(X[e.u], Y[e.u], X[e.v], Y[e.v], X[k], Y[k], nodes[k].ext) < NEAR;
  const cross = (e: SEdge, f: SEdge) => {
    if (off(e) || off(f) || e.u === f.u || e.u === f.v || e.v === f.u || e.v === f.v) return 0;
    return crosses(X[e.u], Y[e.u], X[e.v], Y[e.v], X[f.u], Y[f.u], X[f.v], Y[f.v]) ? crossW : 0;
  };
  const own = (e: SEdge) => {
    if (off(e)) return 0;
    const dx = X[e.v] - X[e.u], dy = Y[e.v] - Y[e.u], len = Math.hypot(dx, dy);
    let c = 0;
    if (e.fwd) { const d = e.fwd * dx; if (d < 0.6) c += W_DIR * (0.6 - d) * (0.6 - d); }
    const over = Math.max(0, len - (e.back ? 1.6 : 1.2));
    c += (e.back ? 1.5 : W_LEN) * over * over;
    // The trunk: a step and a half a column, room for what joins it.
    if (e.main) { const d = e.fwd * dx - 1.5; c += W_MAIN * 0.2 * d * d; }
    // Out of a pump and its spare, clear of the two (not up or down).
    if ((nodes[e.u].ext > 0 || nodes[e.v].ext > 0) && Math.abs(dx) < 1.2 * Math.abs(dy)) c += W_NEAR;
    return c;
  };
  /** Lines too close in angle where they leave a piece (and, at a pair,
   *  along its upright). */
  const dirOf = (ei: number, from: number): [number, number] => {
    const e = edges[ei], o = e.u === from ? e.v : e.u;
    const dx = X[o] - X[from], dy = Y[o] - Y[from], l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  };
  const ANG = 0.42;
  const angPair = (a: [number, number], b: [number, number]) => { const t = Math.acos(Math.max(-1, Math.min(1, a[0] * b[0] + a[1] * b[1]))); return t < ANG ? W_ANG * (1 - t / ANG) : 0; };
  const angAt = (i: number, only?: number) => {
    let c = 0;
    if (!act[i]) return 0;
    const es = inc[i].filter((ei) => !off(edges[ei]));
    const ds = es.map((ei) => dirOf(ei, i));
    for (let p = 0; p < es.length; p++) {
      if (nodes[i].ext > 0) c += angPair(ds[p], [0, 1]) + angPair(ds[p], [0, -1]);
      for (let q = p + 1; q < es.length; q++) if (only === undefined || es[p] === only || es[q] === only) c += angPair(ds[p], ds[q]);
    }
    return c;
  };
  const box = () => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < N; i++) { if (!act[i]) continue; x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i] - nodes[i].ext / 2); y1 = Math.max(y1, Y[i] + nodes[i].ext / 2); }
    const ow = Math.max(0, x1 - x0 - Wt * boxK), oh = Math.max(0, y1 - y0 - Ht * boxK);
    return W_BOX * (ow * ow + oh * oh);
  };
  // What's in play, kept as plain lists (the cost below runs a great many
  // times): lines drawn, pieces placed, and each piece's lines drawn.
  let liveE: number[] = [], liveN: number[] = [], incL: number[][] = [];
  const EU = new Int32Array(E), EV = new Int32Array(E);
  edges.forEach((e, k) => { EU[k] = e.u; EV[k] = e.v; });
  const refresh = () => {
    liveE = []; liveN = [];
    for (let k = 0; k < E; k++) if (!off(edges[k])) liveE.push(k);
    for (let i = 0; i < N; i++) if (act[i]) liveN.push(i);
    incL = inc.map((l) => l.filter((k) => !off(edges[k])));
  };
  const DX = new Float64Array(64), DY = new Float64Array(64);
  /** Lines too close in angle at piece i (all pairs, or those with line
   *  `only`). */
  const angFast = (i: number, only: number) => {
    const es = incL[i];
    const n = Math.min(64, es.length);
    let c = 0;
    for (let p = 0; p < n; p++) {
      const k = es[p], o = EU[k] === i ? EV[k] : EU[k];
      const dx = X[o] - X[i], dy = Y[o] - Y[i], l = Math.hypot(dx, dy) || 1;
      DX[p] = dx / l; DY[p] = dy / l;
    }
    const pair = nodes[i].ext > 0;
    for (let p = 0; p < n; p++) {
      if (pair && (only < 0 || es[p] === only)) { const t = Math.acos(Math.min(1, Math.abs(DY[p]))); if (t < ANG) c += 2 * W_ANG * (1 - t / ANG); }
      for (let q = p + 1; q < n; q++) {
        if (only >= 0 && es[p] !== only && es[q] !== only) continue;
        const t = Math.acos(Math.max(-1, Math.min(1, DX[p] * DX[q] + DY[p] * DY[q])));
        if (t < ANG) c += W_ANG * (1 - t / ANG);
      }
    }
    return c;
  };
  /** Line k and the pieces it passes (not its own ends). */
  const nearAll = (k: number, skip: number) => {
    const u = EU[k], v = EV[k];
    const ax = X[u], ay = Y[u], bx = X[v], by = Y[v];
    const lx = Math.min(ax, bx) - 2.2, hx = Math.max(ax, bx) + 2.2, ly = Math.min(ay, by) - 2.2, hy = Math.max(ay, by) + 2.2;
    let c = 0;
    for (const m of liveN) {
      if (m === u || m === v || m === skip) continue;
      const x = X[m], y = Y[m];
      if (x < lx || x > hx || y < ly || y > hy) continue;
      const d = nearPiece(ax, ay, bx, by, x, y, nodes[m].ext);
      if (d < NEAR) c += W_NEAR * (1 + (NEAR - d) / NEAR);
      else if (resv[m] && d < NEAR + resv[m]) c += W_NEAR * 0.9 * (1 - (d - NEAR) / resv[m]);
    }
    return c;
  };
  /** Everything that turns on where piece i stands. */
  const local = (i: number) => {
    let c = 0;
    const xi = X[i], yi = Y[i], ei = nodes[i].ext;
    for (const j of liveN) {
      if (j === i) continue;
      const dx = Math.abs(xi - X[j]), dy = Math.abs(yi - Y[j]);
      const hy = 0.84 + (ei + nodes[j].ext) / 2;
      if (dx < 0.9 && dy < hy) c += W_ROOM * (1 + Math.min((0.9 - dx) / 0.9, (hy - dy) / hy));
    }
    for (const k of incL[i]) {
      const e = edges[k];
      c += own(e);
      const u = EU[k], v = EV[k], ax = X[u], ay = Y[u], bx = X[v], by = Y[v];
      const lx = Math.min(ax, bx), hx = Math.max(ax, bx), ly = Math.min(ay, by), hy = Math.max(ay, by);
      for (const f of liveE) {
        if (f === k) continue;
        const fu = EU[f], fv = EV[f];
        if (fu === u || fu === v || fv === u || fv === v) continue;
        const cx = X[fu], cy = Y[fu], dx = X[fv], dy = Y[fv];
        if (Math.max(cx, dx) < lx || Math.min(cx, dx) > hx || Math.max(cy, dy) < ly || Math.min(cy, dy) > hy) continue;
        if (crosses(ax, ay, bx, by, cx, cy, dx, dy)) c += crossW;
      }
      c += nearAll(k, -1);
    }
    // Lines of others passing this piece.
    for (const f of liveE) {
      const u = EU[f], v = EV[f];
      if (u === i || v === i) continue;
      const ax = X[u], ay = Y[u], bx = X[v], by = Y[v];
      const r = NEAR + resv[i] + ei / 2;
      if (xi < Math.min(ax, bx) - r || xi > Math.max(ax, bx) + r || yi < Math.min(ay, by) - r || yi > Math.max(ay, by) + r) continue;
      const d = nearPiece(ax, ay, bx, by, xi, yi, ei);
      if (d < NEAR) c += W_NEAR * (1 + (NEAR - d) / NEAR);
      else if (resv[i] && d < NEAR + resv[i]) c += W_NEAR * 0.9 * (1 - (d - NEAR) / resv[i]);
    }
    c += angFast(i, -1);
    for (const k of incL[i]) c += angFast(EU[k] === i ? EV[k] : EU[k], k);
    return c;
  };
  const total = () => {
    let c = box();
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) c += room(i, j);
    for (let a = 0; a < E; a++) { c += own(edges[a]); for (let b = a + 1; b < E; b++) c += cross(edges[a], edges[b]); for (let k = 0; k < N; k++) c += near(edges[a], k); }
    for (let i = 0; i < N; i++) c += angAt(i);
    return c;
  };
  const rand = rng(lines.reduce((h, [k]) => { for (let i = 0; i < k.length; i++) h = Math.imul(h ^ k.charCodeAt(i), 16777619); return h; }, 2166136261));
  const moveTo = (i: number, x: number, y: number) => { const b0 = local(i); const ox = X[i], oy = Y[i]; X[i] = x; Y[i] = y; return { d: local(i) - b0, ox, oy }; };
  let hangOn = false;
  const hang = new Set<number>();
  /** Each hanging piece and what hangs on past it. */
  const below = new Map<number, number[]>();
  const anneal = (iters: number, T0: number, T1: number, ramp = false) => {
    if (N < 2) return;
    refresh();
    let boxNow = box();
    for (let it = 0; it < iters; it++) {
      const f = it / iters, T = T0 * Math.pow(T1 / T0, f);
      // Lines may pass over each other early on, so the pieces can get
      // round each other; by the end a crossing costs its full price.
      if (ramp) crossW = W_CROSS * Math.min(1, 0.04 + f / 0.7);
      const reach = Math.max(1, Math.round(6 * (1 - f)));
      const i = Math.floor(rand() * N);
      if (!act[i]) continue;
      if (hangOn && hang.has(i) && rand() < 0.5) {
        // A hanging run moves as one.
        const grp = below.get(i)!;
        const dx = GRID * (Math.floor(rand() * (2 * reach + 1)) - reach), dy = GRID * (Math.floor(rand() * (2 * reach + 1)) - reach);
        if (!dx && !dy) continue;
        let d = 0;
        const was = grp.map((k) => [X[k], Y[k]] as const);
        for (const k of grp) d += moveTo(k, X[k] + dx, Y[k] + dy).d;
        const nb = box();
        d += nb - boxNow;
        if (d <= 0 || rand() < Math.exp(-d / T)) boxNow = nb;
        else grp.forEach((k, j) => { X[k] = was[j][0]; Y[k] = was[j][1]; });
        continue;
      }
      if (rand() < 0.15) {
        // Two pieces off the trunk trade places.
        const j = Math.floor(rand() * N);
        if (j === i || !act[j] || !Number.isNaN(pinY[i]) || !Number.isNaN(pinY[j])) continue;
        const xi = X[i], yi = Y[i], xj = X[j], yj = Y[j];
        const m1 = moveTo(i, xj + 0.37, yj + 0.37);
        const m2 = moveTo(j, xi, yi);
        const m3 = moveTo(i, xj, yj);
        const nb = box(), d = m1.d + m2.d + m3.d + nb - boxNow;
        if (d <= 0 || rand() < Math.exp(-d / T)) boxNow = nb;
        else { X[i] = xi; Y[i] = yi; X[j] = xj; Y[j] = yj; }
        continue;
      }
      const flip = Number.isNaN(pinY[i]) && rand() < 0.08;
      const nx = flip ? X[i] : X[i] + GRID * (Math.floor(rand() * (2 * reach + 1)) - reach);
      const ny = !Number.isNaN(pinY[i]) ? Y[i] : flip ? -Y[i] : Y[i] + GRID * (Math.floor(rand() * (2 * reach + 1)) - reach);
      // The trunk keeps its order, step after step.
      if (spine.has(i)) {
        const v = spine.get(i)!;
        let ok = true;
        for (const [j, w] of spine) if (j !== i && ((w < v && X[j] > nx - 0.9) || (w > v && X[j] < nx + 0.9))) { ok = false; break; }
        if (!ok) continue;
      }
      if (nx === X[i] && ny === Y[i]) continue;
      const m = moveTo(i, nx, ny);
      const nb = box(), d = m.d + nb - boxNow;
      if (d <= 0 || rand() < Math.exp(-d / T)) boxNow = nb;
      else { X[i] = m.ox; Y[i] = m.oy; }
    }
  };
  // Lines that still cross, or run through a piece: carried across, the
  // fewest, never the trunk; then settle again.
  const trouble = () => {
    const n = new Array(E).fill(0);
    for (let a = 0; a < E; a++) {
      if (off(edges[a])) continue;
      for (let b = a + 1; b < E; b++) if (cross(edges[a], edges[b])) { n[a]++; n[b]++; }
      for (let k = 0; k < N; k++) if (nearHard(edges[a], k)) n[a]++;
      const e = edges[a];
      if (!off(e) && (nodes[e.u].ext > 0 || nodes[e.v].ext > 0) && Math.abs(X[e.v] - X[e.u]) < 1.2 * Math.abs(Y[e.v] - Y[e.u])) n[a]++;
    }
    return n;
  };
  // What hangs off the rest (a run that ends: pieces off it, one after
  // another) waits; the loops are placed first.
  {
    const deg = new Array(N).fill(0);
    for (const e of edges) if (!e.cut) { deg[e.u]++; deg[e.v]++; }
    const q = [...Array(N).keys()].filter((i) => deg[i] <= 1 && !spine.has(i));
    while (q.length) {
      const i = q.pop()!;
      if (hang.has(i)) continue;
      hang.add(i);
      for (const ei of inc[i]) { const e = edges[ei]; if (e.cut) continue; const o = e.u === i ? e.v : e.u; if (hang.has(o)) continue; deg[o]--; if (deg[o] <= 1 && !spine.has(o)) q.push(o); }
    }
    if (hang.size === N) hang.clear();
    for (const i of hang) act[i] = 0;
    // Where each hanging run hangs from.
    const seen = new Set<number>();
    for (let i = 0; i < N; i++) {
      if (hang.has(i)) continue;
      const q = inc[i].filter((ei) => !edges[ei].cut).map((ei) => (edges[ei].u === i ? edges[ei].v : edges[ei].u)).filter((o) => hang.has(o));
      let n = 0;
      for (let k = 0; k < q.length; k++) {
        if (seen.has(q[k])) continue;
        seen.add(q[k]); n++;
        for (const ei of inc[q[k]]) { if (edges[ei].cut) continue; const o = edges[ei].u === q[k] ? edges[ei].v : edges[ei].u; if (hang.has(o) && !seen.has(o)) q.push(o); }
      }
      if (n) resv[i] = Math.min(1.4, 0.5 + 0.3 * n);
    }
    // Past each hanging piece, away from the rest.
    const toward = new Map<number, number>();
    const fq = [...Array(N).keys()].filter((i) => !hang.has(i));
    const reached = new Set(fq);
    for (let k = 0; k < fq.length; k++) for (const ei of inc[fq[k]]) {
      if (edges[ei].cut) continue;
      const o = edges[ei].u === fq[k] ? edges[ei].v : edges[ei].u;
      if (reached.has(o)) continue;
      reached.add(o); toward.set(o, fq[k]); fq.push(o);
    }
    for (const i of hang) {
      const l = [i];
      for (let k = 0; k < l.length; k++) for (const [o, p] of toward) if (p === l[k]) l.push(o);
      below.set(i, l);
    }
  }
  const core = N - hang.size;
  boxK = core / N;
  const scale = Math.min(60000, 1200 * core + 4000);
  {
    // A few tries from the same start; the one with the least wrong, then
    // the lowest cost.
    const X0 = Float64Array.from(X), Y0 = Float64Array.from(Y);
    let best: { x: Float64Array; y: Float64Array; bad: number; c: number } | null = null;
    for (let t = 0; t < 3; t++) {
      X.set(X0); Y.set(Y0);
      anneal(scale, 300, 2, true);
      crossW = W_CROSS;
      const bad = trouble().reduce((a, v) => a + v, 0), c = total();
      if (!best || bad < best.bad || (bad === best.bad && c < best.c)) best = { x: Float64Array.from(X), y: Float64Array.from(Y), bad, c };
      if (!bad) break;
    }
    X.set(best!.x); Y.set(best!.y);
  }
  crossW = W_CROSS;
  boxK = 1;
  // Each hanging run laid out straight from where it hangs, the way its
  // flow runs (on to the right, a feed in from the left), turned to the
  // clearest way out.
  {
    const nb = (i: number) => inc[i].filter((ei) => !edges[ei].cut).map((ei) => (edges[ei].u === i ? edges[ei].v : edges[ei].u));
    const clear = (x: number, y: number, ext: number, from: number, skipFrom: number) => {
      for (let k = 0; k < N; k++) {
        if (!act[k]) continue;
        const dx = Math.abs(X[k] - x), dy = Math.abs(Y[k] - y);
        if (dx < 1 && dy < 0.94 + (nodes[k].ext + ext) / 2) return false;
      }
      for (const e of edges) {
        if (off(e)) continue;
        if (e.u !== from && e.v !== from && crosses(X[from], Y[from], x, y, X[e.u], Y[e.u], X[e.v], Y[e.v])) return false;
        if (nearPiece(X[e.u], Y[e.u], X[e.v], Y[e.v], x, y, ext) < NEAR + 0.1) return false;
      }
      for (let k = 0; k < N; k++) if (act[k] && k !== from && k !== skipFrom && nearPiece(X[from], Y[from], x, y, X[k], Y[k], nodes[k].ext) < NEAR + 0.1) return false;
      return true;
    };
    const place = (from: number, i: number, prefer: number) => {
      // The way the line between them runs: out (from feeds i) or in.
      const ei = inc[i].find((k) => !edges[k].cut && (edges[k].u === from || edges[k].v === from))!;
      const e = edges[ei];
      const outward = e.fwd === 0 ? 1 : (e.u === from ? e.fwd : -e.fwd);
      const want = Number.isNaN(prefer) ? (outward >= 0 ? 0 : Math.PI) : prefer;
      let best: { x: number; y: number; t: number; s: number } | null = null;
      for (const step of [1.2, 1.6, 2.2, 1, 2.8, 3.5]) {
        for (let k = 0; k < 24; k++) {
          const t = (k * Math.PI) / 12;
          const x = X[from] + Math.cos(t) * step, y = Y[from] + Math.sin(t) * step;
          if (nodes[from].ext > 0 && Math.abs(x - X[from]) < 1.2 * Math.abs(y - Y[from])) continue;
          if (nodes[i].ext > 0 && Math.abs(x - X[from]) < 1.2 * Math.abs(y - Y[from])) continue;
          if (!clear(x, y, nodes[i].ext, from, i)) continue;
          let d = Math.abs(((t - want + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
          d = Math.PI - d;
          // Room further on, for what hangs off it.
          let room = 0;
          for (let r = 1; r <= 3; r++) if (clear(x + Math.cos(t) * r, y + Math.sin(t) * r, 0, from, i)) room++;
          const score = d * 2 + (step - 1.2) * 0.8 - room * 0.4 + (Math.abs(Math.sin(t)) > 0.05 && Math.abs(Math.cos(t)) > 0.05 ? 0.15 : 0);
          if (!best || score < best.s) best = { x, y, t, s: score };
        }
        if (best) break;
      }
      if (!best) {
        // Nowhere clear: the least bad spot, sorted out with the rest below.
        let lb: { x: number; y: number; t: number; c: number } | null = null;
        for (const step of [1.2, 1.6, 2.2]) for (let k = 0; k < 24; k++) {
          const t = (k * Math.PI) / 12, x = X[from] + Math.cos(t) * step, y = Y[from] + Math.sin(t) * step;
          X[i] = x; Y[i] = y; act[i] = 1;
          refresh();
          const c = local(i);
          act[i] = 0;
          if (!lb || c < lb.c) lb = { x, y, t, c };
        }
        X[i] = lb!.x; Y[i] = lb!.y; act[i] = 1;
        return lb!.t;
      }
      X[i] = best.x; Y[i] = best.y; act[i] = 1;
      return best.t;
    };
    // Outward from what's placed, nearest first; a run keeps straight on.
    const way = new Map<number, number>();
    for (let guard = 0; guard < N && [...hang].some((i) => !act[i]); guard++) {
      for (let i = 0; i < N; i++) {
        if (!act[i]) continue;
        for (const o of nb(i)) {
          if (act[o]) continue;
          const t = place(i, o, nb(i).filter((x) => act[x]).length === 1 && way.has(i) ? way.get(i)! : NaN);
          if (!Number.isNaN(t)) way.set(o, t);
        }
      }
    }
    for (let i = 0; i < N; i++) act[i] = 1;
  }
  // Settled together, hanging runs moving as one, where anything is still
  // wrong.
  hangOn = true;
  if (trouble().some((v) => v > 0)) anneal(Math.round(scale / 3), 30, 0.5);
  for (let round = 0; round < 12; round++) {
    const n = trouble();
    if (!n.some((v) => v > 0)) break;
    // Never a trunk line, nor one out to a run that hangs (that moves).
    const pick = n.map((v, i) => ({ i, s: v && !edges[i].main && !hang.has(edges[i].u) && !hang.has(edges[i].v) ? (v * (edges[i].back ? 1.6 : 1)) / Math.max(1, edges[i].keys.length) : 0 })).sort((p, q) => q.s - p.s)[0];
    if (pick.s > 0) edges[pick.i].cut = true;
    anneal(Math.round(scale / 4), 4, 0.5);
  }
  // A line carried across that would now run clear: drawn after all.
  for (const e of edges) {
    if (!e.cut || along.has(e)) continue;
    e.cut = false;
    if (trouble()[edges.indexOf(e)] > 0) e.cut = true;
  }

  // Where each piece stands: a pair one over the other.
  const at = new Map<string, Pt>();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < N; i++) { x0 = Math.min(x0, X[i]); x1 = Math.max(x1, X[i]); y0 = Math.min(y0, Y[i] - nodes[i].ext / 2); y1 = Math.max(y1, Y[i] + nodes[i].ext / 2); }
  const C = (i: number): Pt => ({ col: r2(X[i] - x0), row: r2(Y[i] - y0) });
  nodes.forEach((nd, i) => nd.ids.forEach((id, k) => at.set(id, { col: r2(X[i] - x0), row: r2(Y[i] - y0 - nd.ext / 2 + k * TWIN) })));
  /** A stub's tip out of piece i toward piece o, turned clear of the rest;
   *  out of a pair steeply, from a short way level (`from`), clear of the
   *  pump over and under. */
  const drawn = () => edges.filter((e) => !e.cut);
  const stubs: Array<[number, number, number, number, number]> = [];
  const turn = (a: number, b: number) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d); };
  const tipOf = (i: number, o: number): { at: Pt; from: Pt | null } => {
    const base = Math.atan2(Y[o] - Y[i], X[o] - X[i]);
    const pair = nodes[i].ext > 0;
    const members = pair ? nodes[i].ids.map((_, k) => [X[i], Y[i] - nodes[i].ext / 2 + k * TWIN] as const) : [];
    const mine = drawn().filter((e) => e.u === i || e.v === i).map((e) => Math.atan2(Y[e.u === i ? e.v : e.u] - Y[i], X[e.u === i ? e.v : e.u] - X[i]));
    const others = drawn().filter((e) => e.u !== i && e.v !== i);
    const side = Math.cos(base) < -0.05 ? -1 : 1;
    // Every way out, scored: never across a line or a stub, nor on one,
    // nor through the pumps of a pair; then the nearest the way it goes.
    let best: { at: Pt; from: Pt | null; seg: [number, number, number, number]; bad: number } | null = null;
    const starts: Array<[number, number, boolean]> = [[X[i], Y[i], false]];
    if (pair) starts.push([X[i] + side * HEAD, Y[i], true], [X[i] - side * HEAD, Y[i], true]);
    for (const [sx, sy, steep] of starts) {
      for (let s = -18; s < 18; s++) {
        const t = base + s * (Math.PI / 18);
        if (pair && !steep && Math.abs(Math.cos(t)) < 0.76) continue;
        const tx = sx + Math.cos(t) * STUB, ty = sy + Math.sin(t) * STUB;
        let bad = turn(t, base) * 3 + (steep ? 1 : 0) + (steep && Math.sign(sx - X[i]) !== side ? 1 : 0);
        if (others.some((e) => crosses(sx, sy, tx, ty, X[e.u], Y[e.u], X[e.v], Y[e.v]))) bad += 100;
        if (steep && drawn().some((e) => (e.u === i || e.v === i) && crosses(sx, sy, tx, ty, X[e.u], Y[e.u], X[e.v], Y[e.v]))) bad += 100;
        if (stubs.some(([, ax, ay, ex, ey]) => crosses(sx, sy, tx, ty, ax, ay, ex, ey))) bad += 100;
        if (steep && members.some(([mx, my]) => ptSeg(mx, my, sx, sy, tx, ty) < 0.4)) bad += 80;
        if (nodes.some((nd, k) => k !== i && Math.hypot(X[k] - tx, Y[k] - ty) < 0.6)) bad += 50;
        // On a line out of here, or on another stub out of here.
        for (const m of mine) { const d = turn(m, t); if (d < 0.33) bad += (0.33 - d) * 150; }
        for (const [k, , , ex, ey] of stubs) if (k === i) { const d = turn(Math.atan2(ey - Y[i], ex - X[i]), t); if (d < 0.33) bad += (0.33 - d) * 150; }
        // Touching another stub (from the same start they part).
        for (const [, ax, ay, ex, ey] of stubs) {
          const one = Math.hypot(ax - sx, ay - sy) < 0.05;
          const d = Math.min(ptSeg(tx, ty, ax, ay, ex, ey), ptSeg(ex, ey, sx, sy, tx, ty), one ? Infinity : Math.min(ptSeg(sx, sy, ax, ay, ex, ey), ptSeg(ax, ay, sx, sy, tx, ty)));
          if (d < 0.15) bad += 40;
        }
        if (!best || bad < best.bad - 1e-9) best = { at: { col: r2(tx - x0), row: r2(ty - y0) }, from: steep ? { col: r2(sx - x0), row: r2(sy - y0) } : null, seg: [sx, sy, tx, ty], bad };
      }
    }
    stubs.push([i, ...best!.seg]);
    return { at: best!.at, from: best!.from };
  };
  const tips = new Map<number, [{ at: Pt; from: Pt | null }, { at: Pt; from: Pt | null }]>();
  edges.forEach((e, i) => { if (e.cut) tips.set(i, [tipOf(e.u, e.v), tipOf(e.v, e.u)]); });
  /** Where a line steep out of pair i toward `to` first runs level to,
   *  or null when it leaves level enough to clear the pair's pieces. */
  const level = (i: number, to: Pt): Pt | null => {
    const c = C(i), dx = to.col - c.col, dy = to.row - c.row;
    if (Math.abs(dx) >= 1.2 * Math.abs(dy)) return null;
    return { col: r2(c.col + (dx < -0.05 ? -HEAD : HEAD)), row: c.row };
  };
  // Two lines between the same two pieces (in through the tubes, back
  // through the shell) share one straight line, an arrowhead each way: the
  // owner won't have a flow split onto two paths side by side.
  const out = new Map<string, TraceLine>();
  for (const [k, l] of lines) {
    const u = nodeOf.get(l.a)!, v = nodeOf.get(l.b)!;
    const via: Pt[] = [];
    let gap: number | undefined;
    if (u !== v) {
      if (nodes[u].ext > 0) via.push(C(u));
      const ei = edgeAt.get(`${Math.min(u, v)}|${Math.max(u, v)}`)!;
      const t = tips.get(ei);
      if (t) {
        const [tu, tv] = edges[ei].u === u ? t : [t[1], t[0]];
        if (tu.from) via.push(tu.from);
        via.push(tu.at);
        gap = via.length;
        via.push(tv.at);
        if (tv.from) via.push(tv.from);
      }
      if (nodes[v].ext > 0) via.push(C(v));
      // Out of a pair (a pump over its spare) steeply: a short way level
      // first, so the line clears the pump over or under (owner, Dec 9:
      // a line through a piece reads as going into it).
      if (!t && nodes[u].ext > 0) {
        const p = level(u, via[1] ?? at.get(l.b)!);
        if (p) via.splice(1, 0, p);
      }
      if (!t && nodes[v].ext > 0) {
        const n = via.length - 1, p = level(v, via[n - 1] ?? at.get(l.a)!);
        if (p) via.splice(n, 0, p);
      }
    }
    out.set(k, gap === undefined ? { ...l, via } : { ...l, via, gap });
  }
  return { at, lines: out, cols: r2(x1 - x0) + 1, top: 0, bottom: r2(y1 - y0), n: run.n, start: run.start, pairs: nodes.filter((nd) => nd.ids.length > 1).map((nd) => [...nd.ids]) };
}

// ── Can it be drawn flat? ───────────────────────────────────────────────
// Demoucron, Malgrange and Pertuiset: in each block (a part with no single
// piece holding it together) draw a loop, then add the rest a path at a
// time across a face that has room for all of it; stuck means it can't be
// drawn with no two lines crossing.

/** The blocks of a graph, each as its lines. */
function blocksOf(n: number, E: ReadonlyArray<readonly [number, number]>): Array<Array<readonly [number, number]>> {
  const adj: Array<Array<[number, number]>> = Array.from({ length: n }, () => []);
  E.forEach(([a, b], i) => { adj[a].push([b, i]); adj[b].push([a, i]); });
  const disc = new Array(n).fill(-1), low = new Array(n).fill(0);
  let time = 0;
  const stack: number[] = [];
  const out: Array<Array<readonly [number, number]>> = [];
  const dfs = (u: number, pe: number) => {
    disc[u] = low[u] = time++;
    for (const [v, ei] of adj[u]) {
      if (ei === pe) continue;
      if (disc[v] === -1) {
        stack.push(ei);
        dfs(v, ei);
        low[u] = Math.min(low[u], low[v]);
        if (low[v] >= disc[u]) { const comp: Array<readonly [number, number]> = []; let x: number; do { x = stack.pop()!; comp.push(E[x]); } while (x !== ei); out.push(comp); }
      } else if (disc[v] < disc[u]) { stack.push(ei); low[u] = Math.min(low[u], disc[v]); }
    }
  };
  for (let i = 0; i < n; i++) if (disc[i] === -1) dfs(i, -1);
  return out;
}

function flatBlock(block: ReadonlyArray<readonly [number, number]>): boolean {
  const vs = [...new Set(block.flat())];
  if (block.length < 9) return true;
  if (block.length > 3 * vs.length - 6) return false;
  const adj = new Map<number, number[]>(vs.map((v) => [v, []]));
  for (const [a, b] of block) { adj.get(a)!.push(b); adj.get(b)!.push(a); }
  const ek = (a: number, b: number) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  // A loop to start from.
  const par = new Map<number, number>([[vs[0], -1]]);
  const order = [vs[0]];
  let cyc: number[] | null = null;
  const seen = new Set<number>([vs[0]]);
  const walk = (u: number): boolean => {
    for (const v of adj.get(u)!) {
      if (v === par.get(u)) continue;
      if (seen.has(v)) { const c = [u]; let x = u; while (x !== v) { x = par.get(x)!; c.push(x); } cyc = c; return true; }
      seen.add(v); par.set(v, u); order.push(v);
      if (walk(v)) return true;
    }
    return false;
  };
  walk(vs[0]);
  if (!cyc) return true;
  const loop: number[] = cyc;
  const inH = new Set<number>(loop);
  const eH = new Set<string>();
  for (let i = 0; i < loop.length; i++) eH.add(ek(loop[i], loop[(i + 1) % loop.length]));
  let faces: number[][] = [loop.slice(), loop.slice()];
  for (let guard = 0; eH.size < block.length && guard <= block.length; guard++) {
    // The pieces of the rest: a line between two drawn points, or a part
    // not drawn yet with the lines that join it to what is.
    type Frag = { att: Set<number>; path: () => number[] };
    const frags: Frag[] = [];
    for (const [a, b] of block) if (inH.has(a) && inH.has(b) && !eH.has(ek(a, b))) frags.push({ att: new Set([a, b]), path: () => [a, b] });
    const done = new Set<number>();
    for (const s of vs) {
      if (inH.has(s) || done.has(s)) continue;
      const comp = new Set<number>([s]);
      const q = [s];
      const att = new Set<number>();
      for (let i = 0; i < q.length; i++) for (const w of adj.get(q[i])!) { if (inH.has(w)) att.add(w); else if (!comp.has(w)) { comp.add(w); q.push(w); } }
      comp.forEach((c) => done.add(c));
      frags.push({
        att,
        path: () => {
          const [a0] = [...att];
          const start = [...adj.get(a0)!].find((w) => comp.has(w))!;
          const from = new Map<number, number>([[start, a0]]);
          const bq = [start];
          for (let i = 0; i < bq.length; i++) {
            const u = bq[i];
            for (const w of adj.get(u)!) {
              if (inH.has(w) && w !== a0) { const p = [w, u]; let x = u; while (x !== start) { x = from.get(x)!; p.push(x); } p.push(a0); return p.reverse(); }
              if (comp.has(w) && !from.has(w)) { from.set(w, u); bq.push(w); }
            }
          }
          return [a0, start, a0];
        },
      });
    }
    let pick: { f: Frag; faces: number[][] } | null = null;
    for (const f of frags) {
      const fit = faces.filter((face) => [...f.att].every((a) => face.includes(a)));
      if (!fit.length) return false;
      if (!pick || fit.length < pick.faces.length) pick = { f, faces: fit };
      if (fit.length === 1) break;
    }
    if (!pick) break;
    const path = pick.f.path();
    const face = pick.faces[0];
    const i = face.indexOf(path[0]), j = face.indexOf(path[path.length - 1]);
    const m = face.length, inner = path.slice(1, -1);
    const arc = (from: number, to: number) => { const r: number[] = []; for (let k = from; ; k = (k + 1) % m) { r.push(face[k]); if (k === to) break; } return r; };
    const f1 = [...arc(i, j), ...[...inner].reverse()], f2 = [...arc(j, i), ...inner];
    faces = faces.flatMap((f) => (f === face ? [f1, f2] : [f]));
    for (const v of inner) inH.add(v);
    for (let k = 1; k < path.length; k++) eH.add(ek(path[k - 1], path[k]));
  }
  return true;
}

/** Can these lines between n pieces be drawn with none crossing? */
export function drawsFlat(n: number, E: ReadonlyArray<readonly [number, number]>): boolean {
  const seen = new Set<string>();
  const uniq = E.filter(([a, b]) => { const k = a < b ? `${a}|${b}` : `${b}|${a}`; if (a === b || seen.has(k)) return false; seen.add(k); return true; });
  return blocksOf(n, uniq).every(flatBlock);
}
