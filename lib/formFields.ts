// lib/formFields.ts
//
// FORM FIELDS: the boxes on a fillable PDF form (what each one is, where it
// sits) and the values put in them. pdf-lib only, so it runs in the browser
// and in node.
//
// Values go on a form two ways:
//   • fillFields: into the form's own fields by their exact names, before
//     the form is flattened (the package build). The form's own sizes and
//     boxes are used, so it prints the way the form was made to look.
//   • drawFields: onto a copy that's already flat (the blank a phone gets),
//     in the boxes read from it before it was flattened.
// A signature is a PNG (drawn with a finger or a mouse) put in its box.
// A box can also be placed anywhere on a page that has no fields at all
// (a scanned form): it's drawn the same way.

import {
  PDFDocument, PDFName, PDFRef, PDFString, PDFHexString, PDFTextField, PDFCheckBox, PDFDropdown,
  PDFOptionList, PDFRadioGroup, PDFSignature, StandardFonts, rgb,
  type PDFField, type PDFFont, type PDFImage, type PDFPage,
} from "pdf-lib";

export type FieldKind = "text" | "check" | "choice" | "radio" | "signature";
export type FillValue = string | boolean;
/** Answers in the order they read on the form: page by page, top to
 *  bottom, and boxes on one row (tops within 6 pt) left to right. An answer
 *  shown in more than one place goes by its first place. */
export function readingOrder<G extends { boxes: Array<Pick<FormBox, "page" | "x" | "y" | "h">> }>(groups: G[]): G[] {
  type B = G["boxes"][number];
  const top = (b: B) => b.y + b.h;
  const first = (g: G) => g.boxes.reduce<B | undefined>((a, b) => (!a || b.page < a.page || (b.page === a.page && top(b) > top(a)) ? b : a), undefined);
  const placed = groups.map((g) => ({ g, b: first(g) }));
  const items = placed.filter((x): x is { g: G; b: B } => !!x.b)
    .sort((p, q) => p.b.page - q.b.page || top(q.b) - top(p.b));
  const out: G[] = [];
  let row: typeof items = [];
  const flush = () => { out.push(...row.sort((p, q) => p.b.x - q.b.x).map((x) => x.g)); row = []; };
  for (const it of items) {
    if (row.length && (it.b.page !== row[0].b.page || Math.abs(top(row[0].b) - top(it.b)) > 6)) flush();
    row.push(it);
  }
  flush();
  // Nowhere on the form (shouldn't happen): last, as they came.
  return [...out, ...placed.filter((x) => !x.b).map((x) => x.g)];
}

/** Values by a field's full name. */
export type FillValues = Record<string, FillValue>;

/** One box on a form. A field shown in more than one place (or a radio
 *  button) is one box per place, all with the same name. */
export interface FormBox {
  /** The field's full name in the form: values go back by it. */
  name: string;
  kind: FieldKind;
  /** What to call it on screen: its tooltip, else its name made readable. */
  label: string;
  /** Page, 0 the first (of the file it was read from, or of the package). */
  page: number;
  /** Where it sits: PDF points from the page's bottom-left corner. */
  x: number; y: number; w: number; h: number;
  /** The choices of a "choice" or "radio". */
  options?: string[];
  /** A "radio": the choice this one button stands for. */
  option?: string;
  multiline?: boolean;
  maxLen?: number;
  /** One letter to a cell (maxLen cells across). */
  comb?: boolean;
  /** The form's own text size; 0 when it sizes to fit. */
  size?: number;
  /** A date goes in it (by its name), so a phone can offer Today. */
  date?: boolean;
  /** What it holds now (in a package: what's printed in it). */
  value?: FillValue;
}

/** A drawn signature: a PNG as a data URL, kept small. */
export const SIGNATURE_MAX = 120_000;
/** What a newly drawn signature is cut down to, so three or four fit on one
 *  form. Ones kept before this, up to SIGNATURE_MAX, still load. */
export const SIGNATURE_AIM = 40_000;
export type SignaturePng = `data:image/png;base64,${string}`;
export const isSignature = (v: unknown): v is SignaturePng =>
  typeof v === "string" && v.length <= SIGNATURE_MAX && /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);

