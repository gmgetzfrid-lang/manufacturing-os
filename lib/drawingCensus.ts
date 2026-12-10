// lib/drawingCensus.ts — SERVER-ONLY. Read a drawing sheet the way the
// chat does, then put the registry right.
//
// The indexer reads text-less sheets with a cheap model, as ONE downscaled
// image, asks for a transcript, and a pattern-matcher guesses which strings
// are equipment. On an E-size P&ID that turns LV-221 into "LU-201" and V-14
// into "V-514", and it cannot tell an equipment callout from an off-sheet
// "FROM X-45" or an instrument bubble. This reader:
//
//   • uses the person's OWN model (the one the chat uses), not a cheap tier;
//   • sends the sheet as an overview plus a grid of overlapping zoomed tiles
//     (about a letter page of paper each), so small text arrives legible;
//   • asks for STRUCTURE — equipment callouts (tag, site code, name),
//     instruments, off-sheet references, the title block — not a transcript;
//   • stores them as separate kinds ("equipment", "instrument", "xref") and
//     marks the page as read this way ("census"), so a later text pass never
//     overwrites it;
//   • when the sheet is done, corrects the registry for that drawing: tags
//     the old reading put in the equipment column and links it drew that the
//     sheet does not carry are removed, what it does carry is applied.

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ensurePdfPolyfills, chunkPageText, sanitizeStorageText } from "@/lib/knowledgeText";
import { governedAiCall } from "@/lib/ai/governedCall";
import { extractJsonBlock } from "@/lib/orchestrator/protocol";
import { computeForKnowledgeDoc, applyForDocument } from "@/lib/equipmentBridgeServer";
import { resolveEstate } from "@/lib/estate/resolverServer";
import type { AiCallImage } from "@/lib/ai/providerCall";
import { snapshotDoc, recordDocChange, recordReading, type RunCtx } from "@/lib/estate/runJournal";
import { pdfRenderOptions } from "@/lib/pdfFonts";

export interface CensusSheet {
  equipment: Array<{ tag: string; code: string | null; name: string | null; details?: string | null }>;
  instruments: string[];
  offSheet: Array<{ tag: string; direction: "from" | "to" | null; drawing: string | null; sheet: string | null }>;
  title: { drawingNumber: string | null; sheet: string | null; rev: string | null };
  /** Every legible line of the sheet — notes, callouts, title block — so
   *  the reading also feeds full-text search. */
  transcript?: string;
  /** False when part of the sheet (a tile) could not be read this time:
   *  the page is stored, but stays on the list to be read again. */
  complete?: boolean;
}

/** The census marker of a page read whole by the current reader. Pages
 *  marked partial (a tile failed), or read by nothing, are read again by
 *  "Read all drawings"; v1 pages (the one-call reader) count as read. */
export const CENSUS_READ = "census-v2";
export const CENSUS_PARTIAL = "census-partial";
export const CENSUS_DONE_TAGS = ["census-v1", CENSUS_READ, "census-person"];

export interface CensusPageResult {
  page: number;
  pageCount: number;
  done: boolean;
  sheet: CensusSheet;
  correction?: { removed: string[]; kept: string[]; added: string[]; createdAssets: number; described: number };
  /** False when the undo journal is not installed (migration 20261021). */
  journaled: boolean;
}

/** Render resolution for the tiles, and its bounds (canvas memory). */
const DPI = 150;
const MIN_RENDER = 2400;
const MAX_RENDER = 6000;
const MAX_TILES = 16;
/** How long the equipment reading waits for the transcript once it is done. */
const TRANSCRIPT_GRACE_MS = 5_000;

