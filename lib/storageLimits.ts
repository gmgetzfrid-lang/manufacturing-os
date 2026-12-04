// lib/storageLimits.ts: the storage limits, worked out only from what
// Supabase and Cloudflare report. Pure: no network, no database, safe to
// import on the client.
//
// Nothing here guesses a plan. A limit shows only when it was READ from the
// provider, or when an admin set the workspace's own budget. When a read
// fails, the last good reading is used and marked with its date; when there
// has never been one, there is no limit and no percent, never a default.
//
// The few numbers no API returns are billing facts the providers publish.
// They're below with where they come from, and none of them is ever used as
// the limit of a paid plan:
//   - Supabase, docs/guides/platform/database-size (read Dec 4, 2026):
//     "When disk usage reaches 95%, Supabase puts your database into
//     read-only mode" (free); on paid plans the disk "expands automatically
//     when the database reaches 90%" by 50%, at most 4 times a day, and goes
//     read-only at 95% only when it can't grow. The free plan's disk is a
//     fixed 2 GB (read live anyway) with a 500 MB database size quota that
//     Supabase measures as the month's average size.
//   - Supabase, manage-your-usage/disk-size: Pro and Team include 8 GB,
//     extra disk $0.125 per GB a month. Disk size counts toward the spend
//     cap, and no API says whether the cap is on.
//   - Cloudflare, r2/platform/limits: "Data storage per bucket | Unlimited".
//     r2/pricing: Standard storage free "10 GB-month / month", then
//     "$0.015 / GB-month". No Cloudflare API returns either number.

export type Band = "ok" | "warn" | "crit";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;

/** Published, not readable. Shown as billing notes, never as a limit. */
export const PUBLISHED = {
  checkedOn: "Dec 4, 2026",
  supabase: {
    readOnlyPct: 95,
    growsAtPct: 90,
    freeDbQuotaBytes: 500 * MiB,
    paidIncludedDiskGb: 8,
    extraDiskPerGbMonth: 0.125,
  },
  r2: { freeGbMonth: 10, perGbMonth: 0.015 },
} as const;

/** What Supabase's Management API said about this project. */
export interface SupabaseFacts {
  ref: string;
  /** As Supabase names it: free, pro, team, enterprise or platform. */
  plan: string;
  /** The disk the database lives on: fs_size_bytes / fs_used_bytes. */
  disk: { sizeBytes: number; usedBytes: number; at: string | null };
  diskType: string | null;
  /** Most the disk can autoscale to, when Supabase reports one. */
  autoscaleMaxBytes: number | null;
  /** pg_database_size(), when the read-only query answered. */
  dbBytes: number | null;
}

/** What Cloudflare's API said: every bucket on the account. */
export interface CloudflareFacts {
  bytes: number;
  objects: number;
  standardBytes: number;
}

/** One provider's reading: the newest good one, and whether the latest
 *  attempt worked. */
export interface ProviderRead<T> {
  /** A token is set, so the app can read this provider. */
  connected: boolean;
  /** The newest good reading: live, or saved from an earlier read. */
  facts: T | null;
  readAt: string | null;
  /** True when `facts` were read just now. */
  live: boolean;
  /** Set when the latest read failed: why, what to do, and since when. */
  failure: { reason: string; fix: string; since: string } | null;
}

export interface LimitRow {
  key: "disk" | "disk_max" | "db_quota" | "workspace";
  label: string;
  usedBytes: number;
  limitBytes: number;
  pct: number;
  band: Band;
  /** What happens at the limit, one line. */
  atLimit: string;
  /** Where the limit came from. */
  from: "Supabase" | "an admin";
  asOf: string | null;
  /** The reading is an earlier one: the latest read failed. */
  stale: boolean;
}

const PAID = new Set(["pro", "team"]);
export const isPaidPlan = (plan: string | null | undefined) => !!plan && plan !== "free";

