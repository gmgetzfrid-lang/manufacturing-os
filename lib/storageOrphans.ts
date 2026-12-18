// lib/storageOrphans.ts — SERVER-ONLY. Find (and reclaim) R2 objects that
// nothing in the database references anymore.
//
// The old knowledge-upload flow deleted index rows but never the PDF, and
// over time other flows can strand files the same way — the bucket only
// grows. This module walks one workspace's files, collects EVERY storage
// key the database references, and diffs.
//
// SAFETY MODEL — deleting a live file is unrecoverable, so this fails
// closed at every layer:
//   - one workspace at a time: only keys under `orgs/<orgId>/` are listed,
//     so a workspace's Admin never touches another workspace's files;
//   - only the folders whose references are read below are judged at all
//     (CLEANABLE). A folder added later is kept, never guessed at, until its
//     table is registered here;
//   - the reference collector queries a fixed list of known key columns;
//     if ANY query errors (table renamed, column dropped), the whole scan
//     ABORTS rather than treating those keys as unreferenced;
//   - each table is read in id order, a page after the last id read, so a
//     row saved or removed while the scan runs can't shift another out of
//     the pages;
//   - objects younger than MIN_AGE_DAYS are never candidates (in-flight
//     uploads whose DB row lands after the object);
//   - deletion re-runs the full scan server-side and only deletes keys that
//     are STILL orphans — the client's list is display, not authority.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ListObjectsV2Command, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET } from "@/lib/r2";
import { stringsIn } from "@/lib/stringsIn";

const MIN_AGE_DAYS = 7;

/** The folders under `orgs/<orgId>/` the clean-up may judge, each one's
 *  references read below. Anything else (a user's private files, generated
 *  output data, a folder added later) is never a candidate. */
export const CLEANABLE = [
  "libraries/",        // document_versions
  "knowledge/",        // knowledge_documents
  "assets/",           // asset_photos
  "plot-plans/",       // plot_plans
  "branding/",         // org_configurations, libraries/collections covers and backgrounds
  "output-templates/", // output_templates
  "output-examples/",  // output_templates
  "packages/",         // org_configurations (each project's packages)
  "package-kit/",      // org_configurations (the kit)
  "shares/",           // document_shares
  "chat/",             // chat_messages
  "project-costs/",    // cost_documents
  "project-setup/",    // cost_documents, projects
  "projects/",         // projects (post-event review pictures)
  "project-intake/",   // tickets, document_versions
  "diagnostics/",      // nothing: upload probes
];

const isStorageKey = (path: string | null | undefined): path is string =>
  !!path && !/^(https?:|blob:|data:)/i.test(path);

/** The folder one workspace's files live in; null for an id that could reach outside it. */
export function orgPrefix(orgId: string): string | null {
  return /^[A-Za-z0-9_-]+$/.test(orgId) ? `orgs/${orgId}/` : null;
}

/** May the clean-up judge this key at all (under the workspace's folder, in a folder whose references are read)? */
export function judged(key: string, prefix: string): boolean {
  if (!key.startsWith(prefix)) return false;
  const rest = key.slice(prefix.length);
  return CLEANABLE.some((c) => rest.startsWith(c));
}

/** Every storage key the database references. Throws on ANY query error —
 *  an incomplete reference set must never masquerade as a complete one. */
export async function collectReferencedKeys(sb: SupabaseClient): Promise<Set<string>> {
  const keys = new Set<string>();
  const add = (path: string | null | undefined) => {
    if (isStorageKey(path)) keys.add(path);
  };
  const addAll = (v: unknown) => { for (const s of stringsIn(v)) add(s); };

  // Each source: [label, table, columns (with id), extractor]. Tables added
  // later MUST be registered here (and their folder in CLEANABLE).
  type Extractor = (rows: Array<Record<string, unknown>>) => void;
  const sources: Array<[string, string, string, Extractor]> = [
    ["document_versions", "document_versions", "id, file_url, source_file_key", (rows) => {
      for (const r of rows) { add(r.file_url as string); add(r.source_file_key as string); }
    }],
    ["knowledge_documents", "knowledge_documents", "id, file_key", (rows) => {
      for (const r of rows) add(r.file_key as string);
    }],
    ["asset_photos", "asset_photos", "id, file_url", (rows) => {
      for (const r of rows) add(r.file_url as string);
    }],
    ["tickets(attachments)", "tickets", "id, attachments", (rows) => {
      for (const r of rows) {
        for (const att of (r.attachments as Array<{ url?: string }> | null) ?? []) add(att?.url);
      }
    }],
    ["markup_requests", "markup_requests", "id, shared_markup_url", (rows) => {
      for (const r of rows) add(r.shared_markup_url as string);
    }],
    ["plot_plans", "plot_plans", "id, image_path", (rows) => {
      for (const r of rows) add(r.image_path as string);
    }],
    // Covers, and the page backgrounds kept in page_config.
    ["libraries(cover, page)", "libraries", "id, cover_image_url, page_config", (rows) => {
      for (const r of rows) { add(r.cover_image_url as string); addAll(r.page_config); }
    }],
    ["collections(cover, page)", "collections", "id, cover_image_url, page_config", (rows) => {
      for (const r of rows) { add(r.cover_image_url as string); addAll(r.page_config); }
    }],
    ["users(avatar)", "users", "id, avatar_path", (rows) => {
      for (const r of rows) add(r.avatar_path as string);
    }],
    // Every setting, read all the way down: work packages keep their photos,
    // added files and signed scans in here (and the kit its sheets), and a
    // setting added later is covered without being registered. Only the
    // logo was read before, so a package's files looked like orphans.
    ["org_configurations", "org_configurations", "id, data", (rows) => {
      for (const r of rows) addAll(r.data);
    }],
    // Registered late — output templates shipped after this collector was
    // written, so every uploaded .docx/.xlsx template and example was an
    // "orphan" seven days after upload and eligible for permanent deletion.
    ["output_templates", "output_templates", "id, template_file_key, example_files", (rows) => {
      for (const r of rows) {
        add(r.template_file_key as string);
        for (const ex of (r.example_files as Array<{ key?: string; url?: string }> | null) ?? []) {
          add(ex?.key ?? ex?.url);
        }
      }
    }],
    // Quotes, invoices, AFEs and budgets (financial records).
    ["cost_documents", "cost_documents", "id, file_url", (rows) => {
      for (const r of rows) add(r.file_url as string);
    }],
    // A project's post-event review pictures (shift_times) and its setup.
    ["projects(review, setup)", "projects", "id, shift_times, setup_state", (rows) => {
      for (const r of rows) { addAll(r.shift_times); addAll(r.setup_state); }
    }],
    // Files attached in Intelligence: a later question reads them again.
    ["chat_messages(attachments)", "chat_messages", "id, attachments", (rows) => {
      for (const r of rows) addAll(r.attachments);
    }],
    // Marked-up copies behind a Send link (valid up to 30 days).
    ["document_shares(items)", "document_shares", "id, items", (rows) => {
      for (const r of rows) addAll(r.items);
    }],
  ];

  for (const [label, table, select, extract] of sources) {
    // Page through in id order, each page after the last id read (not by
    // offset): a row saved or removed meanwhile can't push another out of view.
    let last: string | null = null;
    for (;;) {
      const base = sb.from(table).select(select);
      const { data, error } = await (last === null ? base : base.gt("id", last)).order("id", { ascending: true }).limit(1000);
      if (error) {
        throw new Error(`reference scan failed at ${label}: ${error.message} - aborting (fail-closed)`);
      }
      const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
      extract(rows);
      if (rows.length < 1000) break;
      const id = rows[rows.length - 1]?.id;
      if (id == null) throw new Error(`reference scan failed at ${label}: a row without an id - aborting (fail-closed)`);
      last = String(id);
    }
  }
  return keys;
}

