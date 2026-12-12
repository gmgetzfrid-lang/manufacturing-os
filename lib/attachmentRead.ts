// lib/attachmentRead.ts — SERVER-ONLY. Read what the asker attached to a
// question, so the AI sees all of it.
//
// What went wrong before (Dec 9): three filled-in welding procedures (16
// pages) came through as 4 page pictures in all, the third file never at
// all, and on the server those pictures had every typed value missing (the
// PDF doesn't carry its Arial; see lib/pdfFonts). The AI told the asker his
// forms were blank and kept asking for values printed on them.
//
// Now (Dec 10), the way the frontier assistants read a file:
//   • Claude gets each PDF WHOLE (Anthropic's document reading: every page's
//     words and its picture), plus Word, Excel, PowerPoint and text files as
//     their words, and is asked for the exact words behind each claim, so
//     the answer's proof opens the attached file at the page. Pages with no
//     words (scans, drawings) also get a sharp picture of our own.
//   • Other providers get every page's words laid out in rows like the page
//     ("Welding Processes | SMAW | Types | Manual"), the filled-in form
//     fields, and page pictures shared across the files (word-less pages
//     first), as before.
//   • Photos are sized to what the model can see and turned upright.
//   • Filled-in form fields (a fillable PDF's typed values live in the form,
//     not the page's text) are read and said beside the file, every time.

import { GetObjectCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET } from "@/lib/r2";
import { ensurePdfPolyfills } from "@/lib/knowledgeText";
import { pdfRenderOptions } from "@/lib/pdfFonts";
import { officeKind, readDocx, readPptx, readXlsx } from "@/lib/officeText";
import type { AiCallImage, AiCallDocument, AiProviderId } from "@/lib/ai/providerCall";

export type AttachmentKind = "image" | "pdf" | "file";

export interface AttachmentRef {
  id: string;
  kind: AttachmentKind;
  name: string;
  path: string;
  size: number;
  mediaType: string;
}

/** What was read off one attached file. */
export interface AttachedFile {
  name: string;
  path: string;
  kind: AttachmentKind;
  /** PDF pages, slides or sheets; 1 for a photo or a plain file. */
  pages: number;
  /** How many of them had words. */
  textPages: number;
  /** Filled-in form fields read off it (fillable PDFs). */
  formFields: number;
  /** Pages sent as pictures of our own (set when the pictures are drawn). */
  imagePages: number[];
  carried: boolean;
  /** Handed to the model whole: it reads every page itself. */
  whole: boolean;
  /** Why it couldn't be read, when it couldn't. */
  note?: string;
  /** What was left out however it was read, in plain words ("pages 151 to
   *  180 not read"). `whole` stays "sent to the model as a document". */
  cut?: string;
}

/** How one file really reached the model for an answer. */
export interface FileReadReport {
  /** It went as a document the model read itself. */
  whole: boolean;
  /** What was left out, in plain words, when something was. */
  cut?: string;
}

export interface PreparedAttachments {
  files: AttachedFile[];
  /** How each file was really read, in the order of `files`. readWhole:
   *  the model took the documents itself (false for a model that can't,
   *  and after it refused them). */
  report(readWhole: boolean): FileReadReport[];
  /** Every file's words (PDF rows and form fields, documents' paragraphs,
   *  sheets' rows), file by file. For the search-query writer and for
   *  models that don't read documents themselves. */
  text: string;
  /** The words of only the files NOT handed over whole (past the page
   *  budget, encrypted, or a kind read as words), for a model that gets
   *  the rest as documents. */
  restText: string;
  /** The filled-in form fields of the files read whole, said once more
   *  beside them in case a page picture leaves them out. */
  formText: string;
  /** The whole files, for a model that reads documents itself (Claude). */
  documents: Array<AiCallDocument & { path: string }>;
  /** Photos and page pictures for this answer, with what each one is.
   *  whole: the model reads `documents` itself, so only photos and pages
   *  with no words (scans, drawings) are drawn, sharp. Otherwise the
   *  files share the picture budget, word-less pages first. */
  pictures(opts: { whole: boolean; maxEdge: number; maxTokens: number }): Promise<{ images: AiCallImage[]; labels: string[] }>;
}