/** Bands: warn and crit as percents of the limit. */
export function band(used: number, limit: number, warn: number, crit: number): { pct: number; band: Band } {
  if (!(limit > 0) || !Number.isFinite(used)) return { pct: 0, band: "ok" };
  const pct = Math.round((used / limit) * 100);
  return { pct, band: pct >= crit ? "crit" : pct >= warn ? "warn" : "ok" };
}

export function planName(plan: string): string {
  const p = plan.toLowerCase();
  return p === "pro" ? "Pro" : p === "team" ? "Team" : p === "free" ? "Free"
    : p === "enterprise" ? "Enterprise" : p === "platform" ? "Platform" : plan;
}

/** The limits that are known, tightest first. */
export function limitRows(input: {
  supabase: ProviderRead<SupabaseFacts> | null;
  workspace?: { quotaBytes: number | null; usedBytes: number } | null;
}): LimitRow[] {
  const rows: LimitRow[] = [];
  const s = input.supabase;
  const f = s?.facts;
  if (f) {
    const stale = !s!.live;
    const asOf = f.disk.at ?? s!.readAt;
    const free = f.plan === "free";
    const d = band(f.disk.usedBytes, f.disk.sizeBytes, 80, 90);
    rows.push({
      key: "disk", label: "Database disk", usedBytes: f.disk.usedBytes, limitBytes: f.disk.sizeBytes,
      pct: d.pct, band: d.band, from: "Supabase", asOf, stale,
      atLimit: free
        ? "Fixed size on the free plan. At 95% the database stops taking changes."
        : PAID.has(f.plan)
          ? "Grows by half on its own at 90%, unless the spend cap blocks it. At 95% the database stops taking changes."
          : "At 95% the database stops taking changes unless the disk can grow.",
    });
    if (!free && f.autoscaleMaxBytes && f.autoscaleMaxBytes > 0) {
      const m = band(f.disk.usedBytes, f.autoscaleMaxBytes, 70, 90);
      rows.push({
        key: "disk_max", label: "Disk growth limit", usedBytes: f.disk.usedBytes, limitBytes: f.autoscaleMaxBytes,
        pct: m.pct, band: m.band, from: "Supabase", asOf, stale,
        atLimit: "Past this, the disk can't grow on its own. Raise it in Supabase.",
      });
    }
    if (free && f.dbBytes !== null) {
      const q = band(f.dbBytes, PUBLISHED.supabase.freeDbQuotaBytes, 70, 90);
      rows.push({
        key: "db_quota", label: "Free plan database quota", usedBytes: f.dbBytes, limitBytes: PUBLISHED.supabase.freeDbQuotaBytes,
        pct: q.pct, band: q.band, from: "Supabase", asOf: s!.readAt, stale,
        atLimit: "Supabase counts the month's average size. Over it, it may restrict the project until you upgrade.",
      });
    }
  }
  const w = input.workspace;
  if (w && w.quotaBytes && w.quotaBytes > 0) {
    const b = band(w.usedBytes, w.quotaBytes, 70, 90);
    rows.push({
      key: "workspace", label: "Workspace budget", usedBytes: w.usedBytes, limitBytes: w.quotaBytes,
      pct: b.pct, band: b.band, from: "an admin", asOf: null, stale: false,
      atLimit: "Your own budget, not a hosting limit. Admins are told at 70% and 90%.",
    });
  }
  return rows.sort((a, b) => b.pct - a.pct);
}

/** The files a workspace's budget counts: its own folder, or the whole
 *  bucket when it's the only workspace (shared files are then all its). */
export function workspaceFileBytes(bucket: { bytes: number; byOrg: Record<string, number> }, orgId: string, orgCount: number): number {
  return orgCount <= 1 ? bucket.bytes : bucket.byOrg[orgId] ?? 0;
}

/** The worst band across rows. */
export function worstBand(rows: Array<{ band: Band }>): Band {
  return rows.some((r) => r.band === "crit") ? "crit" : rows.some((r) => r.band === "warn") ? "warn" : "ok";
}

// ── What a failed read says ──────────────────────────────────────────────

