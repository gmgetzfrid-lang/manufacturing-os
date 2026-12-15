// lib/storageUsage.ts: SERVER-ONLY. Real storage measurement.
//
//   - Files: walk this app's R2 bucket with ListObjectsV2 and sum the real
//     object sizes (about 1 list call per 1,000 files).
//   - Database tables: mfg_table_stats() (exact on-disk sizes from the
//     Postgres catalogs).
//   - Hosting limits: read from Supabase and Cloudflare (lib/platformFacts),
//     never set by hand and never a default. See lib/storageLimits.
//
// runPlatformStorageAlerts() is the nightly check. It tells every
// Admin/DocCtrl when the database disk Supabase reports runs high, when the
// reads themselves stop working, and when a part of the reading (the plan,
// the free plan's database size) isn't read, so no check goes quiet unseen.

import type { SupabaseClient } from "@supabase/supabase-js";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET } from "@/lib/r2";
import {
  limitRows, storageNotices, settledNoticeKinds, RETIRED_NOTICE_KINDS,
  type CloudflareFacts, type LimitRow, type ProviderRead, type SupabaseFacts,
} from "@/lib/storageLimits";
import {
  loadSavedFacts, saveFacts, mergeRead, projectRef, readSupabaseFacts, readCloudflareFacts, withoutSecrets,
  type SavedFacts,
} from "@/lib/platformFacts";
import { siteFacts, type SiteFacts } from "@/lib/siteFacts";

export interface R2Segment {
  /** Human label for the kind of file ("Knowledge library PDFs"). */
  label: string;
  bytes: number;
  objects: number;
  /** Newest object in this segment — proves a recent upload actually landed. */
  newest: string | null;
}

export interface R2Usage {
  bytes: number;
  objects: number;
  /** True when the walk hit the safety page cap — real usage is higher. */
  truncated: boolean;
  /** Where the bytes actually are, biggest first. A single total invites
   *  "is that even right?"; the breakdown is the receipt. */
  segments: R2Segment[];
  /** Newest object anywhere in the bucket. If this predates an upload the
   *  user just made, the number on screen is stale — not wrong. */
  newest: string | null;
  /** Bytes under each workspace's own folder (orgs/<id>/). */
  byOrg: Record<string, number>;
}

/** Which kind of file a storage key holds. Keys are laid out by feature
 *  (`orgs/<id>/knowledge/...`), so the path segment after the org id is the
 *  discriminator; anything unrecognized is reported as-is rather than
 *  silently folded into "other", because an unexplained bucket of bytes is
 *  exactly what makes a storage number untrustworthy. */
export function segmentForKey(key: string): string {
  const parts = key.split("/").filter(Boolean);
  const feature = parts[0] === "orgs" && parts.length > 2 ? parts[2] : parts[0] ?? "";
  switch (feature) {
    // orgs/<org>/libraries/<libraryId>/... — every controlled revision and
    // the source CAD attached to it.
    case "libraries": return "Controlled document revisions";
    case "knowledge": return "Knowledge library files";
    case "assets": return "Asset photos";
    case "plot-plans": return "Plot plans";
    case "project-intake": return "Project intake uploads";
    case "output-templates":
    case "output-examples":
    case "output-data": return "Output templates";
    case "branding": return "Branding & logos";
    case "diagnostics": return "Diagnostics";
    case "avatars": return "Avatars";
    case "data": return "Offline archives";
    case "exports": return "Export artifacts";
    default: return feature ? `Other - ${feature}/` : "Other - bucket root";
  }
}

/** Walk the whole bucket and sum real object sizes, grouped by what the
 *  files are. One pass, no extra API cost over the plain total. */