export const MAX_ATTACHMENT_IMAGES = 12;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_FILE_BYTES = 32 * 1024 * 1024;
const MAX_PDF_PAGES_READ = 150;
const MAX_TEXT_PER_FILE = 60_000;
const MAX_TEXT_TOTAL = 150_000;
/** Whole PDFs for Claude: pages and bytes across all files in one ask.
 *  A page costs about 3,000-4,500 tokens; 100 pages is about a dollar on
 *  the top models. Files past it are read the other way. */
const WHOLE_PAGE_BUDGET = 100;
const WHOLE_BYTES_BUDGET = 40 * 1024 * 1024;
/** Words handed to Claude as a text document, per file and in all. */
const WHOLE_TEXT_PER_FILE = 200_000;
const WHOLE_TEXT_TOTAL = 400_000;
/** Sharp pictures of word-less pages when files are read whole. */
const WHOLE_EXTRA_PICTURES = 6;

/** How big a picture each model can use (long edge in pixels, and its
 *  picture-token cap), so nothing is sent bigger than it will be read. */
export function pictureLimits(provider: AiProviderId, model: string): { maxEdge: number; maxTokens: number } {
  const id = model.trim().toLowerCase();
  if (provider === "anthropic") {
    // High-resolution reading arrived with Claude 4.7.
    const hiRes = /^claude-(opus-5|sonnet-5|haiku-5|fable|mythos|opus-4-[78])/.test(id);
    return hiRes ? { maxEdge: 2576, maxTokens: 4784 } : { maxEdge: 1568, maxTokens: 1568 };
  }
  if (provider === "openai") return { maxEdge: 2048, maxTokens: 6000 };
  return { maxEdge: 3072, maxTokens: 8000 };
}

/** Claude reads PDFs itself (every page's words and picture). */
export function readsDocumentsWhole(provider: AiProviderId): boolean {
  return provider === "anthropic";
}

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

type Widget = {
  subtype?: string; fieldType?: string; fieldName?: string; alternativeText?: string;
  fieldValue?: unknown; exportValue?: string; buttonValue?: string;
  checkBox?: boolean; radioButton?: boolean; rect?: number[];
};

/** A page's filled-in form fields, top to bottom, as "Label: value" lines.
 *  A fillable PDF keeps what was typed in its form, not in the page's
 *  words, so a reader of the words alone sees a blank form. Ticked boxes
 *  are listed; empty fields and unticked boxes are left out. Exported for
 *  tests. */
export function formFieldLines(annotations: Widget[]): string[] {
  const rows: Array<{ y: number; x: number; line: string }> = [];
  for (const a of annotations) {
    if (a.subtype !== "Widget" || !a.fieldType) continue;
    const label = (a.alternativeText || a.fieldName || "").replace(/\s+/g, " ").trim();
    const rect = Array.isArray(a.rect) ? a.rect : [0, 0, 0, 0];
    let value = "";
    if (a.fieldType === "Btn") {
      if (!a.checkBox && !a.radioButton) continue;
      const v = typeof a.fieldValue === "string" ? a.fieldValue : "";
      const on = a.checkBox
        ? !!v && v !== "Off" && (!a.exportValue || v === a.exportValue)
        : !!v && v !== "Off" && v === a.buttonValue;
      if (!on) continue;
      value = a.radioButton ? `chosen (${a.buttonValue ?? v})` : "ticked";
    } else {
      const v = a.fieldValue;
      value = Array.isArray(v) ? v.filter((x) => typeof x === "string").join(", ") : typeof v === "string" ? v : "";
      value = value.replace(/\s+/g, " ").trim();
      if (!value) continue;
    }
    rows.push({ y: rect[3] ?? 0, x: rect[0] ?? 0, line: label ? `${label}: ${value}` : value });
  }
  rows.sort((a, b) => b.y - a.y || a.x - b.x);
  const seen = new Set<string>();
  return rows.map((r) => r.line).filter((l) => (seen.has(l) ? false : (seen.add(l), true)));
}

