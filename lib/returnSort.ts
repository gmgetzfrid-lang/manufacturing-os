// returnSort - files filled in on a computer, dropped all at once on a
// package's page, each sorted to its form.
//
// Every blank the app prints (and every "Get the blank" PDF) carries its
// form's code, "pkgform:<package>:<form item>", three ways: the small QR,
// the same code as white text beside it, and in the file's keywords. A copy
// filled in and saved, or printed to PDF, keeps the text; a scan off a
// copier keeps the QR. So, in order:
//   1. the code in each page's text (a PDF that holds several forms is
//      split, a piece per form; pages with no code become one more piece
//      to ask about);
//   2. the code in the file's keywords (the whole file);
//   3. the QR, where this browser can read one (each page of a PDF, or the
//      picture);
//   4. the file's name against the forms' titles ("Closure checklist.pdf");
//   5. else it asks which form it is.
// Nothing is sent from here: the sorted files wait to be checked, and the
// project team still checks each one before it goes in the package.

export interface SortForm { id: string; title: string }
export interface Sorted {
  file: File;
  /** The form it's for; null: ask. */
  formId: string | null;
  /** How it was matched, in a few words for the list. */
  how: string;
  /** Its code is for another package (that package's key). */
  otherKey?: string;
}

const CODE = /pkgform:([^:\n]{1,60}):(it_[a-z0-9]{1,40})/;

/** The form code in some text, if there's one. Text run together (a PDF
 *  whose letters come one by one) can carry on past the code: with the
 *  package's form ids given, the id is the known one it starts with. */
export function formCodeIn(text: string | null | undefined, ids?: Iterable<string>): { key: string; itemId: string } | null {
  if (!text) return null;
  const m = CODE.exec(text) ?? CODE.exec(text.replace(/\s+/g, ""));
  if (!m) return null;
  const key = m[1].trim();
  let itemId = m[2];
  if (ids) {
    const known = [...ids].filter((id) => itemId.startsWith(id)).sort((a, b) => b.length - a.length)[0];
    if (known) itemId = known;
  }
  return key ? { key, itemId } : null;
}

const words = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]{2,5}$/, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter((w) => w.length > 1 && !/^\d+$/.test(w));

/** The form a file's name names: every word of a title in the name, or
 *  most of them with no other form close. Null when it's not clear. */
export function matchByName(name: string, forms: SortForm[]): SortForm | null {
  const have = new Set(words(name));
  if (!have.size) return null;
  const scored = forms.map((f) => {
    const w = [...new Set(words(f.title))];
    const hit = w.filter((x) => have.has(x)).length;
    return { f, all: w.length > 0 && hit === w.length, share: w.length ? hit / w.length : 0, hit };
  });
  const full = scored.filter((s) => s.all).sort((a, b) => b.hit - a.hit);
  // Two titles both in full: the longer one ("Closure checklist" over "Closure").
  if (full.length === 1 || (full.length > 1 && full[0].hit > full[1].hit)) return full[0].f;
  if (full.length) return null;
  const best = scored.filter((s) => s.share >= 0.6 && s.hit >= 2).sort((a, b) => b.share - a.share);
  return best.length === 1 || (best.length > 1 && best[0].share > best[1].share) ? best[0].f : null;
}

/** A PDF's pages grouped by the form code on each: a piece per form, in the
 *  order they first come, and the pages with no code as one more piece
 *  (null). One code on every page with one: the whole file is that form. */
export function groupPages(codes: Array<string | null>): Array<{ code: string | null; pages: number[] }> {
  const order: Array<string | null> = [];
  const by = new Map<string | null, number[]>();
  codes.forEach((c, i) => {
    if (!by.has(c)) { by.set(c, []); order.push(c); }
    by.get(c)!.push(i);
  });
  const coded = order.filter((c) => c !== null);
  // One form and some pages without a code (a sheet added to it): all one file.
  if (coded.length <= 1) return [{ code: coded[0] ?? null, pages: codes.map((_, i) => i) }];
  const out: Array<{ code: string | null; pages: number[] }> = coded.map((c) => ({ code: c, pages: by.get(c)! }));
  if (by.has(null)) out.push({ code: null, pages: by.get(null)! });
  return out;
}

type QrReader = { detect: (src: CanvasImageSource) => Promise<Array<{ rawValue?: string }>> };
/** The browser's QR reader, where it has one (not every browser does). */
function qrReader(): QrReader | null {
  if (typeof window === "undefined" || !("BarcodeDetector" in window)) return null;
  try { return new (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => QrReader }).BarcodeDetector({ formats: ["qr_code"] }); }
  catch { return null; }
}
async function qrCodeIn(reader: QrReader, src: CanvasImageSource): Promise<string | null> {
  try { return (await reader.detect(src)).map((f) => f.rawValue ?? "").find((v) => formCodeIn(v)) ?? null; }
  catch { return null; }
}

const MAX_PAGES = 60;

