// lib/pfd/vectors.ts - the drawing as lines, read from the PDF itself.
//
// A process flow diagram exported from CAD is not a picture: every pipe,
// valve and letter is a vector path with its own color, width and (often)
// the CAD layer it was drawn on ("300 FEED", "VALVES", "TEXT").
// This turns pdf.js's operator list for one page into those paths, in page
// points with y down from the top, each with its layer, color and width.
// Pure: the caller hands in the operator list, so it runs the same in the
// browser and in tests.

export type Pt = [number, number];
export type Box = [number, number, number, number];

/** One painted path on the page. */
export interface Prim {
  /** The CAD layer it was drawn on, when the PDF carries layers. */
  layer: string | null;
  paint: "stroke" | "fill" | "both";
  /** "#rrggbb": the stroke's color for a stroke, the fill's for a fill. */
  color: string;
  /** Line width in points (0 for a fill). */
  width: number;
  /** Each subpath as a polyline (curves kept as their end and control
   *  points, which is near enough for where a line goes). */
  paths: Pt[][];
  /** Which subpaths were closed. */
  closed: boolean[];
  box: Box;
}

/** What pdf.js hands back for a page: `page.getOperatorList()`. */
export interface OperatorList { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }

/** The few pdf.js operator codes we read (`pdfjs.OPS`). */
export interface OpCodes {
  save: number; restore: number; transform: number;
  setLineWidth: number;
  setStrokeRGBColor: number; setFillRGBColor: number;
  setStrokeGray?: number; setFillGray?: number;
  beginMarkedContent?: number; beginMarkedContentProps?: number; endMarkedContent?: number;
  constructPath: number;
  stroke: number; closeStroke: number; fill: number; eoFill: number;
  fillStroke: number; eoFillStroke: number; closeFillStroke: number; closeEOFillStroke: number;
  endPath: number;
  moveTo?: number; lineTo?: number; curveTo?: number; curveTo2?: number; curveTo3?: number; closePath?: number; rectangle?: number;
}

type M = [number, number, number, number, number, number];
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4], m[4] * n[1] + m[5] * n[3] + n[5],
];

