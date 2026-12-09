"use client";

// lib/ocr.ts - reading the words on a scanned page (a picture, no text in
// the PDF) with tesseract.js, served from /public/ocr (scripts/
// copy-ocr-files.mjs), never a CDN. The words come back like pdf.js's
// (lib/readSheet), in PDF points with the origin bottom-left, so
// lib/formLabels reads a scan the same way it reads a typed sheet.

import type { TextBit } from "@/lib/formLabels";

type OcrWord = { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } };
type OcrBlock = { paragraphs: Array<{ lines: Array<{ words: OcrWord[] }> }> };

// The reader's files, served by the app: nothing to cache in the
// browser's database.
const FILES = { workerPath: "/ocr/worker.min.js", corePath: "/ocr", langPath: "/ocr", gzip: true, cacheMethod: "none" } as const;

/** Reads one line of lettering at a time: for CAD drawings, where each word
 *  is drawn on its own small picture (lib/pfd/words). `done()` frees it. */
export async function lineReader(chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-/.,()#:'\"&%+") {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, { ...FILES });
  await worker.setParameters({ tessedit_pageseg_mode: "7" as never, tessedit_char_whitelist: chars });
  return {
    read: async (img: HTMLCanvasElement) => { const { data } = await worker.recognize(img); return { text: data.text.trim(), conf: data.confidence }; },
    done: () => worker.terminate(),
  };
}

/** The words on an image of a page `pageW` x `pageH` points. `onProgress`
 *  gets 0..1 while it reads. */
export async function ocrWords(image: HTMLCanvasElement, pageW: number, pageH: number, onProgress?: (p: number) => void): Promise<TextBit[]> {
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", 1, {
    ...FILES,
    logger: (m: { status: string; progress: number }) => { if (m.status === "recognizing text") onProgress?.(m.progress); },
  });
  try {
    const { data } = await worker.recognize(image, {}, { blocks: true });
    const sx = image.width / pageW;
    const sy = image.height / pageH;
    const out: TextBit[] = [];
    for (const b of (data.blocks ?? []) as unknown as OcrBlock[]) {
      for (const p of b.paragraphs) for (const l of p.lines) for (const w of l.words) {
        const t = w.text.trim();
        if (!t || w.confidence < 45) continue;
        const h = (w.bbox.y1 - w.bbox.y0) / sy;
        out.push({ str: t, x: w.bbox.x0 / sx, y: pageH - w.bbox.y1 / sy, w: (w.bbox.x1 - w.bbox.x0) / sx, h });
      }
    }
    return out;
  } finally {
    await worker.terminate();
  }
}
