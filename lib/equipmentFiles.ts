"use client";

// lib/equipmentFiles.ts - a work order's equipment and its files, so a
// package starts from what the app already knows and builds the system out
// as the work is done.
//
// Where equipment files live: in document control (a library, as controlled
// documents with revisions), never in the equipment registry itself. The
// registry is the index: each piece of equipment lists every document
// tagged to it, by a person or by the drawing reader. Filing a file "to the
// equipment" makes it a controlled document in the workspace's place for
// equipment files (the unit's folder when the library has one) and tags it
// to the equipment, so the asset, the library and the next package all find
// the same document.

import { supabase } from "@/lib/supabase";
import { createDocumentWithFile } from "@/lib/revisions";
import { linkDocumentToAsset } from "@/lib/operationalGraph";
import { linkAssetFile } from "@/lib/assets";
import { docsByIds, equipDocs, folderForUnit, type FindDoc } from "@/lib/findEverywhere";
import { findPackageAssetWith, type PackageAsset } from "@/lib/packageAsset";
import { ensureAssetFolder, loadTree, saveTree } from "@/lib/equipmentLibraryPush";
import type { EquipmentTree } from "@/lib/equipmentLibrary";
import { mayAddTo, type AddAnswer, type Filer } from "@/lib/libraryAddRule";
import { readableDocIds } from "@/lib/readableDocs";
import type { Role } from "@/types/schema";
import type { ScopeWO } from "@/lib/woIntake";

export type { PackageAsset } from "@/lib/packageAsset";

/** The package's equipment in the registry, as the person signed in
 *  (lib/packageAsset has the lookup; the QR page's copy uses it too). */
export const findPackageAsset = (orgId: string, group: ScopeWO[]): Promise<PackageAsset | null> => findPackageAssetWith(supabase, orgId, group);

/** "X-1 Middle Naphtha Cooler (2030.01)". */
export const assetWords = (a: PackageAsset) => `${a.tag}${a.description ? ` ${a.description.replace(/\b\w+/g, (w) => w[0] + w.slice(1).toLowerCase())}` : ""}${a.code ? ` (${a.code})` : ""}`;

/** The documents on file for it: tagged by a person or by the drawing
 *  reader, and everything in its Equipment Files folder. `ownFolder` is
 *  that folder (null when the workspace keeps none for it): a document in
 *  it is filed under the equipment, any other is a sheet it's tagged on
 *  (lib/stepOutDrawings onFileSplit). */
export async function assetDocs(orgId: string, assetId: string): Promise<{ docs: FindDoc[]; ownFolder: string | null; withheld: number }> {
  // Only what this person may read in the library is offered (its
  // libraries' and folders' rules, asked of the server); how many were
  // held back is said, never passed off as "nothing on file".
  const mayRead = async (ds: FindDoc[], ownFolder: string | null) => {
    const ok = await readableDocIds(orgId, ds.map((d) => d.id));
    const docs = ds.filter((d) => ok.has(d.id));
    return { docs, ownFolder, withheld: ds.length - docs.length };
  };
  // Current documents only: a superseded or void sheet is never offered to a package.
  const current = (ds: FindDoc[]) => ds.filter((d) => d.status !== "Superseded" && d.status !== "Void");
  // The folder map is a read like the others: when it fails the folder's documents can't be counted, so that is said too.
  // (loadTree gives null, without throwing, when the workspace keeps no tree.)
  const [all, tree] = await Promise.all([equipDocs(orgId, assetId), loadTree(orgId)]);
  const tagged = current(all);
  const folder = tree?.assets?.[assetId] ?? null;
  if (!folder) return mayRead(tagged, null);
  // A read that fails is said (the caller shows it), never passed off as "nothing on file".
  const { data, error } = await supabase.from("documents").select("id").eq("collection_id", folder).neq("status", "Archived").limit(200);
  if (error) throw new Error(error.message);
  const more = ((data ?? []) as Array<{ id: string }>).map((r) => r.id).filter((id) => !all.some((d) => d.id === id));
  return mayRead(more.length ? [...tagged, ...current(await docsByIds(more, true))] : tagged, folder);
}

// ── The workspace's place for equipment files ───────────────────────────

/** The place for equipment files: the Equipment Files library pushed
 *  from Operating areas (with a folder for each piece of equipment), or
 *  a library picked for now. */
export type EquipmentFilesPlace = EquipmentTree;
export const loadEquipmentPlace = loadTree;
export const saveEquipmentPlace = (orgId: string, place: EquipmentFilesPlace) => saveTree(orgId, place);
/** The place has the operating areas' folders (pushed from Operating areas). */
export const hasTree = (p: EquipmentFilesPlace | null | undefined) => !!p?.assets;

export interface LibraryLite { id: string; name: string }
export async function listLibraries(orgId: string): Promise<LibraryLite[]> {
  const { data } = await supabase.from("libraries").select("id, name").eq("org_id", orgId).order("name");
  return (data ?? []) as LibraryLite[];
}
/** A first suggestion for where equipment files go: a library named for
 *  drawings or equipment. */
export function suggestLibrary(libs: LibraryLite[]): LibraryLite | null {
  return libs.find((l) => /equipment/i.test(l.name)) ?? libs.find((l) => /drawing/i.test(l.name)) ?? null;
}

export type { Filer, AddAnswer };
/** Admin and Document Control make folders (the database holds the same rule). */
export const makesFolders = (roles: Role[]) => roles.some((r) => r === "Admin" || r === "DocCtrl");

