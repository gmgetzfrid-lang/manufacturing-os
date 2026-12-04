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
import { applyStampToPdfDoc } from "@/lib/stamping";
import { publicOrigin } from "@/lib/publicOrigin";
import { assemblePackage, suggestFileName, type CoverPhoto, type PackPart, type KitTemplates } from "@/lib/packagePdf";
import { coverPhotos, marksToPages, workingPaths, type PackageKit, type PkgItem, type WoPackage } from "@/lib/woPackagesCore";
import { letterheadFor } from "@/lib/letterheadStore";
import { qrStyleFor } from "@/lib/workspaceQr";
import { stepOutWithDefaults } from "@/lib/stepOut";
import type { ScopeWO } from "@/lib/woIntake";
import type { ProjectType } from "@/lib/projectType";
import { listMaterials, type Material } from "@/lib/materials";
import { bomLinesFor, bomRows } from "@/lib/bom";
import { fillBom } from "@/lib/bomForm";

type Mime = PackPart["mime"];
const mimeOf = (m?: string | null, path?: string): Mime =>
  m === "image/jpeg" || /\.jpe?g$/i.test(path ?? "") ? "image/jpeg" : m === "image/png" || /\.png$/i.test(path ?? "") ? "image/png" : "application/pdf";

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

/** A library drawing at its CURRENT revision, stamped for the field (the
 *  verify QR and "check the current revision" footer, like a doc pack). */
export async function currentDrawing(documentId: string, who: { email?: string | null }): Promise<{ bytes: Uint8Array; versionId: string | null; rev: string | null; label: string }> {
  const { data: d } = await supabase.from("documents").select("id, document_number, title, name, current_version_id").eq("id", documentId).maybeSingle();
  const doc = d as { id: string; document_number: string | null; title: string | null; name: string | null; current_version_id: string | null } | null;
  if (!doc?.current_version_id) throw new Error("That drawing has no current file.");
  const { data: v } = await supabase.from("document_versions").select("id, file_url, revision_label").eq("id", doc.current_version_id).maybeSingle();
  const ver = v as { id: string; file_url: string | null; revision_label: string | null } | null;
  if (!ver?.file_url) throw new Error("That drawing has no current file.");
  const raw = await fetchStored(ver.file_url);
  const label = doc.document_number || doc.title || doc.name || "Drawing";
  try {
    const single = await PDFDocument.load(raw, { ignoreEncryption: true });
    await applyStampToPdfDoc(single, {
      sourceBytes: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
      userLabel: who.email?.split("@")[0] ?? undefined,
      email: who.email ?? undefined,
      timestamp: new Date(),
      watermarkText: "UNCONTROLLED - WORK PACKAGE",
      footerNotice: `${label} Rev ${ver.revision_label ?? "?"} at time of print - verify the current revision before use.`,
      verifyUrl: publicOrigin() ? `${publicOrigin()}/verify/${doc.id}?v=${ver.id}` : undefined,
    });
    return { bytes: await single.save(), versionId: ver.id, rev: ver.revision_label, label };
  } catch {
    // Not a PDF the stamper can open (an image drawing): as it is.
    return { bytes: raw, versionId: ver.id, rev: ver.revision_label, label };
  }
}

/** How many pages a library drawing's current file has (for the
 *  package's page numbers before it's printed). */