const SYSTEM =
  "You read ONE sheet of a piping and instrumentation diagram (P&ID) from an industrial plant. " +
  "You get an OVERVIEW image of the whole sheet, then zoomed TILES of it that overlap slightly. Read " +
  "characters from the tiles; use the overview for layout and to see which tiles show the same item. " +
  "Work tile by tile and do not stop early: a sheet often carries two or more of the same kind of " +
  "equipment side by side (two heaters, a pump and its spare), and every one of them counts. " +
  "Return STRICT JSON and nothing else:\n" +
  '{"equipment":[{"tag":"V-14","code":"6110.14","name":"35# STEAM DRUM","details":"4\'-0\\" I.D. x 10\'-0\\" T/T; DESIGN 75 PSIG @ 650 F"}],' +
  '"instruments":["PIT-130","PSV-21","LV-222"],' +
  '"offSheet":[{"tag":"X-45","direction":"from","drawing":"2002-D 2001","sheet":"12"}],' +
  '"title":{"drawingNumber":"2002-D 2001","sheet":"5","rev":"42"}}\n' +
  "Rules:\n" +
  "- equipment: process equipment whose CALLOUT is printed on this sheet - the tag stacked with its " +
  "description, often with a site code in parentheses and design data (e.g. \"V-14 / (6110.14) / 35# STEAM " +
  "DRUM / 4'-0\\\" I.D. x 10'-0\\\" T/T\"). Vessels, drums, columns, exchangers, pumps, compressors, tanks, " +
  "fired heaters and furnaces, boilers, filters, packages. One entry per item. code = the parenthesised site code " +
  "if printed, else null. name = the service description if printed, else null. details = the rest of the " +
  "callout as printed on one line - size, design pressure and temperature, capacity, head, duty, materials - " +
  "separated by \"; \", else null.\n" +
  "- One callout for several items (\"P-101A/B\", \"H-1 & H-2\", \"E-5A,B,C\") is several entries: one per " +
  "item, each with its full tag.\n" +
  "- instruments: instrument bubbles (function letters over a loop number - PIT over 130 is \"PIT-130\"), " +
  "relief valves (PSV, PRV), control valves (PV, LV, FV, TV), gauges and switches. Join letters and number " +
  "with one dash.\n" +
  "- offSheet: tags that appear ONLY in off-page connector arrows or FROM / TO notes at the sheet edges - " +
  "they are drawn on other sheets. Never put them in equipment. direction = \"from\" or \"to\" as printed.\n" +
  "- Line numbers, pipe sizes and specs, valve sizes, notes, steam pressures and the sheet's own drawing " +
  "number are none of these. Nor are nozzle marks on a vessel (T1, T2, S1, N3), pipe spec / line class " +
  "codes (BA1, CA1, CU6, A-1, B-1), flange ratings (150#, 300#), reducer sizes (6x4, 4x3), or valve " +
  "states (NC, NO, FC, FO).\n" +
  "- The same piece of equipment is often labelled twice - its callout (\"P-04 (3524.04) CHLORIDE " +
  "INJECTION PUMP\") and a short label on the symbol (\"P-4 3524.04\"). That is ONE item: report it once, " +
  "with the tag as the callout prints it.\n" +
  "- Copy every character exactly as printed. If you cannot read a character with certainty, leave that " +
  "item out. Never invent an item.";

/** One zoomed region at a time. A whole sheet in one call asked the model
 *  to list a hundred-odd items in one answer — slow enough that dense
 *  sheets ran out of time and were kept as their title block alone, and
 *  long enough that items late in the list were dropped. Each tile is its
 *  own small answer, read side by side, and merged. */
export const TILE_SYSTEM = SYSTEM.replace(
  "You get an OVERVIEW image of the whole sheet, then zoomed TILES of it that overlap slightly. Read " +
  "characters from the tiles; use the overview for layout and to see which tiles show the same item. " +
  "Work tile by tile and do not stop early: a sheet often carries two or more of the same kind of " +
  "equipment side by side (two heaters, a pump and its spare), and every one of them counts. ",
  "You get two images: a small OVERVIEW of the whole sheet, for orientation only, then ONE zoomed TILE " +
  "of it. Report ONLY what is printed inside the TILE - never items you can only see in the overview. " +
  "An item cut by the tile's edge: report it only if its whole tag is legible in the tile (the tiles " +
  "overlap, so a neighbouring tile has it whole). Go through the tile systematically, left to right and " +
  "top to bottom, and list EVERY instrument bubble - a busy area can hold dozens, and each one counts. " +
  "Two items of the same kind side by side (a pump and its spare) are two entries. " +
  "The title block is in one corner tile only; elsewhere return title fields as null. ",
);

const TRANSCRIPT_SYSTEM =
  "You transcribe ONE sheet of an engineering drawing so it can be searched. You get an overview and the " +
  "four quadrants of the sheet. Write every legible line of text on the sheet in reading order - equipment " +
  "callouts, notes, connector text, the title block (as DRAWING NO: …, SHEET: n OF m, REV: …, TITLE: …) - " +
  "one per line, as plain text. Copy characters exactly; skip what you cannot read. No commentary.";

/** Pull the JSON object out of a reply, even one cut off by a length limit:
 *  close what was open and keep every element that was complete. */
export function salvageJson(text: string): Record<string, unknown> | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  const whole = extractJsonBlock(text);
  if (whole) { try { return JSON.parse(whole) as Record<string, unknown>; } catch { /* repair below */ } }
  const s = text.slice(start);
  const stack: string[] = [];
  let inString = false, escaped = false;
  let lastCut = -1, cutStack: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (escaped) { escaped = false; continue; }
    if (inString) { if (ch === "\\") escaped = true; else if (ch === '"') inString = false; continue; }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") stack.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") { stack.pop(); if (!stack.length) break; }
    else if (ch === ",") { lastCut = i; cutStack = [...stack]; }
  }
  if (lastCut < 0) return null;
  try { return JSON.parse(s.slice(0, lastCut) + cutStack.reverse().join("")) as Record<string, unknown>; } catch { return null; }
}

