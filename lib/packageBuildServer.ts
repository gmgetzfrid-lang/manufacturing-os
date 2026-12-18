// lib/packageBuildServer.ts - SERVER ONLY (it holds the service key). How
// the server reads what a package's PDF needs (lib/packageBuild) for the QR
// page's "See the latest package", and where the copy is kept.
//
// Every read stays inside the package's own workspace:
//   * stored files only under its folder (orgs/<org>/...), never a web
//     address, never a path that steps out of it;
//   * drawings only from its library, and only ones the field may have:
//     not private or hidden, no "deny download" rule, not archived (the
//     copy says which were left out, so the printed one is used for those).
// The copy is saved to the workspace's storage beside the package and
// handed out as a short-lived link (a function's answer is capped at a few
// MB; a package with scans is more). Saved with what it was built from, so
// the next scan of an unchanged package opens it straight away.

import { createHash } from "crypto";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { r2, R2_BUCKET } from "@/lib/r2";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { assertSafeStorageKey } from "@/lib/storageKey";
import { cleanLetterhead, type Letterhead } from "@/lib/letterhead";
import { qrInks } from "@/lib/brandColors";
import { brandOf } from "@/lib/brandServer";
import { materialFromRow, type Material } from "@/lib/materials";
import { woNumbers } from "@/lib/bom";
import { loadCodebook } from "@/lib/codebook";
import { knownUnit } from "@/lib/woClass";
import { findPackageAssetWith } from "@/lib/packageAsset";
import type { BuildDeps, DrawingFile } from "@/lib/packageBuild";

// What a bill of materials prints, and what picks and orders its lines.
const BOM_COLUMNS = "id, org_id, project_id, kind, item, spec, qty, size, line_no, work_order, status, created_at, updated_at";
// The rest of a register row, empty: a line read for a bill of materials still has a row's whole shape.
const BOM_REST = { phase_id: null, spec_missing: null, owner: null, vendor: null, need_by: null, eta: null, eta_note: null, question: null, question_at: null, question_by: null, answer: null, note: null, created_by_name: null, updated_by_name: null };

/** The register's lines for the project, as the app reads them (the table
 *  and the ones kept on the project). With `wos` (one package's bill of
 *  materials): only those work orders' lines and only what the sheet prints. */
export async function registerOf(projectId: string, keptRows: unknown, wos?: string[]): Promise<Material[]> {
  const whole = () => fetchAllRows<unknown>((from, to) => supabaseAdmin.from("project_materials").select("*").eq("project_id", projectId).order("created_at").order("id").range(from, to));
  let read: { rows: unknown[]; error: string | null };
  if (!wos) read = await whole();
  else {
    // The numbers in the package's work orders: lines with none of them
    // can't be on its sheet (bomLinesFor still matches each one exactly).
    const digits = [...new Set(wos.flatMap((w) => woNumbers(w)))];
    if (!digits.length) return [];
    read = await fetchAllRows<unknown>((from, to) => supabaseAdmin.from("project_materials").select(BOM_COLUMNS)
      .eq("project_id", projectId).eq("kind", "material").neq("status", "cancelled")
      .or(digits.map((d) => `work_order.ilike.%${d}%`).join(","))
      .order("created_at").order("id").range(from, to));
    // A database without the newer columns (size, line No.): the whole read, as before.
    if (read.error) read = await whole();
    else read = { rows: read.rows.map((r) => ({ ...BOM_REST, ...(r as object) })), error: null };
  }
  const { rows, error } = read;
  if (error) throw new Error(error);
  const kept = Array.isArray(keptRows) ? keptRows.filter((r) => r && typeof (r as { id?: unknown }).id === "string" && typeof (r as { item?: unknown }).item === "string") : [];
  return [...rows, ...kept].map((r) => materialFromRow(r as Parameters<typeof materialFromRow>[0]));
}

/** A stored file of this workspace's, as bytes. */
export function storedReader(orgId: string): (path: string) => Promise<Uint8Array> {
  return async (path) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(path)) throw new Error("it isn't a stored file");
    assertSafeStorageKey(path);
    if (!path.startsWith(`orgs/${orgId}/`)) throw new Error("it isn't in this workspace's files");
    const obj = await r2.send(new GetObjectCommand({ Bucket: R2_BUCKET, Key: path }));
    const bytes = await obj.Body?.transformToByteArray();
    if (!bytes?.length) throw new Error("the file is empty");
    return bytes;
  };
}