export async function drawingPages(documentId: string): Promise<number | null> {
  try {
    const { data: d } = await supabase.from("documents").select("current_version_id").eq("id", documentId).maybeSingle();
    const vid = (d as { current_version_id: string | null } | null)?.current_version_id;
    if (!vid) return null;
    const { data: v } = await supabase.from("document_versions").select("file_url").eq("id", vid).maybeSingle();
    const url = (v as { file_url: string | null } | null)?.file_url;
    if (!url) return null;
    const bytes = await fetchStored(url);
    return /\.pdf$/i.test(url.split("?")[0]) || (bytes[0] === 0x25 && bytes[1] === 0x50) ? await pagesOf(bytes, "application/pdf") : 1;
  } catch { return null; }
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

export interface BuildInput {
  orgId: string;
  projectId: string;
  projectName: string;
  workspace: string;
  logoUrl?: string | null;
  pkg: WoPackage;
  kit: PackageKit;
  tz?: string;
  who: { email?: string | null };
  /** Print the cover's QR (the package's own page). */
  withQr?: boolean;
  /** Use the signed copies in place of the blank forms (filing, or a preview). */
  signed?: boolean;
  /** The copy being filed: its cover says "Filed". A preview says what the package is. */
  filing?: boolean;
  /** Print the package's marks on it (default). Off for the viewer, which
   *  shows them as marks it can still change. */
  marks?: boolean;
  /** The package's work orders as the list has them: the step-out's facts start from them. */
  group?: ScopeWO[];
  /** The kind of project: the step-out names its phases for it. */
  projectType?: ProjectType | null;
  onStep?: (words: string) => void;
}
export interface Built {
  pdf: Uint8Array;
  pages: number;
  fileName: string;
  /** Drawings printed at a newer revision than the package had: the package
   *  is updated to them. */
  drawings: Array<{ id: string; versionId: string | null; rev: string | null }>;
  /** Items that couldn't be added, in words. */
  problems: string[];
  /** What each page is (Assembled.anchors), for the package's marks. */
  anchors: string[];
}

/** The package's PDF, in its order. */
export async function buildPackagePdf(input: BuildInput): Promise<Built> {
  const { pkg, kit } = input;
  const say = input.onStep ?? (() => undefined);
  const problems: string[] = [];
  const drawings: Built["drawings"] = [];
  const parts: PackPart[] = [];
  const formFile = new Map(kit.forms.map((f) => [f.id, f]));
  // Photos on the generated cover don't print again as pages (a kit's own
  // cover sheet has no room for them: they print as pages then).
  const onCover = kit.cover ? [] : coverPhotos(pkg.items);
  const coverIds = new Set(onCover.map((i) => i.id));
  // The materials register, read once for the bill of materials.
  let register: Material[] | null = null;
  const cover: CoverPhoto[] = [];
  for (const it of onCover) {
    try { cover.push({ bytes: await fetchStored(it.path!), mime: mimeOf(it.mime, it.path!) === "image/png" ? "image/png" : "image/jpeg", caption: it.title }); }
    catch (e) { problems.push(`${it.title} (cover photo): ${(e as Error).message}`); }
  }
  const drawingNos: string[] = [];
  let n = 0;
  for (const it of pkg.items) {
    if (coverIds.has(it.id)) continue;
    n++;
    say(`Adding ${it.title} (${n} of ${pkg.items.length - coverIds.size})`);
    try {
      if (it.kind === "form") {
        if (input.signed && it.signed) {
          parts.push({ id: it.id, title: it.title, kind: "form", signed: true, bytes: await fetchStored(it.signed.path), mime: mimeOf(it.signed.mime, it.signed.path) });
          continue;
        }
        const f = it.formId ? formFile.get(it.formId) : undefined;
        if (!f) { problems.push(`${it.title}: the blank is no longer in the kit`); continue; }
        // A reference sheet never comes back, so it carries no code.
        const back = !it.ref && f.returns !== false;
        // The bill of materials: the register's lines for these work orders, as the register stands now.
        if (f.bom) {
          register ??= await listMaterials(input.projectId).then((r) => r.rows).catch((e) => { problems.push(`${it.title}: the materials register didn't load (${(e as Error).message}); printed blank`); return [] as Material[]; });
          const when = new Date().toLocaleDateString("en-US", { timeZone: input.tz, month: "short", day: "numeric", year: "numeric" });
          const filled = await fillBom(await fetchStored(f.path), { wo: pkg.wos.join(", "), equipment: pkg.equipment, project: input.projectName, date: when, by: input.who.email ?? "" }, bomRows(bomLinesFor(register, pkg.wos))).catch(() => null);
          if (filled) { parts.push({ id: it.id, title: it.title, kind: "form", bytes: filled.bytes, mime: "application/pdf", ...(back ? { qr: `pkgform:${pkg.key}:${it.id}` } : {}) }); continue; }
          problems.push(`${it.title}: no rows the app can fill on it; printed blank`);
        }
        parts.push({ id: it.id, title: it.title, kind: "form", bytes: await fetchStored(f.path), mime: "application/pdf", fields: f.fields, ...(back ? { qr: `pkgform:${pkg.key}:${it.id}` } : {}) });
      } else if (it.kind === "drawing" && it.documentId) {
        const d = await currentDrawing(it.documentId, input.who);
        if (d.versionId !== (it.versionId ?? null)) drawings.push({ id: it.id, versionId: d.versionId, rev: d.rev });
        drawingNos.push(d.label);
        parts.push({ id: it.id, title: `${d.label}${d.rev ? ` rev ${d.rev}` : ""}`, kind: "drawing", bytes: d.bytes, mime: "application/pdf" });
      } else {
        const path = it.signed?.path ?? it.path;
        if (!path) { problems.push(`${it.title}: no file`); continue; }
        parts.push({ id: it.id, title: it.title, kind: it.kind === "photo" ? "photo" : "file", bytes: await fetchStored(path), mime: mimeOf(it.signed?.mime ?? it.mime, path) });
      }
    } catch (e) {
      problems.push(`${it.title}: ${(e as Error).message}`);
    }
  }

  // The step-out: always page 2, with what the app knows filled in where it's blank.
  parts.unshift({
    id: "stepout", title: "Step-out", kind: "stepout", bytes: new Uint8Array(0), mime: "application/pdf",
    stepOut: stepOutWithDefaults(pkg.stepOut, { equipment: pkg.equipment, description: pkg.description, group: input.group, drawings: drawingNos }),
  });

  say("Putting the cover and contents together");
  const templates: KitTemplates = {};
  if (kit.cover) templates.cover = { bytes: await fetchStored(kit.cover.path), fields: kit.cover.fields };
  if (kit.toc) templates.toc = { bytes: await fetchStored(kit.toc.path), region: kit.toc.region };
  // The generated cover sits on the project's letterhead when it has one.
  // The project's own, else the workspace's (the company's letterhead, saved on another of its projects).
  const letterhead = kit.cover ? null : (await letterheadFor(input.orgId, input.projectId).catch(() => ({ lh: null }))).lh;
  let logo: { bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null = null;
  if (input.logoUrl && !kit.cover && !letterhead) {
    try {
      const res = await fetch(input.logoUrl);
      const type = res.headers.get("content-type") ?? "";
      if (res.ok && /png|jpe?g/.test(type)) logo = { bytes: new Uint8Array(await res.arrayBuffer()), mime: /png/.test(type) ? "image/png" : "image/jpeg" };
    } catch { /* the workspace name instead */ }
  }
  let landingUrl: string | null = null;
  let deskCode: string | null = null;
  if (input.withQr) {
    try {
      const c = await packageCodesWithDesk(input.projectId, [pkg.key]);
      landingUrl = packageUrl(c.codes[pkg.key]);
      deskCode = c.desk[pkg.key] ?? null;
    } catch (e) { problems.push(`The cover's QR: ${(e as Error).message}`); }
  }
  const qrStyle = await qrStyleFor(input.orgId);
  const meta = {
    workspace: input.workspace, project: input.projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description,
    printedAt: new Date(), timeZone: input.tz, logo, landingUrl, deskCode, qrStyle, projectType: input.projectType ?? null, preparedBy: input.who.email ?? undefined, letterhead, coverPhotos: cover,
    status: input.filing || pkg.status === "filed" ? "Filed" : pkg.status === "draft" ? "Draft" : pkg.status === "approved" ? "Approved" : "Issued",
  };
  const out = await assemblePackage(meta, parts, templates);
  // The marks drawn on it in the viewer, printed on their sheets.
  let pdf = out.pdf;
  const marks = input.marks === false ? {} : marksToPages(pkg.markups, out.anchors);
  if (Object.keys(marks).length) {
    say("Adding the marks");
    try { pdf = await (await import("@/lib/markupExport")).bakeMarkupIntoPdf(out.pdf, marks); }
    catch (e) { problems.push(`The marks on it: ${(e as Error).message}`); }
  }
  return { pdf, pages: out.pages, fileName: suggestFileName(meta), drawings, problems, anchors: out.anchors };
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