const hex2 = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0");
function colorOf(a: unknown): string | null {
  const v = Array.isArray(a) ? a : [a];
  if (typeof v[0] === "string" && /^#[0-9a-f]{6}$/i.test(v[0])) return v[0].toLowerCase();
  if (v.length >= 3 && v.slice(0, 3).every((x) => typeof x === "number")) {
    const n = v as number[];
    const k = n[0] <= 1 && n[1] <= 1 && n[2] <= 1 ? 255 : 1;
    return `#${hex2(n[0] * k)}${hex2(n[1] * k)}${hex2(n[2] * k)}`;
  }
  if (v.length === 1 && typeof v[0] === "number") { const g = v[0] <= 1 ? v[0] * 255 : v[0]; return `#${hex2(g)}${hex2(g)}${hex2(g)}`; }
  return null;
}

/** The paths on one page. `view` is the page's box ([x0, y0, x1, y1] in
 *  points, pdf.js `page.view`); `layerName` turns an optional-content id
 *  ("42R") into its name. */
export function pagePrims(ops: OperatorList, OPS: OpCodes, view: number[], layerName: (id: string) => string | null = () => null, drawOps = { moveTo: 0, lineTo: 1, curveTo: 2, closePath: 3 }, upright?: number[]): Prim[] {
  const out: Prim[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  let stroke = "#000000", fill = "#000000", lw = 1;
  const stack: Array<{ ctm: M; stroke: string; fill: string; lw: number }> = [];
  const layers: Array<string | null> = [];
  const top = view[3], left = view[0];
  // `upright` is the page's own transform to the way it is looked at
  // (pdf.js page.getViewport({ scale: 1 }).transform): a page stored
  // turned (/Rotate 90, common from CAD plot drivers) is read upright, in
  // the same space the sheet is drawn in. Without it, an unturned page.
  const u = upright && upright.length === 6 ? upright : null;
  const P = (x: number, y: number): Pt => {
    const X = ctm[0] * x + ctm[2] * y + ctm[4], Y = ctm[1] * x + ctm[3] * y + ctm[5];
    return u ? [u[0] * X + u[2] * Y + u[4], u[1] * X + u[3] * Y + u[5]] : [X - left, top - Y];
  };
  const scaleOf = () => Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1;
  const layerNow = () => { for (let i = layers.length - 1; i >= 0; i--) if (layers[i] != null) return layers[i]; return null; };

  const paintKind = (op: number): Prim["paint"] | null =>
    op === OPS.stroke || op === OPS.closeStroke ? "stroke"
      : op === OPS.fill || op === OPS.eoFill ? "fill"
        : op === OPS.fillStroke || op === OPS.eoFillStroke || op === OPS.closeFillStroke || op === OPS.closeEOFillStroke ? "both"
          : null;

  const emit = (paint: Prim["paint"] | null, paths: Pt[][], closed: boolean[], forceClose: boolean) => {
    if (!paint || !paths.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of paths) for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
    if (!Number.isFinite(x0)) return;
    out.push({
      layer: layerNow(), paint, color: paint === "fill" ? fill : stroke,
      width: paint === "fill" ? 0 : lw * scaleOf(),
      paths, closed: forceClose ? closed.map(() => true) : closed, box: [x0, y0, x1, y1],
    });
  };

  const fn = ops.fnArray, args = ops.argsArray as ArrayLike<unknown[]>;
  for (let i = 0; i < fn.length; i++) {
    const f = fn[i], a = args[i] ?? [];
    if (f === OPS.save) stack.push({ ctm, stroke, fill, lw });
    else if (f === OPS.restore) { const s = stack.pop(); if (s) ({ ctm, stroke, fill, lw } = s); }
    else if (f === OPS.transform) ctm = mul((a as number[]).slice(0, 6) as M, ctm);
    else if (f === OPS.setLineWidth) lw = Number(a[0]) || 0;
    else if (f === OPS.setStrokeRGBColor || f === OPS.setStrokeGray) stroke = colorOf(a) ?? stroke;
    else if (f === OPS.setFillRGBColor || f === OPS.setFillGray) fill = colorOf(a) ?? fill;
    else if (f === OPS.beginMarkedContentProps) {
      const props = a[1] as { type?: string; id?: string } | undefined;
      layers.push(a[0] === "OC" && props?.id ? layerName(String(props.id)) : null);
    } else if (f === OPS.beginMarkedContent) layers.push(null);
    else if (f === OPS.endMarkedContent) layers.pop();
    else if (f === OPS.constructPath) {
      const paths: Pt[][] = [], closed: boolean[] = [];
      let cur: Pt[] | null = null;
      const start = (p: Pt) => { cur = [p]; paths.push(cur); closed.push(false); };
      const to = (p: Pt) => { if (!cur) start(p); else cur.push(p); };
      const close = () => { if (cur) { closed[closed.length - 1] = true; if (cur.length) cur.push(cur[0]); cur = null; } };
      // pdf.js 5: [paintOp, [Float32Array of draw ops], minMax].
      if (typeof a[0] === "number" && Array.isArray(a[1]) && a[1].length && typeof (a[1][0] as ArrayLike<number>)?.length === "number") {
        const d = a[1][0] as ArrayLike<number>;
        for (let k = 0; k < d.length;) {
          const o = d[k++];
          if (o === drawOps.moveTo) start(P(d[k++], d[k++]));
          else if (o === drawOps.lineTo) to(P(d[k++], d[k++]));
          else if (o === drawOps.curveTo) { to(P(d[k], d[k + 1])); to(P(d[k + 2], d[k + 3])); to(P(d[k + 4], d[k + 5])); k += 6; }
          else if (o === drawOps.closePath) close();
          else break;
        }
        emit(paintKind(a[0] as number), paths, closed, a[0] === OPS.closeStroke || a[0] === OPS.closeFillStroke || a[0] === OPS.closeEOFillStroke);
      } else if (Array.isArray(a[0])) {
        // Older pdf.js: [ops[], coords[]], painted by the next operator.
        const os = a[0] as number[], c = a[1] as number[];
        let k = 0;
        for (const o of os) {
          if (o === OPS.moveTo) { start(P(c[k], c[k + 1])); k += 2; }
          else if (o === OPS.lineTo) { to(P(c[k], c[k + 1])); k += 2; }
          else if (o === OPS.curveTo) { to(P(c[k], c[k + 1])); to(P(c[k + 2], c[k + 3])); to(P(c[k + 4], c[k + 5])); k += 6; }
          else if (o === OPS.curveTo2 || o === OPS.curveTo3) { to(P(c[k], c[k + 1])); to(P(c[k + 2], c[k + 3])); k += 4; }
          else if (o === OPS.rectangle) { const [x, y, w, h] = [c[k], c[k + 1], c[k + 2], c[k + 3]]; k += 4; start(P(x, y)); to(P(x + w, y)); to(P(x + w, y + h)); to(P(x, y + h)); close(); }
          else if (o === OPS.closePath) close();
        }
        const next = fn[i + 1];
        emit(paintKind(next), paths, closed, next === OPS.closeStroke || next === OPS.closeFillStroke || next === OPS.closeEOFillStroke);
      }
    }
  }
  return out;
}

/** Names of the CAD layers (optional content groups) in a PDF's own bytes,
 *  by object id ("42R"). pdf.js lists layers only when the file declares
 *  them in its catalog; CAD exports often skip that but still mark each
 *  path with its layer, so read the names straight from the objects. */
export function layerNames(bytes: Uint8Array): Map<string, string> {
  const out = new Map<string, string>();
  // Latin-1, so every byte maps to one character and offsets line up.
  let s = "";
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, Array.from(bytes.subarray(i, i + CH)));
  const re = /(\d+)\s+(\d+)\s+obj\s*<<((?:(?!endobj)[\s\S]){0,600}?)>>\s*endobj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const body = m[3];
    if (!/\/Type\s*\/OCG\b/.test(body)) continue;
    const nm = /\/Name\s*(\((?:\\[\s\S]|[^\\)])*\)|<[0-9A-Fa-f\s]*>)/.exec(body);
    if (!nm) continue;
    const name = pdfString(nm[1]).trim();
    if (name) out.set(`${m[1]}R`, name);
    if (name && m[2] !== "0") out.set(`${m[1]}R${m[2]}`, name);
  }
  return out;
}

