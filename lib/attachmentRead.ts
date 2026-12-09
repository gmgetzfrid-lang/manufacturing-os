// lib/attachmentRead.ts — SERVER-ONLY. Read what the asker attached to a
// question, so the AI sees all of it.
//
// What went wrong before (Dec 9): three filled-in welding procedures (16
// pages) came through as 4 page pictures in all, the third file never at
// all, and on the server those pictures had every typed value missing (the
// PDF doesn't carry its Arial; see lib/pdfFonts). The AI told the asker his
// forms were blank and kept asking for values printed on them.
//
// Now every PDF page's own words are read, laid out in rows like the page
// ("Welding Processes | SMAW | Types | Manual"), and the page pictures are
// shared across every file (each file's first pages first) so no attachment
// is left out. Pictures are drawn with the bundled fonts.

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET } from "@/lib/r2";
import { ensurePdfPolyfills } from "@/lib/knowledgeText";
import { pdfRenderOptions } from "@/lib/pdfFonts";
import type { AiCallImage } from "@/lib/ai/providerCall";

export interface AttachmentRef {
  id: string;
  kind: "image" | "pdf";
  name: string;
  path: string;
  size: number;
  mediaType: string;
}

export interface AttachmentReading {
  /** Page pictures and photos, in the order the note below names them. */
  images: AiCallImage[];
  /** "image 1 = WPS.pdf page 1; image 2 = …" */
  imageLabels: string[];
  /** Every page's words, file by file. Empty when nothing had words. */
  text: string;
  /** One line per file: its name, pages, and how it was read. */
  files: Array<{ name: string; pages: number; textPages: number; imagePages: number[]; carried: boolean }>;
}

export const MAX_ATTACHMENT_IMAGES = 12;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const MAX_PDF_PAGES_READ = 40;
const MAX_TEXT_PER_FILE = 24_000;
const MAX_TEXT_TOTAL = 60_000;
const RENDER_WIDTH = 1400;

type TextItem = { str?: string; transform?: number[]; width?: number };

/** A page's words in reading rows: items on one line joined left to right,
 *  a wide gap written " | " so a form's label and its value stay apart but
 *  on one line. Exported for tests. */
export function layoutPageText(items: TextItem[]): string {
  const words = items
    .filter((it) => typeof it.str === "string" && it.str.trim() !== "" && Array.isArray(it.transform))
    .map((it) => ({ s: it.str as string, x: it.transform![4], y: it.transform![5], w: Number(it.width ?? 0) }));
  if (words.length === 0) return "";
  words.sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<typeof words> = [];
  for (const w of words) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - w.y) <= 3) row.push(w);
    else rows.push([w]);
  }
  return rows.map((row) => {
    row.sort((a, b) => a.x - b.x);
    let out = "";
    let end: number | null = null;
    for (const w of row) {
      if (end !== null) {
        const gap = w.x - end;
        out += gap > 14 ? " | " : gap > 1.5 ? " " : "";
      }
      out += w.s;
      end = w.x + w.w;
    }
    return out.replace(/\s+/g, " ").replace(/( \| )+/g, " | ").trim();
  }).filter(Boolean).join("\n");
}

async function readBytes(path: string): Promise<Uint8Array> {
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: path }));
  return new Uint8Array(await new Response(obj.Body as ReadableStream).arrayBuffer());
}

/** How many pictures each file gets: shared evenly, in page order, any
 *  file's unused share passed on to the files with more pages. */
export function sharePictures(pageCounts: number[], budget = MAX_ATTACHMENT_IMAGES): number[] {
  const share = pageCounts.map(() => 0);
  let left = budget;
  let progress = true;
  while (left > 0 && progress) {
    progress = false;
    for (let i = 0; i < pageCounts.length && left > 0; i++) {
      if (share[i] < pageCounts[i]) { share[i]++; left--; progress = true; }
    }
  }
  return share;
}

/** Read attachments (this turn's first, then earlier ones carried in the
 *  conversation). Best effort: an unreadable file is named, never a reason
 *  the question fails. */