/** "P-101A/B" → P-101A, P-101B; "H-1 & H-2" → H-1, H-2; "E-5A,B,C" → E-5A, E-5B, E-5C. */
export function splitCallout(raw: string): string[] {
  const t = raw.toUpperCase().replace(/[‐-―−–]/g, "-").trim();
  // One bubble, several functions: "TE/TW 64" → TE-64, TW-64.
  const shared = t.match(/^([A-Z]{1,5}(?:\s*\/\s*[A-Z]{1,5})+)\s*-?\s*(\d{1,6}[A-Z]{0,2})$/);
  if (shared) return shared[1].split("/").map((f) => `${f.trim()}-${shared[2]}`);
  // A range on one callout: "SOV 501-508" → SOV-501 … SOV-508 (short ranges only).
  const range = t.match(/^([A-Z]{1,5})\s*-?\s*(\d{1,5})([A-Z]?)\s*-\s*(\d{1,5})\3$/);
  if (range) {
    const a = Number(range[2]), b = Number(range[4]);
    if (b > a && b - a <= 20 && range[2].length === range[4].length) {
      return Array.from({ length: b - a + 1 }, (_, i) => `${range[1]}-${String(a + i).padStart(range[2].length, "0")}${range[3]}`);
    }
  }
  const m = t.match(/^([A-Z]{1,5}-?\d{1,6})([A-Z])((?:\s*[\/,&]\s*(?:AND\s+)?[A-Z])+)$/);
  if (m) return [m[2], ...m[3].split(/[\/,&]|AND/).map((x) => x.trim()).filter(Boolean)].map((suf) => m[1] + suf);
  const parts = t.split(/\s*(?:[\/,&]|\bAND\b)\s*/).filter(Boolean);
  if (parts.length > 1 && parts.every((p) => /^[A-Z]{1,5}-?\d/.test(p))) return parts;
  return [t];
}

const normTag = (raw: unknown): string | null => {
  const t = String(raw ?? "").toUpperCase().replace(/[‐-―−–]/g, "-").replace(/\s+/g, "").replace(/^([A-Z]+)-?(\d)/, "$1-$2");
  return /^[A-Z]{1,5}-\d{1,6}[A-Z]{0,3}$/.test(t) ? t : null;
};
const str = (v: unknown, max = 80): string | null => { const s = String(v ?? "").trim(); return s ? s.slice(0, max) : null; };

export function parseCensus(text: string): CensusSheet {
  // An answer with no readable JSON is a failed read, never "this sheet
  // carries no equipment" — that would take every tag off the drawing.
  const raw = salvageJson(text);
  if (!raw) throw new DrawingReadError("The model's answer could not be read. Nothing was changed; read this sheet again.");
  const eq = new Map<string, CensusSheet["equipment"][number]>();
  for (const e of Array.isArray(raw.equipment) ? raw.equipment : []) {
    const o = (e ?? {}) as Record<string, unknown>;
    for (const part of splitCallout(String(o.tag ?? ""))) {
      const tag = normTag(part); if (!tag || eq.has(tag)) continue;
      eq.set(tag, { tag, code: str(o.code, 24), name: str(o.name), details: str(o.details, 240) });
    }
  }
  const inst = new Set<string>();
  for (const i of Array.isArray(raw.instruments) ? raw.instruments : []) {
    for (const part of splitCallout(String(typeof i === "string" ? i : (i as Record<string, unknown>)?.tag ?? ""))) {
      const tag = normTag(part);
      if (tag && !eq.has(tag)) inst.add(tag);
    }
  }
  const off = new Map<string, CensusSheet["offSheet"][number]>();
  for (const r of Array.isArray(raw.offSheet) ? raw.offSheet : []) {
    const o = (r ?? {}) as Record<string, unknown>;
    const tag = normTag(o.tag); if (!tag || eq.has(tag) || off.has(tag)) continue;
    const d = String(o.direction ?? "").toLowerCase();
    off.set(tag, { tag, direction: d === "from" || d === "to" ? d : null, drawing: str(o.drawing, 40), sheet: str(o.sheet, 10) });
  }
  const t = (raw.title ?? {}) as Record<string, unknown>;
  const transcript = typeof raw.transcript === "string" ? raw.transcript.slice(0, 20_000) : undefined;
  return { equipment: [...eq.values()], instruments: [...inst], offSheet: [...off.values()], title: { drawingNumber: str(t.drawingNumber, 40), sheet: str(t.sheet, 10), rev: str(t.rev, 10) }, transcript };
}

type PdfProxy = Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>;

/** How a sheet is cut: tiles about a letter page of paper each, so small
 *  text arrives at ~150 dpi after the provider's own downscaling. An E-size
 *  P&ID is 4 × 4; a B-size sheet 2 × 2. */
export function tileGrid(widthPt: number, heightPt: number): { cols: number; rows: number } {
  const wIn = Math.max(1, widthPt / 72), hIn = Math.max(1, heightPt / 72);
  const landscape = wIn >= hIn;
  let cols = Math.max(1, Math.ceil(wIn / (landscape ? 11 : 8.5) - 0.15));
  let rows = Math.max(1, Math.ceil(hIn / (landscape ? 8.5 : 11) - 0.15));
  while (cols * rows > MAX_TILES) { if (cols >= rows) cols--; else rows--; }
  return { cols, rows };
}

/** The sheet as the model sees it: an overview, then zoomed tiles row by
 *  row, overlapping so a callout on a seam is whole in one of them. Also the
 *  2 × 2 quadrants the transcript reads from. */
