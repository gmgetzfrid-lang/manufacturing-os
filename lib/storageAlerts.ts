// lib/storageAlerts.ts
//
// Real watermark alerting: compare actual storage usage against the org's set
// quota and notify admins when it crosses a threshold. The band math is pure
// and unit-tested; runStorageAlerts wires it to the DB from the daily cron.

import type { SupabaseClient } from "@supabase/supabase-js";
import { workspaceFileBytes } from "@/lib/storageLimits";

export type AlertBand = "ok" | "warn" | "crit";

/** Usage→band against a real quota. warn at 70%, crit at 90%. */
export function alertBand(usedBytes: number, quotaBytes: number): { pct: number; band: AlertBand } {
  if (!(quotaBytes > 0)) return { pct: 0, band: "ok" };
  const pct = Math.round((usedBytes / quotaBytes) * 100);
  const band: AlertBand = pct >= 90 ? "crit" : pct >= 70 ? "warn" : "ok";
  return { pct, band };
}

/**
 * Check every org that has set a budget and drop an in-app notification to
 * its admins when use is high. Deduped: an admin isn't told again within 7
 * days. Use = the database tables plus the workspace's files, as measured
 * by the bucket walk (lib/storageUsage), so it matches the Storage page.
 * Without a walk (it failed and none was ever kept), the files fall back to
 * the sizes the records hold, which can only be lower: it still warns when
 * even that is over.
 */
export async function runStorageAlerts(sb: SupabaseClient, measured?: {
  tablesBytes: number | null;
  bucket: { bytes: number; byOrg: Record<string, number> } | null;
}): Promise<{ alerts: number; orgsChecked: number }> {
  let dbBytes = measured?.tablesBytes ?? null;
  if (dbBytes === null) {
    try {
      const { data } = await sb.rpc("mfg_table_stats");
      dbBytes = 0;
      for (const r of (data as Array<{ total_bytes: number }> | null) ?? []) dbBytes += Number(r.total_bytes) || 0;
    } catch { dbBytes = 0; }
  }
  let estimateBytes = 0;
  if (!measured?.bucket) {
    try {
      const { data } = await sb.rpc("mfg_storage_estimate");
      const e = ((data as Array<{ versions_bytes: number; photos_bytes: number; knowledge_bytes?: number }> | null) ?? [])[0];
      if (e) estimateBytes = (Number(e.versions_bytes) || 0) + (Number(e.photos_bytes) || 0) + (Number(e.knowledge_bytes) || 0);
    } catch { /* best-effort */ }
  }

  const { data: settings } = await sb
    .from("archive_settings")
    .select("org_id, quota_bytes")
    .not("quota_bytes", "is", null);
  const { count: orgCount } = await sb.from("orgs").select("id", { count: "exact", head: true });

  let alerts = 0, orgsChecked = 0;
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  for (const s of (settings as Array<{ org_id: string; quota_bytes: number | null }> | null) ?? []) {
    const quota = Number(s.quota_bytes) || 0;
    if (!(quota > 0)) continue;
    orgsChecked++;
    const files = measured?.bucket ? workspaceFileBytes(measured.bucket, s.org_id, orgCount ?? 1) : estimateBytes;
    const { pct, band } = alertBand((dbBytes ?? 0) + files, quota);
    if (band === "ok") continue;

    const { data: admins } = await sb
      .from("org_members").select("uid")
      .eq("org_id", s.org_id).eq("status", "active").in("role", ["Admin", "DocCtrl"]);
    for (const a of (admins as Array<{ uid: string }> | null) ?? []) {
      const { count } = await sb
        .from("notifications").select("id", { count: "exact", head: true })
        .eq("org_id", s.org_id).eq("user_id", a.uid).eq("kind", "storage_alert").gte("created_at", sevenDaysAgo);
      if ((count ?? 0) > 0) continue;
      await sb.from("notifications").insert({
        org_id: s.org_id, user_id: a.uid, kind: "storage_alert",
        title: band === "crit" ? `Workspace budget ${pct}% used: act now` : `Workspace budget ${pct}% used`,
        body: `This workspace's records and files are at ${pct}% of the budget an admin set. It's your own budget, not a hosting limit. Take a full backup and free up space (archive superseded revisions, purge disposable rows), or raise the budget in Admin → Storage.`,
        link: "/admin/storage",
      });
      alerts++;
    }
  }
  return { alerts, orgsChecked };
}
