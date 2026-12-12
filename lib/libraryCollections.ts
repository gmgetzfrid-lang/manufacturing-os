// lib/libraryCollections.ts
// Supabase implementation — replaces Firestore version

import { compareFolders } from "@/lib/folderOrder";
import { supabase } from "@/lib/supabase";
import { fetchAllRows } from "@/lib/fetchAllRows";
import { buildAclIndex } from "@/lib/acl";
import type { LibraryCollection, NodeVisibility, AccessControl, AclIndex, LibraryCustomColumn, PageConfig, LibraryHomeConfig } from "@/types/schema";
import { defaultLibraryAccess } from "@/lib/libraryAccess";

const TABLE = "collections";

export type CreateFolderInput = {
  orgId?: string;
  libraryId: string;
  parentId?: string | null;
  name: string;
  visibility?: NodeVisibility;
  acl?: AccessControl;
  createdBy: string;
};

function fromDb(row: Record<string, unknown>): LibraryCollection {
  return {
    id: row.id as string,
    orgId: row.org_id as string | undefined,
    libraryId: row.library_id as string,
    parentId: (row.parent_id as string | null) ?? null,
    name: row.name as string,
    sortOrder: typeof row.sort_order === "number" ? row.sort_order : null,
    path: (row.path as string[]) ?? [],
    pathIds: (row.path_ids as string[]) ?? [],
    pathNames: (row.path_names as string[]) ?? [],
    visibility: (row.visibility as NodeVisibility) ?? "normal",
    acl: (row.acl as AccessControl) ?? undefined,
    aclIndex: (row.acl_index as AclIndex) ?? undefined,
    columnOverrides: (row.column_overrides as LibraryCustomColumn[]) ?? undefined,
    description: (row.description as string | null) ?? undefined,
    color: (row.color as string | null) ?? undefined,
    icon: (row.icon as string | null) ?? undefined,
    coverImageUrl: (row.cover_image_url as string | null) ?? undefined,
    coverTint: (row.cover_tint as LibraryCollection["coverTint"]) ?? undefined,
    pageConfig: (row.page_config as LibraryCollection["pageConfig"]) ?? undefined,
    homeConfig: (row.home_config as LibraryCollection["homeConfig"]) ?? undefined,
    createdAt: row.created_at as string,
    createdBy: row.created_by as string,
    updatedAt: row.updated_at as string | undefined,
    updatedBy: row.updated_by as string | undefined,
  };
}

export async function getCollectionById(collectionId: string): Promise<LibraryCollection | null> {
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("id", collectionId)
    .single();

  if (error || !data) return null;
  return fromDb(data as Record<string, unknown>);
}

function normalizeParentId(parentId?: string | null) {
  return parentId ?? null;
}

function normalizePathNames(node?: LibraryCollection | null): string[] {
  if (!node) return [];
  if (Array.isArray(node.pathNames) && node.pathNames.length) return node.pathNames;
  if (Array.isArray(node.path) && node.path.length) return node.path;
  return [];
}

function normalizePathIds(node?: LibraryCollection | null): string[] {
  if (!node) return [];
  if (Array.isArray(node.pathIds) && node.pathIds.length) return node.pathIds;
  return [];
}

export async function createFolder(input: CreateFolderInput): Promise<string> {
  const parentId = normalizeParentId(input.parentId);

  let parentPathNames: string[] = [];
  let parentPathIds: string[] = [];

  if (parentId) {
    const parent = await getCollectionById(parentId);
    if (!parent) throw new Error("Parent folder not found.");
    if (parent.libraryId !== input.libraryId) throw new Error("Parent folder belongs to a different library.");
    parentPathNames = normalizePathNames(parent);
    parentPathIds = normalizePathIds(parent);
  }

  const name = input.name.trim();
  const nextPathNames = [...parentPathNames, name].filter(Boolean);
  const nextPathIds = parentId ? [...parentPathIds, parentId] : [];

  const aclIndex = input.acl ? buildAclIndex(input.acl) : null;

  const { data, error } = await supabase
    .from(TABLE)
    .insert({
      org_id: input.orgId ?? null,
      library_id: input.libraryId,
      parent_id: parentId,
      name,
      path: nextPathNames,
      path_names: nextPathNames,
      path_ids: nextPathIds,
      visibility: input.visibility ?? "normal",
      acl: input.acl ?? null,
      acl_index: aclIndex,
      created_by: input.createdBy,
    })
    .select("id")
    .single();

  if (error) throw new Error(error.message);
  return (data as { id: string }).id;
}