export async function renderSheetImages(pdf: PdfProxy, page: number): Promise<{ images: AiCallImage[]; quadrants: AiCallImage[]; small: AiCallImage; grid: { cols: number; rows: number }; pageCount: number }> {
  ensurePdfPolyfills();
  const { renderPageAsImage } = await import("unpdf");
  const pageCount = pdf.numPages;
  if (page > pageCount) return { images: [], quadrants: [], small: { mediaType: "image/jpeg", base64: "" }, grid: { cols: 0, rows: 0 }, pageCount };
  const vp = (await pdf.getPage(page)).getViewport({ scale: 1 });
  const grid = tileGrid(vp.width, vp.height);
  const width = Math.round(Math.min(MAX_RENDER, Math.max(MIN_RENDER, (vp.width / 72) * DPI)));
  const canvasMod = await import("@napi-rs/canvas");
  const png = await renderPageAsImage(pdf, page, { width, canvasImport: () => import("@napi-rs/canvas") });
  const img = await canvasMod.loadImage(Buffer.from(png as ArrayBuffer));
  const W = img.width, H = img.height;
  const cut = (sx: number, sy: number, sw: number, sh: number, outW: number): AiCallImage => {
    const scale = Math.min(1, outW / sw);
    const c = canvasMod.createCanvas(Math.round(sw * scale), Math.round(sh * scale));
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return { mediaType: "image/jpeg", base64: c.toBuffer("image/jpeg", 88).toString("base64") };
  };
  const tiles = (cols: number, rows: number, outW: number): AiCallImage[] => {
    const out: AiCallImage[] = [];
    const cw = W / cols, ch = H / rows;
    // 10% overlap: a bubble or callout on a seam is whole in one tile.
    const ox = Math.round(cw * 0.1), oy = Math.round(ch * 0.1);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const x0 = Math.max(0, Math.round(c * cw) - ox), y0 = Math.max(0, Math.round(r * ch) - oy);
      const x1 = Math.min(W, Math.round((c + 1) * cw) + ox), y1 = Math.min(H, Math.round((r + 1) * ch) + oy);
      out.push(cut(x0, y0, x1 - x0, y1 - y0, outW));
    }
    return out;
  };
  const overview = cut(0, 0, W, H, 1568);
  const one = grid.cols * grid.rows === 1;
  return {
    images: [overview, ...(one ? [cut(0, 0, W, H, 2400)] : tiles(grid.cols, grid.rows, 1700))],
    quadrants: [overview, ...tiles(2, 2, 1568)],
    // Orientation only, next to each tile: small keeps every call cheap.
    small: cut(0, 0, W, H, 900),
    grid, pageCount,
  };
}

export class DrawingReadError extends Error {}

type ReaderCall = (args: { system: string; user: string; images: AiCallImage[]; maxTokens: number }) => Promise<string>;

/** THE drawing reader. The indexer and "Read with AI" both call this: same
 *  images, same instructions, same structured answer. `call` is whoever
 *  pays — the person's governed key, or the indexer's vision context.
 *  The equipment reading and the transcript are two calls run side by side:
 *  a long transcript can never crowd out, cut off or slow the equipment. */
export async function readDrawingSheet(pdf: PdfProxy, page: number, name: string, call: ReaderCall, opts: { transcript?: boolean; render?: typeof renderSheetImages } = {}): Promise<{ sheet: CensusSheet; pageCount: number } | null> {
  const { images, quadrants, grid, pageCount, small } = await (opts.render ?? renderSheetImages)(pdf, page);
  if (!images.length) return null;
  const tiles = images.slice(1);
  const where = (i: number) => grid.cols * grid.rows === 1 ? "the whole sheet"
    : `row ${Math.floor(i / grid.cols) + 1} of ${grid.rows}, column ${(i % grid.cols) + 1} of ${grid.cols}`;
  // The transcript is a bonus: it never holds the equipment reading up by
  // more than a few seconds, and its failure is not the reading's.
  const transcript = opts.transcript === false ? Promise.resolve("")
    : call({ system: TRANSCRIPT_SYSTEM, user: `Sheet: "${name}", page ${page} of ${pageCount}. Images: an overview, then the four quadrants (top-left, top-right, bottom-left, bottom-right).`, images: quadrants, maxTokens: 8_000 }).catch(() => "");
  // Every tile its own call, a few at a time; a tile that fails is a gap in
  // this reading, never a reason to lose the rest.
  const readings: Array<CensusSheet | null> = new Array(tiles.length).fill(null);
  let next = 0;
  const worker = async () => {
    while (next < tiles.length) {
      const i = next++;
      try {
        const text = await call({
          system: TILE_SYSTEM,
          user: `Sheet: "${name}", page ${page} of ${pageCount}. Image 1: the whole sheet, small. Image 2: the tile at ${where(i)} - report only what is printed in it.`,
          images: [small, tiles[i]], maxTokens: 6_000,
        });
        readings[i] = parseCensus(text);
      } catch { /* a gap: the page is marked partial and read again later */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(TILE_CONCURRENCY, tiles.length) }, worker));
  const got = readings.filter((r): r is CensusSheet => !!r);
  if (!got.length) throw new DrawingReadError("No part of this sheet could be read this time. Nothing was changed; read it again.");
  const sheet = mergeReadings(got);
  sheet.complete = got.length === tiles.length;
  // The title block as printed in the PDF's own text, when it has one (CAD
  // exports usually do — "2002-D 2001 · 1 of 16 · 39"): exact, so it wins.
  const printed = await titleFromTextLayer(pdf, page).catch(() => null);
  if (printed) sheet.title = { drawingNumber: sheet.title.drawingNumber, sheet: printed.sheet ?? sheet.title.sheet, rev: printed.rev ?? sheet.title.rev };
  const text = await Promise.race([transcript, new Promise<string>((r) => setTimeout(() => r(""), TRANSCRIPT_GRACE_MS))]);
  if (text.trim()) sheet.transcript = text.trim().slice(0, 20_000);
  return { sheet, pageCount };
}