export async function measureR2Usage(maxPages = 500): Promise<R2Usage> {
  let bytes = 0;
  let objects = 0;
  let token: string | undefined;
  let pages = 0;
  let newest: string | null = null;
  const groups = new Map<string, R2Segment>();
  const byOrg: Record<string, number> = {};
  do {
    const res = await r2.send(new ListObjectsV2Command({
      Bucket: R2_BUCKET,
      ContinuationToken: token,
      MaxKeys: 1000,
    }));
    for (const obj of res.Contents ?? []) {
      const size = obj.Size ?? 0;
      bytes += size;
      objects++;
      const at = obj.LastModified?.toISOString() ?? null;
      if (at && (!newest || at > newest)) newest = at;
      const key = obj.Key ?? "";
      if (key.startsWith("orgs/")) {
        const org = key.split("/")[1];
        if (org) byOrg[org] = (byOrg[org] ?? 0) + size;
      }
      const label = segmentForKey(key);
      const seg = groups.get(label) ?? { label, bytes: 0, objects: 0, newest: null };
      seg.bytes += size;
      seg.objects++;
      if (at && (!seg.newest || at > seg.newest)) seg.newest = at;
      groups.set(label, seg);
    }
    token = res.IsTruncated ? res.NextContinuationToken : undefined;
    pages++;
  } while (token && pages < maxPages);
  const segments = [...groups.values()].sort((a, b) => b.bytes - a.bytes);
  return { bytes, objects, truncated: !!token, segments, newest, byOrg };
}

/** Exact DB bytes via the migrated stats function; null when unavailable. */
export async function measureDbBytes(sb: SupabaseClient): Promise<number | null> {
  const { data, error } = await sb.rpc("mfg_table_stats");
  if (error || !data) return null;
  let total = 0;
  for (const row of data as Array<{ total_bytes: number }>) {
    total += Number(row.total_bytes) || 0;
  }
  return total;
}

export interface PlatformStorageStatus {
  /** This app's bucket: the live walk, or the last complete one when the
   *  walk failed (then `live` is false and `error` says why). */
  bucket: (Omit<R2Usage, "segments" | "newest"> & { segments: R2Segment[]; newest: string | null; readAt: string; live: boolean }) | null;
  bucketError: string | null;
  /** Database tables, summed (mfg_table_stats). */
  tablesBytes: number | null;
  supabase: ProviderRead<SupabaseFacts>;
  cloudflare: ProviderRead<CloudflareFacts>;
  /** Hosting limits read from Supabase, the most pressing first (no workspace row). */
  rows: LimitRow[];
  /** Which copy of the app made these reads (the live site or a preview)
   *  and when it was built: a key saved in Vercel reaches only the copies
   *  it is set for, built after the save. */
  site: SiteFacts;
}

/** Measure everything and read the limits. Never throws: each part that
 *  fails says why and falls back to its last good reading. */
