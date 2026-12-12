// lib/brandQrPdf.ts
//
// The paper half of the app's one QR look (lib/brandQr has the shape and
// the on-screen half): draw a code into a PDF with pdf-lib. Kept apart so
// the screens that only show a code, and the app's frame, never load the
// PDF library.

import { pushGraphicsState, popGraphicsState, rgb, type PDFDocument, type PDFImage, type PDFPage } from "pdf-lib";
import { BADGE_PAD, BADGE_R, BLACK_HEX, QR_LOGO_MIN, QR_QUIET, logoReads, qrLayout, qrPaths, roundRect, type QrCode, type QrStyle } from "@/lib/brandQr";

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
