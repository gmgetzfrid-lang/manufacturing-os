// lib/packagePdf.ts
//
// WORK PACKAGE PDF: the one printable file per work order that goes to the
// field crew. A cover sheet, a contents page, then every item in the order
// the planner dragged them (blank quality forms, drawings, photos, other
// PDFs). When the signed forms come back scanned they replace the blanks
// and the package is rebuilt the same way, then filed.
//
// Runs in the browser and in node (tests): pdf-lib only, no DOM, no canvas.
// QR codes are drawn straight from qrcode's module matrix as filled
// rectangles, so there is no image encoding anywhere.
//
// Page numbers are worked out before anything is printed on them: every
// part is copied in first (one source file open at a time), then the
// contents is laid out, so the numbers it prints are where each item really
// starts, however many pages the contents itself runs to.

import {
  PDFDocument, PDFName, PDFArray, PDFRef, PDFString, PDFHexString, PDFTextField, StandardFonts, rgb,
  pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject,
  setCharacterSpacing, moveTo, lineTo, appendBezierCurve, closePath, clip as clipPath, endPath,
} from "pdf-lib";
import { qrLevelFor, qrMaker, roundRect, type QrCode, type QrLevel, type QrStyle } from "@/lib/brandQr";
import { drawQrPdf, pdfQrLook, type PdfQrLook } from "@/lib/brandQrPdf";
import type { PDFFont, PDFPage, PDFImage } from "pdf-lib";
import type { Letterhead, LhItem, LhLayer, LhPara } from "@/lib/letterhead";
import { PEOPLE_COUNTED, byCraftLabel, craftHours, crewAndHours, crewParts, crewWords, hoursLabel, hoursWord, liftingWords, peopleWord, phasesFor, stepHeads, stepHours, stepOutTotals, stepPlan, totalsWords, type DecisionOption, type JobStep, type StepOut, type StepOutTotals, type StepPhase } from "@/lib/stepOut";
import type { ProjectType } from "@/lib/projectType";
import { drawLater, fillFields, isSignature, readFormBoxes, type FillValues, type FormBox } from "@/lib/formFields";

/** "stepout": the package's step-out, drawn here (lib/stepOut), always
 *  page 2 when it's the first part. */
export type PartKind = "form" | "drawing" | "photo" | "file" | "stepout";

export interface PackPart {
  id: string;            // stable item id
  title: string;         // "Exchanger closure", "P&ID 5602-D 1000 rev 11", "Photo: channel head"
  kind: PartKind;
  /** The file: a PDF, or a JPEG/PNG image (one page). */
  bytes: Uint8Array;
  mime: "application/pdf" | "image/jpeg" | "image/png";
  /** A copy back from the field has replaced it: a signed form, a marked-up
   *  drawing (shown in the contents). */
  signed?: boolean;
  /** Text for a small QR code printed on each page of a FORM (so a scan of it can be matched back), e.g. "pkgform:400101:it_3". Omit for no QR. */
  qr?: string;
  /** Values the app writes on a blank form (its header: WO, equipment, date). */
  fields?: FieldPlacement[];
  /** What was typed into the blank form's own fields in the app, by field
   *  name (lib/formFields). A copy back from the field has its own. */
  fill?: FillValues;
  /** kind "stepout": what it says (no file). */
  stepOut?: StepOut;
}

export interface PackMeta {
  workspace: string;        // "Kern Energy"
  project: string;          // "Crude Unit Turnaround 2027"
  wos: string[];            // ["400101", "400102"] (the work orders on this piece of equipment)
  equipment: string;        // "X-1 Overhead Cooler"
  description: string;      // what the work is
  printedAt: Date;          // shown as "Printed Nov 25, 2026 2:30 PM"
  timeZone?: string;        // IANA, for printedAt
  logo?: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null;  // workspace logo for a generated cover
  /** The package's own page (scan to see if drawings are current and to return signed forms). Printed as a QR on the cover with "Scan for this package". */
  landingUrl?: string | null;
  /** The short code printed under the cover QR ("301470-K7Q4MD"), typed in
   *  on a computer at <the QR's site>/r. */
  deskCode?: string | null;
  /** "Draft", "Approved", "Issued", "Filed": a small word in the cover's corner. */
  status?: string;
  /** Who printed it, for a sheet's "Prepared by". */
  preparedBy?: string;
  /** The project's letterhead: the generated cover is drawn on it (its
   *  page 1), the job inside its margins, in place of the logo line. */
  letterhead?: Letterhead | null;
  /** Up to two photos printed on the generated cover (one big, or two side
   *  by side), so they don't take pages of their own. */
  coverPhotos?: CoverPhoto[];
  /** The cover QR in the workspace's colors with its logo in the middle
   *  (more error correction, so it still scans). Without it: plain black. */
  qrStyle?: QrStyle | null;
  /** The kind of project (lib/projectType): the step-out names its phases for it. */
  projectType?: ProjectType | null;
}

export interface CoverPhoto { bytes: Uint8Array; mime: "image/jpeg" | "image/png"; caption?: string }

/** Where a value is written on a sheet: PDF points, origin bottom-left, on
 *  page `page` (0, the first, when not given). */
export interface FieldPlacement {
  key: "wo" | "equipment" | "description" | "project" | "date" | "status" | "workspace" | "by";
  x: number; y: number; size: number; maxWidth?: number;
  page?: number;
  /** The label it was read from ("W/O No.:"), to show on the setup screen. */
  label?: string;
}

export interface KitTemplates {
  /** The workspace's own cover sheet: its first page is used; fields filled by AcroForm field name when it has fields (names matched loosely), else written at `fields` positions; filled forms are flattened. */
  cover?: { bytes: Uint8Array; fields?: FieldPlacement[] } | null;
  /** The workspace's own contents page: its first page is the background; rows are written inside `region` (default: x 54..558, y 90..640 on letter) and it repeats onto more copies of that page when rows don't fit. */
  toc?: { bytes: Uint8Array; region?: { x: number; y: number; w: number; h: number; cols?: TocCols } } | null;
}

export interface Assembled {
  pdf: Uint8Array;
  pages: number;
  toc: Array<{ id: string; title: string; page: number; pages: number }>;
  /** What each page is, in order (index 0 is page 1): "cover",
   *  "contents:<n>", or "item:<id>:<n>" ("item:<id>:signed:<n>" for a
   *  signed copy). Marks drawn on a page are kept by this, so they stay on
   *  the same sheet when items are added or moved. */
  anchors: string[];
  /** The boxes on the blank forms someone can fill in, where they are on
   *  the package's pages (page 0 is the cover). */
  fields: PackField[];
}

/** A box on one of the package's forms: page is the package's page. */
export interface PackField extends FormBox { itemId: string }

// ─── Look ────────────────────────────────────────────────────────────────

const LETTER: [number, number] = [612, 792];
const BLACK = rgb(0, 0, 0);
const LIGHT = rgb(0.8, 0.8, 0.8);
const WHITE = rgb(1, 1, 1);
const hexRgb = (h: string) => rgb(parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255);
// The app's own colors (app/globals.css, light), so the paper reads like the app.
const INK = hexRgb("#1f2733");
const MUTED = hexRgb("#4f5b6b");
const HAIR = hexRgb("#e0e3e9");
const STATE_DONE = hexRgb("#16a34a");
const STATE_HELD = hexRgb("#d97706");
const STATE_LOCKED = hexRgb("#2563eb");
const STATE_DRAFT = hexRgb("#64748b");
const STATE_OVERDUE = hexRgb("#dc2626");
// The app's type steps (12 / 14 / 20 / 26 / 42 px), in points: the hero
// (the work order), a title, reading text and table cells, details and labels.
const PT = { hero: 31.5, head: 19.5, title: 15, body: 10.5, small: 9 } as const;
/** A package's state on paper, in the app's words and colors (a dot and a word). */
const STATUS_LOOK: Record<string, { word: string; color: Color }> = {
  draft: { word: "Draft", color: STATE_DRAFT },
  approved: { word: "Approved", color: STATE_LOCKED },
  issued: { word: "Printed for the field", color: STATE_HELD },
  filed: { word: "Filed", color: STATE_DONE },
};
/** The cover QR: as big as there's room for, down to the smallest that
 *  scans from a phone at arm's length. It gives way before the list or the photo. */
const QR_MAX = 76, QR_MIN = 56;
const KIND_WORD: Record<PartKind, string> = { form: "Form", drawing: "Drawing", photo: "Photo", file: "File", stepout: "Step-out" };
const SURFACE2 = hexRgb("#f3f7fd");

type Fonts = { reg: PDFFont; bold: PDFFont };
type Color = ReturnType<typeof rgb>;
type FieldKey = FieldPlacement["key"];
type Matrix = [number, number, number, number, number, number];

// ─── Bytes ───────────────────────────────────────────────────────────────

function toU8(b: unknown): Uint8Array {
  if (b instanceof Uint8Array) return b;
  if (b instanceof ArrayBuffer) return new Uint8Array(b);
  if (ArrayBuffer.isView(b)) return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  return new Uint8Array(0);
}

/** pdf-lib's JPEG reader looks at the whole underlying buffer, so a view
 *  into a bigger buffer (a Node Buffer, a subarray) gets its own copy. */
function own(b: Uint8Array): Uint8Array {
  return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength ? b : new Uint8Array(b);
}

type Sniffed = "pdf" | "png" | "jpg";

/** What the bytes really are; the stated type only breaks a tie. */
function sniff(b: Uint8Array, mime: string): Sniffed {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  const end = Math.min(b.length - 4, 1024);
  for (let i = 0; i < end; i += 1) {
    if (b[i] === 0x25 && b[i + 1] === 0x50 && b[i + 2] === 0x44 && b[i + 3] === 0x46) return "pdf";
  }
  return mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "pdf";
}

type Read = { doc: PDFDocument } | { fail: "locked" | "broken" };

async function loadPdf(bytes: Uint8Array): Promise<PDFDocument> {
  return PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
}

const hasAcroForm = (doc: PDFDocument) => !!doc.catalog.get(PDFName.of("AcroForm"));

/** Bake every form field into its page. pdf-lib 1.17 deletes a flattened
 *  field's widgets but leaves them listed on the page, so they're taken
 *  off the page's annotation list here too. */
function flattenForm(doc: PDFDocument): void {
  const form = doc.getForm();
  const fields = form.getFields();
  if (!fields.length) return;
  const gone = new Set<string>();
  for (const field of fields) {
    gone.add(field.ref.toString());
    for (const widget of field.acroField.getWidgets()) {
      const ref = doc.context.getObjectRef(widget.dict);
      if (ref) gone.add(ref.toString());
    }
  }
  form.flatten();
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (!annots) continue;
    const keep = annots.asArray().filter((a) => !(a instanceof PDFRef && (gone.has(a.toString()) || !doc.context.lookup(a))));
    if (keep.length !== annots.size()) page.node.set(PDFName.of("Annots"), doc.context.obj(keep));
  }
}

/** Open a PDF. Encrypted files load (ignoreEncryption) but their content
 *  stays encrypted, so copied pages would print blank: they count as
 *  locked. `flatten` bakes form fields into the page so what's on screen is
 *  what prints; a form that won't flatten is used as it is. */
async function readPdf(bytes: Uint8Array, flatten: boolean): Promise<Read> {
  let doc: PDFDocument;
  try {
    doc = await loadPdf(bytes);
  } catch {
    return { fail: "broken" };
  }
  if (doc.isEncrypted) return { fail: "locked" };
  try {
    if (doc.getPageCount() < 1) return { fail: "broken" };
  } catch {
    return { fail: "broken" };
  }
  if (flatten && hasAcroForm(doc)) {
    try {
      flattenForm(doc);
    } catch {
      try { doc = await loadPdf(bytes); } catch { return { fail: "broken" }; }
    }
  }
  return { doc };
}

// ─── Words ───────────────────────────────────────────────────────────────

const charsets = new WeakMap<PDFFont, Set<number>>();
const LOOKALIKE: Record<string, string> = {
  "\u2010": "-", "\u2011": "-", "\u2012": "-", "\u2212": "-", "\u2032": "'", "\u2033": "\"",
  "\u2192": "->", "\u2190": "<-", "\u2194": "<->", "\u21d2": "=>", "\u2264": "<=", "\u2265": ">=",
  "\u2260": "!=", "\u2248": "~", "\u03bc": "\u00b5", "\u2126": "Ohm", "\u03a9": "Ohm", "\u2713": "OK", "\u2714": "OK",
};

/** Emoji and their joiners: decoration, dropped rather than printed as "?". */
let PICTO: RegExp | null = null;
try { PICTO = new RegExp("[\\p{Extended_Pictographic}\\u200d\\ufe0e\\ufe0f]", "gu"); } catch { PICTO = null; }

/** Text the standard fonts can print: any run of spaces or line breaks
 *  becomes one space; a letter the font lacks becomes its plain base letter
 *  (é stays, ő becomes o), else "?". Never throws inside pdf-lib. */
function plain(font: PDFFont, raw: unknown, cap = 600): string {
  let known = charsets.get(font);
  if (!known) {
    known = new Set(font.getCharacterSet());
    charsets.set(font, known);
  }
  const set = known;
  let src = String(raw ?? "");
  if (PICTO) src = src.replace(PICTO, "");
  src = src.replace(/\s+/g, " ").trim();
  let out = "";
  for (const ch of src) {
    if (out.length >= cap) break;
    const cp = ch.codePointAt(0) ?? 63;
    if (set.has(cp)) { out += ch; continue; }
    if (LOOKALIKE[ch]) { out += LOOKALIKE[ch]; continue; }
    const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
    out += base && Array.from(base).every((c) => set.has(c.codePointAt(0) ?? -1)) ? base : "?";
  }
  return out;
}

const ELL = "…";

/** The longest start of `s` that fits with "…" on the end. */
function withEllipsis(font: PDFFont, s: string, size: number, maxW: number): string {
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (font.widthOfTextAtSize(s.slice(0, mid).trimEnd() + ELL, size) <= maxW) lo = mid;
    else hi = mid - 1;
  }
  if (lo === 0) return font.widthOfTextAtSize(ELL, size) <= maxW ? ELL : "";
  return s.slice(0, lo).trimEnd() + ELL;
}

/** One line: as is when it fits, else cut with "…". */
function clip(font: PDFFont, s: string, size: number, maxW: number): string {
  if (!s || maxW <= 0) return "";
  return font.widthOfTextAtSize(s, size) <= maxW ? s : withEllipsis(font, s, size, maxW);
}