type DenyIndex = { deny?: { users?: Record<string, string[]>; roles?: Record<string, string[]>; teams?: Record<string, string[]> } } | null;
const denies = (idx: DenyIndex) => {
  const d = idx?.deny;
  return !!d && ((d.users?.download?.length ?? 0) > 0 || (d.roles?.download?.length ?? 0) > 0 || (d.teams?.download?.length ?? 0) > 0);
};

type DocRow = { id: string; document_number: string | null; title: string | null; name: string | null; current_version_id: string | null; visibility: string | null; acl_index: DenyIndex };
type VersionRow = { id: string; file_url: string | null; revision_label: string | null; archived_at: string | null };
const DOC_COLUMNS = "id, document_number, title, name, current_version_id, visibility, acl_index";
const VERSION_COLUMNS = "id, file_url, revision_label, archived_at";

/** A package's drawings as the library has them now: each document and its
 *  current version, in two reads however many drawings there are. The
 *  copy's fingerprint and the build both judge a drawing from these rows. */
export interface DrawingRows { docs: Map<string, DocRow>; versions: Map<string, VersionRow> }
export async function readDrawingRows(orgId: string, drawingIds: string[]): Promise<DrawingRows> {
  const out: DrawingRows = { docs: new Map(), versions: new Map() };
  if (!drawingIds.length) return out;
  const { data: docs, error } = await supabaseAdmin.from("documents").select(DOC_COLUMNS).eq("org_id", orgId).in("id", drawingIds);
  // A read that failed is not "no drawings": the copy waits for a try that works.
  if (error) throw new Error(error.message);
  for (const d of (docs ?? []) as unknown as DocRow[]) out.docs.set(d.id, d);
  const versionIds = [...new Set([...out.docs.values()].map((d) => d.current_version_id).filter((id): id is string => !!id))];
  if (!versionIds.length) return out;
  const { data: versions, error: versionsError } = await supabaseAdmin.from("document_versions").select(VERSION_COLUMNS).in("id", versionIds);
  if (versionsError) throw new Error(versionsError.message);
  for (const v of (versions ?? []) as unknown as VersionRow[]) out.versions.set(v.id, v);
  return out;
}

/** A library drawing's current file, when the field may have it. `rows`:
 *  what readDrawingRows already read (then nothing is read here). */
async function drawingFor(orgId: string, documentId: string, rows?: DrawingRows): Promise<DrawingFile> {
  const doc: DocRow | null = rows
    ? rows.docs.get(documentId) ?? null
    : ((await supabaseAdmin.from("documents").select(DOC_COLUMNS).eq("id", documentId).eq("org_id", orgId).maybeSingle()).data as DocRow | null);
  if (!doc?.current_version_id) throw new Error("it has no current file in the library.");
  if (doc.visibility === "private" || doc.visibility === "hidden" || denies(doc.acl_index)) throw new Error("it's restricted in the library, so it isn't on this copy. Use the printed one.");
  const ver: VersionRow | null = rows
    ? rows.versions.get(doc.current_version_id) ?? null
    : ((await supabaseAdmin.from("document_versions").select(VERSION_COLUMNS).eq("id", doc.current_version_id).maybeSingle()).data as VersionRow | null);
  if (!ver?.file_url) throw new Error("it has no current file in the library.");
  if (ver.archived_at) throw new Error("its file is in the archive, so it isn't on this copy. Use the printed one.");
  return { id: doc.id, label: doc.document_number || doc.title || doc.name || "Drawing", versionId: ver.id, rev: ver.revision_label, path: ver.file_url };
}

/** The letterhead the generated cover sits on: the project's own, else the
 *  one saved most recently on another of the workspace's projects. */