export const isTruthy = (v: FillValue | undefined): boolean =>
  v === true || (typeof v === "string" && /^(y|yes|true|x|checked|on|1)$/i.test(v.trim()));

/** Whether a value says nothing (an empty box). */
export const isBlankValue = (v: FillValue | undefined): boolean => v === undefined || v === false || (typeof v === "string" && !v.trim());

/** Two values the same as printed (a check box's "Yes" and true are). */
export function sameValue(kind: FieldKind, a: FillValue | undefined, b: FillValue | undefined): boolean {
  if (kind === "check") return isTruthy(a) === isTruthy(b);
  return String(a ?? "") === String(b ?? "");
}

// ─── Reading the boxes ────────────────────────────────────────────────────

const HIDDEN = 1 << 1;
const NOVIEW = 1 << 5;
const TF = /(\d+(?:\.\d+)?)\s+Tf/;
const sizeIn = (da: string | undefined) => { const m = TF.exec(da ?? ""); return m ? Number(m[1]) : 0; };
const round = (n: number) => Math.round(n * 100) / 100;
/** "InspectorSignature_2" → "Inspector Signature 2". */
const readable = (s: string) => s.replace(/\[\d+\]/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_.]+/g, " ").replace(/\s+/g, " ").trim();
const SIGN = /\b(signature|sign|signed|sig|initials?)\b/i;
const NOT_SIGN = /\b(date|dated|name|print|printed|title|no|number)\b/i;
const DATE = /\b(date|dated)\b/i;

function labelOf(field: PDFField, name: string): string {
  try {
    const tip = field.acroField.dict.lookup(PDFName.of("TU"));
    if (tip instanceof PDFString || tip instanceof PDFHexString) {
      const t = tip.decodeText().replace(/\s+/g, " ").trim();
      if (t) return t.slice(0, 120);
    }
  } catch { /* no tooltip */ }
  return readable(name.split(".").pop() || name).slice(0, 120) || "Box";
}

function kindOf(field: PDFField, said: string): FieldKind | null {
  if (field instanceof PDFTextField) return SIGN.test(said) && !NOT_SIGN.test(said) ? "signature" : "text";
  if (field instanceof PDFCheckBox) return "check";
  if (field instanceof PDFRadioGroup) return "radio";
  if (field instanceof PDFDropdown || field instanceof PDFOptionList) return "choice";
  if (field instanceof PDFSignature) return "signature";
  return null;
}

function valueOf(field: PDFField): FillValue {
  try {
    if (field instanceof PDFTextField) return field.getText() ?? "";
    if (field instanceof PDFCheckBox) return field.isChecked();
    if (field instanceof PDFRadioGroup) return field.getSelected() ?? "";
    if (field instanceof PDFDropdown || field instanceof PDFOptionList) return field.getSelected()[0] ?? "";
  } catch { /* unreadable: empty */ }
  return "";
}

/** Every box someone can fill on the form, in reading order (page, then top
 *  to bottom, then left to right). Read-only fields, buttons and hidden
 *  boxes are left out. Never throws: a form that can't be read has none. */