export interface OrphanScan {
  orphans: Array<{ key: string; size: number; lastModified: string | null }>;
  orphanBytes: number;
  /** Files judged (this workspace's, in the folders the clean-up reads). */
  totalObjects: number;
  totalBytes: number;
  /** Of those, how many the database names. */
  referencedKeys: number;
  skippedYoung: number;
  truncated: boolean;
}

/** Walk one workspace's files and report those nothing references. Read-only. */
export async function scanOrphans(sb: SupabaseClient, orgId: string, maxPages = 500): Promise<OrphanScan> {
  const prefix = orgPrefix(orgId);
  if (!prefix) throw new Error("That isn't a workspace id.");
  const referenced = await collectReferencedKeys(sb);
  const cutoff = Date.now() - MIN_AGE_DAYS * 86400 * 1000;

  const orphans: OrphanScan["orphans"] = [];
  let orphanBytes = 0, totalObjects = 0, totalBytes = 0, skippedYoung = 0, inUse = 0;
  let token: string | undefined;
  let pages = 0;
  do {
    const res = await r2.send(new ListObjectsV2Command({
      Bucket: R2_BUCKET, Prefix: prefix, ContinuationToken: token, MaxKeys: 1000,
    }));
    for (const obj of res.Contents ?? []) {
      const key = obj.Key ?? "";
      if (!key || !judged(key, prefix)) continue;
      const size = obj.Size ?? 0;
      totalObjects++;
      totalBytes += size;
      if (referenced.has(key)) { inUse++; continue; }
      if ((obj.LastModified?.getTime() ?? Date.now()) > cutoff) { skippedYoung++; continue; }
      orphans.push({ key, size, lastModified: obj.LastModified?.toISOString() ?? null });
      orphanBytes += size;
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
    pages++;
  } while (token && pages < maxPages);

  orphans.sort((a, b) => b.size - a.size);
  return {
    orphans, orphanBytes, totalObjects, totalBytes,
    referencedKeys: inUse, skippedYoung, truncated: !!token,
  };
}

/** Delete one workspace's orphans. RE-SCANS server-side and deletes only
 *  keys that are STILL orphans right now — the caller's list is never trusted. */
export async function deleteOrphans(sb: SupabaseClient, orgId: string): Promise<{
  deleted: number; freedBytes: number; errors: string[];
}> {
  const prefix = orgPrefix(orgId);
  if (!prefix) throw new Error("That isn't a workspace id.");
  const scan = await scanOrphans(sb, orgId);
  const out = { deleted: 0, freedBytes: 0, errors: [] as string[] };
  // (Checked once more: nothing outside this workspace's judged folders goes.)
  const doomed = scan.orphans.filter((o) => judged(o.key, prefix));
  for (let i = 0; i < doomed.length; i += 500) {
    const batch = doomed.slice(i, i + 500);
    try {
      const res = await r2.send(new DeleteObjectsCommand({
        Bucket: R2_BUCKET,
        Delete: { Objects: batch.map((o) => ({ Key: o.key })), Quiet: true },
      }));
      const failed = new Set((res.Errors ?? []).map((e) => e.Key ?? ""));
      for (const e of res.Errors ?? []) out.errors.push(`${e.Key}: ${e.Message}`);
      for (const o of batch) {
        if (!failed.has(o.key)) { out.deleted++; out.freedBytes += o.size; }
      }
    } catch (e) {
      out.errors.push((e as Error).message);
      break;
    }
  }
  return out;
}