/** Each page's form code (its text, else its QR) and the file's keywords. */
async function pdfCodes(bytes: Uint8Array, ids: string[]): Promise<{ pages: Array<string | null>; keywords: string | null; byQr: boolean }> {
  const { pdfjs } = await import("react-pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const { PDFJS_VERBOSITY } = await import("@/lib/pdfjsConfig");
  const doc = await pdfjs.getDocument({ data: bytes.slice(), verbosity: PDFJS_VERBOSITY }).promise;
  const pages: Array<string | null> = [];
  let keywords: string | null = null;
  let byQr = false;
  try {
    const info = (await doc.getMetadata().catch(() => null))?.info as { Keywords?: unknown } | undefined;
    keywords = typeof info?.Keywords === "string" ? info.Keywords : null;
    const reader = qrReader();
    for (let i = 1; i <= Math.min(doc.numPages, MAX_PAGES); i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent().catch(() => null);
      const bits = ((tc?.items ?? []) as Array<{ str?: string }>).map((t) => t.str ?? "");
      let found = formCodeIn(bits.join("\n"), ids) ?? formCodeIn(bits.join(""), ids);
      if (!found && reader) {
        // No text (a scan): the QR, drawn about 150 dots an inch.
        const vp = page.getViewport({ scale: 2 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.min(4000, Math.round(vp.width)); canvas.height = Math.min(4000, Math.round(vp.height));
        const ctx = canvas.getContext("2d");
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport: vp, canvas } as Parameters<typeof page.render>[0]).promise.catch(() => undefined);
          const raw = await qrCodeIn(reader, canvas);
          found = formCodeIn(raw, ids);
          if (found) byQr = true;
        }
        canvas.width = 0; canvas.height = 0;
      }
      pages.push(found ? `${found.key}:${found.itemId}` : null);
      page.cleanup();
    }
  } finally { void doc.destroy(); }
  return { pages, keywords, byQr };
}

/** Some of a PDF's pages as a file of their own (typed-in fields and marks kept). */
async function piece(bytes: Uint8Array, pages: number[], name: string): Promise<File> {
  // The PDF library comes only now, when a file really has to be split: the
  // page a crew opens on a phone never pays for it.
  const { PDFDocument } = await import("pdf-lib");
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  // Typed-in values live in the form's fields, which don't come along with
  // the pages: drawn onto the pages first.
  try { if (src.getForm().getFields().length) src.getForm().flatten({ updateFieldAppearances: true }); } catch { /* the pages as they are */ }
  const out = await PDFDocument.create();
  for (const p of await out.copyPages(src, pages)) out.addPage(p);
  return new File([(await out.save()) as BlobPart], name, { type: "application/pdf" });
}

const base = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, "");

/** One dropped file, sorted: a piece per form it holds. */
export async function sortFile(file: File, pkgKey: string, forms: SortForm[]): Promise<Sorted[]> {
  const known = new Map(forms.map((f) => [f.id, f]));
  const verdict = (f: File, code: string | null, how: string): Sorted => {
    if (!code) {
      const byName = matchByName(f.name, forms);
      return byName ? { file: f, formId: byName.id, how: "Matched by its file name" } : { file: f, formId: null, how: "No form code found" };
    }
    const [key, itemId] = [code.slice(0, code.lastIndexOf(":")), code.slice(code.lastIndexOf(":") + 1)];
    if (key !== pkgKey) return { file: f, formId: null, how: `Its code is for another package (WO ${key})`, otherKey: key };
    if (!known.has(itemId)) return { file: f, formId: null, how: "That form isn't in the package any more" };
    return { file: f, formId: itemId, how };
  };

  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let read: Awaited<ReturnType<typeof pdfCodes>>;
    try { read = await pdfCodes(bytes, forms.map((f) => f.id)); }
    catch { return [verdict(file, null, "")]; }
    const groups = groupPages(read.pages);
    const how = read.byQr ? "Matched by the QR on it" : "Matched by the form's code";
    if (groups.length === 1) {
      const g = groups[0];
      if (g.code) return [verdict(file, g.code, how)];
      const kw = formCodeIn(read.keywords, known.keys());
      return [verdict(file, kw ? `${kw.key}:${kw.itemId}` : null, "Matched by the form's code")];
    }
    // Several forms in one file: a file for each.
    const out: Sorted[] = [];
    for (const g of groups) {
      const title = g.code ? known.get(g.code.slice(g.code.lastIndexOf(":") + 1))?.title : null;
      const name = `${base(file.name)} - ${g.code ? (title ?? "form") : "other pages"}.pdf`.replace(/[\\/:*?"<>|]+/g, " ");
      let f: File;
      try { f = await piece(bytes, g.pages, name); }
      catch { return [verdict(file, null, "")]; }
      const pp = `${g.pages.length === 1 ? "page" : "pages"} ${pageWords(g.pages)} of ${file.name}`;
      out.push(g.code ? verdict(f, g.code, `${how}, ${pp}`) : { file: f, formId: null, how: `No form code on ${pp}` });
    }
    return out;
  }

  // A picture: its QR, where the browser reads one; else its name.
  const reader = qrReader();
  if (reader && typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file);
      const raw = await qrCodeIn(reader, bmp);
      bmp.close();
      const c = formCodeIn(raw, known.keys());
      if (c) return [verdict(file, `${c.key}:${c.itemId}`, "Matched by the QR on it")];
    } catch { /* by its name */ }
  }
  return [verdict(file, null, "")];
}

/** "1-3, 5" for pages 0, 1, 2 and 4. */
export function pageWords(pages: number[]): string {
  const out: string[] = [];
  for (let i = 0; i < pages.length; i++) {
    let j = i;
    while (j + 1 < pages.length && pages[j + 1] === pages[j] + 1) j++;
    out.push(j > i ? `${pages[i] + 1}-${pages[j] + 1}` : `${pages[i] + 1}`);
    i = j;
  }
  return out.join(", ");
}