/** Create a new library inline (Save-As style), mirroring the admin form's insert
 *  with sensible defaults. Gated to users who may create libraries. */
export async function createLibrary(input: { orgId: string; name: string; type?: string; createdBy: string }): Promise<{ id: string; name: string }> {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("libraries")
    .insert({
      name: input.name.trim(),
      // The library wizard's default access, never none: a library with no
      // rules would let every member add and change files.
      ...defaultLibraryAccess(input.orgId),
      type: input.type ?? "Engineering",
      description: "",
      org_id: input.orgId,
      created_at: now,
      created_by: input.createdBy,
      updated_at: now,
      updated_by: input.createdBy,
    })
    .select("id, name")
    .single();
  if (error || !data) throw new Error(error?.message || "Failed to create library");
  return data as { id: string; name: string };
}

/** Flat list of a library's folders for a picker (one-time fetch). */
export interface PickerFolder { id: string; name: string; parentId: string | null; pathNames: string[] }
export async function listLibraryFoldersOnce(libraryId: string): Promise<PickerFolder[]> {
  // select("*") + client-side deleted filter, deliberately: naming deleted_at
  // in the column list would 42703 on a DB that hasn't run 20261011 yet,
  // while "*" degrades gracefully (no column → nothing filtered).
  // Every folder, paged: one request stops at 1,000 rows and says nothing,
  // and the pickers then miss the rest.
  const { rows, error } = await fetchAllRows<{ id: string; name: string; parent_id: string | null; path_names: unknown; sort_order?: number | null; deleted_at?: string | null }>((from, to) =>
    supabase.from(TABLE).select("*").eq("library_id", libraryId).order("id").range(from, to), 20_000);
  if (error) throw new Error(error);
  return rows
    .filter((r) => !r.deleted_at)
    .sort((a, b) => compareFolders({ name: a.name, sortOrder: a.sort_order }, { name: b.name, sortOrder: b.sort_order }))
    .map((r) => ({
      id: r.id, name: r.name, parentId: r.parent_id,
      pathNames: Array.isArray(r.path_names) ? (r.path_names as string[]) : [],
    }));
}

/** Update a folder's presentational customization (color/icon/cover/desc
 *  and optional page_config for the hero header / background). */
export async function updateCollectionAppearance(
  collectionId: string,
  appearance: { description?: string | null; color?: string | null; icon?: string | null; coverImageUrl?: string | null; coverTint?: "none" | "brand" | "mono" | null },
  updatedBy?: string,
  pageConfig?: PageConfig | null,
): Promise<void> {
  const patch: Record<string, unknown> = {
    description: appearance.description ?? null,
    color: appearance.color ?? null,
    icon: appearance.icon ?? null,
    cover_image_url: appearance.coverImageUrl ?? null,
    cover_tint: appearance.coverTint ?? null,
    updated_at: new Date().toISOString(),
    updated_by: updatedBy ?? null,
  };
  if (pageConfig !== undefined) patch.page_config = pageConfig;
  const { error } = await supabase.from(TABLE).update(patch).eq("id", collectionId);
  if (error) throw new Error(error.message);
}

/** Save a folder's customizable web-part home. */
export async function updateCollectionHomeConfig(collectionId: string, config: LibraryHomeConfig): Promise<void> {
  const { error } = await supabase
    .from(TABLE)
    .update({ home_config: config, updated_at: new Date().toISOString() })
    .eq("id", collectionId);
  if (error) throw new Error(error.message);
}

export async function updateFolder(
  collectionId: string,
  patch: Partial<Pick<LibraryCollection, "visibility" | "acl" | "columnOverrides" | "name">>
) {
  const update: Record<string, unknown> = {};
  if (patch.visibility !== undefined) update.visibility = patch.visibility;
  if (patch.acl !== undefined) update.acl = patch.acl;
  if (patch.columnOverrides !== undefined) update.column_overrides = patch.columnOverrides;
  if (patch.name !== undefined) update.name = patch.name;

  const { error } = await supabase.from(TABLE).update(update).eq("id", collectionId);
  if (error) throw new Error(error.message);
}