/** Bigger than we read: thrown before the body is loaded into memory. */
class TooBig extends Error {}

/** The file's bytes. The size the browser sent is only a claim: the store's
 *  own size is checked before the body is read. */
async function readBytes(path: string, limit: number): Promise<Uint8Array> {
  const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: path }));
  if (typeof obj.ContentLength === "number" && obj.ContentLength > limit) {
    try { (obj.Body as { destroy?: () => void } | undefined)?.destroy?.(); } catch { /* nothing to close */ }
    throw new TooBig();
  }
  return new Uint8Array(await new Response(obj.Body as ReadableStream).arrayBuffer());
}

const count = (n: number) => n.toLocaleString("en-US");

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

/** Which pages of a file get its pictures: word-less pages first (scans
 *  and drawings, where a picture is all there is to read), then the rest
 *  in page order. Exported for tests. */
export function picturePages(pages: number, wordless: number[], count: number): number[] {
  const out: number[] = [];
  for (const p of wordless) if (out.length < count && p >= 1 && p <= pages && !out.includes(p)) out.push(p);
  for (let p = 1; p <= pages && out.length < count; p++) if (!out.includes(p)) out.push(p);
  return out;
}

/** The scale that fits a w×h picture inside both limits, never above
 *  `most` (1 = never enlarge; a PDF page measured in points renders at
 *  up to 4×). Exported for tests. */
export function fitScale(w: number, h: number, maxEdge: number, maxTokens: number, most = 1): number {
  if (!(w > 0 && h > 0)) return 1;
  let s = Math.min(most, maxEdge / Math.max(w, h));
  const tokens = (k: number) => Math.ceil((w * k) / 28) * Math.ceil((h * k) / 28);
  while (s > 0.02 && tokens(s) > maxTokens) s *= 0.97;
  return s;
}

/** A photo turned upright and sized to what the model can use. Small
 *  screenshots stay PNG (crisp words); anything else goes out as JPEG. */
async function normalizeImage(bytes: Uint8Array, mediaType: string, maxEdge: number, maxTokens: number): Promise<AiCallImage | null> {
  try {
    const sharp = (await import("sharp")).default;
    const img = sharp(bytes, { failOn: "none", limitInputPixels: 120_000_000 }).rotate();
    const meta = await img.metadata();
    // EXIF orientations 5-8 swap width and height once turned upright.
    const turned = (meta.orientation ?? 1) >= 5;
    const w = (turned ? meta.height : meta.width) ?? 0;
    const h = (turned ? meta.width : meta.height) ?? 0;
    if (!w || !h) return null;
    const s = fitScale(w, h, maxEdge, maxTokens);
    const sized = s < 1 ? img.resize(Math.max(1, Math.round(w * s)), Math.max(1, Math.round(h * s)), { fit: "inside" }) : img;
    const keepPng = mediaType === "image/png" && bytes.length <= 1.5 * 1024 * 1024 && s >= 1;
    const out = keepPng ? await sized.png().toBuffer() : await sized.jpeg({ quality: 88, mozjpeg: true }).toBuffer();
    return { base64: out.toString("base64"), mediaType: keepPng ? "image/png" : "image/jpeg" };
  } catch {
    // sharp missing or the picture unreadable: send it as it came, if the
    // model can take it.
    if (!/^image\/(png|jpeg|webp|gif)$/.test(mediaType) || bytes.length > 5 * 1024 * 1024) return null;
    return { base64: Buffer.from(bytes).toString("base64"), mediaType };
  }
}

/** A PDF with an /Encrypt entry can't be handed to Claude whole (the API
 *  refuses password-protected PDFs, even ones that only lock printing). */
function looksEncrypted(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes("/Encrypt");
}

