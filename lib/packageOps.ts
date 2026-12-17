// lib/packageOps.ts - what the app does with a work order package in the
// browser: put its PDF together (cover, contents, the forms, drawings at
// their current revision, photos, the signed copies in the blanks' places),
// print it, and file it to the project's network folder.
//
// Filing writes the finished PDF straight into the folder when the browser
// can (Chrome and Edge: the folder is picked once per computer and
// remembered), else it downloads for the person to save there. The app
// then keeps only the path, and the working copies are deleted.

import { PDFDocument } from "pdf-lib";
import { supabase } from "@/lib/supabase";
import { getSignedUrlForPath, deleteFile } from "@/lib/storage";
import { publicOrigin } from "@/lib/publicOrigin";
import { workingPaths, type PkgItem, type WoPackage } from "@/lib/woPackagesCore";
import { letterheadFor } from "@/lib/letterheadStore";
import { qrStyleFor } from "@/lib/workspaceQr";
import { listMaterials } from "@/lib/materials";
import { stepOutUnit } from "@/lib/stepOutKnown";
import { buildPackageCore, type BuildDeps, type BuildInput, type Built, type DrawingFile } from "@/lib/packageBuild";

export type { BuildInput, Built } from "@/lib/packageBuild";

async function authToken(): Promise<string> {
  const { data: { session } } = await supabase.auth.getSession();
  if (!session?.access_token) throw new Error("Sign in again.");
  return session.access_token;
}

/** A stored file's bytes. */
export async function fetchStored(path: string): Promise<Uint8Array> {
  const url = /^(https?:|blob:)/.test(path) ? path : await getSignedUrlForPath(path, 600);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`A file couldn't be fetched (HTTP ${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}

/** A library drawing's current file, as the signed-in person may read it. */
async function browserDrawing(documentId: string): Promise<DrawingFile> {
  const { data: d } = await supabase.from("documents").select("id, document_number, title, name, current_version_id").eq("id", documentId).maybeSingle();
  const doc = d as { id: string; document_number: string | null; title: string | null; name: string | null; current_version_id: string | null } | null;
  if (!doc?.current_version_id) throw new Error("That drawing has no current file.");
  const { data: v } = await supabase.from("document_versions").select("id, file_url, revision_label").eq("id", doc.current_version_id).maybeSingle();
  const ver = v as { id: string; file_url: string | null; revision_label: string | null } | null;
  if (!ver?.file_url) throw new Error("That drawing has no current file.");
  return { id: doc.id, label: doc.document_number || doc.title || doc.name || "Drawing", versionId: ver.id, rev: ver.revision_label, path: ver.file_url };
}

/** How many pages a library drawing's current file has (for the
 *  package's page numbers before it's printed). Read once a visit per
 *  drawing, and a drawing that can't be read isn't fetched again. */
const pageCounts = new Map<string, Promise<number | null>>();
export function drawingPages(documentId: string): Promise<number | null> {
  let p = pageCounts.get(documentId);
  if (!p) {
    p = (async () => {
      try {
        const d = await browserDrawing(documentId);
        const bytes = await fetchStored(d.path);
        return /\.pdf$/i.test(d.path.split("?")[0]) || (bytes[0] === 0x25 && bytes[1] === 0x50) ? await pagesOf(bytes, "application/pdf") : 1;
      } catch { return null; }
    })();
    pageCounts.set(documentId, p);
  }
  return p;
}

/** The QR codes for packages' covers (the project's printed-packages link),
 *  and the short code printed under each for a computer ("301470-K7Q4MD"). */
export async function packageCodesWithDesk(projectId: string, keys: string[]): Promise<{ codes: Record<string, string>; desk: Record<string, string | null> }> {
  const res = await fetch("/api/package-returns/codes", {
    method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${await authToken()}` },
    body: JSON.stringify({ projectId, keys }),
  });
  const b = (await res.json().catch(() => null)) as { codes?: Record<string, string>; desk?: Record<string, string | null>; error?: string } | null;
  if (!res.ok || !b?.codes) throw new Error(b?.error || "The packages' QR codes couldn't be made.");
  return { codes: b.codes, desk: b.desk ?? {} };
}
/** The QR codes for packages' covers. */
export async function packageCodes(projectId: string, keys: string[]): Promise<Record<string, string>> {
  return (await packageCodesWithDesk(projectId, keys)).codes;
}
/** Whether the address in a package's QR opens the package page for someone
 *  who scans it (no account, no session): asked of it once a visit
 *  (app/api/public/ping). Not reachable: it's behind a sign-in (Vercel's
 *  deployment protection), it doesn't exist, or it's a version of the app
 *  without the package page (production before the update). */