export async function renameFolderAndDescendants(collectionId: string, newNameRaw: string) {
  const newName = newNameRaw.trim();
  if (!newName) throw new Error("New name is empty.");

  const node = await getCollectionById(collectionId);
  if (!node) throw new Error("Folder not found.");

  const oldPath = normalizePathNames(node);
  const oldLeafName = oldPath[oldPath.length - 1];
  if (oldLeafName === newName) return;

  const parentPath = oldPath.slice(0, -1);
  const newPath = [...parentPath, newName];

  await supabase.from(TABLE).update({ name: newName, path: newPath, path_names: newPath }).eq("id", collectionId);

  // Find descendants
  const { data: descendants } = await supabase
    .from(TABLE)
    .select("id, path_names, path_ids")
    .filter("path_ids", "cs", `{${collectionId}}`);

  if (!descendants?.length) return;

  for (const item of descendants as Array<{ id: string; path_names: string[]; path_ids: string[] }>) {
    const childPath = item.path_names ?? [];
    const isPrefix =
      oldPath.length <= childPath.length &&
      oldPath.every((seg, i) => childPath[i] === seg);
    if (!isPrefix) continue;

    const updated = [...newPath, ...childPath.slice(oldPath.length)];
    await supabase.from(TABLE).update({ path: updated, path_names: updated }).eq("id", item.id);
  }
}

// Folder moves are SERVER-SIDE ONLY (moveFolderServer above → POST
// /api/collections/move): the route enforces the additive-role controller
// bar and rebuilds the subtree's denormalized paths from the live tree.
// The old client-side implementation (moveFolderAndDescendants) is gone —
// re-adding a raw-PostgREST move would bypass both.

/** Persist a manual order for SIBLING folders (same parent). Index in the
 *  array becomes sort_order. Best-effort per row — one failed write must
 *  not scramble the rest. */
export async function reorderFolders(orderedIds: string[]): Promise<void> {
  await Promise.all(orderedIds.map((id, i) =>
    supabase.from(TABLE).update({ sort_order: i }).eq("id", id)
      .then(() => undefined, () => undefined)));
}

/** Server-side folder move (subtree re-parent + denorm path rebuild).
 *  Same authority model as deleteFolder: the route runs on the service role
 *  behind the additive-role controller check, so a raw client update can't
 *  bypass it and stale path denorms self-heal on every move. */
export async function moveFolderServer(params: {
  orgId: string;
  collectionId: string;
  newParentId: string | null;
}): Promise<{ warning?: string }> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch("/api/collections/move", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(params),
  });
  const out = (await res.json().catch(() => null)) as { error?: string; warning?: string } | null;
  if (!res.ok) throw new Error(out?.error ?? "Couldn't move the folder.");
  return { warning: out?.warning };
}

/** Server-side bulk document move: authority check (additive roles),
 *  same-library validation, retention re-clock against the destination,
 *  audit entry. Batches of any size are chunked under the route's per-call
 *  cap, so "select all → move" works on 500+ selections. */
export async function moveDocumentsServer(params: {
  orgId: string;
  docIds: string[];
  targetFolderId: string | null;
}): Promise<{ moved: number; retentionRecomputed: number; warning?: string }> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const CHUNK = 400; // under the route's 500 cap
  let moved = 0;
  let retentionRecomputed = 0;
  let warning: string | undefined;
  for (let i = 0; i < params.docIds.length; i += CHUNK) {
    const res = await fetch("/api/documents/move", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...params, docIds: params.docIds.slice(i, i + CHUNK) }),
    });
    const out = (await res.json().catch(() => null)) as
      { error?: string; moved?: number; retentionRecomputed?: number; warning?: string } | null;
    if (!res.ok) {
      // Honest partial statement: chunks before this one already moved.
      const prefix = moved > 0 ? `Moved ${moved} document${moved === 1 ? "" : "s"}, then failed: ` : "";
      throw new Error(prefix + (out?.error ?? "Couldn't move the documents."));
    }
    moved += out?.moved ?? 0;
    retentionRecomputed += out?.retentionRecomputed ?? 0;
    if (out?.warning) warning = out.warning;
  }
  return { moved, retentionRecomputed, warning };
}