/** Plain words for a failed call to a provider's API. */
export function readFailure(provider: "Supabase" | "Cloudflare", call: string, status: number | null, detail: string): { reason: string; fix: string } {
  const tokenVar = provider === "Supabase" ? "SUPABASE_ACCESS_TOKEN" : "CLOUDFLARE_API_TOKEN";
  const later = "Nothing to do. The app tries again each time this page opens and every night.";
  if (status === 401) return {
    reason: `${provider} turned down the access token (${call}). It may have expired or been revoked.`,
    fix: provider === "Supabase"
      ? `Make a new token at supabase.com/dashboard/account/tokens and replace ${tokenVar} in Vercel, then redeploy.`
      : `Make a new token in Cloudflare (My Profile, API Tokens) and replace ${tokenVar} in Vercel, then redeploy.`,
  };
  if (status === 403) return {
    reason: `The ${provider} token isn't allowed to read ${call}.`,
    fix: provider === "Supabase"
      ? "Give the token read access to this project's organization, project settings and database, or make a new one that has it."
      : "Edit the token in Cloudflare: Account, Workers R2 Storage, Read, for this account.",
  };
  if (status === 404) return {
    reason: `${provider} says ${call} doesn't exist for this ${provider === "Supabase" ? "project" : "account"}.`,
    fix: provider === "Supabase"
      ? "Check that the token's account is in this project's organization. If the app uses a custom domain, set SUPABASE_PROJECT_REF."
      : "Check R2_ACCOUNT_ID in Vercel.",
  };
  if (status === 429) return { reason: `Too many requests to ${provider}'s API just now (${call}).`, fix: later };
  if (status !== null && status >= 500) return { reason: `${provider}'s API had an error (HTTP ${status}, ${call}).`, fix: later };
  if (detail === "timeout") return { reason: `${provider} didn't answer in time (${call}).`, fix: later };
  if (detail === "shape") return {
    reason: `${provider} sent an answer the app doesn't understand (${call}).`,
    fix: `${provider}'s API may have changed. Tell whoever maintains the app.`,
  };
  if (status !== null) return { reason: `${provider} refused ${call} (HTTP ${status}${detail ? `: ${detail}` : ""}).`, fix: later };
  return { reason: `Couldn't reach ${provider} (${call}${detail ? `: ${detail}` : ""}).`, fix: later };
}

export const NOT_CONNECTED = {
  Supabase: {
    reason: "Not connected to Supabase, so the app can't read your plan or how full the database disk is.",
    fix: "In Supabase, make an access token (supabase.com/dashboard/account/tokens) that can read this project. Add it in Vercel as SUPABASE_ACCESS_TOKEN, then redeploy.",
  },
  Cloudflare: {
    reason: "Not connected to Cloudflare's API, so the account total across every bucket isn't read. This app's own bucket is still measured exactly.",
    fix: "Optional. In Cloudflare, make an API token with Account, Workers R2 Storage, Read. Add it in Vercel as CLOUDFLARE_API_TOKEN, then redeploy.",
  },
} as const;

// ── Notices ──────────────────────────────────────────────────────────────

const fmt = (bytes: number) => bytes >= GiB
  ? `${(bytes / GiB).toFixed(1)} GB`
  : `${Math.round(bytes / MiB).toLocaleString("en-US")} MB`;

/** How long ago, in words. Notices avoid clock times: the server doesn't
 *  know the reader's time zone. */
export function ago(iso: string | null, now: Date = new Date()): string {
  if (!iso) return "an unknown time ago";
  const ms = now.getTime() - new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "an unknown time ago";
  const h = Math.max(0, Math.floor(ms / 3600000));
  if (h < 1) return "less than an hour ago";
  if (h < 48) return h === 1 ? "1 hour ago" : `${h} hours ago`;
  return `${Math.floor(h / 24)} days ago`;
}

export interface StorageNotice { kind: string; title: string; body: string; everyDays: number }

