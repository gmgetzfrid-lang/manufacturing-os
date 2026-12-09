// lib/pfd/words.ts - the lettering on a CAD drawing, as words to read.
//
// CAD lettering in a PDF is usually not text: each letter is a few short
// pen strokes. Strokes close together on one row make a word. Each word is
// drawn on its own, large and clean, from its own strokes (no pipes running
// through it), and a batch of them is stacked one per row on one picture so
// the reader (OCR) reads many words in one go.

import type { Stroke } from "./parts";
import { clusterBoxes } from "./parts";
import type { Box } from "./vectors";

export interface Word { box: Box; strokes: number[]; text: string; conf: number }

/** Strokes that sit within a letter gap of each other on one row. */
export function wordBoxes(strokes: Stroke[]): Word[] {
  const GX = 2.2, GY = 0.8;
  const n = strokes.length, par = Array.from({ length: n }, (_, i) => i);
  const f = (i: number): number => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
  const order = strokes.map((_, i) => i).sort((i, j) => strokes[i].box[0] - strokes[j].box[0]);
  for (let a = 0; a < n; a++) {
    const A = strokes[order[a]].box;
    for (let b = a + 1; b < n; b++) {
      const B = strokes[order[b]].box;
      if (B[0] > A[2] + GX) break;
      if (B[1] <= A[3] + GY && A[1] <= B[3] + GY) par[f(order[a])] = f(order[b]);
    }
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < n; i++) { const r = f(i); const l = groups.get(r); if (l) l.push(i); else groups.set(r, [i]); }
  const out: Word[] = [];
  for (const g of groups.values()) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of g) { const b = strokes[i].box; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
    const h = y1 - y0, w = x1 - x0;
    if (h < 1.8 || h > 9 || w < 1.2) continue;
    // An underline drawn with the word is longer than a letter: it was
    // left out of the strokes already.
    out.push({ box: [x0, y0, x1, y1], strokes: g, text: "", conf: 0 });
  }
  return out.sort((a, b) => a.box[1] - b.box[1] || a.box[0] - b.box[0]);
}

/** Group words into lines of text (same row, close together). */
export function textLines(words: Word[]): Word[][] {
  const boxes = words.map((w) => w.box);
  return clusterBoxes(boxes.map((b) => [b[0] - 2.5, b[1] + 0.8, b[2] + 2.5, b[3] - 0.8] as Box), 0)
    .map((g) => g.map((i) => words[i]).sort((a, b) => a.box[0] - b.box[0]));
}

/** The bits of a 2D canvas this uses (browser canvas or a Node canvas). */
export interface Canvas2D {
  width: number; height: number;
  getContext(kind: "2d"): {
    fillStyle: unknown; strokeStyle: unknown; lineWidth: number; lineCap: string; lineJoin: string;
    fillRect(x: number, y: number, w: number, h: number): void;
    beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; stroke(): void;
  } | null;
}

/** Pixels per point the words are drawn at. */
export const WORD_SCALE = 7;
const PAD = 10;

/** Lay `words` one per row on a picture. Returns the picture and where each
 *  row sits, so the read lines can be matched back. */
export function stackWords(words: Word[], strokes: Stroke[], make: (w: number, h: number) => Canvas2D, K = WORD_SCALE): { canvas: Canvas2D; rows: Array<[number, number]> } {
  const rows: Array<[number, number]> = [];
  let y = PAD, W = 0;
  for (const w of words) {
    const h = (w.box[3] - w.box[1]) * K;
    rows.push([y, y + h]);
    y += h + PAD * 2 + Math.round(h * 0.6);
    W = Math.max(W, (w.box[2] - w.box[0]) * K);
  }
  const canvas = make(Math.ceil(W + PAD * 2 + 40), Math.ceil(y + PAD));
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, canvas.width, canvas.height);
  g.strokeStyle = "#000000"; g.lineCap = "round"; g.lineJoin = "round";
  words.forEach((w, r) => {
    const ox = PAD - w.box[0] * K, oy = rows[r][0] - w.box[1] * K;
    for (const i of w.strokes) {
      const s = strokes[i];
      g.lineWidth = Math.max(1.6, Math.min(0.9, s.width || 0.7) * K * 0.55);
      for (const p of s.paths) {
        g.beginPath();
        p.forEach(([x, yy], j) => (j ? g.lineTo(ox + x * K, oy + yy * K) : g.moveTo(ox + x * K, oy + yy * K)));
        g.stroke();
      }
    }
  });
  return { canvas, rows };
}

/** One line the reader found on a stacked picture. */
export interface ReadLine { text: string; conf: number; y0: number; y1: number }

/** Put read lines back on their words: each line goes to the row it
 *  overlaps most. */
export function matchRows(words: Word[], rows: Array<[number, number]>, lines: ReadLine[]) {
  for (const l of lines) {
    let best = -1, ov = 0;
    rows.forEach(([a, b], i) => { const o = Math.min(b, l.y1) - Math.max(a, l.y0); if (o > ov) { ov = o; best = i; } });
    if (best < 0) continue;
    const w = words[best];
    w.text = (w.text ? `${w.text} ` : "") + l.text.trim();
    w.conf = w.conf ? Math.min(w.conf, l.conf) : l.conf;
  }
}

/** Common misreads in CAD lettering, fixed where the shape of a tag or
 *  number makes the meaning clear. */
export function tidy(raw: string): string {
  let t = raw.toUpperCase().replace(/[=_—–~]/g, "-").replace(/\s+/g, " ").trim();
  t = t.replace(/^[^A-Z0-9(]+|[^A-Z0-9)./#"]+$/g, "");
  return t;
}