export async function readAttachments(
  attachments: Array<AttachmentRef & { carried?: boolean }>,
): Promise<AttachmentReading> {
  const out: AttachmentReading = { images: [], imageLabels: [], text: "", files: [] };
  type Open = {
    a: AttachmentRef & { carried?: boolean };
    pdf?: Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>;
    image?: AiCallImage;
    pages: number;
    text: string;
    textPages: number;
  };
  const opened: Open[] = [];
  for (const a of attachments) {
    try {
      if (a.kind === "image") {
        if (a.size > MAX_IMAGE_BYTES) { opened.push({ a, pages: 0, text: "", textPages: 0 }); continue; }
        const bytes = await readBytes(a.path);
        if (bytes.length > MAX_IMAGE_BYTES) { opened.push({ a, pages: 0, text: "", textPages: 0 }); continue; }
        const mediaType = /^image\/(png|jpeg|webp|gif)$/.test(a.mediaType) ? a.mediaType : "image/png";
        opened.push({ a, pages: 1, text: "", textPages: 0, image: { base64: Buffer.from(bytes).toString("base64"), mediaType } });
        continue;
      }
      ensurePdfPolyfills();
      const { getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(await readBytes(a.path), pdfRenderOptions());
      const pages = pdf.numPages;
      const texts: string[] = [];
      let textPages = 0;
      for (let p = 1; p <= Math.min(pages, MAX_PDF_PAGES_READ); p++) {
        try {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          const t = layoutPageText(tc.items as TextItem[]);
          if (t.replace(/\s/g, "").length >= 20) { texts.push(`--- page ${p} ---\n${t}`); textPages++; }
        } catch { /* page without a text layer */ }
      }
      let text = texts.join("\n");
      if (text.length > MAX_TEXT_PER_FILE) text = text.slice(0, MAX_TEXT_PER_FILE) + "\n[… rest of the file's text cut for length]";
      opened.push({ a, pdf, pages, text, textPages });
    } catch {
      opened.push({ a, pages: 0, text: "", textPages: 0 });
    }
  }

  // Pictures: shared across files. A file with no words gets its pictures
  // first (they are all there is to read).
  const order = opened.map((o, i) => i).sort((i, j) => Number(opened[i].textPages > 0) - Number(opened[j].textPages > 0));
  const shares = sharePictures(order.map((i) => opened[i].pages));
  const shareOf = new Map(order.map((i, k) => [i, shares[k]]));
  const imagePages = new Map<number, number[]>();
  const { renderPageAsImage } = await import("unpdf").catch(() => ({ renderPageAsImage: null as never }));
  for (let i = 0; i < opened.length; i++) {
    const o = opened[i];
    const pagesDrawn: number[] = [];
    if (o.image) {
      if (out.images.length < MAX_ATTACHMENT_IMAGES) {
        out.images.push(o.image);
        out.imageLabels.push(`image ${out.images.length} = ${o.a.name}`);
        pagesDrawn.push(1);
      }
    } else if (o.pdf && renderPageAsImage) {
      const n = shareOf.get(i) ?? 0;
      for (let p = 1; p <= Math.min(n, o.pages) && out.images.length < MAX_ATTACHMENT_IMAGES; p++) {
        try {
          const img = await renderPageAsImage(o.pdf, p, { width: RENDER_WIDTH, canvasImport: () => import("@napi-rs/canvas") });
          out.images.push({ base64: Buffer.from(img as ArrayBuffer).toString("base64"), mediaType: "image/png" });
          out.imageLabels.push(`image ${out.images.length} = ${o.a.name} page ${p}`);
          pagesDrawn.push(p);
        } catch { /* skip the page */ }
      }
    }
    imagePages.set(i, pagesDrawn);
  }

  let total = 0;
  const blocks: string[] = [];
  for (let i = 0; i < opened.length; i++) {
    const o = opened[i];
    out.files.push({ name: o.a.name, pages: o.pages, textPages: o.textPages, imagePages: imagePages.get(i) ?? [], carried: !!o.a.carried });
    if (!o.text) continue;
    const room = MAX_TEXT_TOTAL - total;
    if (room <= 200) { blocks.push(`=== ${o.a.name} === [text left out for length; read its page images]`); continue; }
    const t = o.text.length > room ? o.text.slice(0, room) + "\n[… cut for length]" : o.text;
    total += t.length;
    blocks.push(`=== ${o.a.name} (${o.pages} page${o.pages === 1 ? "" : "s"}) ===\n${t}`);
  }
  out.text = blocks.join("\n\n");
  return out;
}