/** Tiles read at once — enough to finish a sheet inside one request, few
 *  enough to stay under a key's per-minute limits. */
const TILE_CONCURRENCY = 6;

/** Union of tile readings. The tiles overlap, so the same item is often
 *  read twice: one entry per tag, keeping the fullest callout. */
export function mergeReadings(readings: CensusSheet[]): CensusSheet {
  const eq = new Map<string, CensusSheet["equipment"][number]>();
  const fullness = (e: CensusSheet["equipment"][number]) => (e.code ? 1 : 0) + (e.name ? 1 : 0) + (e.details ? 1 : 0);
  for (const r of readings) for (const e of r.equipment) {
    const cur = eq.get(e.tag);
    if (!cur || fullness(e) > fullness(cur)) eq.set(e.tag, e);
  }
  // One item labelled twice — callout "P-04 (3524.04)" and symbol "P-4
  // 3524.04": the same site code, or the same tag but for leading zeros.
  // Kept once, as the fullest (callout) reading. Tags alone are not unique
  // across a site (X-31 in two units); the code is.
  const sameItem = (a: string, b: string) => a.replace(/-0+(?=\d)/, "-") === b.replace(/-0+(?=\d)/, "-");
  for (const e of [...eq.values()]) {
    for (const f of [...eq.values()]) {
      if (e === f || !eq.has(e.tag) || !eq.has(f.tag)) continue;
      const twin = (e.code && f.code && e.code === f.code) || (sameItem(e.tag, f.tag) && (!e.code || !f.code || e.code === f.code));
      if (!twin) continue;
      const drop = fullness(e) >= fullness(f) ? f : e;
      const keep = drop === f ? e : f;
      eq.delete(drop.tag);
      eq.set(keep.tag, { ...keep, code: keep.code ?? drop.code, name: keep.name ?? drop.name, details: keep.details ?? drop.details });
    }
  }
  const off = new Map<string, CensusSheet["offSheet"][number]>();
  for (const r of readings) for (const o of r.offSheet) if (!eq.has(o.tag) && !off.has(o.tag)) off.set(o.tag, o);
  const inst = new Set<string>();
  for (const r of readings) for (const t of r.instruments) if (!eq.has(t)) inst.add(t);
  const title = { drawingNumber: null as string | null, sheet: null as string | null, rev: null as string | null };
  for (const r of readings) {
    title.drawingNumber ??= r.title.drawingNumber; title.sheet ??= r.title.sheet; title.rev ??= r.title.rev;
  }
  return { equipment: [...eq.values()], instruments: [...inst], offSheet: [...off.values()], title };
}

/** "1 of 16" and the revision beside it, from the page's real text. */
export async function titleFromTextLayer(pdf: PdfProxy, page: number): Promise<{ sheet: string | null; rev: string | null } | null> {
  const content = await (await pdf.getPage(page)).getTextContent();
  const words = (content.items as Array<{ str?: string }>).map((i) => (i.str ?? "").trim()).filter(Boolean);
  return parseTitleWords(words);
}

export function parseTitleWords(words: string[]): { sheet: string | null; rev: string | null } | null {
  const line = words.join(" ");
  const m = line.match(/\b(\d{1,3})\s+OF\s+(\d{1,3})\b(?:\s+([A-Z0-9]{1,3})\b)?/i);
  if (!m || Number(m[1]) > Number(m[2])) return null;
  return { sheet: m[1], rev: m[3] ?? null };
}

/** The rows a reading becomes, in the one storage format both callers use. */
export function sheetEntityRows(base: { org_id: string; library_id: string; document_id: string; page: number }, sheet: CensusSheet): Array<Record<string, unknown>> {
  const b = { ...base, x: null, y: null };
  return [
    ...sheet.equipment.map((e) => ({ ...b, kind: "equipment", tag: e.tag, raw: [e.tag, e.code ? `(${e.code})` : "", e.name ?? "", e.details ? `· ${e.details}` : ""].filter(Boolean).join(" ").slice(0, 400) })),
    ...sheet.instruments.map((t) => ({ ...b, kind: "instrument", tag: t, raw: t })),
    ...sheet.offSheet.map((o) => ({ ...b, kind: "xref", tag: o.tag, raw: [o.direction?.toUpperCase(), o.tag, o.drawing, o.sheet ? `SHT ${o.sheet}` : ""].filter(Boolean).join(" ").slice(0, 160) })),
    { ...b, kind: "census", tag: sheet.complete === false ? CENSUS_PARTIAL : CENSUS_READ, raw: `${sheet.equipment.length} equipment, ${sheet.instruments.length} instruments, ${sheet.offSheet.length} off-sheet${sheet.complete === false ? " (part of the sheet not read yet)" : ""}` },
  ];
}