async function postAuthed<T>(url: string, body: unknown, fallback: string): Promise<T> {
  // NOT client-side supabase calls, deliberately. collections carries a
  // RESTRICTIVE delete policy with no permissive one, so an anon-key DELETE
  // matches zero rows and reports success — a Delete that visibly does
  // nothing (shipped once; reported within the hour). The server routes run
  // on the service role behind the same controller check.
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
  });
  const out = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !out) throw new Error(out?.error ?? fallback);
  return out;
}

/** What deleting a folder would touch — the delete dialog's numbers. */
export interface FolderDeletePreview {
  name: string;
  /** Whole subtree (excluding the folder itself). */
  subfolders: number;
  documents: number;
  held: number;
  directSubfolders: number;
  directDocuments: number;
  parentName: string | null;
}

export async function previewFolderDelete(collectionId: string, orgId: string): Promise<FolderDeletePreview> {
  return postAuthed("/api/collections/delete", { orgId, collectionId, preview: true },
    "Couldn't read the folder's contents.");
}

/** mode "lift": only the folder goes; its contents step up a level.
 *  mode "all": the folder, every subfolder and every document inside are
 *  deleted (repeats until the server finishes a large tree). */
export async function deleteFolder(
  collectionId: string, orgId: string, mode: "lift" | "all" = "lift",
  onProgress?: (deletedDocuments: number) => void,
): Promise<{ deletedFolders: string[] }> {
  if (mode === "lift") {
    await postAuthed("/api/collections/delete", { orgId, collectionId }, "Couldn't delete the folder.");
    return { deletedFolders: [collectionId] };
  }
  let total = 0;
  for (let pass = 0; pass < 100; pass++) {
    const r = await postAuthed<{ done: boolean; deletedDocuments: number; deletedFolders?: string[] }>(
      "/api/collections/delete", { orgId, collectionId, mode: "all" }, "Couldn't delete the folder.");
    total += r.deletedDocuments;
    onProgress?.(total);
    if (r.done) return { deletedFolders: r.deletedFolders ?? [collectionId] };
  }
  throw new Error("The folder is still being deleted - try again to finish.");
}

/** Permanently delete documents (server-side, chunked). Records under a
 *  legal hold are skipped and returned in `held`. */
export async function deleteDocuments(
  orgId: string, ids: string[], onProgress?: (deleted: number, justDeleted: string[]) => void,
): Promise<{ deleted: string[]; held: Array<{ id: string; label: string }> }> {
  const deleted: string[] = [];
  const held: Array<{ id: string; label: string }> = [];
  let queue = [...ids];
  // 100 per call: each call returns quickly, so progress (and the rows
  // leaving the screen) moves in visible steps instead of one long wait.
  while (queue.length) {
    const batch = queue.slice(0, 100);
    const r = await postAuthed<{ deleted: string[]; held: Array<{ id: string; label: string }>; remaining: string[] }>(
      "/api/documents/delete", { orgId, documentIds: batch }, "Couldn't delete the documents.");
    deleted.push(...r.deleted);
    held.push(...r.held);
    onProgress?.(deleted.length, r.deleted);
    if (r.deleted.length === 0 && r.remaining.length > 0) {
      throw new Error("Deleting stalled - try again.");
    }
    queue = [...r.remaining, ...queue.slice(100)];
  }
  return { deleted, held };
}

export interface DeletedFolder {
  id: string;
  name: string;
  pathNames: string[];
  deletedAt: string;
  purgeAt: string;
}

/** Folders in this library's 30-day trash (controllers only, via the server). */
export async function listDeletedFolders(orgId: string, libraryId: string): Promise<DeletedFolder[]> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch(`/api/collections/trash?orgId=${encodeURIComponent(orgId)}&libraryId=${encodeURIComponent(libraryId)}`, {
    headers: { authorization: `Bearer ${token}` },
  });
  const out = (await res.json().catch(() => null)) as { error?: string; folders?: DeletedFolder[] } | null;
  if (!res.ok) throw new Error(out?.error ?? "Couldn't load deleted folders.");
  return out?.folders ?? [];
}