async function letterheadOf(orgId: string, projectId: string): Promise<Letterhead | null> {
  const one = async (id: string) => {
    const { data } = await supabaseAdmin.from("projects").select("lh:shift_times->letterhead").eq("id", id).eq("org_id", orgId).maybeSingle();
    return cleanLetterhead((data as { lh?: unknown } | null)?.lh ?? null);
  };
  const own = await one(projectId).catch(() => null);
  if (own) return own;
  const { data } = await supabaseAdmin.from("projects").select("id, saved:shift_times->letterhead->>savedAt").eq("org_id", orgId).neq("id", projectId);
  const withOne = ((data ?? []) as Array<{ id: string; saved: string | null }>).filter((p) => p.saved).sort((a, b) => String(b.saved).localeCompare(String(a.saved)));
  for (const p of withOne.slice(0, 3)) {
    const lh = await one(p.id).catch(() => null);
    if (lh) return lh;
  }
  return null;
}

/** How the server reads a package's parts, for one workspace and project.
 *  `more.drawings`: the drawings' rows when they're already read (not read
 *  again); `more.wos`: the package's work orders (its bill of materials
 *  reads only their lines). */
export function serverDeps(orgId: string, keptMaterials: unknown, more: { drawings?: DrawingRows; wos?: string[] } = {}): BuildDeps {
  const fetchStored = storedReader(orgId);
  return {
    fetchStored,
    drawing: (documentId) => drawingFor(orgId, documentId, more.drawings),
    materials: (projectId) => registerOf(projectId, keptMaterials, more.wos),
    letterhead: letterheadOf,
    qrStyle: async () => {
      const { data } = await supabaseAdmin.from("org_configurations").select("data").eq("org_id", orgId).eq("key", "branding").maybeSingle();
      const p = (data?.data as { palette?: { primary?: string; secondary?: string; deep?: string } | null } | null)?.palette;
      return p?.primary ? { ...qrInks(p.primary, p.secondary, p.deep), logo: null } : null;
    },
    // A phone's copy has no cover QR: it's on the phone that just scanned it.
    codes: async () => { throw new Error("no QR on a view copy"); },
    logo: async () => {
      const b = await brandOf(orgId);
      if (!b?.logoPath) return null;
      const bytes = await fetchStored(b.logoPath).catch(() => null);
      if (!bytes) return null;
      if (bytes[0] === 0x89 && bytes[1] === 0x50) return { bytes, mime: "image/png" };
      if (bytes[0] === 0xff && bytes[1] === 0xd8) return { bytes, mime: "image/jpeg" };
      return null;
    },
    // No canvas here to draw the app's marks with: the copy says so.
    bakeMarks: null,
    // The step-out's unit, found the way the app finds it (lib/woClass
    // knownUnit), each read inside this workspace.
    unit: (_org, projectId, group) => knownUnit(group, {
      book: () => loadCodebook(orgId, supabaseAdmin),
      projectUnits: async () => {
        const { data } = await supabaseAdmin.from("estate_edges").select("b, created_at").eq("org_id", orgId).eq("type", "project_scope").eq("status", "applied")
          .eq("a", `proj:${projectId}`).like("b", "cbunit:%").order("created_at").limit(50);
        return [...new Set(((data ?? []) as Array<{ b: string }>).map((e) => e.b.slice("cbunit:".length)))];
      },
      asset: () => findPackageAssetWith(supabaseAdmin, orgId, group),
    }),
  };
}

// ── The copy, kept ─────────────────────────────────────────────────────

/** Bump when the copy itself changes (a new look): every kept copy is built again. */
const COPY_FORMAT = "view-4";   // 2: the step-out's unit is filled in; 3: its hours and man-hours are both shown; 4: its head count is shown

/** Where a package's phone copy is kept (one per package, replaced when it changes). */
export const viewCopyPath = (orgId: string, projectId: string, key: string) =>
  `orgs/${orgId}/packages/${projectId}/${encodeURIComponent(key)}/view-copy.pdf`;

/** What a copy is built from, as one short code: the package, the kit, the
 *  drawings as the library has them now (current file, who may have it,
 *  archived or not), the register and the day (the letterhead and colors
 *  are read at most a day late). `drawings`: their rows, when the caller
 *  has read them (readDrawingRows), so they aren't read twice. */