type PdfDoc = Awaited<ReturnType<typeof import("unpdf")["getDocumentProxy"]>>;

interface Opened {
  a: AttachmentRef & { carried?: boolean };
  info: AttachedFile;
  bytes?: Uint8Array;
  pdf?: PdfDoc;
  /** Pages with almost no words: scans and drawings. */
  wordless: number[];
  text: string;
  forms: string;
}

async function openOne(a: AttachmentRef & { carried?: boolean }): Promise<Opened> {
  const info: AttachedFile = {
    name: a.name, path: a.path, kind: a.kind, pages: 0, textPages: 0, formFields: 0,
    imagePages: [], carried: !!a.carried, whole: false,
  };
  const o: Opened = { a, info, wordless: [], text: "", forms: "" };
  try {
    if (a.kind === "image") {
      if (a.size > MAX_IMAGE_BYTES) { info.note = "too big to read (pictures up to 8 MB)"; return o; }
      o.bytes = await readBytes(a.path, MAX_IMAGE_BYTES);
      info.pages = 1;
      return o;
    }
    if (a.size > MAX_FILE_BYTES) { info.note = "too big to read (files up to 32 MB)"; return o; }
    const bytes = await readBytes(a.path, MAX_FILE_BYTES);
    o.bytes = bytes;
    if (a.kind === "pdf") {
      ensurePdfPolyfills();
      const { getDocumentProxy } = await import("unpdf");
      // pdf.js may take ownership of the buffer it's given; keep our copy.
      const pdf = await getDocumentProxy(bytes.slice(), pdfRenderOptions());
      o.pdf = pdf;
      info.pages = pdf.numPages;
      const texts: string[] = [];
      const forms: string[] = [];
      for (let p = 1; p <= Math.min(pdf.numPages, MAX_PDF_PAGES_READ); p++) {
        try {
          const page = await pdf.getPage(p);
          const tc = await page.getTextContent();
          const t = layoutPageText(tc.items as TextItem[]);
          let fields: string[] = [];
          try { fields = formFieldLines((await page.getAnnotations()) as Widget[]); } catch { /* no form */ }
          if (fields.length > 0) {
            info.formFields += fields.length;
            forms.push(`page ${p}:\n${fields.join("\n")}`);
          }
          const hasWords = t.replace(/\s/g, "").length >= 20;
          if (hasWords) info.textPages++;
          else if (fields.length === 0) o.wordless.push(p);
          if (hasWords || fields.length > 0) {
            texts.push(`--- page ${p} ---\n${t}${fields.length > 0 ? `\n[filled-in form fields]\n${fields.join("\n")}` : ""}`);
          }
        } catch {
          o.wordless.push(p);
        }
      }
      if (pdf.numPages > MAX_PDF_PAGES_READ) {
        texts.push(`[pages ${MAX_PDF_PAGES_READ + 1}-${pdf.numPages} not read]`);
        info.cut = `pages ${MAX_PDF_PAGES_READ + 1} to ${pdf.numPages} not read`;
      }
      o.text = texts.join("\n");
      o.forms = forms.join("\n");
      return o;
    }
    // Word, PowerPoint, Excel, text.
    const kind = officeKind(a.name, a.mediaType);
    if (kind === "text") {
      const t = new TextDecoder("utf-8", { fatal: false }).decode(bytes).replace(/\u0000/g, "");
      o.text = t;
      info.pages = 1;
      info.textPages = t.trim() ? 1 : 0;
      return o;
    }
    if (kind === "docx" || kind === "pptx" || kind === "xlsx") {
      const r = kind === "docx" ? await readDocx(bytes) : kind === "pptx" ? await readPptx(bytes) : await readXlsx(bytes);
      o.text = r.text;
      info.pages = r.parts;
      info.textPages = r.partsWithText;
      if (r.cut) info.cut = r.cut;
      if (!r.text.trim()) info.note = "no words found in it";
      return o;
    }
    info.note = "a kind of file that isn't read (save it as PDF, Word, Excel or text)";
    return o;
  } catch (e) {
    info.note = info.note ?? (e instanceof TooBig
      ? `too big to read (${a.kind === "image" ? "pictures up to 8 MB" : "files up to 32 MB"})`
      : "couldn't be opened");
    return o;
  }
}