export interface QrCheck { ok: boolean; host: string }
let qrChecked: Promise<QrCheck> | null = null;
export function checkQrLands(): Promise<QrCheck> {
  if (typeof window === "undefined") return Promise.resolve({ ok: true, host: "" });
  qrChecked ??= (async () => {
    const origin = publicOrigin() || window.location.origin;
    const host = origin.replace(/^https?:\/\//, "");
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    try {
      const r = await fetch(`${origin}/api/public/ping`, { mode: "cors", credentials: "omit", cache: "no-store", signal: ctl.signal });
      const b = (await r.json().catch(() => null)) as { packagePage?: boolean } | null;
      return { ok: r.ok && !!b?.packagePage, host };
    } catch { return { ok: false, host }; }
    finally { clearTimeout(t); }
  })();
  return qrChecked;
}
export const packageUrl = (code: string) => `${publicOrigin() || (typeof window !== "undefined" ? window.location.origin : "")}/r/${code}`;

/** How the app reads what a package needs: as the person signed in. */
function browserDeps(logoUrl?: string | null): BuildDeps {
  return {
    fetchStored,
    drawing: browserDrawing,
    materials: (projectId) => listMaterials(projectId).then((r) => r.rows),
    letterhead: (orgId, projectId) => letterheadFor(orgId, projectId).then((r) => r.lh),
    qrStyle: (orgId) => qrStyleFor(orgId),
    codes: async (projectId, key) => {
      const c = await packageCodesWithDesk(projectId, [key]);
      return { url: packageUrl(c.codes[key]), desk: c.desk[key] ?? null };
    },
    logo: async () => {
      if (!logoUrl) return null;
      try {
        const res = await fetch(logoUrl);
        const type = res.headers.get("content-type") ?? "";
        if (res.ok && /png|jpe?g/.test(type)) return { bytes: new Uint8Array(await res.arrayBuffer()), mime: /png/.test(type) ? "image/png" : "image/jpeg" };
      } catch { /* the workspace name instead */ }
      return null;
    },
    bakeMarks: async (pdf, marks) => (await import("@/lib/markupExport")).bakeMarkupIntoPdf(pdf, marks),
    unit: stepOutUnit,
  };
}

/** The package's PDF, in its order (lib/packageBuild does the work). */
export function buildPackagePdf(input: BuildInput): Promise<Built> {
  return buildPackageCore(input, browserDeps(input.logoUrl));
}

/** Pages a stored file has (for the list), or 1 when it can't be read. */
export async function pagesOf(bytes: Uint8Array, mime: string): Promise<number> {
  if (mime !== "application/pdf") return 1;
  try { return (await PDFDocument.load(bytes, { ignoreEncryption: true })).getPageCount(); } catch { return 1; }
}

/** The printer dialog for a PDF, from a click (no new tab, no download):
 *  printed from a hidden frame. Safari prints a PDF frame blank, so there
 *  it opens in a tab of its own (allowed: it's the click), where Print is.
 *  A browser that doesn't show PDFs itself (a company setting that saves
 *  every PDF instead) would download it, so there the pages are drawn and
 *  printed as pictures. */
export function printPdf(pdf: Uint8Array): Promise<void> {
  const nav = navigator as Navigator & { pdfViewerEnabled?: boolean };
  if (nav.pdfViewerEnabled === false) return printAsPages(pdf);
  printInFrame(pdf);
  return Promise.resolve();
}
/** About 200 dots an inch, and no side over 4,000 pixels (big drawings). */
const PRINT_DPI = 200;
async function printAsPages(pdf: Uint8Array): Promise<void> {
  const { pdfjs } = await import("react-pdf");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const { PDFJS_VERBOSITY } = await import("@/lib/pdfjsConfig");
  const doc = await pdfjs.getDocument({ data: pdf.slice(), verbosity: PDFJS_VERBOSITY }).promise;
  const imgs: string[] = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const one = page.getViewport({ scale: 1 });
      const vp = page.getViewport({ scale: Math.min(PRINT_DPI / 72, 4000 / Math.max(one.width, one.height)) });
      const c = document.createElement("canvas");
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const ctx = c.getContext("2d");
      if (!ctx) throw new Error("This browser couldn't draw the pages to print.");
      ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
      imgs.push(`<img alt="" src="${c.toDataURL("image/jpeg", 0.92)}">`);
      page.cleanup();
    }
  } finally { void doc.destroy(); }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  frame.srcdoc = `<!doctype html><html><head><style>@page{margin:0}html,body{margin:0}img{display:block;width:100%;height:auto;break-after:page}img:last-child{break-after:auto}</style></head><body>${imgs.join("")}</body></html>`;
  frame.onload = () => {
    frame.contentWindow?.focus(); frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 300_000);
  };
  document.body.appendChild(frame);
}
function printInFrame(pdf: Uint8Array) {
  const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
  const safari = /^((?!chrome|chromium|crios|fxios|edg|android).)*safari/i.test(navigator.userAgent);
  if (safari) { window.open(url, "_blank"); setTimeout(() => URL.revokeObjectURL(url), 300_000); return; }
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  frame.onload = () => {
    try { frame.contentWindow?.focus(); frame.contentWindow?.print(); }
    catch { window.open(url, "_blank"); }
    setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 300_000);
  };
  frame.src = url;
  document.body.appendChild(frame);
}
export function download(pdf: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ── The network folder (File System Access, where the browser has it) ──

type Perm = "granted" | "denied" | "prompt";
interface DirHandle {
  name: string;
  queryPermission?: (o: { mode: "readwrite" }) => Promise<Perm>;
  requestPermission?: (o: { mode: "readwrite" }) => Promise<Perm>;
  getFileHandle: (name: string, o: { create: boolean }) => Promise<{ createWritable: () => Promise<{ write: (b: Blob) => Promise<void>; close: () => Promise<void> }> }>;
}
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: "readwrite" }) => Promise<DirHandle> };