/** Word-wrap to `maxW`, at most `maxLines`; a word too wide for a line is
 *  broken; what doesn't fit ends the last line with "…". */
function wrap(font: PDFFont, s: string, size: number, maxW: number, maxLines: number): string[] {
  const most = Math.max(1, Math.floor(maxLines));
  const w = (t: string) => font.widthOfTextAtSize(t, size);
  const lines: string[] = [];
  let cur = "";
  for (const word of s.split(" ")) {
    if (!word) continue;
    const next = cur ? `${cur} ${word}` : word;
    if (w(next) <= maxW) { cur = next; continue; }
    if (cur) lines.push(cur);
    let rest = word;
    while (rest.length > 1 && w(rest) > maxW && lines.length <= most) {
      let lo = 1;
      let hi = rest.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (w(rest.slice(0, mid)) <= maxW) lo = mid;
        else hi = mid - 1;
      }
      lines.push(rest.slice(0, lo));
      rest = rest.slice(lo);
    }
    cur = rest;
    if (lines.length >= most) break;
  }
  if (cur) lines.push(cur);
  if (lines.length <= most) return lines;
  const kept = lines.slice(0, most);
  kept[most - 1] = withEllipsis(font, kept[most - 1], size, maxW);
  return kept;
}

function cleanWos(wos: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of Array.isArray(wos) ? wos : []) {
    const wo = String(raw ?? "").trim().replace(/^w\.?\s*o\.?\s*#?\s*(?=\d)/i, "");
    if (wo && !seen.has(wo)) { seen.add(wo); out.push(wo); }
  }
  return out;
}

/** "WO 400101" or "WO 400101, 400102"; empty when there are none. */
function woLabel(wos: unknown): string {
  const list = cleanWos(wos);
  return list.length ? `WO ${list.join(", ")}` : "";
}

/** "WO 400101 · X-1 Overhead Cooler" */
function jobLine(meta: PackMeta): string {
  return [woLabel(meta.wos), String(meta.equipment ?? "").trim()].filter(Boolean).join(" · ");
}

function itemTitle(part: PackPart | null | undefined): string {
  return String(part?.title ?? "").trim() || "Untitled item";
}

/** "Nov 25, 2026" and "2:30 PM" in the package's time zone. */
function printedWords(at: Date, timeZone?: string): { date: string; time: string } {
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at : new Date();
  const opts: Intl.DateTimeFormatOptions = {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true,
  };
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { ...opts, timeZone: timeZone || undefined }).formatToParts(when);
  } catch {
    parts = new Intl.DateTimeFormat("en-US", opts).formatToParts(when);
  }
  const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    date: `${get("month")} ${get("day")}, ${get("year")}`,
    time: `${get("hour")}:${get("minute")} ${get("dayPeriod").toUpperCase()}`,
  };
}

/** "WO 400101, 400102 - X-1 Overhead Cooler.pdf": safe on Windows and
 *  network shares (no \ / : * ? " < > |), one space between words, at most
 *  150 characters. */
export function suggestFileName(meta: Pick<PackMeta, "wos" | "equipment">): string {
  const wos = cleanWos(meta?.wos);
  const equipment = String(meta?.equipment ?? "").trim();
  let base = wos.length ? `WO ${wos.join(", ")}` : "Work package";
  if (equipment) base += ` - ${equipment}`;
  base = Array.from(base)
    .map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 || "\\/:*?\"<>|".includes(ch) ? " " : ch))
    .join("")
    .replace(/\s+/g, " ")
    .trim();
  base = Array.from(base).slice(0, 150 - ".pdf".length).join("").replace(/[\s.,-]+$/, "");
  return `${base || "Work package"}.pdf`;
}

// ─── Drawing helpers ─────────────────────────────────────────────────────

function text(page: PDFPage, s: string, x: number, y: number, size: number, font: PDFFont, color: Color = BLACK): void {
  if (s) page.drawText(s, { x, y, size, font, color });
}

function textRight(page: PDFPage, s: string, right: number, y: number, size: number, font: PDFFont, color: Color = BLACK): void {
  if (s) page.drawText(s, { x: right - font.widthOfTextAtSize(s, size), y, size, font, color });
}

function rule(page: PDFPage, x0: number, x1: number, y: number, thickness: number, color: Color): void {
  page.drawLine({ start: { x: x0, y }, end: { x: x1, y }, thickness, color });
}

/** The app's small label: tracked capitals (WORK PACKAGE, STATUS). Returns
 *  its width; with no page it only measures. */
function caps(page: PDFPage | null, s: string, x: number, y: number, font: PDFFont, color: Color = MUTED, size: number = PT.small): number {
  const t = s.toUpperCase();
  const track = size * 0.08;
  const w = font.widthOfTextAtSize(t, size) + track * Math.max(0, t.length - 1);
  if (page && t) {
    page.pushOperators(pushGraphicsState(), setCharacterSpacing(track));
    page.drawText(t, { x, y, size, font, color });
    page.pushOperators(setCharacterSpacing(0), popGraphicsState());
  }
  return w;
}

/** A state on paper: a small dot and its word. Returns the width. */
function dotWord(page: PDFPage | null, word: string, color: Color, x: number, y: number, font: PDFFont, size: number = PT.body): number {
  const r = size * 0.27;
  if (page) {
    page.drawCircle({ x: x + r, y: y + size * 0.33, size: r, color });
    text(page, word, x + r * 2 + 5, y, size, font, INK);
  }
  return r * 2 + 5 + font.widthOfTextAtSize(word, size);
}

/** A rounded rectangle as a clipping path (PDF space, y up). */
function roundedClip(x: number, y: number, w: number, h: number, r: number) {
  const k = 0.5523 * r;
  return [
    moveTo(x + r, y), lineTo(x + w - r, y), appendBezierCurve(x + w - r + k, y, x + w, y + r - k, x + w, y + r),
    lineTo(x + w, y + h - r), appendBezierCurve(x + w, y + h - r + k, x + w - r + k, y + h, x + w - r, y + h),
    lineTo(x + r, y + h), appendBezierCurve(x + r - k, y + h, x, y + h - r + k, x, y + h - r),
    lineTo(x, y + r), appendBezierCurve(x, y + r - k, x + r - k, y, x + r, y),
    closePath(), clipPath(), endPath(),
  ];
}

/** A copied page can share its /Contents array with a sibling page of the
 *  same source; drawing on one would then print on both. Give it its own. */
function ownContents(page: PDFPage): void {
  const node = page.node;
  const raw = node.get(PDFName.of("Contents"));
  const val = raw ? node.context.lookup(raw) : undefined;
  if (val instanceof PDFArray) node.set(PDFName.of("Contents"), node.context.obj(val.asArray()));
}

function box(r: { x: number; y: number; width: number; height: number }) {
  return {
    x0: Math.min(r.x, r.x + r.width), y0: Math.min(r.y, r.y + r.height),
    x1: Math.max(r.x, r.x + r.width), y1: Math.max(r.y, r.y + r.height),
  };
}

/** The page as it is seen: its visible size (crop box, after /Rotate) and
 *  a transform so drawing at (x, y) from its seen bottom-left lands right
 *  side up on any page size or rotation. `k` grows marks on sheets bigger
 *  than 11x17 so they still read at 9 pt when printed down to 11x17. */
interface Frame { w: number; h: number; k: number; begin(): void; end(): void }

function frameOf(page: PDFPage): Frame {
  const mb = box(page.getMediaBox());
  let cb = mb;
  try { cb = box(page.getCropBox()); } catch { /* media box */ }
  let x0 = Math.max(mb.x0, cb.x0);
  let y0 = Math.max(mb.y0, cb.y0);
  let x1 = Math.min(mb.x1, cb.x1);
  let y1 = Math.min(mb.y1, cb.y1);
  if (x1 - x0 < 1 || y1 - y0 < 1) ({ x0, y0, x1, y1 } = mb);
  const W = x1 - x0;
  const H = y1 - y0;
  let angle = 0;
  try { angle = page.getRotation().angle || 0; } catch { angle = 0; }
  const rot = (((Math.round(angle / 90) * 90) % 360) + 360) % 360;
  const m: Matrix =
    rot === 90 ? [0, 1, -1, 0, x0 + W, y0]
    : rot === 180 ? [-1, 0, 0, -1, x0 + W, y0 + H]
    : rot === 270 ? [0, -1, 1, 0, x0, y0 + H]
    : [1, 0, 0, 1, x0, y0];
  const w = rot % 180 ? H : W;
  const h = rot % 180 ? W : H;
  const k = Math.min(6, Math.max(1, Math.min(Math.max(w, h) / 1224, Math.min(w, h) / 792)));
  return {
    w, h, k,
    begin: () => page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m)),
    end: () => page.pushOperators(popGraphicsState()),
  };
}

// ─── QR codes ────────────────────────────────────────────────────────────

// Every code is drawn by lib/brandQr (one look across the app: the package
// cover, a form's code, the verify stamp on drawings, labels, the screen).
// A QR that can't be made is simply left off: it never stops the package.
type MakeQr = (text: string | null | undefined, level?: QrLevel) => QrCode | null;

/** A clickable area on the page that opens `url` (a PDF read on a
 *  computer: the package's QR opens its page). */
function linkTo(page: PDFPage, url: string, x: number, y: number, w: number, h: number): void {
  try {
    const ctx = page.doc.context;
    const annot = ctx.register(ctx.obj({
      Type: "Annot", Subtype: "Link", Rect: [x, y, x + w, y + h], Border: [0, 0, 0],
      A: { Type: "Action", S: "URI", URI: PDFString.of(url) },
    }));
    const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (annots) annots.push(annot); else page.node.set(PDFName.of("Annots"), ctx.obj([annot]));
  } catch { /* the QR still works on paper */ }
}

// ─── A form's code ───────────────────────────────────────────────────────

/** A blank form's code in its bottom corner: the QR a phone reads, and the
 *  same code as white text under it, so a copy filled in on a computer and
 *  saved (or printed to PDF) still says which form it is. */
function stampFormCode(page: PDFPage, fonts: Fonts, f: Frame, q: QrCode | null, code: string | undefined, look: PdfQrLook | null): void {
  if (!q || !code) return;
  const qs = 42 * f.k;
  const x = f.w - Math.min(36 * f.k, f.w * 0.06) - qs;
  drawQrPdf(page, q, x, 35 * f.k, qs, look, { logo: false });
  try { page.drawText(code, { x, y: 35 * f.k - 4 * f.k, size: 3 * f.k, font: fonts.reg, color: WHITE }); } catch { /* the QR still says */ }
}

/** The computer address under the cover QR: "<site>/r", from the QR's own link. */
function deskAddress(landingUrl: string | null | undefined): string {
  try { return `${new URL(String(landingUrl)).host}/r`; } catch { return ""; }
}

// ─── Footer ──────────────────────────────────────────────────────────────

/** 9 pt gray along the seen bottom edge: job left, item centered, page
 *  number right. Each is cut with "…" so none runs into another. `backed`
 *  puts white behind the words (a scanned page carries the old footer). */
function drawFooter(page: PDFPage, fonts: Fonts, f: Frame, left: string, center: string, right: string, backed: boolean): void {
  const font = fonts.reg;
  const size = 9 * f.k;
  const mx = Math.min(36 * f.k, f.w * 0.06);
  const y = 20 * f.k;
  const avail = f.w - mx * 2;
  const gap = 14 * f.k;
  const R = clip(font, plain(font, right), size, avail * 0.3);
  const rw = font.widthOfTextAtSize(R, size);
  const L = clip(font, plain(font, left), size, Math.max(0, Math.min(avail * 0.4, avail - rw - gap)));
  const lw = font.widthOfTextAtSize(L, size);
  const half = Math.min(f.w / 2 - (mx + lw + gap), f.w / 2 - (mx + rw + gap));
  const C = half > 10 * f.k ? clip(font, plain(font, center), size, half * 2) : "";
  const cw = font.widthOfTextAtSize(C, size);
  const runs: Array<[string, number, number]> = [[L, mx, lw], [C, (f.w - cw) / 2, cw], [R, f.w - mx - rw, rw]];
  for (const [s, x, w] of runs) {
    if (!s) continue;
    if (backed) {
      page.drawRectangle({ x: x - 3 * f.k, y: y - 3.5 * f.k, width: w + 6 * f.k, height: size + 5 * f.k, color: WHITE });
    }
    page.drawText(s, { x, y, size, font, color: MUTED });
  }
}

// ─── Contents ────────────────────────────────────────────────────────────

/** Where the list goes. `cols`: the page has its own column headings (its
 *  "Item … Description … Page" row), so no heading row is drawn and each
 *  column is written under its heading when its place is known. */
export interface TocCols { no?: number; item?: number; kind?: number; pageR?: number }
interface Region { x: number; y: number; w: number; h: number; cols?: TocCols }
/** One line of the contents. `d`: set close (a cover that holds the whole list that way). */
interface Row { idx: number; lines: string[]; note: "" | "signed" | "marked" | "missing"; kind: string; h: number; d?: boolean }

const GEN_REGION: Region = { x: 60, y: 72, w: 492, h: 588 };
const HEAD_H = 22;          // the "#  Item  Kind  Page" row
const ROW_H = 22;           // one line of title
const LINE2 = 13;           // each extra line of a wrapped title
const DENSE_H = 18;         // the same, set close
const DENSE_LINE2 = 12;
const TITLE_PT = 10.5;
/** A row's state, in the kind column: a dot and a word (a signed copy, a file that couldn't be added). */
const NOTE: Record<"signed" | "marked" | "missing", { word: string; color: Color }> = { signed: { word: "Signed", color: STATE_DONE }, marked: { word: "Marked up", color: STATE_DONE }, missing: { word: "Missing", color: STATE_OVERDUE } };

/** Pages the contents will take for n items (one line each), on the
 *  app's page or on a workspace's own with a list area `regionH` tall. The
 *  builder numbers each item's first page with it, as printed. */
export function contentsPages(n: number, regionH?: number | null, ownHead = false): number {
  const room = (regionH && regionH >= HEAD_H + ROW_H ? regionH : GEN_REGION.h) - (ownHead ? 0 : HEAD_H);
  return Math.max(1, Math.ceil(Math.max(1, n) / Math.max(1, Math.floor(room / ROW_H))));
}