/** Read one page of a knowledge document's drawing and store the result. */
export async function censusPage(input: { orgId: string; userId: string; knowledgeDocId: string; page: number; deadlineMs: number; run: RunCtx;
  /** The caller may add equipment to the registry (admins only). */
  mayCreate?: boolean;
  /** Correct the document after this page. Default: on its last page. A
   *  catch-up read of only the missing pages finishes on whichever is last. */
  finalize?: boolean }): Promise<CensusPageResult> {
  const { data: kdoc } = await supabaseAdmin.from("knowledge_documents").select("id, org_id, library_id, name, file_key, page_count, source_document_id").eq("id", input.knowledgeDocId).eq("org_id", input.orgId).maybeSingle();
  if (!kdoc) throw new Error("That drawing has no read copy.");
  const k = kdoc as { id: string; library_id: string; name: string; file_key: string; page_count: number | null; source_document_id: string | null };
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: k.file_key }));
  const bytes = new Uint8Array(await new Response(obj.Body as ReadableStream).arrayBuffer());
  ensurePdfPolyfills();
  const { getDocumentProxy } = await import("unpdf");
  const pdf = await getDocumentProxy(bytes, pdfRenderOptions());
  const read = await readDrawingSheet(pdf, input.page, k.name, async (a) => (await governedAiCall({
    orgId: input.orgId, userId: input.userId, op: "drawingCensus", instructionScope: "equipment",
    ...a, timeoutMs: Math.max(15_000, input.deadlineMs - Date.now() - 3_000),
  })).text);
  if (!read) return { page: input.page, pageCount: pdf.numPages, done: true, journaled: true, sheet: { equipment: [], instruments: [], offSheet: [], title: { drawingNumber: null, sheet: null, rev: null } } };
  const { sheet, pageCount } = read;
  // The page's searchable text follows the reading, so search and the tags
  // agree. Only when the transcript says more than what is stored.
  if (sheet.transcript && sheet.transcript.length > 200) {
    const { data: cur } = await supabaseAdmin.from("knowledge_chunks").select("content").eq("document_id", k.id).eq("page", input.page);
    const have = ((cur as Array<{ content: string }> | null) ?? []).reduce((n, c) => n + c.content.length, 0);
    if (sheet.transcript.length > have) {
      await supabaseAdmin.from("knowledge_chunks").delete().eq("document_id", k.id).eq("page", input.page);
      const parts = chunkPageText(sheet.transcript.split("\n").map((l) => sanitizeStorageText(l.trim())).filter(Boolean).join("\n"));
      if (parts.length) await supabaseAdmin.from("knowledge_chunks").insert(parts.map((c, i) => ({ org_id: input.orgId, library_id: k.library_id, document_id: k.id, page: input.page, seq: i, content: c }))).then(() => undefined, () => undefined);
    }
  }

  // Replace this page's reading: equipment, instruments and off-sheet tags
  // from the old reader go; the census marker says this page is read right.
  const { data: prior } = await supabaseAdmin.from("knowledge_page_entities").select("*").eq("document_id", k.id).eq("page", input.page).in("kind", ["equipment", "instrument", "xref", "census"]);
  let journaled = await recordReading(supabaseAdmin, input.orgId, input.run, k.id, k.source_document_id, input.page, (prior as Array<Record<string, unknown>> | null) ?? []);
  // Equipment a person added by hand survives a new reading.
  await supabaseAdmin.from("knowledge_page_entities").delete().eq("document_id", k.id).eq("page", input.page).in("kind", ["equipment", "instrument", "xref", "census"]).or("pos_source.is.null,pos_source.neq.person");
  const byHand = new Set(((prior as Array<{ tag: string; pos_source?: string | null; kind: string }> | null) ?? []).filter((r) => r.pos_source === "person" && r.kind === "equipment").map((r) => r.tag));
  const rows = sheetEntityRows({ org_id: input.orgId, library_id: k.library_id, document_id: k.id, page: input.page }, sheet).filter((r) => !(r.kind === "equipment" && byHand.has(String(r.tag))));
  const { error } = await supabaseAdmin.from("knowledge_page_entities").insert(rows);
  if (error) throw new Error(`Could not store the reading: ${error.message}`);

  const done = input.finalize ?? input.page >= pageCount;
  const res: CensusPageResult = { page: input.page, pageCount, done, sheet, journaled };
  if (done && k.source_document_id) {
    const c = await correctDocument(input.orgId, k.id, k.source_document_id, input.userId, input.run, k.name, { mayCreate: input.mayCreate });
    res.correction = c.correction; journaled = journaled && c.journaled; res.journaled = journaled;
  }
  return res;
}

/** After a sheet is read right: take back what the old reading put on the
 *  document and is not on the sheet, apply what is. */
