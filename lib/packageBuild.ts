// lib/packageBuild.ts - a work order package's PDF, put together the same
// way wherever it runs: the app (lib/packageOps: preview, print, file) and
// the server (the QR page's "See the latest package",
// lib/packageBuildServer). Each hands it its own ways to read the stored
// files, the drawings, the materials register, the letterhead and the QR
// look. No React, no browser session and no window in here, so a route can
// import it.
//
// The parts are fetched four at a time and put back in the package's order
// (one after another was most of a preview's wait).

import { PDFDocument } from "pdf-lib";
import { applyStampToPdfDoc } from "@/lib/stamping";
import { publicOrigin } from "@/lib/publicOrigin";
import { assemblePackage, suggestFileName, type CoverPhoto, type PackField, type PackPart, type KitTemplates } from "@/lib/packagePdf";
import { coverPhotos, marksToPages, type PackageKit, type WoPackage } from "@/lib/woPackagesCore";
import { craftsInForce, stepOutShown, stepOutWithDefaults, type CraftNames } from "@/lib/stepOut";
import { bomLinesFor, bomRows } from "@/lib/bom";
import { fillBom } from "@/lib/bomForm";
import type { ScopeWO } from "@/lib/woIntake";
import type { ProjectType } from "@/lib/projectType";
import type { Material } from "@/lib/materials";
import type { Letterhead } from "@/lib/letterhead";
import type { QrStyle } from "@/lib/brandQr";

export type Mime = PackPart["mime"];
export const mimeOf = (m?: string | null, path?: string): Mime =>
  m === "image/jpeg" || /\.jpe?g$/i.test(path ?? "") ? "image/jpeg" : m === "image/png" || /\.png$/i.test(path ?? "") ? "image/png" : "application/pdf";

/** A library drawing's current file, as the library has it. */
export interface DrawingFile { id: string; label: string; versionId: string; rev: string | null; path: string }

/** How the place it runs reads what a package needs. */
export interface BuildDeps {
  /** A stored file's bytes. */
  fetchStored(path: string): Promise<Uint8Array>;
  /** A library drawing's current file; throws words when there's none. */
  drawing(documentId: string): Promise<DrawingFile>;
  /** The project's materials register (the bill of materials is filled from it). */
  materials(projectId: string): Promise<Material[]>;
  /** The letterhead the generated cover sits on (the project's, else the workspace's). */
  letterhead(orgId: string, projectId: string): Promise<Letterhead | null>;
  /** The workspace's QR look. */
  qrStyle(orgId: string): Promise<QrStyle | null>;
  /** The cover's QR (the package's own page) and the short code under it. */
  codes(projectId: string, key: string): Promise<{ url: string; desk: string | null }>;
  /** The workspace's logo, for a generated cover with no letterhead. */
  logo(): Promise<{ bytes: Uint8Array; mime: "image/png" | "image/jpeg" } | null>;
  /** Marks drawn in the app, printed on their pages. Null where they can't be (no canvas). */
  bakeMarks: ((pdf: Uint8Array, marks: Record<number, object>) => Promise<Uint8Array>) | null;
  /** The unit the package's work is on, in words (lib/woClass knownUnit):
   *  the step-out's Unit when nobody typed one. */
  unit?(orgId: string, projectId: string, group: ScopeWO[]): Promise<string>;
}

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
  /** A copy to look at on a phone (the QR page): its cover says "View copy"
   *  and its drawings "UNCONTROLLED - VIEW COPY". */
  copy?: "view";
  /** The package's work orders as the list has them: the step-out's facts start from them. */
  group?: ScopeWO[];
  /** The kind of project: the step-out names its phases for it. */
  projectType?: ProjectType | null;
  /** The project's own names for the crafts on the step-out's crews (the
   *  site's, kept in the kit, when it has none). */
  crafts?: CraftNames | null;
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
  /** The boxes on its blank forms, where they are on its pages (to type
   *  into them in the viewer). */
  fields: PackField[];
}

