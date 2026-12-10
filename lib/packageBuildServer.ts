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
import type { BuildDeps, DrawingFile } from "@/lib/packageBuild";

/** The register's lines for the project, as the app reads them (the table and the ones kept on the project). */
export async function registerOf(projectId: string, keptRows: unknown): Promise<Material[]> {
  const { rows, error } = await fetchAllRows<unknown>((from, to) => supabaseAdmin.from("project_materials").select("*").eq("project_id", projectId).order("created_at").order("id").range(from, to));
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

/** A library drawing's current file, when the field may have it. */
async function drawingFor(orgId: string, documentId: string): Promise<DrawingFile> {
  const { data: d } = await supabaseAdmin.from("documents")
    .select("id, document_number, title, name, current_version_id, visibility, acl_index")
    .eq("id", documentId).eq("org_id", orgId).maybeSingle();
  const doc = d as { id: string; document_number: string | null; title: string | null; name: string | null; current_version_id: string | null; visibility: string | null; acl_index: DenyIndex } | null;
  if (!doc?.current_version_id) throw new Error("it has no current file in the library.");
  if (doc.visibility === "private" || doc.visibility === "hidden" || denies(doc.acl_index)) throw new Error("it's restricted in the library, so it isn't on this copy. Use the printed one.");
  const { data: v } = await supabaseAdmin.from("document_versions").select("id, file_url, revision_label, archived_at").eq("id", doc.current_version_id).maybeSingle();
  const ver = v as { id: string; file_url: string | null; revision_label: string | null; archived_at: string | null } | null;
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

/** How the server reads a package's parts, for one workspace and project. */
export function serverDeps(orgId: string, keptMaterials: unknown): BuildDeps {
  const fetchStored = storedReader(orgId);
  return {
    fetchStored,
    drawing: (documentId) => drawingFor(orgId, documentId),
    materials: (projectId) => registerOf(projectId, keptMaterials),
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
  };
}

// ── The copy, kept ─────────────────────────────────────────────────────

/** Bump when the copy itself changes (a new look): every kept copy is built again. */
const COPY_FORMAT = "view-1";

/** Where a package's phone copy is kept (one per package, replaced when it changes). */
export const viewCopyPath = (orgId: string, projectId: string, key: string) =>
  `orgs/${orgId}/packages/${projectId}/${encodeURIComponent(key)}/view-copy.pdf`;

/** What a copy is built from, as one short code: the package, the kit, the
 *  drawings' current files, the register and the day (the letterhead and
 *  colors are read at most a day late). */
export async function copyFingerprint(a: { orgId: string; projectId: string; pkg: unknown; kit: unknown; drawingIds: string[]; withRegister: boolean; keptMaterials?: unknown; day: string }): Promise<string> {
  const h = createHash("sha256").update(COPY_FORMAT).update("\n").update(JSON.stringify(a.pkg)).update("\n").update(JSON.stringify(a.kit)).update("\n").update(a.day);
  if (a.drawingIds.length) {
    const { data } = await supabaseAdmin.from("documents").select("id, current_version_id, visibility").eq("org_id", a.orgId).in("id", a.drawingIds);
    for (const d of ((data ?? []) as Array<{ id: string; current_version_id: string | null; visibility: string | null }>).sort((x, y) => x.id.localeCompare(y.id))) {
      h.update(`\n${d.id}:${d.current_version_id ?? ""}:${d.visibility ?? ""}`);
    }
  }
  if (a.withRegister) {
    const { data, count } = await supabaseAdmin.from("project_materials").select("updated_at", { count: "exact" }).eq("project_id", a.projectId).order("updated_at", { ascending: false }).limit(1);
    h.update(`\nreg:${count ?? 0}:${(data?.[0] as { updated_at?: string } | undefined)?.updated_at ?? ""}:${JSON.stringify(a.keptMaterials ?? null)}`);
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
