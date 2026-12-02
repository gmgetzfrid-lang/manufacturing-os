// lib/brandQr.ts
//
// One QR look for everything the app prints or shows: the package cover,
// the verify code stamped on drawings, a form's code, labels and hold
// cards, the transmittal sheet, and the codes on screen. Rounded dots and
// softly rounded corner eyes in the workspace's colors (the dots dark
// enough for any camera, the eye centers in its second color, darkened
// until they still read), its logo on a white badge in the middle when the
// code is big enough and the logo is square enough to read there. The
// same shape in black when the workspace has no colors.
//
// Checked against two decoders (zxing and OpenCV) at print resolutions,
// blurred, tilted and dimmed: rounder eyes than these stop OpenCV finding
// them, and a hole bigger than about a sixteenth of the code costs more
// than error level Q should spend.

import { pushGraphicsState, popGraphicsState, rgb, type PDFDocument, type PDFImage, type PDFPage } from "pdf-lib";

export type QrLevel = "L" | "M" | "Q" | "H";
/** A QR's modules: n x n, row by row, 1 = dark. */
export interface QrCode { n: number; dark: Uint8Array }
/** A workspace's QR look: two inks (hex) and its logo as a PNG, when it has one. */
export interface QrStyle { color: string; eye: string; logo?: QrLogo | null }
export interface QrLogo { bytes: Uint8Array; width: number; height: number }

/** White modules around the code, inside its drawn size. */
export const QR_QUIET = 2;
/** The smallest size the logo goes in at (points or px): below it, the dots alone. */
export const QR_LOGO_MIN = 56;

// ─── Making the code ─────────────────────────────────────────────────────

type Create = (t: string, o?: { errorCorrectionLevel?: QrLevel }) => { modules: { size: number; data: Uint8Array } };
let creating: Promise<Create | null> | null = null;
function creator(): Promise<Create | null> {
  creating ??= import("qrcode").then(
    (m) => { const mod = m as unknown as { create?: Create; default?: { create?: Create } }; return mod.create ?? mod.default?.create ?? null; },
    () => null,
  );
  return creating;
}

/** A maker that works without waiting once loaded (for many codes in one
 *  document). Null for empty text or text too long for a code. */
export async function qrMaker(): Promise<(text: unknown, level?: QrLevel) => QrCode | null> {
  const create = await creator();
  const made = new Map<string, QrCode | null>();
  return (raw, level = "M") => {
    const t = String(raw ?? "").trim();
    if (!t || !create) return null;
    const k = `${level}|${t}`;
    if (!made.has(k)) {
      let code: QrCode | null = null;
      try { const q = create(t, { errorCorrectionLevel: level }); code = { n: q.modules.size, dark: q.modules.data }; } catch { code = null; }
      made.set(k, code);
    }
    return made.get(k) ?? null;
  };
}

/** One code. */
export async function qrCode(text: unknown, level: QrLevel = "M"): Promise<QrCode | null> {
  return (await qrMaker())(text, level);
}

/** The level for a code: Q when the logo will sit in it (it reads with a
 *  quarter of it gone), M otherwise (bigger dots at the same size). */
export function qrLevelFor(style: QrStyle | null | undefined, withLogo = true): QrLevel {
  return withLogo && logoReads(style?.logo) ? "Q" : "M";
}

// ─── The shape ───────────────────────────────────────────────────────────

/** A logo goes in the middle only when it's square enough to read there;
 *  a wide wordmark would shrink to an unreadable strip. */
export function logoReads(logo: { width: number; height: number } | null | undefined): boolean {
  if (!logo || !(logo.width > 0) || !(logo.height > 0)) return false;
  const ar = logo.width / logo.height;
  return ar >= 0.6 && ar <= 1.7;
}

/** Where things go, in modules (y down from the top-left module): the data
 *  dots, the three eyes' corners, and the logo's hole (whole modules,
 *  centered, about a sixteenth of the code, shaped like the logo). */