function columns(r: Region) {
  const c = r.cols;
  const pageR = c?.pageR ?? r.x + r.w;
  // Under the page's own headings, a column it has no heading for is left out.
  const noX: number | null = c ? (c.no ?? (c.item != null ? null : r.x)) : r.x;
  const itemX = c?.item ?? (noX != null ? noX + 30 : r.x);
  const kindX: number | null = c ? (c.kind ?? null) : pageR - 40 - 62;
  const end = kindX != null && kindX > itemX ? kindX : pageR - 40;
  return { noX, itemX, itemW: Math.max(40, end - 10 - itemX), kindX, pageR };
}

/** The contents region on a workspace's own contents page. */
function tocRegion(f: Frame, g: Region | null | undefined): Region {
  const fallback: Region = { x: 54, y: 90, w: f.w - 108, h: f.h - 242 };
  if (g && [g.x, g.y, g.w, g.h].every((n) => Number.isFinite(n)) && g.w >= 160 && g.h >= HEAD_H + ROW_H) {
    return { x: g.x, y: g.y, w: g.w, h: g.h, ...(g.cols ? { cols: g.cols } : {}) };
  }
  return fallback.w >= 160 && fallback.h >= HEAD_H + ROW_H ? fallback : { x: 18, y: 36, w: Math.max(160, f.w - 36), h: Math.max(HEAD_H + ROW_H, f.h - 72) };
}

function layoutRows(parts: PackPart[], failed: boolean[], fonts: Fonts, r: Region): Row[] {
  if (!parts.length) return [{ idx: -1, lines: ["No items yet"], note: "", kind: "", h: ROW_H }];
  const c = columns(r);
  return parts.map((p, idx) => {
    // A copy back from the field: a form signed, a drawing marked up.
    const note: Row["note"] = failed[idx] ? "missing" : p.signed ? (p.kind === "drawing" ? "marked" : "signed") : "";
    const title = plain(fonts.reg, itemTitle(p)) || "Untitled item";
    const lines = wrap(fonts.reg, title, TITLE_PT, Math.max(20, c.itemW), 2);
    return { idx, lines, note, kind: KIND_WORD[p.kind] ?? "File", h: ROW_H + (lines.length - 1) * LINE2 };
  });
}

/** Rows onto pages by height, so the page count is known before drawing. */
function paginate(rows: Row[], room: number): Row[][] {
  const pages: Row[][] = [];
  let cur: Row[] = [];
  let used = 0;
  for (const row of rows) {
    if (cur.length && used + row.h > room) {
      pages.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(row);
    used += row.h;
  }
  pages.push(cur);
  return pages;
}

/** The list: a quiet heading row, then each item, its kind (or its state:
 *  signed, missing) and the page it starts on. A short list has no line
 *  under every row (space does it); a long one keeps hairlines. */
function drawRows(page: PDFPage, fonts: Fonts, r: Region, rows: Row[], starts: number[]): void {
  const { reg, bold } = fonts;
  const c = columns(r);
  let top = r.y + r.h;
  // The page's own headings stand in for the app's.
  if (!r.cols) {
    const hb = top - 13;
    text(page, "#", r.x, hb, PT.small, bold, MUTED);
    text(page, "Item", c.itemX, hb, PT.small, bold, MUTED);
    if (c.kindX != null) text(page, "Kind", c.kindX, hb, PT.small, bold, MUTED);
    textRight(page, "Page", c.pageR, hb, PT.small, bold, MUTED);
    top -= HEAD_H;
    rule(page, r.x, c.pageR, top + 1, 1, HAIR);
  }
  const ruled = rows.length > 8;
  for (const row of rows) {
    const base = top - (row.d ? 12.5 : 15);
    const step = row.d ? DENSE_LINE2 : LINE2;
    if (row.idx < 0) {
      text(page, row.lines[0], c.itemX, base, TITLE_PT, reg, MUTED);
    } else {
      if (c.noX != null) text(page, String(row.idx + 1), c.noX, base, TITLE_PT, reg, MUTED);
      row.lines.forEach((line, i) => text(page, line, c.itemX, base - i * step, TITLE_PT, reg, INK));
      if (c.kindX != null) {
        if (row.note) dotWord(page, NOTE[row.note].word, NOTE[row.note].color, c.kindX, base, reg, TITLE_PT);
        else text(page, row.kind, c.kindX, base, TITLE_PT, reg, MUTED);
      } else if (row.note) {
        // No kind column on the page's own sheet: the state follows the title.
        const last = row.lines[row.lines.length - 1] ?? "";
        dotWord(page, NOTE[row.note].word, NOTE[row.note].color, c.itemX + reg.widthOfTextAtSize(`${last}  `, TITLE_PT), base - (row.lines.length - 1) * step, reg, TITLE_PT);
      }
      textRight(page, String(starts[row.idx] ?? ""), c.pageR, base, TITLE_PT, bold, INK);
    }
    top -= row.h;
    if (ruled || r.cols) rule(page, r.x, c.pageR, top, 0.5, r.cols ? LIGHT : HAIR);
  }
}

/** The head of a contents page after the cover: the app's label, the job. */
function drawContentsHead(page: PDFPage, fonts: Fonts, meta: PackMeta, index: number): void {
  const x = GEN_REGION.x;
  caps(page, index === 0 ? "Contents" : "Contents, continued", x, 724, fonts.bold);
  const wo = clip(fonts.bold, plain(fonts.bold, woLabel(meta.wos) || "Work package"), PT.head, GEN_REGION.w);
  text(page, wo, x, 700, PT.head, fonts.bold, INK);
  const eq = clip(fonts.reg, plain(fonts.reg, meta.equipment), PT.body, GEN_REGION.w);
  text(page, eq, x, 682, PT.body, fonts.reg, MUTED);
}

// ─── Cover ───────────────────────────────────────────────────────────────

async function embedLogo(out: PDFDocument, logo: PackMeta["logo"]): Promise<PDFImage | null> {
  const bytes = toU8(logo?.bytes);
  if (!logo || !bytes.length) return null;
  try {
    const b = own(bytes);
    const kind = sniff(b, logo.mime);
    if (kind === "png") return await out.embedPng(b);
    if (kind === "jpg") return await out.embedJpg(b);
  } catch { /* the workspace name instead */ }
  return null;
}

function count(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Where the cover's content goes: points from the page's bottom-left. */
interface CoverFrame { left: number; right: number; top: number; bottom: number }
/** A photo for the cover, embedded, with the way its EXIF says is up. */
interface CoverImg { img: PDFImage; o: number; caption: string }

/** The package's facts under the job, a small label over each value: its
 *  state (a dot and a word), the project and when it was printed. Side by
 *  side on a wide cover; status and printed, then the project under them,
 *  on a narrow one. `y` is the labels' baseline; returns the last value's. */
function drawFacts(P: PDFPage | null, fonts: Fonts, meta: PackMeta, when: { date: string; time: string }, x: number, w: number, y: number): number {
  const { reg, bold } = fonts;
  const st = String(meta.status ?? "").trim();
  const look = st ? (STATUS_LOOK[st.toLowerCase()] ?? { word: plain(reg, st, 60), color: MUTED }) : null;
  const project = plain(reg, meta.project);
  const printed = `${when.date} ${when.time}`.trim();
  const GAP = 32;
  const vy = y - 15;
  let bottom = y;
  let at = x;
  if (look) {
    const sw = Math.max(caps(null, "Status", 0, 0, bold), dotWord(null, look.word, look.color, 0, 0, reg));
    caps(P, "Status", at, y, bold);
    dotWord(P, look.word, look.color, at, vy, reg);
    bottom = vy;
    at += sw + GAP;
  }
  const pw = printed ? Math.max(caps(null, "Printed", 0, 0, bold), reg.widthOfTextAtSize(printed, PT.body)) : 0;
  const px = x + w - pw;
  if (printed) {
    caps(P, "Printed", px, y, bold);
    if (P) text(P, printed, px, vy, PT.body, reg, INK);
    bottom = vy;
  }
  if (project) {
    // The project in the middle when there's room for it, else on its own line.
    let pxLeft = at, pyLabel = y, room = (printed ? px - GAP : x + w) - at;
    if (room < 150) { pxLeft = x; pyLabel = bottom - 26; room = w; }
    caps(P, "Project", pxLeft, pyLabel, bold);
    let ly = pyLabel - 15;
    for (const line of wrap(reg, project, PT.body, room, 2)) {
      if (P) text(P, line, pxLeft, ly, PT.body, reg, INK);
      bottom = Math.min(bottom, ly);
      ly -= 14;
    }
  }
  return bottom;
}

/** The cover, with the contents on it: the logo (or the letterhead's own),
 *  then the job as the app heads a page (a small WORK PACKAGE label, the
 *  work order large, the equipment, the description), its facts, the
 *  photos (under the job, giving way down to a floor; or `side`, beside
 *  it), the contents with each item's page (`more`: the list goes on after
 *  the cover; `at`: the list is on its own page, the kit's), and the
 *  package's QR small in the bottom corner, `qr` points across. Returns the
 *  height to spare with the photos at their smallest: below 0 it doesn't
 *  fit (with no `page` it only measures). */
function drawCoverWithContents(
  page: PDFPage | null, fonts: Fonts, meta: PackMeta, logo: PDFImage | null,
  landing: QrCode | null, when: { date: string; time: string }, frame: CoverFrame,
  photos: CoverImg[], onLetterhead: boolean, look: PdfQrLook | null,
  contents: { rows: Row[]; starts: number[]; items: number; total: number; more?: boolean; moreAt?: number; side?: boolean; qr?: number; at?: string },
): number {
  const { reg, bold } = fonts;
  const M = frame.left, R = frame.right, CW = R - M, top = frame.top, B = frame.bottom;
  const P = page;
  const shown = photos.slice(0, 2);
  const side = !!contents.side && shown.length > 0;
  const colW = side ? Math.round(CW * (shown.length === 2 ? 0.5 : 0.42)) : 0;
  const TW = side ? CW - colW - 24 : CW;

  // The logo, or the workspace's name; on the letterhead, its own.
  let y = top;
  if (!onLetterhead) {
    if (P) {
      if (logo && logo.width > 0 && logo.height > 0) {
        const s = Math.min(160 / logo.width, 40 / logo.height);
        P.drawImage(logo, { x: M, y: top - logo.height * s, width: logo.width * s, height: logo.height * s });
      } else {
        text(P, clip(bold, plain(bold, meta.workspace), PT.title, CW), M, top - 15, PT.title, bold, INK);
      }
    }
    y = top - 40 - 40;
  }
  // The job, headed the way the app heads a page.
  const kickY = y - PT.small;
  caps(P, "Work package", M, kickY, bold);
  const photoTop = kickY + 7;
  y = kickY - 6;
  // The work order, as large as fits on one line (down to the head size,
  // then two lines): a hero that wraps mid-number reads as broken.
  const wo = plain(bold, woLabel(meta.wos));
  const woW = wo ? bold.widthOfTextAtSize(wo, PT.hero) : 0;
  const heroPt = woW > TW ? Math.max(PT.head, Math.floor((PT.hero * TW) / woW * 2) / 2) : PT.hero;
  for (const line of wo ? wrap(bold, wo, heroPt, TW, 2) : []) {
    y -= Math.round(heroPt * 1.06);
    if (P) text(P, line, M, y, heroPt, bold, INK);
  }
  const equipment = plain(reg, meta.equipment);
  wrap(reg, equipment, PT.title, TW, 2).filter(() => !!equipment).forEach((line, i) => {
    y -= i ? 19 : 24;
    if (P) text(P, line, M, y, PT.title, reg, INK);
  });
  const description = plain(reg, meta.description, 4000);
  if (description) {
    y -= 4;
    for (const line of wrap(reg, description, PT.body, Math.min(TW, 440), 3)) {
      y -= 15;
      if (P) text(P, line, M, y, PT.body, reg, MUTED);
    }
  }
  y = drawFacts(P, fonts, meta, when, M, TW, y - 26);

  // Beside the job: the photos' box runs from the label down to the facts,
  // at least 130 tall; the list starts under both.
  let sideBox: { top: number; h: number } | null = null;
  if (side) {
    const bottom = Math.min(y - 6, photoTop - 130);
    sideBox = { top: photoTop, h: photoTop - bottom };
    y = Math.min(y, bottom);
  }

  // The bottom band: the QR in the corner, kept free with or without one,
  // so a filed copy pages like the field copy.
  const qrSize = Math.max(QR_MIN, Math.min(QR_MAX, contents.qr ?? QR_MAX));
  const bandTop = B + qrSize + 16;
  // The list's height: its heading row and rows (the heading alone when measuring room for rows), or one line saying where it is.
  const listH = contents.at ? 18 : HEAD_H + contents.rows.reduce((a, r) => a + r.h, 0);
  const moreH = contents.more ? 20 : 0;
  const blockH = 32 + 19 + listH + moreH;   // the gap above, the label line, the list
  // Under the job, the photos keep their room: the QR shrinks, the list
  // sets closer, then the photos move beside the job, before anything runs on.
  const floor = side ? 0 : shown.length === 1 ? 170 : shown.length === 2 ? 130 : 0;
  const gap = !side && shown.length ? 24 : 0;
  const room = y - bandTop - blockH - gap;
  if (!P) return room - floor;

  if (sideBox) {
    // Right-aligned in their column, as wide as their shape allows.
    const capH = shown.some((f) => f.caption) ? 15 : 0;
    const ar = shown.map((f) => (f.o >= 5 ? f.img.height / f.img.width : f.img.width / f.img.height)).reduce((a, b) => a + b, 0);
    const gaps = 16 * (shown.length - 1);
    const rowH = Math.max(20, Math.min(sideBox.h - capH, (colW - gaps) / ar));
    const w = ar * rowH + gaps;
    drawCoverPhotos(P, fonts, shown, R - w, sideBox.top, w, sideBox.h);
  } else if (shown.length) {
    const h = Math.min(Math.max(room, floor), shown.length === 1 ? 300 : 230);
    const used = drawCoverPhotos(P, fonts, shown, M, y - gap, CW, h, "left");
    y -= gap + used;
  }

  // The contents, under the job and its photos.
  y -= 32;
  caps(P, "Contents", M, y - PT.small, bold);
  textRight(P, `${count(contents.items, "item", "items")} · ${count(contents.total, "page", "pages")}`, R, y - PT.small, PT.small, reg, MUTED);
  const listTop = y - 19;
  if (contents.rows.length) {
    drawRows(P, fonts, { x: M, y: listTop - listH, w: CW, h: listH }, contents.rows, contents.starts);
    if (contents.more) textRight(P, `Continued on page ${contents.moreAt ?? 2}`, R, listTop - listH - 14, PT.small, bold, MUTED);
  } else if (contents.at) {
    text(P, contents.at, M, listTop - 13, PT.body, reg, INK);
  }

  // The package's QR, small, in the corner: what it's for beside it.
  if (landing) {
    drawQrPdf(P, landing, R - qrSize, B, qrSize, look);
    const tx = R - qrSize - 12;
    textRight(P, "Scan for this package", tx, B + qrSize - 11, PT.body, bold, INK);
    let ty = B + qrSize - 25;
    // With a computer code: where to type it, under the why.
    const at = meta.deskCode ? deskAddress(meta.landingUrl) : "";
    const lines: Array<[string, PDFFont, Color]> = at
      ? [["Check the drawings and send forms back.", reg, MUTED], [`On a computer: ${at}`, reg, MUTED], [`Code ${meta.deskCode}`, bold, INK]]
      : [["Check the drawings are current", reg, MUTED], ["and send the signed forms back.", reg, MUTED]];
    for (const [line, font, color] of lines) {
      textRight(P, line, tx, ty, PT.small, font, color);
      ty -= 12;
    }
    const url = String(meta.landingUrl ?? "").trim();
    if (url) linkTo(P, url, R - qrSize, B, qrSize, qrSize);
  }
  return room - floor;
}

/** Where the generated cover goes: on the letterhead when there is one,
 *  else the plain page (which also stands in if the letterhead can't be drawn). */
function coverLayout(meta: PackMeta) {
  const lh = meta.letterhead && meta.letterhead.page?.w > 0 && meta.letterhead.page?.h > 0 ? meta.letterhead : null;
  const coverSize: [number, number] = lh ? [lh.page.w * 72, lh.page.h * 72] : LETTER;
  const plainFrame: CoverFrame = { left: 60, right: coverSize[0] - 60, top: coverSize[1] - 60, bottom: 60 };
  const coverFrame: CoverFrame = lh
    ? { left: lh.margins.left * 72, right: coverSize[0] - lh.margins.right * 72, top: coverSize[1] - lh.margins.top * 72, bottom: Math.max(36, lh.margins.bottom * 72) }
    : plainFrame;
  return { lh, coverSize, coverFrame, plainFrame };
}

/** How the contents go on the generated cover: all of it when it fits
 *  (the photos under the job, as large as there's room for), then all of
 *  it set closer, then with the photos beside the job; else as many rows
 *  as fit (photos beside the job) and the rest on pages after the cover. Measured on the letterhead and on the plain cover that takes its
 *  place if the letterhead can't be drawn. Only the photos' count is read.
 *  Null when not one row fits. */
function splitContents(fonts: Fonts, meta: PackMeta, rows: Row[], photos: CoverImg[] | number, L: ReturnType<typeof coverLayout>): { cover: Row[]; rest: Row[][]; side: boolean; qr: number } | null {
  const imgs = typeof photos === "number" ? (Array.from({ length: Math.min(2, photos) }) as CoverImg[]) : photos;
  const when = { date: "Sep 30, 2026", time: "12:59 PM" };   // as wide as a printed time gets
  const spare = (rs: Row[], more: boolean, side: boolean) => {
    const on = (frame: CoverFrame, onLh: boolean) => drawCoverWithContents(null, fonts, meta, null, null, when, frame, imgs, onLh, null, { rows: rs, starts: [], items: 0, total: 0, more, side, qr: QR_MAX });
    return Math.min(on(L.coverFrame, !!L.lh), L.lh ? on(L.plainFrame, false) : Infinity);
  };
  const close = rows.map((r) => ({ ...r, d: true, h: DENSE_H + (r.lines.length - 1) * DENSE_LINE2 }));
  // Photos under the job, then the list closer, then photos beside the job.
  const tries: Array<[Row[], boolean]> = [[rows, false], [close, false], ...(imgs.length ? [[rows, true], [close, true]] as Array<[Row[], boolean]> : [])];
  // At each step the QR may shrink first, down to the smallest that scans.
  for (const [rs, side] of tries) {
    const s = spare(rs, false, side);
    if (s >= -(QR_MAX - QR_MIN)) return { cover: rs, rest: [], side, qr: Math.min(QR_MAX, Math.floor(QR_MAX + Math.min(0, s))) };
  }
  const side = imgs.length > 0;
  let room = spare([], true, side);
  let k = 0;
  while (k < rows.length && rows[k].h <= room) { room -= rows[k].h; k += 1; }
  return k ? { cover: rows.slice(0, k), rest: paginate(rows.slice(k), GEN_REGION.h - HEAD_H), side, qr: QR_MAX } : null;
}

/** The pages the contents take after the cover, decided as assemblePackage
 *  decides it (0: all on the cover; null: they don't start on it, a kit's
 *  own cover or contents page): the builder numbers the pages with this. */
export async function contentsAfterCover(
  meta: PackMeta, parts: Array<Pick<PackPart, "title" | "kind" | "signed">>, photos: number, templates?: { cover?: boolean; toc?: boolean },
): Promise<number | null> {
  if (templates?.cover || templates?.toc) return null;
  const doc = await PDFDocument.create();
  const fonts: Fonts = { reg: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const L = coverLayout(meta);
  const rows = layoutRows(parts.map((p, i) => ({ id: String(i), bytes: new Uint8Array(0), mime: "application/pdf", ...p })), [], fonts, { x: L.coverFrame.left, y: 0, w: L.coverFrame.right - L.coverFrame.left, h: 0 });
  const split = splitContents(fonts, meta, rows, photos, L);
  return split ? split.rest.length : null;
}

/** A name worth printing under a photo: one a person gave it, not the
 *  camera's ("IMG_4021", "PXL_2026…"). */
function photoCaption(raw: unknown): string {
  const s = String(raw ?? "").trim();
  return !s || /^(img|dsc|dscn|pxl|photo|image|screenshot|whatsapp image)[\s_-]*[\d_ -]+$/i.test(s) || /^\d[\d_ -]+$/.test(s) ? "" : s;
}

/** Up to two photos under the job, from `yTop` down, `w` wide, at most `h`
 *  tall. One: as big as fits, centered. Two: one row, both the same height
 *  (wide or tall, nothing cropped), side by side and centered together, so
 *  their tops and bottoms line up. A hairline round each, its name under
 *  it. Returns the height used. */
function drawCoverPhotos(page: PDFPage, fonts: Fonts, photos: CoverImg[], x: number, yTop: number, w: number, h: number, align: "center" | "left" = "center"): number {
  const gap = 16;
  const capH = photos.some((p) => p.caption) ? 15 : 0;
  // Each photo's shape as it's seen (turned per its EXIF).
  const ar = photos.map((p) => (p.o >= 5 ? p.img.height / p.img.width : p.img.width / p.img.height));
  const room = w - gap * (photos.length - 1);
  const rowH = Math.max(20, Math.min(h - capH, room / ar.reduce((a, b) => a + b, 0)));
  const widths = ar.map((a) => a * rowH);
  let px = align === "left" ? x : x + (w - widths.reduce((a, b) => a + b, 0) - gap * (photos.length - 1)) / 2;
  const py = yTop - rowH;
  photos.forEach((f, i) => {
    const dw = widths[i];
    const name = page.node.newXObject("Image", f.img.ref);
    page.pushOperators(pushGraphicsState(), ...roundedClip(px, py, dw, rowH, 8), concatTransformationMatrix(...orientMatrix(f.o, px, py, dw, rowH)), drawObject(name), popGraphicsState());
    page.drawSvgPath(roundRect(0, 0, dw, rowH, 8), { x: px, y: py + rowH, borderColor: HAIR, borderWidth: 0.75 });
    if (f.caption) {
      const c = clip(fonts.reg, plain(fonts.reg, f.caption, 200), 9, dw);
      text(page, c, px + (dw - fonts.reg.widthOfTextAtSize(c, 9)) / 2, py - 12, 9, fonts.reg, MUTED);
    }
    px += dw + gap;
  });
  return rowH + capH;
}

/** The cover's photos, embedded; one that can't be read is left off. */
async function embedCoverPhotos(out: PDFDocument, photos: CoverPhoto[] | undefined): Promise<CoverImg[]> {
  const got: CoverImg[] = [];
  for (const p of (photos ?? []).slice(0, 2)) {
    try {
      const b = own(toU8(p.bytes));
      const kind = sniff(b, p.mime);
      if (kind === "pdf") continue;
      const img = kind === "png" ? await out.embedPng(b) : await out.embedJpg(b);
      if (img.width > 0 && img.height > 0) got.push({ img, o: kind === "jpg" ? jpegOrientation(b) : 1, caption: photoCaption(p.caption) });
    } catch { /* left off */ }
  }
  return got;
}

// ─── Letterhead (drawn, not pictured) ────────────────────────────────────
// The project's letterhead as it prints on reports: pictures and coloured
// boxes where Word placed them, the header's and footer's text in the
// standard fonts nearest the ones it names. Inches from the page's top-left.

type LhFonts = { pick: (name: string | undefined, b?: boolean, i?: boolean) => Promise<PDFFont> };

function lhFontsFor(out: PDFDocument): LhFonts {
  const cache = new Map<string, Promise<PDFFont>>();
  const FAMILY: Record<string, [StandardFonts, StandardFonts, StandardFonts, StandardFonts]> = {
    sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold, StandardFonts.HelveticaOblique, StandardFonts.HelveticaBoldOblique],
    serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold, StandardFonts.TimesRomanItalic, StandardFonts.TimesRomanBoldItalic],
    mono: [StandardFonts.Courier, StandardFonts.CourierBold, StandardFonts.CourierOblique, StandardFonts.CourierBoldOblique],
  };
  return {
    pick: (name, b, i) => {
      const fam = /times|georgia|garamond|cambria|book|serif|palatino/i.test(name ?? "") && !/sans/i.test(name ?? "") ? "serif" : /courier|consol|mono/i.test(name ?? "") ? "mono" : "sans";
      const which = FAMILY[fam][(b ? 1 : 0) + (i ? 2 : 0)];
      let f = cache.get(which);
      if (!f) { f = out.embedFont(which); cache.set(which, f); }
      return f;
    },
  };
}

function b64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const u = new Uint8Array(bin.length);
  for (let k = 0; k < bin.length; k += 1) u[k] = bin.charCodeAt(k);
  return u;
}