export function readFormBoxes(doc: PDFDocument): FormBox[] {
  let fields: PDFField[];
  try { fields = doc.getForm().getFields(); } catch { return []; }
  if (!fields.length) return [];
  const pages = doc.getPages();
  const onPage = new Map<string, number>();
  const pageOf = new Map<string, number>();
  pages.forEach((p, i) => {
    pageOf.set(p.ref.toString(), i);
    try {
      const annots = p.node.Annots();
      if (!annots) return;
      for (let k = 0; k < annots.size(); k += 1) {
        const a = annots.get(k);
        if (a instanceof PDFRef) onPage.set(a.toString(), i);
      }
    } catch { /* no list */ }
  });
  const out: FormBox[] = [];
  for (const field of fields) {
    try {
      if (field.isReadOnly()) continue;
      const name = field.getName();
      if (!name) continue;
      const label = labelOf(field, name);
      const said = readable(`${label} ${name.split(".").pop() ?? ""}`);
      const kind = kindOf(field, said);
      if (!kind) continue;
      const options = field instanceof PDFRadioGroup || field instanceof PDFDropdown || field instanceof PDFOptionList
        ? field.getOptions().slice(0, 200) : undefined;
      const text = field instanceof PDFTextField ? field : null;
      const maxLen = text?.getMaxLength();
      const multiline = !!text?.isMultiline();
      const comb = !!text?.isCombed() && maxLen !== undefined && maxLen > 0;
      const value = valueOf(field);
      const own = sizeIn(field.acroField.getDefaultAppearance());
      let on = 0;
      for (const w of field.acroField.getWidgets()) {
        // A radio's buttons line up with its options, hidden ones too.
        let option: string | undefined;
        if (kind === "radio") {
          const v = w.getOnValue();
          if (v) { option = options?.[on] ?? v.decodeText(); on += 1; }
          if (option === undefined) continue;
        }
        if (w.getFlags() & (HIDDEN | NOVIEW)) continue;
        const r = w.getRectangle();
        const x = Math.min(r.x, r.x + r.width);
        const y = Math.min(r.y, r.y + r.height);
        const bw = Math.abs(r.width);
        const bh = Math.abs(r.height);
        if (![x, y, bw, bh].every(Number.isFinite) || bw < 2 || bh < 2) continue;
        const ref = doc.context.getObjectRef(w.dict);
        let page = ref ? onPage.get(ref.toString()) : undefined;
        if (page === undefined) {
          const P = w.P();
          if (P) page = pageOf.get(P.toString());
        }
        if (page === undefined) continue;
        out.push({
          name, kind, label, page, x: round(x), y: round(y), w: round(bw), h: round(bh),
          ...(options ? { options } : {}),
          ...(option !== undefined ? { option } : {}),
          ...(multiline ? { multiline } : {}),
          ...(maxLen !== undefined ? { maxLen } : {}),
          ...(comb ? { comb } : {}),
          size: sizeIn(w.getDefaultAppearance()) || own,
          ...(kind === "text" && DATE.test(said) ? { date: true } : {}),
          value,
        });
      }
    } catch { /* a broken field is left off */ }
  }
  const row = (b: FormBox) => Math.round((b.y + b.h) / 6);
  return out.sort((a, b) => a.page - b.page || row(b) - row(a) || a.x - b.x);
}

/** The boxes of a PDF file (none when it has no fields or can't be read). */
export async function formBoxesOf(bytes: Uint8Array): Promise<FormBox[]> {
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    return doc.isEncrypted ? [] : readFormBoxes(doc);
  } catch { return []; }
}

// ─── Words the standard font can print ────────────────────────────────────

const sets = new WeakMap<PDFFont, Set<number>>();
const LOOKALIKE: Record<string, string> = {
  "‐": "-", "‑": "-", "‒": "-", "−": "-", "′": "'", "″": "\"",
  "→": "->", "←": "<-", "↔": "<->", "⇒": "=>", "≤": "<=", "≥": ">=",
  "≠": "!=", "≈": "~", "μ": "µ", "Ω": "Ohm", "Ω": "Ohm", "✓": "X", "✔": "X",
};
let PICTO: RegExp | null = null;
try { PICTO = new RegExp("[\\p{Extended_Pictographic}\\u200d\\ufe0e\\ufe0f]", "gu"); } catch { PICTO = null; }

/** Text the font can print: a letter it lacks becomes its plain base letter
 *  (é stays, ő becomes o), else "?". Line breaks kept when `lines`. */
export function printable(font: PDFFont, raw: string, lines = false, cap = 4000): string {
  let set = sets.get(font);
  if (!set) { set = new Set(font.getCharacterSet()); sets.set(font, set); }
  let src = String(raw ?? "").normalize("NFC");
  if (PICTO) src = src.replace(PICTO, "");
  src = lines ? src.replace(/\r\n?/g, "\n").replace(/[^\S\n]+/g, " ") : src.replace(/\s+/g, " ");
  let out = "";
  for (const ch of src) {
    if (out.length >= cap) break;
    if (ch === "\n") { out += ch; continue; }
    const cp = ch.codePointAt(0) ?? 63;
    if (set.has(cp)) { out += ch; continue; }
    if (LOOKALIKE[ch]) { out += LOOKALIKE[ch]; continue; }
    const base = ch.normalize("NFKD").replace(/[̀-ͯ]/g, "");
    out += base && Array.from(base).every((c) => set!.has(c.codePointAt(0) ?? -1)) ? base : "?";
  }
  return lines ? out.replace(/[ ]+\n/g, "\n").trim() : out.trim();
}

