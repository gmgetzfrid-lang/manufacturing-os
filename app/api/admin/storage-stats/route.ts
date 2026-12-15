// GET /api/admin/storage-stats?orgId=...
//
// Read-only deployment-wide storage/usage snapshot for the admin "Storage &
// Usage" dashboard: per-table sizes, the real bucket walk, and the hosting
// limits as Supabase and Cloudflare report them (lib/platformFacts; never a
// guessed plan, never set by hand). Admin-gated; changes nothing except
// keeping the last good reading for next time. Backed by the SECURITY
// DEFINER functions in migration 20260805 (aggregates only).

import { NextRequest, NextResponse } from "next/server";
import { authorizeOrgRole } from "@/lib/serverAuth";
import { classifyTable, type DataClass } from "@/lib/storageClassify";
import { measurePlatformStorage } from "@/lib/storageUsage";
import { workspaceFileBytes } from "@/lib/storageLimits";

export const runtime = "nodejs";

const ADMIN_ROLES = ["Admin", "Manager", "DocCtrl"];

interface TableStat { table_name: string; row_estimate: number; total_bytes: number }
interface StorageEst {
  versions_bytes: number; photos_bytes: number; knowledge_bytes?: number;
  version_count: number; photo_count: number; knowledge_count?: number;
}

export async function GET(req: NextRequest) {
  const orgId = req.nextUrl.searchParams.get("orgId") || "";
  const actor = await authorizeOrgRole(req, orgId, ADMIN_ROLES);
  if ("error" in actor) return NextResponse.json({ error: actor.error }, { status: actor.status });
  const sb = actor.admin;

  const { data: statRows, error: statErr } = await sb.rpc("mfg_table_stats");
  if (statErr) {
    return NextResponse.json(
      { error: `Storage stats unavailable - apply migration 20260805. (${statErr.message})` },
      { status: 503 },
    );
  }
  const tables = ((statRows as TableStat[] | null) ?? []).map((t) => {
    const cls = classifyTable(t.table_name);
    return {
      name: t.table_name,
      rows: Math.max(0, Number(t.row_estimate) || 0),
      bytes: Math.max(0, Number(t.total_bytes) || 0),
      category: cls.category,
      reason: cls.reason,
      grower: !!cls.grower,
    };
  });
  const dbBytes = tables.reduce((a, t) => a + t.bytes, 0);
  // Bytes by bucket — the "what's safe to purge vs must keep" headline.
  const byCategory: Record<DataClass, number> = { purge: 0, archive: 0, reference: 0 };
  for (const t of tables) byCategory[t.category] += t.bytes;

  let r2 = {
    totalBytes: 0, versionsBytes: 0, photosBytes: 0, knowledgeBytes: 0,
    versionCount: 0, photoCount: 0, knowledgeCount: 0,
  };
  const { data: estRows } = await sb.rpc("mfg_storage_estimate");
  const est = ((estRows as StorageEst[] | null) ?? [])[0];
  if (est) {
    const versionsBytes = Number(est.versions_bytes) || 0;
    const photosBytes = Number(est.photos_bytes) || 0;
    // Present until migration 20261008 lands; absent means the deployment's
    // estimate genuinely cannot see knowledge files, so it stays 0 rather
    // than quietly inheriting a wrong number.
    const knowledgeBytes = Number(est.knowledge_bytes) || 0;
    r2 = {
      totalBytes: versionsBytes + photosBytes + knowledgeBytes,
      versionsBytes,
      photosBytes,
      knowledgeBytes,
      versionCount: Number(est.version_count) || 0,
      photoCount: Number(est.photo_count) || 0,
      knowledgeCount: Number(est.knowledge_count) || 0,
    };
  }

  // Dedup opportunity — identical files stored more than once (best-effort).
  let dedup: {
    totalVersions: number; totalBytes: number; distinctHashes: number;
    dupGroups: number; reclaimableBytes: number;
  } | null = null;
  {
    const { data: dedupRows, error: dedupErr } = await sb.rpc("mfg_dedup_stats");
    const d = ((dedupRows as Array<{
      total_versions: number; total_bytes: number; distinct_hashes: number;
      dup_groups: number; reclaimable_bytes: number;
    }> | null) ?? [])[0];
    if (!dedupErr && d) {
      dedup = {
        totalVersions: Number(d.total_versions) || 0,
        totalBytes: Number(d.total_bytes) || 0,
        distinctHashes: Number(d.distinct_hashes) || 0,
        dupGroups: Number(d.dup_groups) || 0,
        reclaimableBytes: Number(d.reclaimable_bytes) || 0,
      };
    }
  }

  // AI usage (shared-key load) — best-effort; null if metering isn't migrated.
  let ai: { last24h: number; last30d: number } | null = null;
  try {
    const since24 = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const since30 = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const [a, b] = await Promise.all([
      sb.from("ai_usage_events").select("*", { count: "exact", head: true }).gte("created_at", since24),
      sb.from("ai_usage_events").select("*", { count: "exact", head: true }).gte("created_at", since30),
    ]);
    if (!a.error && !b.error) ai = { last24h: a.count ?? 0, last30d: b.count ?? 0 };
  } catch { ai = null; }

  // REAL use and the hosting limits: walk the bucket, read Supabase and
  // Cloudflare. Never throws; each part says why it failed and falls back
  // to its last good reading.
  const measured = await measurePlatformStorage(sb, { tablesBytes: dbBytes, budgetMs: 12000 });
  const [{ data: settingsRow }, { count: orgCount }] = await Promise.all([
    sb.from("archive_settings").select("quota_bytes").eq("org_id", orgId).maybeSingle(),
    sb.from("orgs").select("id", { count: "exact", head: true }),
  ]);
  const quotaBytes = Number((settingsRow as { quota_bytes?: number | null } | null)?.quota_bytes) || null;
  const filesBytes = measured.bucket ? workspaceFileBytes(measured.bucket, orgId, orgCount ?? 1) : r2.totalBytes;

  return NextResponse.json({
    generatedAt: new Date().toISOString(),
    db: { totalBytes: dbBytes, tables, byCategory },
    r2Estimate: r2,
    // Without the per-workspace split: other workspaces' IDs aren't this
    // admin's business.
    r2Real: measured.bucket ? (({ byOrg: _byOrg, ...rest }) => rest)(measured.bucket) : null,
    r2Error: measured.bucketError,
    hosting: {
      supabase: measured.supabase,
      cloudflare: measured.cloudflare,
      // Which copy of the app answered (live or preview) and when it was
      // built: why a key saved in Vercel may not be in it.
      site: measured.site,
    },
    workspace: {
      quotaBytes,
      filesBytes,
      filesMeasured: !!measured.bucket,
      usedBytes: dbBytes + filesBytes,
      orgCount: orgCount ?? 1,
    },
    dedup,
    ai,
    note:
      "Table sizes on disk are exact; row counts are Postgres planner estimates (refresh with ANALYZE). " +
      "The file total walks the actual bucket. Hosting limits are read from Supabase and Cloudflare.",
  });
}