const hexColor = (hex?: string): Color => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? "");
  if (!m) return BLACK;
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

/** Text a standard font can print, spaces kept (runs sit side by side). */
function enc(font: PDFFont, s: string): string {
  let known = charsets.get(font);
  if (!known) { known = new Set(font.getCharacterSet()); charsets.set(font, known); }
  const set = known;
  let out = "";
  for (const ch of PICTO ? s.replace(PICTO, "") : s) {
    const cp = ch.codePointAt(0) ?? 63;
    if (set.has(cp)) out += ch;
    else if (LOOKALIKE[ch]) out += LOOKALIKE[ch];
    else if (/\s/.test(ch)) out += " ";
    else {
      const base = ch.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
      out += base && Array.from(base).every((c) => set.has(c.codePointAt(0) ?? -1)) ? base : "";
    }
  }
  return out;
}

/** Draw one page of the letterhead on `page` (`pageIn`: its size, inches). */
async function drawLetterheadLayer(out: PDFDocument, page: PDFPage, layer: LhLayer, pageIn: { w: number; h: number }): Promise<void> {
  const H = pageIn.h * 72;
  const fonts = lhFontsFor(out);
  const pics = new Map<string, Promise<PDFImage | null>>();
  const picture = (src: string) => {
    let p = pics.get(src);
    if (!p) {
      p = (async () => {
        const m = /^data:image\/(png|jpe?g);base64,(.+)$/i.exec(src);
        if (!m) return null;
        try { const b = b64Bytes(m[2]); return /png/i.test(m[1]) ? await out.embedPng(b) : await out.embedJpg(b); } catch { return null; }
      })();
      pics.set(src, p);
    }
    return p;
  };
  const placeImage = async (src: string, x: number, yTop: number, w: number, h: number) => {
    const img = await picture(src);
    if (img) page.drawImage(img, { x: x * 72, y: H - (yTop + h) * 72, width: w * 72, height: h * 72 });
  };

  // A paragraph's runs, word-wrapped to `w`, aligned; returns its height (in).
  const para = async (p: LhPara, x: number, yTop: number, w: number): Promise<number> => {
    type Piece = { t?: string; font?: PDFFont; pt: number; color: Color; u?: boolean; img?: { src: string; w: number; h: number }; gap?: number; br?: boolean };
    const pieces: Piece[] = [];
    for (const r of p.runs ?? []) {
      if (r.br) { pieces.push({ br: true, pt: r.pt ?? 11, color: BLACK }); continue; }
      if (r.tab) { pieces.push({ gap: 36, pt: r.pt ?? 11, color: BLACK }); continue; }
      if (r.img) { pieces.push({ img: r.img, pt: r.img.h * 72, color: BLACK }); continue; }
      if (!r.t) continue;
      const font = await fonts.pick(r.font, r.b, r.i);
      // Words (with the space after each) so a long run wraps.
      for (const part of enc(font, r.t).match(/\S+\s*|\s+/g) ?? []) pieces.push({ t: part, font, pt: r.pt ?? 11, color: hexColor(r.color), u: r.u });
    }
    const widthOf = (q: Piece) => q.gap ?? (q.img ? q.img.w * 72 : q.t && q.font ? q.font.widthOfTextAtSize(q.t, q.pt) : 0);
    const lines: Piece[][] = [[]];
    let lineW = 0;
    const maxW = w * 72;
    for (const q of pieces) {
      if (q.br) { lines.push([]); lineW = 0; continue; }
      const qw = widthOf(q);
      if (lineW + qw > maxW + 0.5 && lines[lines.length - 1].length && !(q.t && !q.t.trim())) { lines.push([]); lineW = 0; }
      lines[lines.length - 1].push(q);
      lineW += qw;
    }
    let y = yTop * 72 + (p.before ?? 0);
    const lead = (p.line ?? 1) * 1.17;
    for (const line of lines) {
      const big = Math.max(p.runs?.length ? 0 : 11, ...line.map((q) => q.pt), line.length ? 0 : 11);
      const lh = big * lead;
      // Trailing spaces don't count toward where an aligned line sits.
      const last = [...line].reverse().findIndex((q) => !(q.t && !q.t.trim()));
      const shown = last < 0 ? [] : line.slice(0, line.length - last);
      if (shown.length && shown[shown.length - 1].t) shown[shown.length - 1] = { ...shown[shown.length - 1], t: shown[shown.length - 1].t!.trimEnd() };
      const lw = shown.reduce((a, q) => a + widthOf(q), 0);
      let cx = x * 72 + (p.align === "right" ? maxW - lw : p.align === "center" ? (maxW - lw) / 2 : 0);
      const base = H - (y + (lh - big) / 2 + big * 0.82);
      // Words in the same type sit in one piece of text (it copies as one line).
      const merged: Piece[] = [];
      for (const q of shown) {
        const m = merged[merged.length - 1];
        if (m && m.t != null && q.t != null && m.font === q.font && m.pt === q.pt && m.u === q.u && JSON.stringify(m.color) === JSON.stringify(q.color)) m.t += q.t;
        else merged.push({ ...q });
      }
      for (const q of merged) {
        const qw = widthOf(q);
        if (q.img) await placeImage(q.img.src, cx / 72, (H - base - q.img.h * 72) / 72, q.img.w, q.img.h);
        else if (q.t && q.font && q.t.trim()) {
          page.drawText(q.t, { x: cx, y: base, size: q.pt, font: q.font, color: q.color });
          if (q.u) page.drawLine({ start: { x: cx, y: base - 1.5 }, end: { x: cx + qw, y: base - 1.5 }, thickness: 0.6, color: q.color });
        }
        cx += qw;
      }
      y += lh;
    }
    return (y + (p.after ?? 0)) / 72 - yTop;
  };
  const block = async (items: LhItem[], x: number, yTop: number, w: number): Promise<number> => {
    let y = yTop;
    for (const it of items ?? []) {
      if ("p" in it) { y += await para(it.p, x, y, w); continue; }
      for (const row of it.table.rows ?? []) {
        const cells = row.cells ?? [];
        const given = cells.reduce((a, c) => a + (c.w ?? 0), 0);
        const free = cells.filter((c) => !c.w).length;
        const each = free ? Math.max(0, (w - given) / free) : 0;
        let cx = x, rowH = 0;
        for (const c of cells) {
          const cw = c.w ?? each;
          rowH = Math.max(rowH, await block(c.items, cx, y, cw));
          cx += cw;
        }
        y += rowH;
      }
    }
    return y - yTop;
  };

  if (layer.image) await placeImage(layer.image, 0, 0, pageIn.w, pageIn.h);
  for (const f of layer.floats ?? []) {
    if (f.src) { await placeImage(f.src, f.x, f.y, f.w, f.h); continue; }
    if (f.fill) page.drawRectangle({ x: f.x * 72, y: H - (f.y + f.h) * 72, width: f.w * 72, height: f.h * 72, color: hexColor(f.fill) });
    if (f.items) await block(f.items, f.x, f.y, f.w);
  }
  for (const band of [layer.header, layer.footer]) {
    if (!band) continue;
    for (const f of band.floats ?? []) if (f.src) await placeImage(f.src, f.x, f.y, f.w, f.h);
    const top = band === layer.header ? band.top ?? 0.5 : pageIn.h - (band.bottom ?? 0.5) - bandHeightOf(band.items);
    await block(band.items, band.x, top, band.w);
  }
}