export async function measurePlatformStorage(sb: SupabaseClient, opts?: { tablesBytes?: number | null; budgetMs?: number }): Promise<PlatformStorageStatus> {
  const now = new Date().toISOString();
  const deadline = Date.now() + (opts?.budgetMs ?? 15000);
  const saved: SavedFacts = await loadSavedFacts(sb);
  // A reading saved for another project (the app was moved) isn't this one's.
  const ref = projectRef();
  const savedSupabase = saved.supabase && saved.supabase.facts?.ref === ref ? saved.supabase : null;

  const [walk, tablesBytes, sbLive, cfLive] = await Promise.all([
    measureR2Usage().then((u) => ({ ok: true as const, u }), (e) => ({ ok: false as const, error: withoutSecrets(String((e as Error)?.message ?? e)) })),
    opts?.tablesBytes !== undefined ? Promise.resolve(opts.tablesBytes) : measureDbBytes(sb).catch(() => null),
    // Neither read throws. If one ever does, its message isn't shown: an
    // exception can quote the request, token and all.
    readSupabaseFacts(deadline).catch(() => ({ ok: false as const, connected: true, reason: "The Supabase read broke inside the app.", fix: "Tell whoever maintains the app." })),
    readCloudflareFacts(deadline).catch(() => ({ ok: false as const, connected: true, reason: "The Cloudflare read broke inside the app.", fix: "Tell whoever maintains the app." })),
  ]);

  const s = mergeRead(sbLive, savedSupabase, saved.supabaseFailSince, now);
  const c = mergeRead(cfLive, saved.cloudflare, saved.cloudflareFailSince, now);

  let bucket: PlatformStorageStatus["bucket"] = null;
  let bucketError: string | null = null;
  let savedBucket = saved.bucket ?? null;
  if (walk.ok) {
    bucket = { ...walk.u, readAt: now, live: true };
    // Only a complete walk is worth keeping as the last good one.
    if (!walk.u.truncated) savedBucket = { bytes: walk.u.bytes, objects: walk.u.objects, byOrg: walk.u.byOrg, readAt: now };
  } else {
    bucketError = walk.error;
    if (savedBucket) bucket = { ...savedBucket, truncated: false, segments: [], newest: null, live: false };
  }

  await saveFacts(sb, {
    supabase: s.save, supabaseFailSince: s.failSince,
    cloudflare: c.save, cloudflareFailSince: c.failSince,
    bucket: savedBucket,
  });

  return {
    bucket, bucketError, tablesBytes,
    supabase: s.read, cloudflare: c.read,
    rows: limitRows({ supabase: s.read }),
    // BUILD_TIME spelled out in full: the build writes it in only where it
    // finds those exact words (see lib/siteFacts).
    site: siteFacts({ ...process.env, BUILD_TIME: process.env.BUILD_TIME }),
  };
}

/** Nightly: tell every org's Admin/DocCtrl when a hosting limit read from
 *  Supabase runs high, when the reads stop working, or when a part of the
 *  reading (the plan, the free plan's database size) isn't read. Each
 *  notice repeats at most once per its own window. Marks as read the unread
 *  notices of kinds this check no longer sends (the old ones measured
 *  against a guessed plan), and the "can't read" and "not read" ones once
 *  the read works again. */
export async function runPlatformStorageAlerts(sb: SupabaseClient, measured?: PlatformStorageStatus): Promise<{
  status: PlatformStorageStatus; alerts: number; cleared: number;
}> {
  const status = measured ?? await measurePlatformStorage(sb);
  let alerts = 0;
  let cleared = 0;

  try {
    const { data } = await sb.from("notifications").update({ read_at: new Date().toISOString() })
      .in("kind", [...RETIRED_NOTICE_KINDS, ...settledNoticeKinds(status.supabase)]).is("read_at", null).select("id");
    cleared = (data as unknown[] | null)?.length ?? 0;
  } catch { /* nothing to clear */ }

  const notices = storageNotices({ rows: status.rows, supabase: status.supabase });
  if (notices.length === 0) return { status, alerts, cleared };

  const { data: orgs } = await sb.from("orgs").select("id");
  for (const org of (orgs as Array<{ id: string }> | null) ?? []) {
    const { data: admins } = await sb
      .from("org_members").select("uid")
      .eq("org_id", org.id).eq("status", "active").in("role", ["Admin", "DocCtrl"]);
    for (const a of (admins as Array<{ uid: string }> | null) ?? []) {
      for (const n of notices) {
        const since = new Date(Date.now() - n.everyDays * 86400 * 1000).toISOString();
        const { count } = await sb
          .from("notifications").select("id", { count: "exact", head: true })
          .eq("org_id", org.id).eq("user_id", a.uid)
          .eq("kind", n.kind).gte("created_at", since);
        if ((count ?? 0) > 0) continue;
        const { error } = await sb.from("notifications").insert({
          org_id: org.id, user_id: a.uid, kind: n.kind,
          title: n.title, body: n.body, link: "/admin/storage",
        });
        if (!error) alerts++;
      }
    }
  }
  return { status, alerts, cleared };
}
