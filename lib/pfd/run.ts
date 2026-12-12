"use client";

// lib/pfd/run.ts - reads a PFD in the browser: pdf.js for the drawing's
// lines (no server, no AI key), the app's own OCR for its lettering, one
// word at a time. A five-sheet book takes a minute or two; it says how far
// it has got as it goes and can be stopped.

import { layerNames, pagePrims, type OpCodes } from "./vectors";
import { pageWords, readPage, type PfdPage } from "./read";
import { stackWords, type Canvas2D } from "./words";
import { mergeBook, type PfdBook } from "./book";
import { lineReader } from "@/lib/ocr";

export interface PfdProgress {
  /** Sheet being read (1-based) and how many. */
  page: number; pages: number;
  /** Words read on this sheet, of how many. */
  done: number; total: number;
  /** 0..1 for the whole book. */
  share: number;
}

/** Sheets read at most: a PFD book, not a drawing set. */
export const PFD_MAX_PAGES = 12;

export async function readPfd(bytes: Uint8Array, onProgress?: (p: PfdProgress) => void, signal?: AbortSignal): Promise<PfdBook> {
  const { pdfjs } = await import("react-pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const { PDFJS_VERBOSITY } = await import("@/lib/pdfjsConfig");
  const names = layerNames(bytes);
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: PDFJS_VERBOSITY }).promise;
  const pages = Math.min(doc.numPages, PFD_MAX_PAGES);
  const reader = await lineReader();
  const out: PfdPage[] = [];
  // One canvas for the whole read, sized again for each word (a phone
  // frees canvas memory late and caps how much it holds; a read makes
  // thousands of these). Words are read one at a time, so one is enough.
  const sheet = document.createElement("canvas");
  const make = (w: number, h: number) => { sheet.width = w; sheet.height = h; return sheet as unknown as Canvas2D; };
  try {
    for (let n = 1; n <= pages; n++) {
      if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
      const page = await doc.getPage(n);
      const ops = await page.getOperatorList();
      // The page the way it is looked at (a turned page upright).
      const up = page.getViewport({ scale: 1 });
      const prims = pagePrims(ops, pdfjs.OPS as unknown as OpCodes, page.view, (id) => names.get(id) ?? null, undefined, up.transform as number[]);
      const { parts, words } = pageWords(prims);
      for (let i = 0; i < words.length; i++) {
        if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
        const { canvas } = stackWords([words[i]], parts.strokes, make);
        const r = await reader.read(canvas as unknown as HTMLCanvasElement);
        words[i].text = r.text; words[i].conf = r.conf;
        if (i % 12 === 0) onProgress?.({ page: n, pages, done: i, total: words.length, share: (n - 1 + i / Math.max(1, words.length)) / pages });
      }
      out.push(readPage(n, [up.width, up.height], parts, words));
      page.cleanup();
    }
  } finally {
    sheet.width = 0; sheet.height = 0;
    await reader.done();
    void doc.destroy();
  }
  onProgress?.({ page: pages, pages, done: 1, total: 1, share: 1 });
  // Sheets past the first twelve are not read: the book says how many the
  // file has, so the card can say what was left out.
  return { ...mergeBook(out), sheetsInFile: doc.numPages };
}