/** Whether this browser can write straight into a folder. */
export const canWriteToFolder = () => typeof window !== "undefined" && typeof (window as PickerWindow).showDirectoryPicker === "function";

const IDB = "mfgos-folders";
function idb(): Promise<IDBDatabase> {
  return new Promise((ok, no) => {
    const r = indexedDB.open(IDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("handles");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
}
async function idbGet<T>(key: string): Promise<T | undefined> {
  const db = await idb();
  return new Promise((ok) => { const q = db.transaction("handles").objectStore("handles").get(key); q.onsuccess = () => ok(q.result as T | undefined); q.onerror = () => ok(undefined); });
}
async function idbSet(key: string, val: unknown): Promise<void> {
  const db = await idb();
  await new Promise<void>((ok) => { const t = db.transaction("handles", "readwrite"); t.objectStore("handles").put(val, key); t.oncomplete = () => ok(); t.onerror = () => ok(); });
}

/** The project's folder on this computer, with permission to write: the
 *  one picked before, or picked now (call from the click itself). Null when
 *  the browser can't, or the person cancels. */
export async function projectFolder(projectId: string, opts: { pickNew?: boolean } = {}): Promise<DirHandle | null> {
  if (!canWriteToFolder()) return null;
  const key = `packages:${projectId}`;
  let dir = opts.pickNew ? undefined : await idbGet<DirHandle>(key).catch(() => undefined);
  if (dir) {
    const p = (await dir.queryPermission?.({ mode: "readwrite" })) ?? "granted";
    if (p === "granted" || (await dir.requestPermission?.({ mode: "readwrite" })) === "granted") return dir;
  }
  try {
    dir = await (window as PickerWindow).showDirectoryPicker!({ id: "wo-packages", mode: "readwrite" });
  } catch { return null; }
  await idbSet(key, dir).catch(() => undefined);
  return dir;
}
export async function rememberedFolderName(projectId: string): Promise<string | null> {
  if (!canWriteToFolder()) return null;
  return (await idbGet<DirHandle>(`packages:${projectId}`).catch(() => undefined))?.name ?? null;
}

/** Write the PDF into the folder. */
export async function writeToFolder(dir: DirHandle, fileName: string, pdf: Uint8Array): Promise<void> {
  const fh = await dir.getFileHandle(fileName, { create: true });
  const w = await fh.createWritable();
  await w.write(new Blob([pdf as BlobPart], { type: "application/pdf" }));
  await w.close();
}

/** Delete a filed package's working copies (photos, files, signed scans).
 *  Kit forms and library drawings are never touched. */
export async function deleteWorkingCopies(pkg: WoPackage): Promise<{ deleted: number; failed: number }> {
  let deleted = 0, failed = 0;
  for (const p of workingPaths(pkg)) {
    try { await deleteFile(p); deleted++; } catch { failed++; }
  }
  return { deleted, failed };
}

/** The items after a print or a filing: drawings now at the revision printed. */
export function withDrawings(items: PkgItem[], drawings: Built["drawings"]): PkgItem[] {
  if (!drawings.length) return items;
  const by = new Map(drawings.map((d) => [d.id, d]));
  return items.map((i) => { const d = by.get(i.id); return d ? { ...i, versionId: d.versionId, rev: d.rev } : i; });
}