/** Bring a trashed folder back (empty, at its old spot — or the root if the
 *  old parent is gone). Its former contents stayed where the delete moved
 *  them and can be moved back by hand. */
export async function restoreDeletedFolder(orgId: string, collectionId: string): Promise<void> {
  const { data: { session } } = await supabase.auth.getSession();
  const token = session?.access_token;
  if (!token) throw new Error("Not signed in.");
  const res = await fetch("/api/collections/trash", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
    body: JSON.stringify({ orgId, collectionId }),
  });
  const out = (await res.json().catch(() => null)) as { error?: string } | null;
  if (!res.ok) throw new Error(out?.error ?? "Couldn't restore the folder.");
}

export function listenLibraryFolders(
  libraryId: string,
  cb: (folders: LibraryCollection[]) => void,
  opts?: { orgId?: string; onError?: (msg: string) => void; hideHidden?: boolean }
): () => void {
  let alive = true;
  // Fetches are sequenced: a slow older response must never overwrite a
  // newer one (a bulk move fires dozens of row events in a burst).
  let seq = 0;

  const fetch = async () => {
    const mine = ++seq;
    // Every folder, page by page (one request stops at 1,000 rows and says
    // nothing). Ordered by id only so the pages are stable; the order people
    // see is set below (hand-set places first, then counting order).
    // select("*") so a DB without sort_order/deleted_at still loads.
    const { rows: data, error: readErr } = await fetchAllRows<Record<string, unknown>>((from, to) => {
      let q = supabase.from(TABLE).select("*").eq("library_id", libraryId);
      if (opts?.orgId) q = q.eq("org_id", opts.orgId);
      if (opts?.hideHidden) q = q.eq("visibility", "normal");
      return q.order("id").range(from, to);
    }, 20_000);
    const error = readErr ? { message: readErr } : null;
    if (mine !== seq) return;
    if (error) { opts?.onError?.(error.message); return; }
    // Trash filter (20261011): soft-deleted folders vanish from every
    // listing. Client-side so a pre-migration DB (no column) changes nothing.
    // In counting order (1, 2 ... 10), hand-set places first: the
    // database sorts names letter by letter (1, 10, 11, 2).
    if (alive) cb((data || [])
      .filter((r) => !(r as Record<string, unknown>).deleted_at)
      .map((r) => fromDb(r as Record<string, unknown>))
      .sort(compareFolders));
  };

  fetch();

  // One refetch per burst, not one per changed row: deleting or moving a
  // folder rewrites many rows, and refetching the whole list for each event
  // is what made the screen lag behind a delete.
  let timer: ReturnType<typeof setTimeout> | null = null;
  const soon = () => {
    if (!alive) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { timer = null; if (alive) fetch(); }, 250);
  };

  const channel = supabase
    .channel(`library-folders-${libraryId}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: TABLE, filter: `library_id=eq.${libraryId}` },
      soon
    )
    .on(
      "postgres_changes",
      // DELETE events carry ONLY the old row's primary key — never
      // library_id — so the filtered listener above can not match them and
      // a deleted folder sat on screen until reload. Deletes are rare;
      // refetching this library's list on ANY collections delete is cheap
      // and keeps every viewer's tree honest, not just the deleter's.
      { event: "DELETE", schema: "public", table: TABLE },
      soon
    )
    .subscribe();

  return () => {
    alive = false;
    if (timer) clearTimeout(timer);
    supabase.removeChannel(channel);
  };
}

export type FolderNode = LibraryCollection & { children: FolderNode[] };

export function buildFolderTree(folders: LibraryCollection[]): FolderNode[] {
  const byId = new Map<string, FolderNode>();
  const roots: FolderNode[] = [];

  for (const f of folders) {
    if (!f.id) continue;
    byId.set(f.id, { ...f, children: [] });
  }

  for (const f of folders) {
    if (!f.id) continue;
    const node = byId.get(f.id)!;
    const pid = f.parentId ?? null;

    if (!pid) { roots.push(node); continue; }

    const parent = byId.get(pid);
    if (!parent) { roots.push(node); continue; }
    parent.children.push(node);
  }

  return roots;
}