/** A drawing at its current revision, stamped for the field: the verify QR
 *  and the "check the current revision" footer, like a document pack. A
 *  file the stamper can't open (an image drawing) goes in as it is. */
export async function stampDrawing(raw: Uint8Array, d: DrawingFile, o: { email?: string | null; userLabel?: string; qrStyle?: QrStyle | null; timeZone?: string; watermark: string }): Promise<Uint8Array> {
  try {
    const single = await PDFDocument.load(raw, { ignoreEncryption: true });
    await applyStampToPdfDoc(single, {
      sourceBytes: raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer,
      userLabel: o.userLabel ?? o.email?.split("@")[0] ?? undefined,
      email: o.email ?? undefined,
      timestamp: new Date(),
      timeZone: o.timeZone,
      watermarkText: o.watermark,
      footerNotice: `${d.label} Rev ${d.rev ?? "?"} at time of print - verify the current revision before use.`,
      verifyUrl: publicOrigin() ? `${publicOrigin()}/verify/${d.id}?v=${d.versionId}` : undefined,
      ...(o.qrStyle !== undefined ? { qrStyle: o.qrStyle } : {}),
    });
    return await single.save();
  } catch {
    return raw;
  }
}

/** Run jobs at most `limit` at a time; the answers come back in the jobs' order. */
export async function inOrder<T>(jobs: Array<() => Promise<T>>, limit = 4): Promise<T[]> {
  const out = new Array<T>(jobs.length);
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++;
      out[i] = await jobs[i]();
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, worker));
  return out;
}

type Piece = { part: PackPart; drawing?: Built["drawings"][number]; drawingNo?: string } | { problem: string } | null;