export async function correctDocument(orgId: string, knowledgeDocId: string, documentId: string, userId: string, run: RunCtx, sheetName: string,
  opts: {
    /** The caller may add equipment to the registry (admins only). */
    mayCreate?: boolean;
    /** Tags a person just added by hand: theirs, applied as reviewed. */
    byHand?: string[];
  } = {}): Promise<{ correction: NonNullable<CensusPageResult["correction"]>; journaled: boolean }> {
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const before = await snapshotDoc(supabaseAdmin, orgId, documentId);
  const { data: ents } = await supabaseAdmin.from("knowledge_page_entities").select("tag").eq("document_id", knowledgeDocId).eq("kind", "equipment").limit(2000);
  const onSheet = new Set(((ents as Array<{ tag: string }> | null) ?? []).map((e) => norm(e.tag)));

  // 1. The equipment column: remove tags the BRIDGE wrote that the sheet
  //    does not carry. Tags a person typed (never in the bridge's applied
  //    list) stay.
  const { data: sug } = await supabaseAdmin.from("document_equipment_suggestions").select("applied").eq("org_id", orgId).eq("document_id", documentId).maybeSingle();
  const appliedBefore: string[] = Array.isArray(sug?.applied) ? (sug!.applied as string[]) : [];
  const wrong = appliedBefore.filter((t) => !onSheet.has(norm(t)));
  const kept = appliedBefore.filter((t) => onSheet.has(norm(t)));
  if (wrong.length) {
    const wrongSet = new Set(wrong.map(norm));
    const { data: doc } = await supabaseAdmin.from("documents").select("library_id, metadata").eq("id", documentId).eq("org_id", orgId).maybeSingle();
    const { data: lib } = doc ? await supabaseAdmin.from("libraries").select("equipment_bridge").eq("id", (doc as { library_id: string }).library_id).maybeSingle() : { data: null };
    const key = (lib?.equipment_bridge as { targetColumnKey?: string } | null)?.targetColumnKey;
    const md = ((doc as { metadata?: Record<string, unknown> } | null)?.metadata ?? {}) as Record<string, unknown>;
    if (key && md[key] !== undefined) {
      const cur = md[key];
      const list = Array.isArray(cur) ? cur.map(String) : typeof cur === "string" ? cur.split(",").map((v) => v.trim()).filter(Boolean) : [];
      const next = list.filter((t) => !wrongSet.has(norm(t)));
      if (next.length !== list.length) await supabaseAdmin.from("documents").update({ metadata: { ...md, [key]: next } }).eq("id", documentId).eq("org_id", orgId);
    }
    await supabaseAdmin.from("document_equipment_suggestions").update({ applied: kept }).eq("org_id", orgId).eq("document_id", documentId);
  }

  // 2. Links drawn from the old reading ("drawn on this sheet") that the
  //    sheet does not carry. Only machine-drawn ones; a person's stay.
  const { data: edges } = await supabaseAdmin.from("estate_edges").select("id, b, origin").eq("org_id", orgId).eq("a", `doc:${documentId}`).eq("type", "tagged_to").in("origin", ["vision", "bridge"]).limit(500);
  const assetIds = ((edges as Array<{ b: string }> | null) ?? []).map((e) => e.b.replace(/^asset:/, ""));
  if (assetIds.length) {
    const { data: assets } = await supabaseAdmin.from("assets").select("id, tag").in("id", assetIds);
    const tagOf = new Map(((assets as Array<{ id: string; tag: string }> | null) ?? []).map((a) => [a.id, a.tag]));
    const stale = ((edges as Array<{ id: string; b: string }> | null) ?? []).filter((e) => { const t = tagOf.get(e.b.replace(/^asset:/, "")); return !t || !onSheet.has(norm(t)); }).map((e) => e.id);
    if (stale.length) await supabaseAdmin.from("estate_edges").delete().in("id", stale);
  }

  // 3. Apply what the sheet carries: suggestions recomputed from the new
  //    reading, then the links redrawn. A reading is not a review: what the
  //    reader read is applied the way every automatic path applies it
  //    (linked by its printed ID; added to the registry only when the ID is
  //    printed plainly, and only for an admin). Everything else stays a
  //    suggestion in the equipment review for a person. What a person just
  //    added by hand is theirs, and is applied as reviewed.
  const added: string[] = [];
  let createdAssets = 0;
  const comp = await computeForKnowledgeDoc(supabaseAdmin, knowledgeDocId, { autoApply: false }).catch(() => null);
  if (comp?.suggestions.length) {
    const take = (r: { appliedTags: string[]; createdAssets: number } | null) => {
      if (!r) return;
      for (const t of r.appliedTags) if (!kept.some((k) => norm(k) === norm(t)) && !added.some((k) => norm(k) === norm(t))) added.push(t);
      createdAssets += r.createdAssets;
    };
    const mayCreate = opts.mayCreate === true;
    const hand = new Set((opts.byHand ?? []).map(norm));
    const theirs = comp.suggestions.map((s) => s.tag).filter((t) => hand.has(norm(t)));
    if (theirs.length) take(await applyForDocument(supabaseAdmin, { orgId, documentId, userId, tags: theirs, byPerson: true, mayCreate }).catch(() => null));
    take(await applyForDocument(supabaseAdmin, { orgId, documentId, userId, mayCreate }).catch(() => null));
  }
  await resolveEstate(supabaseAdmin, { orgId, documentIds: [documentId] }).catch(() => undefined);

  // 4. What the callout says about each piece of equipment, written onto
  //    registry items nobody has described: the service name, the site
  //    code, and the design data, with the sheet it came from.
  const assetsUpdated: Array<{ id: string; before: Record<string, unknown>; after: Record<string, unknown> }> = [];
  const { data: callouts } = await supabaseAdmin.from("knowledge_page_entities").select("tag, raw, page").eq("document_id", knowledgeDocId).eq("kind", "equipment").limit(500);
  for (const c of (callouts as Array<{ tag: string; raw: string | null; page: number }> | null) ?? []) {
    const m = String(c.raw ?? "").match(/^\S+(?:\s+\(([^)]+)\))?\s*([^·]*?)\s*(?:·\s*(.*))?$/);
    const code = m?.[1]?.trim() || null, name = m?.[2]?.trim() || null, details = m?.[3]?.trim() || null;
    if (!name && !details && !code) continue;
    // The equipment its printed ID names, nothing else: the name repeats
    // from unit to unit (the Crude Unit's V-7 is not the Transmix V-7).
    if (!code) continue;
    const { data: hits } = await supabaseAdmin.from("assets").select("id, description, code, metadata").eq("org_id", orgId).eq("code", code).limit(2);
    const list = (hits as Array<{ id: string; description: string | null; code: string | null; metadata: Record<string, unknown> | null }> | null) ?? [];
    const asset = list.length === 1 ? list[0] : null;
    if (!asset) continue;
    const patch: Record<string, unknown> = {};
    if (!asset.description && name) patch.description = name;
    if (!asset.code && code) patch.code = code;
    const md = asset.metadata ?? {};
    if (!md.drawingCallout) patch.metadata = { ...md, drawingCallout: { code, name, details, sheet: sheetName, page: c.page, documentId } };
    if (!Object.keys(patch).length) continue;
    const prev: Record<string, unknown> = {};
    for (const k of Object.keys(patch)) prev[k] = (asset as Record<string, unknown>)[k] ?? null;
    const { error } = await supabaseAdmin.from("assets").update(patch).eq("id", asset.id).eq("org_id", orgId);
    if (!error) assetsUpdated.push({ id: asset.id, before: prev, after: patch });
  }

  const after = await snapshotDoc(supabaseAdmin, orgId, documentId);
  const journaled = await recordDocChange(supabaseAdmin, orgId, run, documentId, before, after, { assetsUpdated });
  return { correction: { removed: wrong, kept, added, createdAssets, described: assetsUpdated.length }, journaled };
}

