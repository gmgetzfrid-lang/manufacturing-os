"use client";

// lib/pfd/sheet.ts - a PFD's file in the browser: its bytes and record
// (for the reader), and a piece of one sheet drawn on a canvas (for
// checking a claim against the drawing). The open drawing is kept while
// people check one claim after another.

import { docForViewing, fileBlob } from "@/lib/docOpen";
import type { Box } from "./vectors";

export interface PfdFile {
  docId: string;
  /** "1000-D-0001" or the title. */
  label: string;
  versionId: string | null;
  revision: string | null;
  bytes: Uint8Array;
}

export async function loadPfdFile(docId: string): Promise<PfdFile> {
  const r = await docForViewing(docId);
  if (!r?.version?.fileUrl) throw new Error("This document has no file to read.");
  const blob = await fileBlob(r.version.fileUrl);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new Error("The file is not a PDF.");
  return {
    docId,
    label: r.doc.documentNumber || r.doc.title || "the drawing",
    versionId: r.version.id ?? null,
    revision: r.version.revisionLabel || r.doc.rev || null,
    bytes,
  };
}

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy: () => Promise<void> };
type PdfPage = {
  view: number[];
  getViewport: (o: { scale: number; offsetX?: number; offsetY?: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void>; cancel: () => void };
};

let open: { docId: string; p: Promise<PdfDoc> } | null = null;

/** The drawing, opened once for a run of checks. */
export function openPfdSheets(docId: string): Promise<PdfDoc> {
  if (open?.docId === docId) return open.p;
  const prev = open;
  const p = (async () => {
    const f = await loadPfdFile(docId);
    const { pdfjs } = await import("react-pdf");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const { PDFJS_VERBOSITY } = await import("@/lib/pdfjsConfig");
    return (await pdfjs.getDocument({ data: f.bytes, verbosity: PDFJS_VERBOSITY }).promise) as unknown as PdfDoc;
  })();
  open = { docId, p };
  p.catch(() => { if (open?.p === p) open = null; });
  if (prev) void prev.p.then((d) => d.destroy()).catch(() => undefined);
  return p;
}

/** Let the drawing go (the check panel closed). */
export function closePfdSheets() {
  const o = open;
  open = null;
  if (o) void o.p.then((d) => d.destroy()).catch(() => undefined);
}

/** Draw the part of a sheet inside box (page points, from its top left)
 *  on the canvas, scale px per point, sharp on high-density screens. */
export async function drawSheetPart(doc: PdfDoc, pageNo: number, box: Box, scale: number, canvas: HTMLCanvasElement, signal?: { cancelled: boolean }): Promise<void> {
  const page = await doc.getPage(pageNo);
  if (signal?.cancelled) return;
  const dpr = Math.min(3, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  const s = scale * dpr;
  const w = Math.max(1, Math.round((box[2] - box[0]) * s)), h = Math.max(1, Math.round((box[3] - box[1]) * s));
  canvas.width = w; canvas.height = h;
  canvas.style.width = `${w / dpr}px`; canvas.style.height = `${h / dpr}px`;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, w, h);
  const viewport = page.getViewport({ scale: s, offsetX: -box[0] * s, offsetY: -box[1] * s });
  await page.render({ canvasContext: ctx, viewport }).promise;
}