/** A PDF string literal "(...)" or hex "<...>" as text (UTF-16 with a byte
 *  order mark, else Latin-1). */
export function pdfString(lit: string): string {
  const bytes: number[] = [];
  if (lit.startsWith("<")) {
    const h = lit.slice(1, -1).replace(/\s+/g, "");
    for (let i = 0; i < h.length; i += 2) bytes.push(parseInt(h.slice(i, i + 2).padEnd(2, "0"), 16));
  } else {
    const t = lit.slice(1, -1);
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c !== "\\") { bytes.push(t.charCodeAt(i) & 0xff); continue; }
      const n = t[++i];
      if (n === undefined) break;
      if (/[0-7]/.test(n)) {
        let o = n;
        while (o.length < 3 && /[0-7]/.test(t[i + 1] ?? "")) o += t[++i];
        bytes.push(parseInt(o, 8) & 0xff);
      } else if (n === "n") bytes.push(10);
      else if (n === "r") bytes.push(13);
      else if (n === "t") bytes.push(9);
      else if (n === "b") bytes.push(8);
      else if (n === "f") bytes.push(12);
      else if (n === "\r" || n === "\n") { if (n === "\r" && t[i + 1] === "\n") i++; }
      else bytes.push(n.charCodeAt(0) & 0xff);
    }
  }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) {
    let r = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) r += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    return r;
  }
  return String.fromCharCode(...bytes);
}