/** Read attachments (this turn's first, then earlier ones carried in the
 *  conversation). Best effort: an unreadable file is named, never a reason
 *  the question fails. */
export async function prepareAttachments(
  attachments: Array<AttachmentRef & { carried?: boolean }>,
): Promise<PreparedAttachments> {
  // Files download and open side by side; their order is kept.
  const opened = await Promise.all(attachments.map(openOne));
  const files = opened.map((o) => o.info);

  // Whole files for Claude, within the page and byte budget, in order.
  const documents: PreparedAttachments["documents"] = [];
  const formParts: string[] = [];
  // What the whole-file hand-over left out of a file, by its place in the list.
  const wholeCut = new Map<number, string>();
  {
    let pages = 0;
    let bytes = 0;
    let words = 0;
    for (const [i, o] of opened.entries()) {
      if (!o.bytes || o.info.note) continue;
      if (o.a.kind === "pdf" && o.pdf) {
        if (looksEncrypted(o.bytes)) continue;
        if (pages + o.info.pages > WHOLE_PAGE_BUDGET || bytes + o.bytes.length > WHOLE_BYTES_BUDGET) continue;
        pages += o.info.pages;
        bytes += o.bytes.length;
        documents.push({ kind: "pdf", title: o.a.name, base64: Buffer.from(o.bytes).toString("base64"), path: o.a.path });
        o.info.whole = true;
        if (o.forms) formParts.push(`=== ${o.a.name} ===\n${o.forms}`);
      } else if (o.a.kind === "file" && o.text.trim()) {
        const over = o.text.length > WHOLE_TEXT_PER_FILE;
        const t = over ? `${o.text.slice(0, WHOLE_TEXT_PER_FILE)}\n[… rest of the file not read]` : o.text;
        if (words + t.length > WHOLE_TEXT_TOTAL) continue;
        if (over) wholeCut.set(i, `only the first ${count(WHOLE_TEXT_PER_FILE)} characters read`);
        words += t.length;
        documents.push({ kind: "text", title: o.a.name, text: t, path: o.a.path });
        o.info.whole = true;
      }
    }
  }

  // Every file's words, for the query writer and for other models; and
  // the words of the files not handed over whole.
  const wordsOf = (list: Opened[]): { text: string; cut: Map<Opened, string> } => {
    let total = 0;
    const blocks: string[] = [];
    const cut = new Map<Opened, string>();
    for (const o of list) {
      if (!o.text) continue;
      const room = MAX_TEXT_TOTAL - total;
      if (room <= 200) {
        blocks.push(`=== ${o.a.name} === [words left out for length; read its pictures]`);
        cut.set(o, "its words were left out for length");
        continue;
      }
      let t = o.text.length > MAX_TEXT_PER_FILE ? `${o.text.slice(0, MAX_TEXT_PER_FILE)}\n[… rest of the file's words cut for length]` : o.text;
      if (t.length > room) t = `${t.slice(0, room)}\n[… cut for length]`;
      if (t !== o.text) cut.set(o, `only the first ${count(Math.min(o.text.length, MAX_TEXT_PER_FILE, room))} characters of its words read`);
      total += t.length;
      const size = o.a.kind === "pdf" ? ` (${o.info.pages} page${o.info.pages === 1 ? "" : "s"})` : "";
      blocks.push(`=== ${o.a.name}${size} ===\n${t}`);
    }
    return { text: blocks.join("\n\n"), cut };
  };
  const all = wordsOf(opened);
  const rest = wordsOf(opened.filter((o) => !o.info.whole));
  const report: PreparedAttachments["report"] = (readWhole) => opened.map((o, i) => {
    const whole = readWhole && o.info.whole;
    // Read as a document: what the hand-over itself left out, and for a
    // Word, Excel or PowerPoint file (handed over as its words) what its
    // reader skipped. A PDF goes as the file itself, so its reader's page
    // limit doesn't count. Read as words: what the reader skipped, and what
    // the length limit cut.
    const cuts = whole
      ? [o.a.kind === "file" ? o.info.cut : undefined, wholeCut.get(i)]
      : [o.info.cut, (readWhole ? rest : all).cut.get(o)];
    const said = cuts.filter(Boolean).join("; ");
    return { whole, ...(said ? { cut: said } : {}) };
  });

  const drawn = new Map<boolean, Promise<{ images: AiCallImage[]; labels: string[] }>>();
  const pictures: PreparedAttachments["pictures"] = (opts) => {
    const done = drawn.get(opts.whole);
    if (done) return done;
    const run = (async () => {
      for (const o of opened) o.info.imagePages = [];
      const images: AiCallImage[] = [];
      const labels: string[] = [];
      let renderPageAsImage: typeof import("unpdf")["renderPageAsImage"] | null = null;
      try { ({ renderPageAsImage } = await import("unpdf")); } catch { /* no renderer: photos only */ }
      const draw = async (o: Opened, p: number): Promise<boolean> => {
        if (!o.pdf || !renderPageAsImage) return false;
        try {
          const page = await o.pdf.getPage(p);
          const vp = page.getViewport({ scale: 1 });
          const width = Math.max(600, Math.round(vp.width * fitScale(vp.width, vp.height, opts.maxEdge, opts.maxTokens, 4)));
          const png = await renderPageAsImage(o.pdf, p, { width, canvasImport: () => import("@napi-rs/canvas") });
          images.push({ base64: Buffer.from(png as ArrayBuffer).toString("base64"), mediaType: "image/png" });
          labels.push(`image ${images.length} = ${o.a.name} page ${p}`);
          o.info.imagePages.push(p);
          return true;
        } catch {
          return false;
        }
      };
      // Photos first: each one is all there is of it.
      for (const o of opened) {
        if (o.a.kind !== "image" || !o.bytes || images.length >= MAX_ATTACHMENT_IMAGES) continue;
        const img = await normalizeImage(o.bytes, o.a.mediaType, opts.maxEdge, opts.maxTokens);
        if (!img) { o.info.note = o.info.note ?? "couldn't be read as a picture"; continue; }
        images.push(img);
        labels.push(`image ${images.length} = ${o.a.name}`);
        o.info.imagePages.push(1);
      }
      const pdfs = opened.filter((o) => o.pdf && (!opts.whole || !o.info.whole));
      if (opts.whole) {
        // Files read whole: Claude has every page already; only word-less
        // pages get a sharper picture of our own.
        let extra = 0;
        for (const o of opened.filter((x) => x.pdf && x.info.whole)) {
          for (const p of o.wordless) {
            if (extra >= WHOLE_EXTRA_PICTURES || images.length >= MAX_ATTACHMENT_IMAGES + WHOLE_EXTRA_PICTURES) break;
            if (await draw(o, p)) extra++;
          }
        }
      }
      // Files not read whole share what's left of the picture budget; a
      // file with no words gets its share first.
      const left = Math.max(0, MAX_ATTACHMENT_IMAGES - images.length);
      if (pdfs.length > 0 && left > 0) {
        const order = pdfs.map((_, i) => i).sort((i, j) => Number(pdfs[i].info.textPages > 0) - Number(pdfs[j].info.textPages > 0));
        const shares = sharePictures(order.map((i) => pdfs[i].info.pages), left);
        for (let k = 0; k < order.length; k++) {
          const o = pdfs[order[k]];
          for (const p of picturePages(o.info.pages, o.wordless, shares[k])) await draw(o, p);
        }
      }
      return { images, labels };
    })();
    drawn.set(opts.whole, run);
    return run;
  };

  return {
    files, report, text: all.text, restText: rest.text,
    formText: formParts.join("\n\n"), documents, pictures,
  };
}