/** The nightly notices for the hosting limits. Only limits read from
 *  Supabase raise one; a failed or missing read raises its own notice, so
 *  the check can't go quiet without anyone knowing. The workspace budget
 *  has its own notice (runStorageAlerts). */
export function storageNotices(input: {
  rows: LimitRow[];
  supabase: ProviderRead<SupabaseFacts> | null;
  now?: Date;
}): StorageNotice[] {
  const out: StorageNotice[] = [];
  const now = input.now ?? new Date();
  const plan = input.supabase?.facts?.plan ?? null;
  const paid = isPaidPlan(plan);
  for (const r of input.rows) {
    if (r.key === "workspace" || r.band === "ok") continue;
    const asOf = r.stale && r.asOf ? ` This is the last good reading, from ${ago(r.asOf, now)}; newer reads have failed.` : "";
    if (r.key === "disk") {
      out.push({
        kind: "storage_platform_disk", everyDays: r.band === "crit" ? 1 : 7,
        title: r.band === "crit" ? `Database disk ${r.pct}% full: act now` : `Database disk ${r.pct}% full`,
        body: `Supabase reports ${fmt(r.usedBytes)} used of the ${fmt(r.limitBytes)} disk.${asOf} ` + (r.band === "crit"
          ? (paid
            ? "At 95% the database stops taking changes. Supabase grows the disk at 90% unless the spend cap blocks it: turn the cap off or raise the disk in Supabase, or free up space in Admin → Storage."
            : "At 95% the database stops taking changes. Upgrade the plan in Supabase or free up space in Admin → Storage.")
          : (paid
            ? `At 90% Supabase grows it by half on its own, unless the spend cap blocks that. Disk past ${PUBLISHED.supabase.paidIncludedDiskGb} GB costs $${PUBLISHED.supabase.extraDiskPerGbMonth} per GB a month.`
            : "The free plan's disk doesn't grow. At 95% the database stops taking changes.")),
      });
    } else if (r.key === "disk_max") {
      out.push({
        kind: "storage_platform_disk_max", everyDays: 7,
        title: `Database disk near its growth limit: ${r.pct}%`,
        body: `${fmt(r.usedBytes)} used; Supabase lets the disk grow to ${fmt(r.limitBytes)}.${asOf} Raise the limit in Supabase or free up space in Admin → Storage.`,
      });
    } else if (r.key === "db_quota") {
      out.push({
        kind: "storage_platform_db_quota", everyDays: 7,
        title: `Database ${r.pct}% of the free plan's 500 MB`,
        body: `Supabase reports a ${fmt(r.usedBytes)} database. The free plan's quota is 500 MB of average size over the month. Over it, Supabase may restrict the project until you upgrade.${asOf}`,
      });
    }
  }
  const s = input.supabase;
  if (s && !s.connected) {
    out.push({
      kind: "storage_platform_read", everyDays: 30,
      title: "Storage limits aren't connected",
      body: `${NOT_CONNECTED.Supabase.reason} ${NOT_CONNECTED.Supabase.fix}`,
    });
  } else if (s?.failure) {
    // One missed night is noise; two in a row is a broken read.
    const since = new Date(s.failure.since).getTime();
    if (Number.isFinite(since) && now.getTime() - since >= 36 * 3600 * 1000) {
      out.push({
        kind: "storage_platform_read", everyDays: 7,
        title: "Can't read storage limits from Supabase",
        body: `Failing since ${ago(s.failure.since, now)}: ${s.failure.reason} ${s.failure.fix}` +
          (s.facts ? ` Until it works again, the app uses the last good reading, from ${ago(s.readAt, now)}.` : ""),
      });
    }
  }
  return out;
}

/** Notice kinds this check used to send. Unread ones are cleared, so a
 *  notice measured against a guessed plan doesn't sit in the bell. */
export const RETIRED_NOTICE_KINDS = ["storage_platform_db", "storage_platform_r2"] as const;
export const NOTICE_KINDS = ["storage_platform_disk", "storage_platform_disk_max", "storage_platform_db_quota", "storage_platform_read"] as const;