/** The package's PDF, in its order. */
export async function buildPackageCore(input: BuildInput, deps: BuildDeps): Promise<Built> {
  const { pkg, kit } = input;
  const say = input.onStep ?? (() => undefined);
  const view = input.copy === "view";
  const problems: string[] = [];
  const formFile = new Map(kit.forms.map((f) => [f.id, f]));
  // Photos on the generated cover don't print again as pages (a kit's own
  // cover sheet has no room for them: they print as pages then).
  const onCover = kit.cover ? [] : coverPhotos(pkg.items);
  const coverIds = new Set(onCover.map((i) => i.id));

  // What doesn't depend on the pages starts now, beside them.
  const qrStyleP = deps.qrStyle(input.orgId).catch(() => null);
  const letterheadP: Promise<Letterhead | null> = kit.cover ? Promise.resolve(null) : deps.letterhead(input.orgId, input.projectId).catch(() => null);
  // A kit cover or contents sheet that can't be read doesn't stop the
  // package: it's built with the app's own, and the copy says so.
  const coverP = kit.cover
    ? deps.fetchStored(kit.cover.path).then((bytes) => ({ bytes, fields: kit.cover!.fields }), () => { problems.push("The kit cover could not be read. The package was built without it."); return null; })
    : Promise.resolve(null);
  const tocP = kit.toc
    ? deps.fetchStored(kit.toc.path).then((bytes) => ({ bytes, region: kit.toc!.region }), () => { problems.push("The kit contents page could not be read. The package was built without it."); return null; })
    : Promise.resolve(null);
  const codesP = input.withQr && !view
    ? deps.codes(input.projectId, pkg.key).then((c) => ({ ok: true as const, ...c }), (e: unknown) => ({ ok: false as const, why: (e as Error).message }))
    : Promise.resolve(null);
  // The materials register, read once for every bill of materials in it.
  let register: Promise<Material[]> | null = null;
  const registerOnce = (title: string) => (register ??= deps.materials(input.projectId).catch((e) => {
    problems.push(`${title}: the materials register didn't load (${(e as Error).message}); printed blank`);
    return [] as Material[];
  }));
  // Stamped for who it's for: the field's print, or a phone's view copy.
  const stampFor = { email: input.who.email, timeZone: input.tz, watermark: view ? "UNCONTROLLED - VIEW COPY" : "UNCONTROLLED - WORK PACKAGE" };

  const cover: CoverPhoto[] = [];
  const coverJobs = onCover.map((it) => async () => {
    try { return { bytes: await deps.fetchStored(it.path!), mime: mimeOf(it.mime, it.path!) === "image/png" ? "image/png" as const : "image/jpeg" as const, caption: it.title }; }
    catch (e) { problems.push(`${it.title} (cover photo): ${(e as Error).message}`); return null; }
  });

  const items = pkg.items.filter((it) => !coverIds.has(it.id));
  let done = 0;
  const pieceJobs = items.map((it) => async (): Promise<Piece> => {
    try {
      if (it.kind === "form") {
        if (input.signed && it.signed) {
          return { part: { id: it.id, title: it.title, kind: "form", signed: true, bytes: await deps.fetchStored(it.signed.path), mime: mimeOf(it.signed.mime, it.signed.path) } };
        }
        const f = it.formId ? formFile.get(it.formId) : undefined;
        if (!f) return { problem: `${it.title}: the blank is no longer in the kit` };
        // A reference sheet never comes back, so it carries no code.
        const back = !it.ref && f.returns !== false;
        const blank = await deps.fetchStored(f.path);
        // The bill of materials: the register's lines for these work orders, as the register stands now.
        if (f.bom) {
          const when = new Date().toLocaleDateString("en-US", { timeZone: input.tz, month: "short", day: "numeric", year: "numeric" });
          const filled = await fillBom(blank, { wo: pkg.wos.join(", "), equipment: pkg.equipment, project: input.projectName, date: when, by: input.who.email ?? "" }, bomRows(bomLinesFor(await registerOnce(it.title), pkg.wos))).catch(() => null);
          if (filled) return { part: { id: it.id, title: it.title, kind: "form", bytes: filled.bytes, mime: "application/pdf", ...(back ? { qr: `pkgform:${pkg.key}:${it.id}` } : {}) } };
          problems.push(`${it.title}: no rows the app can fill on it; printed blank`);
        }
        return { part: { id: it.id, title: it.title, kind: "form", bytes: blank, mime: "application/pdf", fields: f.fields, ...(it.fill ? { fill: it.fill } : {}), ...(back ? { qr: `pkgform:${pkg.key}:${it.id}` } : {}) } };
      }
      if (it.kind === "drawing" && input.signed && it.signed) {
        // A marked-up copy sent back from the field: in the drawing's place
        // on the record (a preview, the filed copy); a copy for the field
        // still prints the drawing at its current revision.
        return { part: { id: it.id, title: `${it.title} (marked up)`, kind: "drawing", signed: true, bytes: await deps.fetchStored(it.signed.path), mime: mimeOf(it.signed.mime, it.signed.path) } };
      }
      if (it.kind === "drawing" && it.documentId) {
        const d = await deps.drawing(it.documentId);
        const bytes = await stampDrawing(await deps.fetchStored(d.path), d, { ...stampFor, qrStyle: (await qrStyleP) ?? undefined });
        return {
          part: { id: it.id, title: `${d.label}${d.rev ? ` rev ${d.rev}` : ""}`, kind: "drawing", bytes, mime: "application/pdf" },
          drawing: d.versionId !== (it.versionId ?? null) ? { id: it.id, versionId: d.versionId, rev: d.rev } : undefined,
          drawingNo: d.label,
        };
      }
      const path = it.signed?.path ?? it.path;
      if (!path) return { problem: `${it.title}: no file` };
      return { part: { id: it.id, title: it.title, kind: it.kind === "photo" ? "photo" : "file", bytes: await deps.fetchStored(path), mime: mimeOf(it.signed?.mime ?? it.mime, path) } };
    } catch (e) {
      return { problem: `${it.title}: ${(e as Error).message}` };
    } finally {
      done++;
      say(`Adding the pages (${done} of ${items.length})`);
    }
  });

  say(items.length ? `Adding the pages (0 of ${items.length})` : "Putting the cover and contents together");
  const [coverOut, pieces] = await Promise.all([inOrder(coverJobs), inOrder(pieceJobs)]);
  for (const c of coverOut) if (c) cover.push(c);
  const parts: PackPart[] = [];
  const drawings: Built["drawings"] = [];
  const drawingNos: string[] = [];
  for (const p of pieces) {
    if (!p) continue;
    if ("problem" in p) { problems.push(p.problem); continue; }
    parts.push(p.part);
    if (p.drawing) drawings.push(p.drawing);
    if (p.drawingNo) drawingNos.push(p.drawingNo);
  }

  // The step-out: always page 2, with what the app knows filled in where it's blank.
  const unit = pkg.stepOut?.unit?.trim() || pkg.stepOut?.blank?.includes("unit") || !deps.unit ? "" : await deps.unit(input.orgId, input.projectId, input.group ?? []).catch(() => "");
  parts.unshift({
    id: "stepout", title: "Step-out", kind: "stepout", bytes: new Uint8Array(0), mime: "application/pdf",
    // (Its crews under the names in force: the project's own, else the site's.)
    stepOut: stepOutShown(stepOutWithDefaults(pkg.stepOut, { equipment: pkg.equipment, description: pkg.description, group: input.group, drawings: drawingNos, unit }), craftsInForce(input.crafts, kit.crafts).list),
  });

  say("Putting the cover and contents together");
  const templates: KitTemplates = {};
  const [coverT, tocT, letterhead, codes, qrStyle] = await Promise.all([coverP, tocP, letterheadP, codesP, qrStyleP]);
  if (coverT) templates.cover = coverT;
  if (tocT) templates.toc = tocT;
  // The workspace's logo when the cover has no letterhead to sit on.
  const logo = !kit.cover && !letterhead ? await deps.logo().catch(() => null) : null;
  let landingUrl: string | null = null;
  let deskCode: string | null = null;
  if (codes?.ok) { landingUrl = codes.url; deskCode = codes.desk; }
  else if (codes) problems.push(`The cover's QR: ${codes.why}`);
  const meta = {
    workspace: input.workspace, project: input.projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description,
    printedAt: new Date(), timeZone: input.tz, logo, landingUrl, deskCode, qrStyle, projectType: input.projectType ?? null, preparedBy: input.who.email ?? undefined, letterhead, coverPhotos: cover,
    status: view ? "View copy" : input.filing || pkg.status === "filed" ? "Filed" : pkg.status === "draft" ? "Draft" : pkg.status === "approved" ? "Approved" : "Issued",
  };
  const out = await assemblePackage(meta, parts, templates);
  // The marks drawn on it in the viewer, printed on their sheets.
  let pdf = out.pdf;
  const marks = input.marks === false ? {} : marksToPages(pkg.markups, out.anchors);
  const marked = Object.keys(marks).map(Number).sort((a, b) => a - b);
  if (marked.length) {
    if (deps.bakeMarks) {
      say("Adding the marks");
      try { pdf = await deps.bakeMarks(out.pdf, marks); }
      catch (e) { problems.push(`The marks on it: ${(e as Error).message}`); }
    } else {
      const pages = marked.length === 1 ? `page ${marked[0]}` : `pages ${marked.slice(0, -1).join(", ")} and ${marked[marked.length - 1]}`;
      problems.push(`The marks drawn on ${pages} in the app aren't on this copy.`);
    }
  }
  return { pdf, pages: out.pages, fileName: suggestFileName(meta), drawings, problems, anchors: out.anchors, fields: out.fields };
}