/** May they add files there? The one shared check (lib/libraryAddRule.ts):
 *  the library's own rules decide, the same way the library page and the
 *  server decide. When they can't, `who` says who can. */
export const mayFileTo = (libraryId: string, folderId: string | null, who: Filer): Promise<AddAnswer> => mayAddTo(supabase, libraryId, folderId, who);

/** Where a file for this equipment goes: its own folder in Equipment Files
 *  (made when it's new since the push, by someone who may make folders;
 *  anyone else files into the nearest folder there is and `own` is false),
 *  else the unit's folder in the place's library, else the place's folder.
 *  `canMake: false` never writes: it's how the screen previews the place. */
export async function folderFor(orgId: string, place: EquipmentFilesPlace, asset: PackageAsset, uid?: string | null, opts: { canMake?: boolean } = {}): Promise<{ collectionId: string | null; folderPath: string[]; words: string; own: boolean }> {
  const { data: lib } = await supabase.from("libraries").select("name").eq("id", place.libraryId).maybeSingle();
  const libName = String((lib as { name?: string } | null)?.name ?? "the library");
  if (hasTree(place)) {
    const canMake = (opts.canMake ?? true) && !!uid;
    const f = await ensureAssetFolder(orgId, uid ?? "", { id: asset.id, tag: asset.tag, code: asset.code, unitCode: asset.unitCode, typeId: asset.typeId ?? null, description: asset.description }, { canMake }).catch(() => null);
    if (f) return { collectionId: f.id, folderPath: f.path, words: [libName, ...f.path].join(" › "), own: f.own };
  }
  if (asset.unitCode) {
    const unit = await folderForUnit(orgId, asset.unitCode, place.libraryId).catch(() => null);
    if (unit && unit.libraryId === place.libraryId) {
      const names = unit.chain.map((c) => c.name);
      return { collectionId: unit.chain[unit.chain.length - 1].id, folderPath: names, words: [libName, ...names].join(" › "), own: false };
    }
  }
  if (place.collectionId) {
    const { data: col } = await supabase.from("collections").select("name").eq("id", place.collectionId).maybeSingle();
    const name = String((col as { name?: string } | null)?.name ?? "");
    return { collectionId: place.collectionId, folderPath: name ? [name] : [], words: [libName, name].filter(Boolean).join(" › "), own: false };
  }
  return { collectionId: null, folderPath: [], words: libName, own: false };
}

/** A document number from a file's name ("X-1 Bundle Drawing.pdf" → "X-1 Bundle Drawing"). */
export const numberFromName = (name: string) => name.replace(/\.[a-z0-9]+$/i, "").replace(/[_]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);

/** A document already numbered so in the workspace (to add instead of a copy). */
export async function existingDoc(orgId: string, number: string): Promise<{ id: string; libraryId: string; currentVersionId: string | null; rev: string | null } | null> {
  const { data } = await supabase.from("documents").select("id, library_id, current_version_id, rev").eq("org_id", orgId).eq("document_number", number).neq("status", "Archived").limit(1);
  const r = ((data ?? []) as Array<{ id: string; library_id: string; current_version_id: string | null; rev: string | null }>)[0];
  return r ? { id: r.id, libraryId: r.library_id, currentVersionId: r.current_version_id, rev: r.rev } : null;
}

/** File it to the equipment for good: a controlled document in the place,
 *  tagged to the equipment and on its list of files. */
export async function fileToAsset(input: {
  orgId: string; place: EquipmentFilesPlace; asset: PackageAsset; file: File; number: string; title?: string;
  /** What it came from, kept on the document ("WO 300939 package"). */
  from: string;
  /** The project whose work package it came from: listed there too. */
  projectId?: string;
  actorUserId: string; actorEmail?: string;
  /** Admin or Document Control: may make the equipment's folder when it's new. */
  canMakeFolders?: boolean;
}): Promise<{ documentId: string; libraryId: string; versionId: string | null; words: string; own: boolean }> {
  const where = await folderFor(input.orgId, input.place, input.asset, input.actorUserId, { canMake: input.canMakeFolders ?? false });
  // Made with where it came from, so document control can see it was filed
  // from the field; and tagged with the equipment the way every document is
  // (its page, search and the drawing reader all read the tag). Both are on
  // the document from the start, not a second write that could be refused.
  const { documentId, versionId } = await createDocumentWithFile({
    orgId: input.orgId, libraryId: input.place.libraryId, collectionId: where.collectionId, folderPath: where.folderPath,
    documentNumber: input.number, title: input.title || input.number, file: input.file,
    metadata: { filed_from: input.from, filed_for: input.asset.tag }, assetTags: [{ tag: input.asset.tag }],
    actorUserId: input.actorUserId, actorEmail: input.actorEmail,
  });
  await linkDocumentToAsset(input.orgId, documentId, input.asset.id);
  // On the project's Documents tab and in the graph with the project.
  if (input.projectId) await supabase.from("project_documents").upsert(
    { org_id: input.orgId, project_id: input.projectId, document_id: documentId, source: "manual", last_seen_at: new Date().toISOString() },
    { onConflict: "project_id,document_id", ignoreDuplicates: false },
  ).then(() => undefined, () => undefined);
  if (input.actorUserId) await linkAssetFile({ orgId: input.orgId, assetId: input.asset.id, documentId, createdBy: input.actorUserId }).catch(() => undefined);
  return { documentId, libraryId: input.place.libraryId, versionId, words: where.words, own: where.own };
}