export function qrLayout(q: QrCode, logo?: { width: number; height: number } | null) {
  const n = q.n;
  let hw = 0, hh = 0;
  if (logo && logoReads(logo)) {
    const ar = logo.width / logo.height;
    const area = (n * 0.25) ** 2;
    hw = Math.min(Math.round(n * 0.3), Math.max(5, Math.round(Math.sqrt(area * ar))));
    hh = Math.min(Math.round(n * 0.3), Math.max(5, Math.round(area / hw)));
    if ((n - hw) % 2) hw += 1;
    if ((n - hh) % 2) hh += 1;
  }
  const hc = (n - hw) / 2, hr = (n - hh) / 2;
  const eye = (r: number, c: number) => (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const inHole = (r: number, c: number) => hw > 0 && r >= hr && r < hr + hh && c >= hc && c < hc + hw;
  const dots: Array<[number, number]> = [];
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) if (q.dark[r * n + c] && !eye(r, c) && !inHole(r, c)) dots.push([r, c]);
  }
  return {
    n,
    dots,
    eyes: [[0, 0], [0, n - 7], [n - 7, 0]] as Array<[number, number]>,
    hole: hw ? { r: hr, c: hc, w: hw, h: hh } : null,
  };
}

/** A rounded rectangle as an SVG path (y down from the top-left). */
export function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + k} ${y}h${w - 2 * k}q${k} 0 ${k} ${k}v${h - 2 * k}q0 ${k} ${-k} ${k}h${-(w - 2 * k)}q${-k} 0 ${-k} ${-k}v${-(h - 2 * k)}q0 ${-k} ${k} ${-k}z`;
}

// The proportions, in modules: a dot's corner, the eye's ring, white and center.
const DOT_R = 0.3, RING_R = 0.9, GAP_R = 0.55, CORE_R = 0.4, BADGE_R = 1.2, BADGE_PAD = 0.6;

/** The paths for a code laid out at m units per module, y down, the
 *  modules starting at (0, 0). */
function qrPaths(L: ReturnType<typeof qrLayout>, m: number) {
  const dots = L.dots.map(([r, c]) => roundRect(c * m, r * m, m, m, m * DOT_R)).join("");
  const rings = L.eyes.map(([r, c]) => roundRect(c * m, r * m, 7 * m, 7 * m, RING_R * m)).join("");
  const gaps = L.eyes.map(([r, c]) => roundRect((c + 1) * m, (r + 1) * m, 5 * m, 5 * m, GAP_R * m)).join("");
  const cores = L.eyes.map(([r, c]) => roundRect((c + 2) * m, (r + 2) * m, 3 * m, 3 * m, CORE_R * m)).join("");
  return { dots, rings, gaps, cores };
}

const BLACK_HEX = "#000000";

// ─── On paper (pdf-lib) ──────────────────────────────────────────────────

/** The look, ready for one PDF: its inks and its logo, embedded once. */
export interface PdfQrLook { color: ReturnType<typeof rgb>; eye: ReturnType<typeof rgb>; logo: PDFImage | null }

const hexRgb = (hex: string) => {
  const h = /^#?([0-9a-f]{6})$/i.exec(hex.trim())?.[1];
  return h ? rgb(parseInt(h.slice(0, 2), 16) / 255, parseInt(h.slice(2, 4), 16) / 255, parseInt(h.slice(4, 6), 16) / 255) : rgb(0, 0, 0);
};

/** The workspace's look for one document (its logo embedded once). */
export async function pdfQrLook(doc: PDFDocument, style: QrStyle | null | undefined): Promise<PdfQrLook> {
  let logo: PDFImage | null = null;
  if (style?.logo && logoReads(style.logo)) {
    try { logo = await doc.embedPng(style.logo.bytes); } catch { logo = null; }
  }
  return { color: hexRgb(style?.color ?? BLACK_HEX), eye: hexRgb(style?.eye ?? style?.color ?? BLACK_HEX), logo };
}

/** Draw a code `size` square with its bottom-left at (x, y), white behind
 *  it. The logo goes in when the look has one and the code is at least
 *  QR_LOGO_MIN across (and it was made at level Q: see qrLevelFor). */
export function drawQrPdf(page: PDFPage, q: QrCode, x: number, y: number, size: number, look?: PdfQrLook | null, opts?: { logo?: boolean }): void {
  const ink = look ?? { color: rgb(0, 0, 0), eye: rgb(0, 0, 0), logo: null };
  const logo = opts?.logo !== false && ink.logo && size >= QR_LOGO_MIN ? ink.logo : null;
  const L = qrLayout(q, logo);
  const m = size / (q.n + QR_QUIET * 2);
  const ox = x + QR_QUIET * m, oy = y + size - QR_QUIET * m;   // the modules' top-left
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  const p = qrPaths(L, m);
  page.pushOperators(pushGraphicsState());
  if (p.dots) page.drawSvgPath(p.dots, { x: ox, y: oy, color: ink.color });
  page.drawSvgPath(p.rings, { x: ox, y: oy, color: ink.color });
  page.drawSvgPath(p.gaps, { x: ox, y: oy, color: rgb(1, 1, 1) });
  page.drawSvgPath(p.cores, { x: ox, y: oy, color: ink.eye });
  page.pushOperators(popGraphicsState());
  if (logo && L.hole) {
    const bx = ox + L.hole.c * m, top = oy - L.hole.r * m, bw = L.hole.w * m, bh = L.hole.h * m;
    page.drawSvgPath(roundRect(0, 0, bw, bh, m * BADGE_R), { x: bx, y: top, color: rgb(1, 1, 1) });
    const pad = m * BADGE_PAD;
    const k = Math.min((bw - 2 * pad) / logo.width, (bh - 2 * pad) / logo.height);
    const w = logo.width * k, h = logo.height * k;
    page.drawImage(logo, { x: bx + (bw - w) / 2, y: top - bh + (bh - h) / 2, width: w, height: h });
  }
}

// ─── On screen and in HTML (SVG) ─────────────────────────────────────────

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" }[c]!));

/** The code as SVG markup (it scales to its box; white behind it). The
 *  logo goes in from `logoHref` (a URL or data URL) when the style has a
 *  logo that reads and `withLogo` isn't false. */
export function qrSvg(q: QrCode, style?: QrStyle | null, opts?: { logoHref?: string | null; withLogo?: boolean; title?: string }): string {
  const logo = opts?.withLogo !== false && opts?.logoHref && style?.logo && logoReads(style.logo) ? style.logo : null;
  const L = qrLayout(q, logo);
  const span = q.n + QR_QUIET * 2;
  const p = qrPaths(L, 1);
  const color = style?.color ?? BLACK_HEX, eye = style?.eye ?? color;
  let badge = "";
  if (logo && L.hole && opts?.logoHref) {
    const { r, c, w, h } = L.hole;
    const k = Math.min((w - 2 * BADGE_PAD) / logo.width, (h - 2 * BADGE_PAD) / logo.height);
    const lw = logo.width * k, lh = logo.height * k;
    badge = `<path d="${roundRect(c, r, w, h, BADGE_R)}" fill="#fff"/><image href="${esc(opts.logoHref)}" x="${c + (w - lw) / 2}" y="${r + (h - lh) / 2}" width="${lw}" height="${lh}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-QR_QUIET} ${-QR_QUIET} ${span} ${span}" shape-rendering="geometricPrecision" role="img" aria-label="${esc(opts?.title ?? "QR code")}">`
    + `<rect x="${-QR_QUIET}" y="${-QR_QUIET}" width="${span}" height="${span}" fill="#fff"/>`
    + (p.dots ? `<path d="${p.dots}" fill="${color}"/>` : "")
    + `<path d="${p.rings}" fill="${color}"/><path d="${p.gaps}" fill="#fff"/><path d="${p.cores}" fill="${eye}"/>`
    + badge + `</svg>`;
}

/** The logo as a data URL, for SVG and HTML. */
export function logoDataUrl(logo: QrLogo | null | undefined): string | null {
  if (!logo) return null;
  let s = "";
  for (let i = 0; i < logo.bytes.length; i += 0x8000) s += String.fromCharCode(...logo.bytes.subarray(i, i + 0x8000));
  return `data:image/png;base64,${typeof btoa === "function" ? btoa(s) : Buffer.from(logo.bytes).toString("base64")}`;
}

// ─── The workspace's look ────────────────────────────────────────────────

/** A PNG's size from its header; null when it isn't a PNG. */
export function pngSize(b: Uint8Array): { width: number; height: number } | null {
  if (b.length < 24 || b[0] !== 0x89 || b[1] !== 0x50 || b[2] !== 0x4e || b[3] !== 0x47) return null;
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  return { width: u32(16), height: u32(20) };
}
