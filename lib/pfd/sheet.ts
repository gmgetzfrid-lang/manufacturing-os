"use client";

// lib/pfd/sheet.ts - a PFD's file in the browser: its bytes and record
// (for the reader), and a piece of one sheet drawn on a canvas (for
// checking a claim against the drawing). The open drawing is kept while
// people check one claim after another.

import { docForViewing, fileBlob } from "@/lib/docOpen";
import { supabase } from "@/lib/supabase";
import type { Box } from "./vectors";

export interface PfdFile {
  docId: string;
  /** "1000-D-0001" or the title. */
  label: string;
  versionId: string | null;
  revision: string | null;
  bytes: Uint8Array;
  /** The revision on file now, when the file read is an older one (a map
   *  is checked against the revision it was read from). */
  newer?: string | null;
}

/** Something wrong with the drawing itself, in words written for people
 *  (shown as they are; trying again won't change it). */
export class PfdProblem extends Error {
  constructor(message: string) { super(message); this.name = "PfdProblem"; }
}

/** A drawing's file. With `versionId`, that revision of it (the one a map
 *  was read from), never quietly the newer one: its boxes and lines only
 *  line up with the sheet they were read off. */
export async function loadPfdFile(docId: string, versionId?: string | null): Promise<PfdFile> {
  const r = await docForViewing(docId);
  if (!r) throw new PfdProblem("This drawing is no longer on file, or you don't have access to it.");
  let fileUrl = r.version?.fileUrl ?? null;
  let id = r.version?.id ?? null;
  let revision = r.version?.revisionLabel || r.doc.rev || null;
  let newer: string | null | undefined;
  if (versionId && versionId !== id) {
    const { data, error } = await supabase.from("document_versions").select("id, file_url, revision_label").eq("id", versionId).eq("record_id", docId).maybeSingle();
    if (error) throw error;
    const v = data as { id: string; file_url: string | null; revision_label: string | null } | null;
    if (!v?.file_url) throw new PfdProblem(`The revision this was read from is no longer on file${revision ? ` (Rev ${revision} is now)` : ""}. Read the drawing again to check it.`);
    newer = revision;
    fileUrl = v.file_url; id = v.id; revision = v.revision_label || null;
  }
  if (!fileUrl) throw new PfdProblem("This document has no file to read.");
  let blob: Blob;
  try { blob = await fileBlob(fileUrl); }
  catch (e) {
    // lib/docOpen's short codes, said in words; an HTTP status as one.
    const m = (e as Error)?.message ?? "";
    if (m === "archived") throw new PfdProblem("This drawing's file is archived, so it can't be read.");
    if (m === "no link") throw new PfdProblem("This drawing's file couldn't be opened. It may have been removed.");
    const http = /^HTTP (\d{3})$/.exec(m);
    throw http ? Object.assign(new Error(m), { status: Number(http[1]) }) : e;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (!(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) throw new PfdProblem("The file is not a PDF. The app reads PDFs drawn in CAD.");
  return {
    docId,
    label: r.doc.documentNumber || r.doc.title || "the drawing",
    versionId: id,
    revision,
    bytes,
    ...(newer !== undefined ? { newer } : {}),
  };
}

type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage>; destroy: () => Promise<void> };
type PdfPage = {
  view: number[];
  getViewport: (o: { scale: number; offsetX?: number; offsetY?: number }) => { width: number; height: number };
  render: (o: { canvasContext: CanvasRenderingContext2D; viewport: unknown }) => { promise: Promise<void>; cancel: () => void };
};

let open: { docId: string; p: Promise<PdfDoc>; file: Promise<PfdFile> } | null = null;

/** The drawing, opened once for a run of checks: the revision the map was
 *  read from when `versionId` says which. */
export function openPfdSheets(docId: string, versionId?: string | null): Promise<PdfDoc> {
  const key = `${docId}|${versionId ?? ""}`;
  if (open?.docId === key) return open.p;
  const prev = open;
  const file = loadPfdFile(docId, versionId);
  const p = (async () => {
    const f = await file;
    const { pdfjs } = await import("react-pdf");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
    const { PDFJS_VERBOSITY } = await import("@/lib/pdfjsConfig");
    return (await pdfjs.getDocument({ data: f.bytes, verbosity: PDFJS_VERBOSITY }).promise) as unknown as PdfDoc;
  })();
  open = { docId: key, p, file };
  file.catch(() => undefined);
  p.catch(() => { if (open?.p === p) open = null; });
  if (prev) void prev.p.then((d) => d.destroy()).catch(() => undefined);
  return p;
}

/** The open drawing's record (which revision it is, and whether a newer
 *  one is on file). Null when none is open. */
export function openPfdFile(): Promise<PfdFile> | null {
  return open?.file ?? null;
}

/** Let the drawing go (the check panel closed). */
export function closePfdSheets() {
  const o = open;
  open = null;
  if (o) void o.p.then((d) => d.destroy()).catch(() => undefined);
}

/** A sheet's size in page points, from the drawing itself (maps read
 *  before the size was kept with them have none saved). */
export async function sheetSize(doc: PdfDoc, pageNo: number): Promise<[number, number]> {
  // The way the sheet is looked at (a page stored turned is upright here),
  // the space the reader's boxes are in.
  const v = (await doc.getPage(pageNo)).getViewport({ scale: 1 });
  return [v.width, v.height];
}

/** The most pixels one piece is drawn with (about 8 megapixels). */
const MOST_PIXELS = 8_000_000;

/** What a draw watches: `cancelled` when it's no longer wanted; `stop` is
 *  set here so the caller can end a draw part way. */
export interface DrawSignal { cancelled: boolean; stop?: () => void }

/** Draw the part of a sheet inside box (page points, from its top left)
 *  on the canvas, scale px per point, sharp on high-density screens.
 *  Drawn off screen and put on the canvas in one go: what the canvas
 *  showed stays until this piece is ready, and a draw that is no longer
 *  wanted never touches it (pdf.js refuses two draws on one canvas, which
 *  used to show "Couldn't open the drawing" when stepping on quickly).
 *  True when the canvas now shows this piece. */
export async function drawSheetPart(doc: PdfDoc, pageNo: number, box: Box, scale: number, canvas: HTMLCanvasElement, signal?: DrawSignal): Promise<boolean> {
  const page = await doc.getPage(pageNo);
  if (signal?.cancelled) return false;
  let dpr = Math.min(3, typeof window === "undefined" ? 1 : window.devicePixelRatio || 1);
  // A phone gives up on a canvas past a few million pixels: a big piece is
  // drawn less dense, never dropped.
  const px = (box[2] - box[0]) * (box[3] - box[1]) * scale * scale * dpr * dpr;
  if (px > MOST_PIXELS) dpr = Math.max(0.5, dpr * Math.sqrt(MOST_PIXELS / px));
  const s = scale * dpr;
  const w = Math.max(1, Math.round((box[2] - box[0]) * s)), h = Math.max(1, Math.round((box[3] - box[1]) * s));
  const off = document.createElement("canvas");
  off.width = w; off.height = h;
  const octx = off.getContext("2d");
  if (!octx) return false;
  octx.fillStyle = "#ffffff"; octx.fillRect(0, 0, w, h);
  const viewport = page.getViewport({ scale: s, offsetX: -box[0] * s, offsetY: -box[1] * s });
  const task = page.render({ canvasContext: octx, viewport });
  if (signal) signal.stop = () => { try { task.cancel(); } catch { /* already done */ } };
  // The off-screen canvas is emptied whatever happens: an iPhone frees a
  // canvas's memory late and has a hard cap on how much it holds.
  const drop = () => { off.width = 0; off.height = 0; };
  try { await task.promise; } catch (e) { drop(); if (signal?.cancelled) return false; throw e; }
  if (signal?.cancelled) { drop(); return false; }
  canvas.width = w; canvas.height = h;
  canvas.style.width = `${w / dpr}px`; canvas.style.height = `${h / dpr}px`;
  const ctx = canvas.getContext("2d");
  if (ctx) ctx.drawImage(off, 0, 0);
  drop();
  return !!ctx;
}