/** Lines `text` takes at `size` in `width` (words wrap; a long word breaks). */
export function wrapLines(font: PDFFont, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  const fits = (t: string) => font.widthOfTextAtSize(t, size) <= width;
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const next = line ? `${line} ${word}` : word;
      if (fits(next)) { line = next; continue; }
      if (line) out.push(line);
      line = word;
      while (line.length > 1 && !fits(line)) {
        let cut = line.length - 1;
        while (cut > 1 && !fits(line.slice(0, cut))) cut -= 1;
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

// ─── Into the form's own fields ───────────────────────────────────────────

/** Something to draw on a page once the form is flattened: a signature in
 *  its box (a signature field holds no picture of its own). */
export interface DrawLater { page: number; x: number; y: number; w: number; h: number; png?: string; text?: string }

/** A text field's size, so the value fits its box: a size left at "auto",
 *  or too big for the box, gets a real one; a long line gets smaller (to
 *  6 pt), and so do lines that run past the bottom of a tall box. */
function sizeToFit(field: PDFTextField, value: string, font: PDFFont): void {
  if (field.isCombed()) return; // one letter to a cell: the cells set it
  const acro = field.acroField;
  const widgets = acro.getWidgets();
  let size = sizeIn(widgets[0]?.getDefaultAppearance()) || sizeIn(acro.getDefaultAppearance());
  const rect = widgets[0]?.getRectangle();
  const w = Math.abs(rect?.width ?? 0);
  const h = Math.abs(rect?.height ?? 0);
  const multi = field.isMultiline();
  const setSize = (n: number) => {
    size = Math.round(n * 10) / 10;
    const resize = (da: string) => da.replace(new RegExp(TF.source, "g"), `${size} Tf`);
    const own = acro.getDefaultAppearance();
    acro.setDefaultAppearance(own && TF.test(own) ? resize(own) : `/Helv ${size} Tf 0 g`);
    for (const wd of widgets) {
      const da = wd.getDefaultAppearance();
      if (da && TF.test(da)) wd.setDefaultAppearance(resize(da));
    }
  };
  if (!(size > 0) || (multi ? size > 24 : size > Math.max(14, h))) setSize(multi ? 10 : Math.min(12, Math.max(7, h * 0.6)));
  if (!value || w <= 8) return;
  const room = w - 4;
  if (!multi) {
    const wide = font.widthOfTextAtSize(value, size);
    if (wide > room) setSize(Math.max(6, (size * room) / wide));
    return;
  }
  let s = size;
  while (s > 6 && wrapLines(font, value, s, room).length * s * 1.16 > h - 2) s -= 0.5;
  if (s !== size) setSize(s);
}

/** Put values into the form's own fields by their exact names (the form
 *  must not be flattened yet). Signatures come back to draw on the page
 *  after flattening. `skipped`: names whose value the field wouldn't take
 *  (a choice that isn't one of its options). */
export function fillFields(doc: PDFDocument, values: FillValues | null | undefined, font: PDFFont): { later: DrawLater[]; skipped: string[] } {
  const later: DrawLater[] = [];
  const skipped: string[] = [];
  if (!values || !Object.keys(values).length) return { later, skipped };
  let fields: PDFField[];
  try { fields = doc.getForm().getFields(); } catch { return { later, skipped }; }
  let boxes: FormBox[] | null = null;
  const placesOf = (name: string) => (boxes ??= readFormBoxes(doc)).filter((b) => b.name === name);
  for (const field of fields) {
    let name: string;
    try { name = field.getName(); } catch { continue; }
    if (!Object.prototype.hasOwnProperty.call(values, name)) continue;
    const v = values[name];
    try {
      if (field.isReadOnly()) continue;
      if (field instanceof PDFTextField || field instanceof PDFSignature) {
        if (isSignature(v)) {
          if (field instanceof PDFTextField) field.setText(undefined);
          for (const b of placesOf(name)) later.push({ page: b.page, x: b.x, y: b.y, w: b.w, h: b.h, png: v });
          continue;
        }
        const multi = field instanceof PDFTextField && field.isMultiline();
        const s = typeof v === "string" ? printable(font, v, multi) : "";
        if (field instanceof PDFSignature) {
          if (s) for (const b of placesOf(name)) later.push({ page: b.page, x: b.x, y: b.y, w: b.w, h: b.h, text: s });
          continue;
        }
        const max = field.getMaxLength();
        const t = max !== undefined ? s.slice(0, max) : s;
        sizeToFit(field, t, font);
        field.setText(t || undefined);
      } else if (field instanceof PDFCheckBox) {
        if (isTruthy(v)) field.check(); else field.uncheck();
      } else if (field instanceof PDFRadioGroup) {
        const s = String(v ?? "");
        if (!s) field.clear();
        else if (field.getOptions().includes(s)) field.select(s);
        else skipped.push(name);
      } else if (field instanceof PDFDropdown) {
        const s = String(v ?? "");
        if (!s) field.clear();
        else if (field.getOptions().includes(s)) field.select(s);
        else if (field.isEditable()) field.select(printable(font, s));
        else skipped.push(name);
      } else if (field instanceof PDFOptionList) {
        const s = String(v ?? "");
        if (!s) field.clear();
        else if (field.getOptions().includes(s)) field.select(s);
        else skipped.push(name);
      }
    } catch { skipped.push(name); }
  }
  return { later, skipped };
}

// ─── Drawing on a page ────────────────────────────────────────────────────

const INK = rgb(0.05, 0.08, 0.16);
const PAPER = rgb(1, 1, 1);

function pngBytes(dataUrl: string): Uint8Array {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** A signature in its box: as big as fits, its foot on the box's line. */
function drawPicture(page: PDFPage, img: PDFImage, b: { x: number; y: number; w: number; h: number }): void {
  const pad = Math.min(2, b.w * 0.05, b.h * 0.08);
  const k = Math.min((b.w - pad * 2) / img.width, (b.h - pad * 2) / img.height);
  if (!(k > 0)) return;
  const w = img.width * k;
  const h = img.height * k;
  page.drawImage(img, { x: b.x + (b.w - w) / 2, y: b.y + pad, width: w, height: h });
}

/** Text in a box: one line in the middle, several from the top, or one
 *  letter to a cell. Smaller (to 6 pt) when it doesn't fit. */
function drawWords(page: PDFPage, font: PDFFont, b: { x: number; y: number; w: number; h: number; size?: number; multiline?: boolean; comb?: boolean; maxLen?: number }, raw: string): void {
  const multi = !!b.multiline;
  const s = printable(font, raw, multi);
  if (!s) return;
  let size = b.size && b.size > 0 && b.size <= (multi ? 24 : Math.max(14, b.h)) ? b.size : multi ? 10 : Math.min(12, Math.max(7, b.h * 0.6));
  const pad = 2;
  if (b.comb && b.maxLen && b.maxLen > 0) {
    const cell = b.w / b.maxLen;
    size = Math.min(size, cell * 1.1, b.h * 0.7);
    const y = b.y + (b.h - size * 0.7) / 2;
    Array.from(s.replace(/\n/g, " ")).slice(0, b.maxLen).forEach((ch, i) => {
      const cw = font.widthOfTextAtSize(ch, size);
      page.drawText(ch, { x: b.x + cell * i + (cell - cw) / 2, y, size, font, color: INK });
    });
    return;
  }
  const room = Math.max(4, b.w - pad * 2);
  if (!multi) {
    let one = s.replace(/\n/g, " ");
    const wide = font.widthOfTextAtSize(one, size);
    if (wide > room) size = Math.max(6, (size * room) / wide);
    // Still too long at the smallest size: what fits (the box is the limit).
    if (font.widthOfTextAtSize(one, size) > room) {
      let lo = 0;
      let hi = one.length;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (font.widthOfTextAtSize(one.slice(0, mid), size) <= room) lo = mid; else hi = mid - 1;
      }
      one = one.slice(0, lo);
    }
    page.drawText(one, { x: b.x + pad, y: b.y + (b.h - size * 0.7) / 2, size, font, color: INK });
    return;
  }
  let lines = wrapLines(font, s, size, room);
  while (size > 6 && lines.length * size * 1.16 > b.h - pad * 2) {
    size -= 0.5;
    lines = wrapLines(font, s, size, room);
  }
  const lead = size * 1.16;
  let y = b.y + b.h - pad - size * 0.82;
  for (const line of lines) {
    if (y < b.y - size * 0.2) break;
    page.drawText(line, { x: b.x + pad, y, size, font, color: INK });
    y -= lead;
  }
}

/** A tick in a check box. */
function drawTick(page: PDFPage, b: { x: number; y: number; w: number; h: number }): void {
  const s = Math.min(b.w, b.h);
  const cx = b.x + (b.w - s) / 2;
  const cy = b.y + (b.h - s) / 2;
  const t = Math.max(0.8, s * 0.11);
  page.drawLine({ start: { x: cx + s * 0.2, y: cy + s * 0.52 }, end: { x: cx + s * 0.42, y: cy + s * 0.26 }, thickness: t, color: INK });
  page.drawLine({ start: { x: cx + s * 0.42, y: cy + s * 0.26 }, end: { x: cx + s * 0.82, y: cy + s * 0.8 }, thickness: t, color: INK });
}

/** Paper over what's printed in a box (a value changed after it printed). */
function blankOut(page: PDFPage, b: { x: number; y: number; w: number; h: number }): void {
  const i = Math.min(1, b.w * 0.1, b.h * 0.1);
  page.drawRectangle({ x: b.x + i, y: b.y + i, width: Math.max(0, b.w - i * 2), height: Math.max(0, b.h - i * 2), color: PAPER });
}

/** Draw what must go on after flattening (signatures in their boxes), in
 *  the document's own font. */
export async function drawLater(doc: PDFDocument, items: DrawLater[]): Promise<void> {
  if (!items.length) return;
  const pages = doc.getPages();
  const pics = new Map<string, PDFImage | null>();
  let font: PDFFont | null = null;
  for (const it of items) {
    const page = pages[it.page];
    if (!page) continue;
    if (it.png) {
      if (!pics.has(it.png)) pics.set(it.png, await doc.embedPng(pngBytes(it.png)).catch(() => null));
      const img = pics.get(it.png);
      if (img) drawPicture(page, img, it);
    } else if (it.text) {
      font ??= await doc.embedFont(StandardFonts.Helvetica);
      drawWords(page, font, it, it.text);
    }
  }
}

/** A flat copy of a form (its fields already printed into it) with values
 *  drawn in the boxes read before it was flattened, and in boxes placed on
 *  a page with no fields. A value that's what's already printed is left
 *  alone; a changed one is papered over first. */
export async function drawFields(bytes: Uint8Array, boxes: FormBox[], values: FillValues): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  await drawFieldsOnDoc(doc, boxes, values);
  return doc.save();
}

/** The same, on a PDF that's already open. Nothing is read or saved here:
 *  the caller does each once when more goes on the same copy (the viewer's
 *  Download and Print, where the marks go over what's typed). */
export async function drawFieldsOnDoc(doc: PDFDocument, boxes: FormBox[], values: FillValues): Promise<void> {
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const pages = doc.getPages();
  const pics = new Map<string, PDFImage | null>();
  const pic = async (src: string) => {
    if (!pics.has(src)) pics.set(src, await doc.embedPng(pngBytes(src)).catch(() => null));
    return pics.get(src) ?? null;
  };
  for (const b of boxes) {
    if (!Object.prototype.hasOwnProperty.call(values, b.name)) continue;
    const v = values[b.name];
    const page = pages[b.page];
    if (!page || sameValue(b.kind, v, b.value)) continue;
    if (b.kind === "radio") {
      if (b.option !== undefined && b.value === b.option) blankOut(page, b);
      if (b.option !== undefined && v === b.option) {
        const r = Math.max(1, Math.min(b.w, b.h) * 0.28);
        page.drawCircle({ x: b.x + b.w / 2, y: b.y + b.h / 2, size: r, color: INK });
      }
      continue;
    }
    if (!isBlankValue(b.value)) blankOut(page, b);
    if (b.kind === "check") { if (isTruthy(v)) drawTick(page, b); continue; }
    if (isSignature(v)) {
      const img = await pic(v);
      if (img) drawPicture(page, img, b);
      continue;
    }
    if (typeof v === "string" && v.trim()) drawWords(page, font, b, v);
  }
}