/** A band's height (in), the way the letterhead reader estimates it. */
function bandHeightOf(items: LhItem[]): number {
  const ph = (p: LhPara) => {
    const pt = Math.max(0, ...(p.runs ?? []).map((r) => (r.img ? r.img.h * 72 : r.pt ?? 11)));
    return (pt * 1.17 * (p.line ?? 1) * (1 + (p.runs ?? []).filter((r) => r.br).length) + (p.before ?? 0) + (p.after ?? 0)) / 72;
  };
  const ih = (it: LhItem): number => ("p" in it ? ph(it.p) : it.table.rows.reduce((a, r) => a + Math.max(0, ...r.cells.map((c) => c.items.reduce((s2, x) => s2 + ih(x), 0))), 0));
  return (items ?? []).reduce((a, it) => a + ih(it), 0);
}

/** What each fill writes, from the package. */
function fillValues(font: PDFFont, meta: PackMeta, when: { date: string }): Record<FieldKey, string> {
  return {
    wo: plain(font, cleanWos(meta.wos).join(", ")),
    equipment: plain(font, meta.equipment),
    description: plain(font, meta.description, 4000),
    project: plain(font, meta.project),
    date: when.date,
    status: plain(font, meta.status),
    workspace: plain(font, meta.workspace),
    by: plain(font, meta.preparedBy),
  };
}

/** Write the fills on a sheet's page; `to` maps the sheet's own points to
 *  the page (a form drawn a little smaller). Skips what has no value. */
function writeFills(page: PDFPage, font: PDFFont, fields: FieldPlacement[], pageIndex: number, values: Record<FieldKey, string>, to: { x: number; y: number; s: number }, room: number): number {
  let n = 0;
  for (const p of fields) {
    if (!p || (p.page ?? 0) !== pageIndex || !values[p.key]) continue;
    if (![p.x, p.y, p.size].every((v) => Number.isFinite(v))) continue;
    const size = Math.min(72, Math.max(5, p.size)) * to.s;
    const maxW = (p.maxWidth && p.maxWidth > 0 ? p.maxWidth : Math.max(24, room - p.x - 36)) * to.s;
    const lines = p.key === "description" ? wrap(font, values[p.key], size, maxW, 8) : [clip(font, values[p.key], size, maxW)];
    lines.forEach((line, i) => text(page, line, to.x + p.x * to.s, to.y + p.y * to.s - i * size * 1.25, size, font));
    n += 1;
  }
  return n;
}

const KEY_RULES: Array<[FieldKey, RegExp]> = [
  ["equipment", /equip|\btags?\b|\basset/],
  ["description", /desc|scope|\btasks?\b/],
  ["wo", /\bw ?o\b|\bwo ?(no|num|number|nbr|s)\b|work ?order/],
  ["description", /\bwork\b/],
  ["project", /project|\bjob\b|turnaround|\bta\b/],
  ["date", /\bdate|(print|issue|start|due)date/],
  ["status", /\bstatus\b/],
  ["by", /prepared ?by|issued ?by|planner|originator/],
  ["workspace", /\bcompany\b|\bclient\b|\bowner\b|refinery|facility/],
];

/** Which value a cover field wants, from its name ("Work Order No",
 *  "WONumber", "W.O. #", "Equipment Tag", "Scope of work", "Date"). */
function keyForName(raw: string): FieldKey | null {
  const s = raw
    .replace(/\[\d+\]/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .toLowerCase()
    .trim();
  if (!s) return null;
  for (const [key, re] of KEY_RULES) if (re.test(s)) return key;
  return null;
}

function keyForField(field: PDFTextField): FieldKey | null {
  const names: string[] = [];
  try {
    const full = field.getName();
    names.push(full.split(".").pop() ?? full, full);
  } catch { /* nameless */ }
  try {
    const tip = field.acroField.dict.lookup(PDFName.of("TU"));
    if (tip instanceof PDFString || tip instanceof PDFHexString) names.push(tip.decodeText());
  } catch { /* no tooltip */ }
  for (const n of names) {
    const key = keyForName(n);
    if (key) return key;
  }
  return null;
}

const TF = /(\d+(?:\.\d+)?)\s+Tf/;

/** The value as it should go in a cover field. A field left at "auto"
 *  size gets a real one (pdf-lib's auto size blows a multi-line box up to
 *  a few huge words, and shrinks a long line to nothing), and so does one
 *  whose size is too big for its box; a one-line field
 *  gets the value cut with "…" to its width. The widget's own size wins
 *  over the field's, as it does when pdf-lib draws it. */
function fitField(field: PDFTextField, value: string, font: PDFFont): string {
  const max = field.getMaxLength();
  if (max !== undefined) return value.slice(0, max);
  const acro = field.acroField;
  const widgets = acro.getWidgets();
  const sizeIn = (da: string | undefined) => {
    const m = TF.exec(da ?? "");
    return m ? Number(m[1]) : 0;
  };
  let size = sizeIn(widgets[0]?.getDefaultAppearance()) || sizeIn(acro.getDefaultAppearance());
  const rect = widgets[0]?.getRectangle();
  const multi = field.isMultiline();
  // A size too big for the box is an auto size someone's tool baked in.
  const tooBig = multi ? size > 24 : size > Math.max(14, rect?.height ?? 0);
  const setSize = (n: number) => {
    size = Math.round(n * 10) / 10;
    const resize = (da: string) => da.replace(new RegExp(TF.source, "g"), `${size} Tf`);
    const own = acro.getDefaultAppearance();
    acro.setDefaultAppearance(own && TF.test(own) ? resize(own) : `/Helv ${size} Tf 0 g`);
    for (const w of widgets) {
      const da = w.getDefaultAppearance();
      if (da && TF.test(da)) w.setDefaultAppearance(resize(da));
    }
  };
  if (!(size > 0) || tooBig) setSize(multi ? 10 : Math.min(12, Math.max(7, (rect?.height ?? 20) * 0.6)));
  if (multi || !rect || rect.width <= 8) return value;
  // One line: shrink to as small as 8 pt to fit, then cut with "…".
  const room = rect.width - 6;
  const wide = font.widthOfTextAtSize(value, size);
  if (wide > room && size > 8) setSize(Math.max(8, (size * room) / wide));
  return clip(font, value, size, room);
}

/** The workspace's own cover: fill its fields (or write at the given
 *  spots), flatten, put it first. False when it can't be used, so the
 *  generated cover goes in instead. */
async function addTemplateCover(
  out: PDFDocument, fonts: Fonts, meta: PackMeta, cover: NonNullable<KitTemplates["cover"]>,
  makeQr: MakeQr, when: { date: string; time: string }, look: PdfQrLook | null = null,
): Promise<boolean> {
  const read = await readPdf(toU8(cover.bytes), false);
  if (!("doc" in read)) return false;
  const tpl = read.doc;
  const font = fonts.reg;
  const values = fillValues(font, meta, when);
  const filled = new Set<FieldKey>();
  try {
    if (hasAcroForm(tpl)) {
      const form = tpl.getForm();
      const fields = form.getFields();
      for (const field of fields) {
        if (!(field instanceof PDFTextField)) continue;
        const key = keyForField(field);
        if (!key || !values[key]) continue;
        try {
          field.setText(fitField(field, values[key], font));
          filled.add(key);
        } catch { /* leave this one blank */ }
      }
      if (fields.length) {
        try { flattenForm(tpl); } catch { /* print it as it is */ }
      }
    }
  } catch { /* a form pdf-lib can't read: use the page as it is */ }

  let copied: PDFPage[];
  try {
    copied = await out.copyPages(tpl, [0]);
  } catch {
    return false;
  }
  const page = copied[0];
  out.insertPage(0, page);
  ownContents(page);
  page.setFont(font);

  const mb = box(page.getMediaBox());
  const placedFields = (cover.fields ?? []).filter((p) => p && !filled.has(p.key));
  const wrote = filled.size > 0 || writeFills(page, font, placedFields, 0, values, { x: mb.x0, y: mb.y0, s: 1 }, mb.x1 - mb.x0) > 0;

  // A cover with nothing to fill still has to say which job it's for; and
  // the package QR goes on whatever the cover is.
  const landing = makeQr(meta.landingUrl, qrLevelFor(meta.qrStyle));
  if (!wrote || landing) {
    const f = frameOf(page);
    f.begin();
    if (!wrote) drawFooter(page, fonts, f, jobLine(meta), "", `Printed ${when.date} ${when.time}`, true);
    if (landing) {
      const qs = 72 * f.k;
      const qx = f.w - Math.min(36 * f.k, f.w * 0.06) - qs;
      const qy = 34 * f.k;
      drawQrPdf(page, landing, qx, qy, qs, look);
      if (meta.landingUrl) linkTo(page, meta.landingUrl, qx, qy, qs, qs);
      const label = "Scan for this package";
      const lw = fonts.bold.widthOfTextAtSize(label, 9 * f.k);
      page.drawRectangle({ x: qx + qs - lw - 2 * f.k, y: qy + qs, width: lw + 2 * f.k, height: 13 * f.k, color: WHITE });
      text(page, label, qx + qs - lw, qy + qs + 3 * f.k, 9 * f.k, fonts.bold, INK);
      const at = meta.deskCode ? deskAddress(meta.landingUrl) : "";
      if (at) {
        const desk = `Computer: ${at} · code ${meta.deskCode}`;
        const dw = fonts.reg.widthOfTextAtSize(desk, 9 * f.k);
        page.drawRectangle({ x: qx + qs - dw - 2 * f.k, y: qy - 13 * f.k, width: dw + 2 * f.k, height: 12 * f.k, color: WHITE });
        text(page, desk, qx + qs - dw, qy - 10 * f.k, 9 * f.k, fonts.reg, INK);
      }
    }
    f.end();
  }
  return true;
}

// ─── Parts ───────────────────────────────────────────────────────────────

/** EXIF orientation of a JPEG (1 to 8); 1 when there is none. Phone photos
 *  are stored sideways with a tag saying which way is up. */
function jpegOrientation(b: Uint8Array): number {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return 1;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return 1;
    while (b[i + 1] === 0xff && i + 2 < b.length) i += 1;
    const marker = b[i + 1];
    if (marker === 0xd9 || marker === 0xda) return 1;
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2) return 1;
    const isExif = marker === 0xe1 && len >= 16 && b[i + 4] === 0x45 && b[i + 5] === 0x78
      && b[i + 6] === 0x69 && b[i + 7] === 0x66 && b[i + 8] === 0 && b[i + 9] === 0;
    if (isExif) {
      const t = i + 10;
      const le = b[t] === 0x49;
      const u16 = (o: number) => (le ? b[o] | (b[o + 1] << 8) : (b[o] << 8) | b[o + 1]);
      const u32 = (o: number) => (le
        ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
        : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0);
      const end = Math.min(b.length, i + 2 + len);
      const ifd = t + u32(t + 4);
      if (ifd + 2 > end) return 1;
      const entries = u16(ifd);
      for (let e = 0; e < entries; e += 1) {
        const p = ifd + 2 + e * 12;
        if (p + 12 > end) break;
        if (u16(p) === 0x0112) {
          const v = u16(p + 8);
          return v >= 1 && v <= 8 ? v : 1;
        }
      }
      return 1;
    }
    i += 2 + len;
  }
  return 1;
}