/** A person adds equipment the reader missed. It is stored with the page's
 *  reading (marked as theirs, kept through later reads), put on the drawing
 *  and into the registry, and journaled so it can be undone. */
export async function addEquipmentByHand(input: { orgId: string; userId: string; userName: string | null; knowledgeDocId: string; page: number; tag: string; name?: string | null; run: RunCtx; mayCreate?: boolean }): Promise<{ tag: string; correction: NonNullable<CensusPageResult["correction"]> | null; journaled: boolean }> {
  const tag = normTag(input.tag);
  if (!tag) throw new DrawingReadError(`"${input.tag}" is not shaped like an equipment tag (letters, a dash, a number - like H-2 or P-101A).`);
  const { data: kdoc } = await supabaseAdmin.from("knowledge_documents").select("id, library_id, name, page_count, source_document_id").eq("id", input.knowledgeDocId).eq("org_id", input.orgId).maybeSingle();
  if (!kdoc) throw new DrawingReadError("That drawing has no read copy.");
  const k = kdoc as { id: string; library_id: string; name: string; page_count: number | null; source_document_id: string | null };
  const page = Math.max(1, Math.min(input.page, k.page_count ?? input.page));
  const KINDS = ["equipment", "instrument", "xref", "census"];
  const { data: prior } = await supabaseAdmin.from("knowledge_page_entities").select("*").eq("document_id", k.id).eq("page", page).in("kind", KINDS);
  const priorRows = (prior as Array<Record<string, unknown>> | null) ?? [];
  let journaled = await recordReading(supabaseAdmin, input.orgId, input.run, k.id, k.source_document_id, page, priorRows);
  // It is equipment, whatever the reading called it on this page.
  await supabaseAdmin.from("knowledge_page_entities").delete().eq("document_id", k.id).eq("page", page).eq("tag", tag).in("kind", ["equipment", "instrument", "xref"]);
  const base = { org_id: input.orgId, library_id: k.library_id, document_id: k.id, page, x: null, y: null, nx: null, ny: null };
  const rows: Array<Record<string, unknown>> = [{ ...base, kind: "equipment", tag, raw: [tag, input.name?.trim() || "", `· added by ${input.userName ?? "a person"}`].filter(Boolean).join(" ").slice(0, 400), pos_source: "person" }];
  // The page counts as read, so a text pass never wipes the addition. A
  // page the reader has not read yet stays on the "read with AI" list.
  if (!priorRows.some((r) => r.kind === "census")) rows.push({ ...base, kind: "census", tag: "census-person", raw: "equipment added by hand", pos_source: "person" });
  const { error } = await supabaseAdmin.from("knowledge_page_entities").insert(rows);
  if (error) throw new Error(`Could not store it: ${error.message}`);
  if (!k.source_document_id) return { tag, correction: null, journaled };
  const c = await correctDocument(input.orgId, k.id, k.source_document_id, input.userId, input.run, k.name, { mayCreate: input.mayCreate, byHand: [tag] });
  journaled = journaled && c.journaled;
  return { tag, correction: c.correction, journaled };
}