export async function copyFingerprint(a: { orgId: string; projectId: string; pkg: unknown; kit: unknown; drawingIds: string[]; withRegister: boolean; keptMaterials?: unknown; day: string; drawings?: DrawingRows | Promise<DrawingRows> }): Promise<string> {
  const h = createHash("sha256").update(COPY_FORMAT).update("\n").update(JSON.stringify(a.pkg)).update("\n").update(JSON.stringify(a.kit)).update("\n").update(a.day);
  // The drawings' rows and the register's stamp are read side by side.
  const [rows, reg] = await Promise.all([
    a.drawings ?? readDrawingRows(a.orgId, a.drawingIds),
    a.withRegister ? supabaseAdmin.from("project_materials").select("updated_at", { count: "exact" }).eq("project_id", a.projectId).order("updated_at", { ascending: false }).limit(1) : null,
  ]);
  // Everything drawingFor refuses a drawing for is in here, so a drawing
  // restricted or archived after a copy was kept makes that copy stale.
  for (const id of [...new Set(a.drawingIds)].sort()) {
    const d = rows.docs.get(id);
    if (!d) continue;
    const v = d.current_version_id ? rows.versions.get(d.current_version_id) : undefined;
    h.update(`\n${d.id}:${d.current_version_id ?? ""}:${d.visibility ?? ""}:${denies(d.acl_index) ? "deny" : ""}:${v?.archived_at ?? ""}:${v?.file_url ? "" : "nofile"}`);
  }
  if (reg) {
    h.update(`\nreg:${reg.count ?? 0}:${(reg.data?.[0] as { updated_at?: string } | undefined)?.updated_at ?? ""}:${JSON.stringify(a.keptMaterials ?? null)}`);
  }
  return h.digest("hex").slice(0, 32);
}

export interface KeptCopy { pages: number; problems: string[]; builtAt: string; name: string }

/** The kept copy when it was built from the same things, else null. */
export async function keptCopy(path: string, fingerprint: string): Promise<KeptCopy | null> {
  try {
    const head = await r2.send(new HeadObjectCommand({ Bucket: R2_BUCKET, Key: path }));
    const m = head.Metadata ?? {};
    if (m.fp !== fingerprint) return null;
    const problems = (() => { try { return JSON.parse(Buffer.from(m.problems ?? "", "base64").toString("utf8")) as string[]; } catch { return []; } })();
    return { pages: Number(m.pages) || 0, problems: Array.isArray(problems) ? problems.slice(0, 20) : [], builtAt: m.built ?? "", name: Buffer.from(m.name ?? "", "base64").toString("utf8") || "package.pdf" };
  } catch {
    return null;
  }
}

/** Object metadata is capped at 2 KB in all: the first lines that fit. */
function fitProblems(list: string[]): string[] {
  const out: string[] = [];
  let size = 2;
  for (const p of list.slice(0, 20)) {
    const line = p.slice(0, 160);
    size += Buffer.byteLength(JSON.stringify(line)) + 1;
    if (size > 1000) break;
    out.push(line);
  }
  return out;
}

/** Keep a copy, with what it was built from. */
export async function keepCopy(path: string, pdf: Uint8Array, fingerprint: string, c: KeptCopy): Promise<void> {
  assertSafeStorageKey(path);
  await r2.send(new PutObjectCommand({
    Bucket: R2_BUCKET, Key: path, Body: pdf, ContentType: "application/pdf",
    // Metadata travels as headers: plain ASCII only, so the words go as base64.
    Metadata: {
      fp: fingerprint, pages: String(c.pages), built: c.builtAt,
      problems: Buffer.from(JSON.stringify(fitProblems(c.problems))).toString("base64"),
      name: Buffer.from(c.name.slice(0, 120)).toString("base64"),
    },
  }));
}

/** A link to the kept copy, good for ten minutes. */
export function copyLink(path: string, name: string): Promise<string> {
  const ascii = name.replace(/[^\x20-\x7e]+/g, " ").replace(/"/g, "");
  return getSignedUrl(r2, new GetObjectCommand({
    Bucket: R2_BUCKET, Key: path,
    ResponseContentType: "application/pdf",
    ResponseContentDisposition: `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`,
    ResponseCacheControl: "private, no-store",
  }), { expiresIn: 600 });
}