/** Image space (unit square) to the page box (x, y, w, h), turned and
 *  mirrored the way the EXIF orientation says. */
function orientMatrix(o: number, x: number, y: number, w: number, h: number): Matrix {
  switch (o) {
    case 2: return [-w, 0, 0, h, x + w, y];
    case 3: return [-w, 0, 0, -h, x + w, y + h];
    case 4: return [w, 0, 0, -h, x, y + h];
    case 5: return [0, -h, -w, 0, x + w, y + h];
    case 6: return [0, -h, w, 0, x, y + h];
    case 7: return [0, h, w, 0, x, y];
    case 8: return [0, h, -w, 0, x + w, y];
    default: return [w, 0, 0, h, x, y];
  }
}

/** One letter page, portrait or landscape to match the photo, the photo
 *  as big as fits inside 36 pt margins, centered. */
async function addImagePage(out: PDFDocument, bytes: Uint8Array, kind: "png" | "jpg"): Promise<void> {
  const img = kind === "png" ? await out.embedPng(bytes) : await out.embedJpg(bytes);
  if (!(img.width > 0 && img.height > 0)) throw new Error("empty image");
  const o = kind === "jpg" ? jpegOrientation(bytes) : 1;
  const seenW = o >= 5 ? img.height : img.width;
  const seenH = o >= 5 ? img.width : img.height;
  const [W, H] = seenW > seenH ? [LETTER[1], LETTER[0]] : LETTER;
  const s = Math.min((W - 72) / seenW, (H - 72) / seenH);
  const dw = seenW * s;
  const dh = seenH * s;
  const page = out.addPage([W, H]);
  const name = page.node.newXObject("Image", img.ref);
  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(...orientMatrix(o, (W - dw) / 2, (H - dh) / 2, dw, dh)),
    drawObject(name),
    popGraphicsState(),
  );
}

// ─── Step-out ────────────────────────────────────────────────────────────

/** A line of the step-out's table: a phase's band, a step, or a blank row
 *  to write in by hand. */
type SRow =
  | { kind: "phase"; phase: StepPhase; words: string; h: number }
  | { kind: "step"; no: string; step: JobStep; lines: string[]; crew: string[]; why: string; onPath: boolean; h: number; d?: boolean }
  | { kind: "decision"; step: JobStep; lines: string[]; why: string; boxesBelow: boolean; h: number }
  | { kind: "path"; option: DecisionOption; hours: number; clock: number; crew: number; h: number }
  | { kind: "blank"; h: number };

const SO = { M: 60, R: 552, bottom: 64, tableHead: 20, totalH: 56, phaseH: 24, rowH: 22, blankH: 24, line2: 13, denseH: 18, denseLine2: 12, densePhaseH: 20, pathH: 20, whyH: 12 };
// Crew, then three counts read across: people, hours, man-hours (people x hours).
const soCols = () => ({ no: SO.M, task: SO.M + 26, crew: SO.R - 206, people: SO.R - 97, each: SO.R - 58, total: SO.R });

/** The top of the step-out's first page: what job it is, its facts and
 *  its conditions. Returns where the table starts. */
function drawStepOutHead(P: PDFPage | null, fonts: Fonts, meta: PackMeta, so: StepOut, index: number): number {
  const { reg, bold } = fonts;
  const { M, R } = SO;
  const W = R - M;
  caps(P, index === 0 ? "Step-out" : "Step-out, continued", M, 723, bold);
  const rev = String(so.rev ?? "").trim();
  if (rev) { const w = caps(null, `Rev ${rev}`, 0, 0, bold); caps(P, `Rev ${rev}`, R - w, 723, bold); }
  const wo = clip(bold, plain(bold, woLabel(meta.wos) || "Work package"), PT.head, W);
  if (P) text(P, wo, M, 699, PT.head, bold, INK);
  // (A box a person emptied on purpose prints empty: the package's own words don't fill it in again.)
  const left = (k: "equipmentNo" | "description") => !!so.blank?.includes(k);
  const equipment = plain(reg, so.equipmentNo || (left("equipmentNo") ? "" : meta.equipment));
  if (index > 0) {
    if (P) text(P, clip(reg, equipment, PT.body, W), M, 681, PT.body, reg, MUTED);
    return 660;
  }
  let y = 699;
  for (const line of equipment ? wrap(reg, equipment, PT.title, W, 1) : []) { y -= 22; if (P) text(P, line, M, y, PT.title, reg, INK); }
  const words = plain(reg, so.description || (left("description") ? "" : meta.description), 4000);
  if (words) {
    y -= 4;
    for (const line of wrap(reg, words, PT.body, W, 3)) { y -= 15; if (P) text(P, line, M, y, PT.body, reg, MUTED); }
  }
  // The facts, a small label over each value: four across.
  y -= 28;
  const facts: Array<[string, string]> = [
    ["Unit", so.unit ?? ""], ["Drawing", so.drawingNo ?? ""], ["Operations system", so.opsSystem ?? ""], ["Estimator", so.estimator ?? ""],
  ];
  const colW = W / 4;
  let low = y - 15;
  facts.forEach(([label, value], i) => {
    const x = M + i * colW;
    caps(P, label, x, y, bold);
    const v = plain(reg, value, 200);
    let vy = y - 15;
    for (const line of v ? wrap(reg, v, PT.body, colW - 14, 2) : ["–"]) {
      if (P) text(P, line, x, vy, PT.body, reg, v ? INK : MUTED);
      low = Math.min(low, vy);
      vy -= 14;
    }
  });
  // The conditions: what the job needs on site, yes standing out.
  y = low - 28;
  // Each condition's value as lines: what's needed (one per line, a dot
  // by the first), "No" or "None", or "–" when it hasn't been said.
  type Cond = { label: string; lines: string[]; on: boolean };
  const yes = (on: boolean | null | undefined): Omit<Cond, "label"> => (on === true ? { lines: ["Yes"], on: true } : on === false ? { lines: ["No"], on: false } : { lines: ["–"], on: false });
  const lifts = liftingWords(so);
  const conds: Cond[] = [
    { label: "Supplied air", ...yes(so.suppliedAir) },
    { label: "Lifting", ...(lifts === null ? { lines: ["–"], on: false } : lifts.length ? { lines: lifts.map((l) => plain(bold, l, 60)), on: true } : { lines: ["None"], on: false }) },
    { label: "Firewatch / holewatch", ...yes(so.firewatch) },
    // Anything else the job needs, by its own name.
    ...(so.otherConditions ?? []).filter((c) => c.name.trim()).map((c) => ({ label: plain(bold, c.name, 60), ...yes(c.needed) })),
  ];
  const cw = W / 3;
  let rowY = y;
  for (let r = 0; r * 3 < conds.length; r += 1) {
    const row = conds.slice(r * 3, r * 3 + 3);
    row.forEach((c, i) => {
      const x = M + i * cw;
      caps(P, clip(bold, c.label.toUpperCase(), PT.small, cw - 16), x, rowY, bold);
      c.lines.forEach((line, k) => {
        const ly = rowY - 15 - k * 14;
        if (c.on) {
          if (k === 0) dotWord(P, clip(bold, line, PT.body, cw - 30), STATE_HELD, x, ly, bold);
          else if (P) text(P, clip(bold, line, PT.body, cw - 30), x + PT.body * 0.54 + 5, ly, PT.body, bold, INK);
        } else if (P) text(P, line, x, ly, PT.body, reg, MUTED);
      });
    });
    const most = Math.max(...row.map((c) => c.lines.length));
    if ((r + 1) * 3 < conds.length) rowY -= 38 + (most - 1) * 14;
    else rowY -= 15 + (most - 1) * 14;
  }
  return rowY - 30;
}

/** The table's heading row. */
function drawStepOutTableHead(P: PDFPage, fonts: Fonts, top: number): number {
  const c = soCols();
  const hb = top - 13;
  text(P, "#", c.no, hb, PT.small, fonts.bold, MUTED);
  text(P, "Step", c.task, hb, PT.small, fonts.bold, MUTED);
  text(P, "Crew", c.crew, hb, PT.small, fonts.bold, MUTED);
  // Three counts, each named: how many people, how long the step takes, and people x hours.
  textRight(P, "People", c.people, hb, PT.small, fonts.bold, MUTED);
  textRight(P, "Hours", c.each, hb, PT.small, fonts.bold, MUTED);
  textRight(P, "Man-hours", c.total, hb, PT.small, fonts.bold, MUTED);
  rule(P, SO.M, SO.R, top - SO.tableHead + 1, 1, HAIR);
  return top - SO.tableHead;
}

/** The step-out's lines, laid out before anything is drawn. */
/** The tick boxes for a decision's ways, as wide as they draw. */
function boxesWidth(fonts: Fonts, options: DecisionOption[]): number {
  return options.reduce((a, o) => a + 10 + 4 + fonts.reg.widthOfTextAtSize(plain(fonts.reg, o.word, 40), PT.body) + 14, 0);
}

function stepOutRows(fonts: Fonts, meta: PackMeta, so: StepOut | undefined, dense = false, blanks = 16): SRow[] {
  const plan = stepPlan(so?.steps);
  if (!plan.length) return Array.from({ length: blanks }, () => ({ kind: "blank" as const, h: SO.blankH }));
  const c = soCols();
  const taskW = c.crew - 14 - c.task;
  const totals = stepOutTotals(so);
  const rows: SRow[] = [];
  for (const { phase, lines } of plan) {
    // The phase's people and both counts of hours, each named ("" with none of them yet).
    const any = totals.crewByPhaseUpTo[phase] || totals.byPhase[phase] || totals.byPhaseUpTo[phase] || totals.clockByPhase[phase] || totals.clockByPhaseUpTo[phase];
    rows.push({ kind: "phase", phase, words: any ? totalsWords(totals, phase) : "", h: dense ? SO.densePhaseH : SO.phaseH });
    for (const ln of lines) {
      if (ln.kind === "step") {
        const step = ln.step;
        const lines2 = wrap(fonts.reg, plain(fonts.reg, step.task, 400), PT.body, taskW, 3);
        const why = step.maybe ? plain(fonts.reg, step.why ? `If needed: ${step.why}` : "If needed", 200) : "";
        // The crew on one line when it fits its column; else a line for each
        // craft, so no one on the crew is cut off the page.
        // (How many people that is has its own column, beside the hours.)
        // (Wide enough for "12 BOILERMAKER" on one line, clear of the count beside it.)
        const crewW = c.people - 18 - c.crew;
        const wide = (s: string) => fonts.reg.widthOfTextAtSize(s, PT.body);
        const whole = plain(fonts.reg, crewWords(step.crew), 200);
        const crew = wide(whole) <= crewW
          ? [whole]
          // (The count held to the craft's first word while it's laid out, so
          // "3 MECH" stays whole and "1 WELD MACHINE" breaks at its space. A
          // first word too wide for that lets go of its count before it is cut.)
          : crewParts(step.crew).flatMap((p) => {
            const part = plain(fonts.reg, p, 60);
            const held = part.replace(" ", "\u00a0");
            return wrap(fonts.reg, wide(held.split(" ")[0]) <= crewW ? held : part, PT.body, crewW, 3);
          }).map((l) => l.replace(/\u00a0/g, " "));
        const rowH = dense ? SO.denseH : SO.rowH;
        const lineH = dense ? SO.denseLine2 : SO.line2;
        const h = Math.max(rowH + (lines2.length - 1) * lineH + (why ? SO.whyH : 0), rowH + (crew.length - 1) * lineH);
        rows.push({ kind: "step", no: ln.no, step, lines: lines2, crew, why, onPath: ln.onPath, h, ...(dense ? { d: true } : {}) });
      } else if (ln.kind === "decision") {
        // The question beside its tick boxes when they fit, else the boxes under it.
        const opts = ln.step.options ?? [];
        const bw = boxesWidth(fonts, opts);
        const q = plain(fonts.bold, `Decide: ${ln.step.task}`, 400);
        const besideW = SO.R - c.task - bw - 16;
        const beside = besideW >= 160 && wrap(fonts.bold, q, PT.body, besideW, 3).length <= 2;
        const lines2 = wrap(fonts.bold, q, PT.body, beside ? besideW : SO.R - c.task, 3);
        const why = plain(fonts.reg, ln.step.why ?? "", 200);
        rows.push({ kind: "decision", step: ln.step, lines: lines2, why, boxesBelow: !beside, h: 26 + (lines2.length - 1) * SO.line2 + (beside ? 0 : 18) + (why ? SO.whyH + 2 : 0) });
      } else {
        rows.push({ kind: "path", option: ln.option, hours: ln.hours, clock: ln.clock, crew: ln.crew, h: SO.pathH });
      }
    }
  }
  return rows;
}

/** A decision's tick boxes: a box and its word for each way. */
function drawBoxes(P: PDFPage, fonts: Fonts, options: DecisionOption[], x: number, base: number): void {
  let at = x;
  for (const o of options) {
    P.drawRectangle({ x: at, y: base - 1, width: 9, height: 9, borderColor: INK, borderWidth: 0.9 });
    at += 13;
    const w = plain(fonts.reg, o.word, 40);
    text(P, w, at, base, PT.body, fonts.reg, INK);
    at += fonts.reg.widthOfTextAtSize(w, PT.body) + 14;
  }
}

/** The words "up to ..." beside the totals: the most the job can take
 *  (a decision's longer way, the if-needed steps); "" when it can't take more. */
function mostWords(totals: StepOutTotals): string {
  // (The same room for rounding as the screen's figures: 1.1 + 2.2 is not "more" than 3.3.)
  const more = totals.upTo > totals.hours + 1e-9 || totals.clockUpTo > totals.clock + 1e-9 || totals.crewUpTo > totals.crew;
  return more ? `up to ${crewAndHours({ crew: totals.crewUpTo, clock: Math.max(totals.clock, totals.clockUpTo), man: Math.max(totals.hours, totals.upTo) })}` : "";
}

const CRAFT_GAP = 18;
const CRAFT_LINE = 12;

/** Under the totals, each craft with its head count, its hours and its
 *  man-hours ("MECH 3 people · 13 hrs · 37 man-hrs"), every craft shown: in columns that line up
 *  (the craft, then its figures), onto as many lines as they take. The
 *  first line leaves room for the "up to" words at its right. */
function craftFlow(fonts: Fonts, totals: StepOutTotals): { label: string; start: number; nameW: number; cellW: number; lines: Array<Array<{ craft: string; words: string }>> } {
  const { reg, bold } = fonts;
  const c = soCols();
  const label = `${byCraftLabel(totals)}:`;
  const start = reg.widthOfTextAtSize(label, PT.small) + 8;
  const most = mostWords(totals);
  const full = SO.R - c.task - start;
  const first = full - (most ? bold.widthOfTextAtSize(most, PT.small) + CRAFT_GAP : 0);
  const items = totals.byCraft.map((x) => ({ craft: plain(bold, x.craft, 40), words: craftHours(x) }));
  const wordsW = Math.max(0, ...items.map((it) => reg.widthOfTextAtSize(it.words, PT.small)));
  // A typed craft name too long for the line is cut, its figures never.
  const nameW = Math.min(Math.max(0, ...items.map((it) => bold.widthOfTextAtSize(it.craft, PT.small))), Math.max(20, full - wordsW - 5));
  const cellW = nameW + 5 + wordsW;
  const fits = (room: number) => Math.max(0, Math.floor((room + CRAFT_GAP) / (cellW + CRAFT_GAP)));
  const perLine = Math.max(1, fits(full));
  const lines: Array<Array<{ craft: string; words: string }>> = [];
  // Beside the "up to" words when every craft fits there; else under them,
  // so the columns stay even and read across in order (the most first).
  if (items.length && fits(first) < items.length && most) lines.push([]);
  for (let at = 0; at < items.length; at += perLine) lines.push(items.slice(at, at + perLine));
  return { label, start, nameW, cellW, lines: lines.map((l) => l.map((it) => ({ craft: clip(bold, it.craft, PT.small, nameW), words: it.words }))) };
}

/** How tall the totals stand: the two lines they always take, a line
 *  more for each line of crafts past the first, and one for how the
 *  people are counted when there are any. */
function stepOutTotalH(fonts: Fonts, so: StepOut | undefined): number {
  const totals = stepOutTotals(so);
  const lines = craftFlow(fonts, totals).lines.length;
  return SO.totalH + Math.max(0, lines - 1) * CRAFT_LINE + (totals.crew ? CRAFT_LINE : 0);
}

/** The step-out's pages: rows onto pages by height, the totals on the last. */
function stepOutLayout(fonts: Fonts, meta: PackMeta, so: StepOut): SRow[][] {
  // Not written yet: ruled rows to fill in by hand, as many as fill the page.
  if (!so.steps?.some((st) => st.task.trim())) {
    const room = drawStepOutHead(null, fonts, meta, so, 0) - SO.tableHead - SO.bottom - SO.totalH;
    return [stepOutRows(fonts, meta, so, false, Math.max(6, Math.min(20, Math.floor(room / SO.blankH))))];
  }
  // Set closer when that keeps it to one page (a step-out reads best whole).
  const loose = stepOutPaginate(fonts, meta, so, stepOutRows(fonts, meta, so));
  if (loose.length === 1) return loose;
  const close = stepOutPaginate(fonts, meta, so, stepOutRows(fonts, meta, so, true));
  return close.length < loose.length ? close : loose;
}

function stepOutPaginate(fonts: Fonts, meta: PackMeta, so: StepOut, rows: SRow[]): SRow[][] {
  const first = drawStepOutHead(null, fonts, meta, so, 0) - SO.tableHead;
  const later = 660 - SO.tableHead;
  const totalH = stepOutTotalH(fonts, so);
  const pages: SRow[][] = [];
  let cur: SRow[] = [];
  let room = first - SO.bottom;
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    // A phase's band never ends a page; the last page keeps room for the totals
    // (a band whose one row is the last goes over with it).
    const next = r.kind === "phase" ? rows[i + 1] : undefined;
    const need = r.h + (next ? next.h : 0) + (i === rows.length - 1 || (next && i + 1 === rows.length - 1) ? totalH : 0);
    if (cur.length && need > room) { pages.push(cur); cur = []; room = later - SO.bottom; }
    cur.push(r);
    room -= r.h;
  }
  pages.push(cur);
  if (room < totalH) pages.push([]);
  return pages;
}

/** How many pages the step-out takes (the builder numbers pages with it). */
export async function stepOutPages(meta: PackMeta, so: StepOut | undefined): Promise<number> {
  const doc = await PDFDocument.create();
  const fonts: Fonts = { reg: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  return stepOutLayout(fonts, meta, so ?? { steps: [] }).length;
}

/** The step-out alone, as it prints (page 2 on), to look at while writing it. */
export async function stepOutPdf(meta: PackMeta, so: StepOut): Promise<Uint8Array> {
  const out = await PDFDocument.create();
  const fonts: Fonts = { reg: await out.embedFont(StandardFonts.Helvetica), bold: await out.embedFont(StandardFonts.HelveticaBold) };
  addStepOut(out, fonts, meta, so);
  const job = jobLine(meta);
  out.getPages().forEach((page, i) => {
    const f = frameOf(page);
    f.begin();
    drawFooter(page, fonts, f, job, "Step-out", `Page ${2 + i}`, false);
    f.end();
  });
  out.setTitle(`Step-out - ${suggestFileName(meta).replace(/\.pdf$/i, "")}`);
  return out.save();
}

/** The step-out's pages onto the end of `out`. */
function addStepOut(out: PDFDocument, fonts: Fonts, meta: PackMeta, so: StepOut | undefined): void {
  const data: StepOut = so ?? { steps: [] };
  const { reg, bold } = fonts;
  const c = soCols();
  const pages = stepOutLayout(fonts, meta, data);
  const totals = stepOutTotals(data);
  pages.forEach((rows, pi) => {
    const P = out.addPage(LETTER);
    P.setFont(reg);
    let top = drawStepOutTableHead(P, fonts, drawStepOutHead(P, fonts, meta, data, pi));
    for (const r of rows) {
      if (r.kind === "phase") {
        const ph = phasesFor(meta.projectType).find((x) => x.id === r.phase)!;
        P.drawRectangle({ x: SO.M, y: top - r.h + 2, width: SO.R - SO.M, height: r.h - 4, color: SURFACE2 });
        const base = top - r.h / 2 - 3;
        const w = caps(P, ph.code, c.no + 6, base, bold, INK);
        if (r.words) {
          // The phase's name gives way, never its figures: cut to the room left of them.
          const room = c.total - (c.no + 6 + w + 10) - 10 - bold.widthOfTextAtSize(r.words, PT.small);
          text(P, clip(reg, ph.word, PT.small, Math.max(0, room)), c.no + 6 + w + 10, base, PT.small, reg, MUTED);
          textRight(P, r.words, c.total, base, PT.small, bold, MUTED);
        } else text(P, ph.word, c.no + 6 + w + 10, base, PT.small, reg, MUTED);
      } else if (r.kind === "step") {
        const base = top - (r.d ? 12.5 : 15);
        const step = r.d ? SO.denseLine2 : SO.line2;
        text(P, r.no, c.no + (r.onPath ? 8 : 0), base, PT.body, reg, MUTED);
        r.lines.forEach((line, i) => text(P, line, c.task + (r.onPath ? 8 : 0), base - i * step, PT.body, reg, INK));
        if (r.why) text(P, clip(reg, r.why, PT.small, c.crew - 14 - c.task), c.task + (r.onPath ? 8 : 0), base - (r.lines.length - 1) * step - 13, PT.small, bold, STATE_HELD);
        r.crew.forEach((line, i) => text(P, line, c.crew, base - i * step, PT.body, reg, MUTED));
        // An if-needed step's hours aren't in the planned totals: in brackets.
        const inTotal = (h: string) => (r.step.maybe && h !== "–" ? `(${h})` : h);
        // The step's head count, under "People" ("–" with no crew yet).
        textRight(P, stepHeads(r.step.crew) ? String(stepHeads(r.step.crew)) : "–", c.people, base, PT.body, reg, MUTED);
        textRight(P, inTotal(hoursWord(r.step.hours)), c.each, base, PT.body, reg, MUTED);
        textRight(P, inTotal(hoursWord(stepHours(r.step))), c.total, base, PT.body, bold, r.step.maybe ? MUTED : INK);
        if (r.onPath) P.drawLine({ start: { x: c.no + 2, y: top }, end: { x: c.no + 2, y: top - r.h }, thickness: 1.2, color: STATE_HELD });
        rule(P, SO.M + (r.onPath ? 8 : 0), SO.R, top - r.h, 0.5, HAIR);
      } else if (r.kind === "decision") {
        // A diamond, the question, the ways to tick, and why it isn't settled.
        const base = top - 16;
        const cx = c.no + 5, cy = base + 3.5;
        P.drawSvgPath(`M0 -5 L5 0 L0 5 L-5 0 Z`, { x: cx, y: cy, color: STATE_HELD });
        r.lines.forEach((line, i) => text(P, line, c.task, base - i * SO.line2, PT.body, bold, INK));
        const opts = r.step.options ?? [];
        if (r.boxesBelow) drawBoxes(P, fonts, opts, c.task, base - r.lines.length * SO.line2 - 5);
        else drawBoxes(P, fonts, opts, SO.R - boxesWidth(fonts, opts) + 14, base);
        if (r.why) {
          const wy = base - (r.lines.length - 1) * SO.line2 - (r.boxesBelow ? 18 : 0) - 14;
          text(P, clip(reg, r.why, PT.small, SO.R - c.task), c.task, wy, PT.small, reg, MUTED);
        }
        rule(P, SO.M, SO.R, top - r.h, 0.5, HAIR);
      } else if (r.kind === "path") {
        // The head of one way: IF REUSE, and its hours.
        const base = top - 13;
        P.drawLine({ start: { x: c.no + 2, y: top }, end: { x: c.no + 2, y: top - r.h }, thickness: 1.2, color: STATE_HELD });
        caps(P, `If ${plain(bold, r.option.word, 40)}`, c.task + 8, base, bold, INK);
        if (r.hours || r.clock || r.crew) textRight(P, crewAndHours({ crew: r.crew, clock: r.clock, man: r.hours }), c.total, base, PT.small, bold, MUTED);
      } else {
        rule(P, SO.M, SO.R, top - r.h, 0.5, HAIR);
      }
      top -= r.h;
    }
    if (pi === pages.length - 1) {
      // The totals: the hours it takes and the man-hours, each named, then by craft.
      rule(P, SO.M, SO.R, top - 4, 1, INK);
      const base = top - 22;
      text(P, "Total", c.task, base, PT.body, bold, INK);
      if (totals.steps) {
        text(P, `${totals.steps} step${totals.steps === 1 ? "" : "s"}`, c.task + bold.widthOfTextAtSize("Total", PT.body) + 10, base, PT.body, reg, MUTED);
        // The people it takes, the hours on the clock and the man-hours: each named, side by side.
        const man = hoursLabel(totals.hours, totals.hours, "man-hr");
        const clock = hoursLabel(totals.clock);
        textRight(P, man, c.total, base, PT.title, bold, INK);
        const clockR = c.total - bold.widthOfTextAtSize(man, PT.title) - 22;
        textRight(P, clock, clockR, base, PT.title, bold, INK);
        if (totals.crew) textRight(P, peopleWord(totals.crew), clockR - bold.widthOfTextAtSize(clock, PT.title) - 22, base, PT.title, bold, INK);
        // Decisions and if-needed steps: the most it can take.
        textRight(P, mostWords(totals), c.total, base - 16, PT.small, bold, STATE_HELD);
        // Each craft: the hours it is on the job and its man-hours, each named.
        const flow = craftFlow(fonts, totals);
        const firstLine = flow.lines.findIndex((l) => l.length);
        if (firstLine >= 0) text(P, flow.label, c.task, base - 16 - firstLine * CRAFT_LINE, PT.small, reg, MUTED);
        flow.lines.forEach((line, li) => {
          const y = base - 16 - li * CRAFT_LINE;
          line.forEach((it, i) => {
            const x = c.task + flow.start + i * (flow.cellW + CRAFT_GAP);
            text(P, it.craft, x, y, PT.small, bold, INK);
            text(P, it.words, x + flow.nameW + 5, y, PT.small, reg, MUTED);
          });
        });
        // How the people are counted, said once under the figures.
        if (totals.crew) text(P, PEOPLE_COUNTED, c.task, base - 16 - Math.max(1, flow.lines.length) * CRAFT_LINE, PT.small, reg, MUTED);
      } else {
        // Written by hand: a place for each total, named, so none is left out.
        const place = (label: string, right: number) => {
          textRight(P, label, right, base, PT.body, reg, MUTED);
          const x = right - reg.widthOfTextAtSize(label, PT.body) - 6;
          rule(P, x - 46, x, base - 2, 0.5, MUTED);
          return x - 46;
        };
        place("people", place("hrs", place("man-hrs", c.total) - 18) - 18);
      }
    }
  });
}

/** The page that stands in for a file that couldn't be read. */
function addPlaceholder(out: PDFDocument, fonts: Fonts, title: string, why: "locked" | "broken"): void {
  const page = out.addPage(LETTER);
  page.setFont(fonts.reg);
  const M = 60;
  const width = LETTER[0] - M * 2;
  let y = LETTER[1] - 160;
  const r = PT.small * 0.27;
  page.drawCircle({ x: M + r, y: y + PT.small * 0.33, size: r, color: STATE_OVERDUE });
  caps(page, "Missing from this package", M + r * 2 + 5, y, fonts.bold);
  y -= 30;
  const head = plain(fonts.bold, `This file couldn't be added: ${title.replace(/[.\s]+$/, "")}.`);
  for (const line of wrap(fonts.bold, head, PT.head, width, 5)) {
    text(page, line, M, y, PT.head, fonts.bold, INK);
    y -= 25;
  }
  y -= 6;
  const tail = why === "locked"
    ? "It has a password. Save a copy without the password, then add it again."
    : "Add it again.";
  for (const line of wrap(fonts.reg, tail, PT.body, Math.min(width, 440), 3)) {
    text(page, line, M, y, PT.body, fonts.reg, MUTED);
    y -= 15;
  }
}

/** A blank form read with its fields live: what was typed into it in the
 *  app goes into them by name, where each box sits is noted (to fill in on
 *  screen), then it's flattened like any other file. A form that won't
 *  take its values or flatten is read again plain (no boxes). */
async function readBlankForm(bytes: Uint8Array, fill: FillValues | undefined, font: PDFFont): Promise<{ read: Read; boxes: FormBox[] }> {
  const read = await readPdf(bytes, false);
  if (!("doc" in read) || !hasAcroForm(read.doc)) return { read, boxes: [] };
  try {
    const { later } = fillFields(read.doc, fill, font);
    // A signature is drawn on the page, not held by its field: its box says
    // it's signed (true), so it counts as filled in and a new one papers over it.
    const boxes = readFormBoxes(read.doc).map((b) => (isSignature(fill?.[b.name]) ? { ...b, value: true } : b));
    flattenForm(read.doc);
    await drawLater(read.doc, later);
    return { read, boxes };
  } catch {
    return { read: await readPdf(bytes, true), boxes: [] };
  }
}

/** Copy one part's pages onto the end of `out`. False when the file
 *  couldn't be read and a placeholder page went in instead. The boxes of a
 *  blank form go in `boxes`, on the part's own pages (0 its first). */
async function addPart(out: PDFDocument, fonts: Fonts, part: PackPart, values?: Record<FieldKey, string>, boxes?: FormBox[]): Promise<boolean> {
  const bytes = toU8(part?.bytes);
  const title = itemTitle(part);
  const kind = bytes.length ? sniff(bytes, part.mime) : null;
  if (kind === "pdf") {
    const live = part.kind === "form" && !part.signed;
    const { read, boxes: found } = live ? await readBlankForm(bytes, part.fill, fonts.reg) : { read: await readPdf(bytes, true), boxes: [] as FormBox[] };
    if ("doc" in read) {
      // A blank form's header filled in at the spots the kit set up (the
      // rest is filled by hand, or typed in the app by field name). Field
      // names alone aren't used for the header: on a form they're too loose
      // to guess from ("Date" is often the day of the test).
      const blank = live && !!values;
      const fills = blank ? (part.fields ?? []).filter(Boolean) : [];
      // A blank form gets its code in the bottom corner. Forms often have
      // a signature box down there, so the form is drawn a little smaller
      // (top kept, centered) to leave a clear strip for the code and the
      // footer: nothing on the form is ever covered. Turned pages keep
      // their size (the code goes over the corner as on any page).
      if (part.kind === "form" && part.qr && !part.signed) {
        try {
          const src = read.doc.getPages();
          if (src.every((pg) => !(pg.getRotation().angle % 360))) {
            const embedded = await out.embedPages(src);
            const placed: Array<{ x: number; y: number; s: number }> = [];
            embedded.forEach((ep, i) => {
              const { width: W, height: H } = src[i].getSize();
              const k = Math.min(6, Math.max(1, Math.min(Math.max(W, H) / 1224, Math.min(W, H) / 792)));
              const band = 64 * k;
              const s = Math.min(1, (H - band - 6 * k) / H);
              const page = out.addPage([W, H]);
              const at = { x: (W - W * s) / 2, y: H - H * s - 6 * k };
              page.drawPage(ep, { ...at, xScale: s, yScale: s });
              placed.push({ ...at, s });
              if (fills.length) writeFills(page, fonts.reg, fills, i, values!, { ...at, s }, W);
            });
            // The boxes moved and shrank with the form.
            if (boxes) {
              for (const b of found) {
                const p = placed[b.page];
                if (p) boxes.push({ ...b, x: p.x + b.x * p.s, y: p.y + b.y * p.s, w: b.w * p.s, h: b.h * p.s, ...(b.size ? { size: b.size * p.s } : {}) });
              }
            }
            return true;
          }
        } catch { /* copied as is below */ }
      }
      try {
        const pages = await out.copyPages(read.doc, read.doc.getPageIndices());
        pages.forEach((p, i) => {
          out.addPage(p);
          if (!fills.length) return;
          ownContents(p);
          const mb = box(p.getMediaBox());
          writeFills(p, fonts.reg, fills, i, values!, { x: mb.x0, y: mb.y0, s: 1 }, mb.x1 - mb.x0);
        });
        // Copied as they are: the boxes are where the form had them.
        if (boxes) boxes.push(...found);
        return true;
      } catch { /* placeholder */ }
    }
    addPlaceholder(out, fonts, title, "fail" in read ? read.fail : "broken");
    return false;
  }
  if (kind === "png" || kind === "jpg") {
    try {
      await addImagePage(out, own(bytes), kind);
      return true;
    } catch { /* placeholder */ }
  }
  addPlaceholder(out, fonts, title, "broken");
  return false;
}

// ─── The package ─────────────────────────────────────────────────────────

/** Pages a part will take in the package: a PDF's own count, 1 for an
 *  image, 1 for a file that can't be read (its placeholder page). */
export async function pageCount(bytes: Uint8Array, mime: PackPart["mime"]): Promise<number> {
  const b = toU8(bytes);
  if (!b.length || sniff(b, mime) !== "pdf") return 1;
  const read = await readPdf(b, false);
  return "doc" in read ? read.doc.getPageCount() : 1;
}

/** One blank form on its own, as it prints in the package: its header
 *  filled in, the footer, and its code on every page (the QR, and the same
 *  code as hidden text and in the file's keywords), so a copy filled in on a
 *  computer sorts itself back to this form. */
export async function formPdf(meta: PackMeta, part: PackPart): Promise<Uint8Array> {
  return (await formPdfWithFields(meta, part)).pdf;
}

/** The same blank, and where each box on it sits (its own pages, 0 the
 *  first), for filling it in on a phone. */
export async function formPdfWithFields(meta: PackMeta, part: PackPart): Promise<{ pdf: Uint8Array; fields: FormBox[] }> {
  const out = await PDFDocument.create();
  const fonts: Fonts = {
    reg: await out.embedFont(StandardFonts.Helvetica),
    bold: await out.embedFont(StandardFonts.HelveticaBold),
  };
  const makeQr = await qrMaker();
  const when = printedWords(meta.printedAt, meta.timeZone);
  const fields: FormBox[] = [];
  if (!(await addPart(out, fonts, part, fillValues(fonts.reg, meta, when), fields))) throw new Error("The blank form couldn't be read.");
  const look = await pdfQrLook(out, meta.qrStyle);
  const q = makeQr(part.qr);
  const pages = out.getPages();
  const job = jobLine(meta);
  pages.forEach((page, i) => {
    ownContents(page);
    page.setFont(fonts.reg);
    const f = frameOf(page);
    f.begin();
    drawFooter(page, fonts, f, job, itemTitle(part), `Page ${i + 1} of ${pages.length}`, false);
    stampFormCode(page, fonts, f, q, part.qr, look);
    f.end();
  });
  out.setTitle(`${itemTitle(part)}${job ? ` - ${job}` : ""}`);
  if (part.qr) out.setKeywords([part.qr]);
  if (String(meta.project ?? "").trim()) out.setSubject(String(meta.project).trim());
  return { pdf: await out.save(), fields };
}

/** Cover, contents, then every part in order, footers on every page after
 *  the cover. A part that can't be read becomes one placeholder page and
 *  the package still builds. */
export async function assemblePackage(meta: PackMeta, parts: PackPart[], kit?: KitTemplates): Promise<Assembled> {
  const list = Array.isArray(parts) ? parts.filter(Boolean) : [];
  const out = await PDFDocument.create();
  const fonts: Fonts = {
    reg: await out.embedFont(StandardFonts.Helvetica),
    bold: await out.embedFont(StandardFonts.HelveticaBold),
  };
  const makeQr = await qrMaker();
  const when = printedWords(meta.printedAt, meta.timeZone);
  const fillVals = fillValues(fonts.reg, meta, when);

  // 1. Every part's pages, in order. One source file is open at a time.
  const placed: Array<{ first: number; count: number; failed: boolean }> = [];
  const owner: number[] = [];   // part page index → part index
  const boxes: FormBox[][] = [];  // each part's form boxes, on its own pages
  for (let i = 0; i < list.length; i += 1) {
    const first = out.getPageCount();
    const found: FormBox[] = [];
    boxes.push(found);
    const ok = list[i].kind === "stepout" ? (addStepOut(out, fonts, meta, list[i].stepOut), true) : await addPart(out, fonts, list[i], fillVals, found);
    const n = out.getPageCount() - first;
    placed.push({ first, count: n, failed: !ok });
    for (let k = 0; k < n; k += 1) owner.push(i);
  }
  const partPages = out.getPageCount();
  const failed = placed.map((p) => p.failed);

  // 2. Contents: laid out first so its own length, and so every page
  // number in it, is known before anything is printed.
  let tocDoc: PDFDocument | null = null;
  if (kit?.toc?.bytes) {
    const read = await readPdf(toU8(kit.toc.bytes), true);
    if ("doc" in read) tocDoc = read.doc;
  }
  let region = tocDoc ? tocRegion(frameOf(tocDoc.getPage(0)), kit?.toc?.region) : GEN_REGION;
  let tocPages = paginate(layoutRows(list, failed, fonts, region), region.h - (region.cols ? 0 : HEAD_H));

  // The generated cover: on the letterhead when there is one; its logo,
  // photos and QR. The contents go on it when they fit (one page).
  const generated = !kit?.cover?.bytes;
  const layout = coverLayout(generated ? meta : { ...meta, letterhead: null });
  const { lh, coverSize, coverFrame, plainFrame } = layout;
  const coverLogo = generated && !lh ? await embedLogo(out, meta.logo) : null;
  const coverImgs = generated ? await embedCoverPhotos(out, meta.coverPhotos) : [];
  const look = await pdfQrLook(out, meta.qrStyle);
  const landing = makeQr(meta.landingUrl, qrLevelFor(meta.qrStyle));
  const coverRows = generated && !tocDoc ? layoutRows(list, failed, fonts, { x: coverFrame.left, y: 0, w: coverFrame.right - coverFrame.left, h: 0 }) : null;
  const split = coverRows ? splitContents(fonts, meta, coverRows, coverImgs, layout) : null;
  if (split) tocPages = split.rest;
  let copies: PDFPage[] | null = null;
  if (tocDoc) {
    try {
      copies = await out.copyPages(tocDoc, tocPages.map(() => 0));
    } catch {
      copies = null;
      region = GEN_REGION;
      tocPages = paginate(layoutRows(list, failed, fonts, region), region.h - HEAD_H);
    }
  }
  const T = tocPages.length;
  const total = 1 + T + partPages;
  // The step-out is always page 2: its pages come before any contents
  // that run on from the cover.
  const S = list[0]?.kind === "stepout" ? placed[0].count : 0;
  const starts = placed.map((p) => (p.first < S ? 2 + p.first : 2 + T + p.first));


  tocPages.forEach((rows, i) => {
    const page = copies ? out.insertPage(S + i, copies[i]) : out.insertPage(S + i, LETTER);
    ownContents(page);
    page.setFont(fonts.reg);
    const f = frameOf(page);
    f.begin();
    if (!copies) drawContentsHead(page, fonts, meta, split ? i + 1 : i);
    drawRows(page, fonts, region, rows, starts);
    f.end();
  });

  // 3. Cover, first.
  const covered = kit?.cover?.bytes ? await addTemplateCover(out, fonts, meta, kit.cover, makeQr, when, look) : false;
  if (!covered) {
    const page = out.insertPage(0, coverSize);
    page.setFont(fonts.reg);
    let frame = coverFrame;
    let onLetterhead = false;
    if (lh) {
      try {
        await drawLetterheadLayer(out, page, lh.first ?? lh.layer, lh.page);
        onLetterhead = true;
      } catch { frame = plainFrame; /* the plain cover */ }
    }
    const logo = onLetterhead ? null : (coverLogo ?? await embedLogo(out, meta.logo));
    if (split) {
      drawCoverWithContents(page, fonts, meta, logo, landing, when, frame, coverImgs, onLetterhead, look, { rows: split.cover, starts, items: list.length, total, more: split.rest.length > 0, moreAt: 2 + S, side: split.side, qr: split.qr });
    } else {
      // The list is on its own page (the kit's, or too long to start here).
      drawCoverWithContents(page, fonts, meta, logo, landing, when, frame, coverImgs, onLetterhead, look,
        { rows: [], starts, items: list.length, total, at: T > 1 ? `On pages ${2 + S} to ${1 + S + T}.` : `On page ${2 + S}.` });
    }
  }

  // 4. Footer on every page after the cover; a QR on every page of a form.
  const pages = out.getPages();
  const job = jobLine(meta);
  for (let i = 1; i < pages.length; i += 1) {
    const page = pages[i];
    const k = i - 1;
    const pi = k < S ? owner[k] : k < S + T ? -1 : owner[k - T];
    const part = pi >= 0 ? list[pi] : null;
    if (part) {
      ownContents(page);
      page.setFont(fonts.reg);
    }
    const f = frameOf(page);
    f.begin();
    drawFooter(page, fonts, f, job, part ? itemTitle(part) : "Contents", `Page ${i + 1} of ${total}`, !!part?.signed);
    // A signed copy is a scan of the printed blank: it carries its own QR.
    const q = part && part.kind === "form" && !part.signed && !placed[pi].failed ? makeQr(part.qr) : null;
    if (q) stampFormCode(page, fonts, f, q, part?.qr, look);
    f.end();
  }

  out.setTitle(suggestFileName(meta).replace(/\.pdf$/i, ""));
  if (String(meta.workspace ?? "").trim()) out.setAuthor(String(meta.workspace).trim());
  if (String(meta.project ?? "").trim()) out.setSubject(String(meta.project).trim());
  if (meta.printedAt instanceof Date && !Number.isNaN(meta.printedAt.getTime())) {
    out.setCreationDate(meta.printedAt);
    out.setModificationDate(meta.printedAt);
  }

  const pdf = await out.save();
  // Each form's boxes on the package's pages.
  const fields: PackField[] = [];
  list.forEach((p, i) => {
    for (const b of boxes[i]) if (b.page >= 0 && b.page < placed[i].count) fields.push({ ...b, page: starts[i] - 1 + b.page, itemId: p.id });
  });
  return {
    pdf,
    fields,
    pages: total,
    toc: list.map((p, i) => ({ id: p.id, title: p.title, page: starts[i], pages: placed[i].count })),
    anchors: [
      "cover",
      ...owner.slice(0, S).map((pi, at) => `item:${list[pi].id}:${at - placed[pi].first}`),
      ...Array.from({ length: T }, (_, i) => `contents:${i}`),
      ...owner.slice(S).map((pi, j) => `item:${list[pi].id}${list[pi].signed ? ":signed" : ""}:${S + j - placed[pi].first}`),
    ],
  };
}
