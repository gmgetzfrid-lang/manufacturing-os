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
  /** As Supabase names it: free, pro, team, enterprise or platform. Null
   *  when Supabase gave the disk but not the plan (see ProviderRead.gap). */
  plan: string | null;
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
  failure: (Said & { since: string }) | null;
  /** Set when the latest read worked but one part of it didn't come: why,
   *  and what to do. The page says so. The disk, the limit that stops
   *  work, is still read and watched; a gap that takes a new token to
   *  close raises one quiet notice a month. */
  gap: Gap | null;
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

export function planName(plan: string | null): string {
  if (!plan) return "";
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
        : f.plan && PAID.has(f.plan)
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
//
// How the tokens are made was read from the providers' own pages on
// Dec 15, 2026:
//   - Supabase, docs/guides/platform/personal-access-tokens: tokens made in
//     the dashboard are scoped. "Resource access" is Project (the default)
//     or Organization, and a Project token is refused on every organization
//     call, so it can never read the plan. The rows this app needs, each
//     set to Read only: Project settings, Disk config, Database, and
//     Organization settings (the plan). A token's access can't be changed
//     after it is made, and "Expires in" starts at 7 days.
//   - Cloudflare, fundamentals/api/get-started/create-token and
//     token-formats: a user token is made under My Profile, API Tokens, from
//     a policy (account, zone or user). New tokens start cfut_ or cfat_ and
//     older ones are 40 letters, digits, - and _. The finish screen has two
//     boxes with a copy button: the token, and under "Test this token" a
//     whole curl command with the token inside it. r2/tokens: the R2 access
//     key ID and secret are made from a token but are not one. Cloudflare
//     doesn't publish which permission r2/metrics needs; Workers R2 Storage,
//     Read on the account is what its R2 pages point to.

const TOKEN_VAR = { Supabase: "SUPABASE_ACCESS_TOKEN", Cloudflare: "CLOUDFLARE_API_TOKEN" } as const;
const TRIES_AGAIN = "The app tries again each time this page opens and every night.";
/** The fix for what only waiting fixes. */
const LATER = `Nothing to do. ${TRIES_AGAIN}`;
/** True for a failure that clears by itself: nobody has to act on it. */
export const fixesItself = (s: { fix: string }) => s.fix === LATER;
/** Where a notice sends its reader for the numbered steps. */
const STEPS_ARE_IN = "Admin → Storage, under Hosting limits";

/** How to redeploy the live site. Named by its environment, not only by
 *  age: the newest deployment in the list is often a preview, and
 *  redeploying that one leaves the live site on the old value. */
const REDEPLOY = "in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy.";

/** The last two steps of every token fix: save it in Vercel, then redeploy
 *  (a saved value only reaches a new deployment). */
const saveInVercel = (name: string) => [
  `In Vercel, open the project's Settings, then Environment Variables. Add ${name} (or edit it if it is there) with the token as its value. Keep Production among its environments, and choose Save.`,
  `Redeploy so the app picks it up: ${REDEPLOY}`,
];

/** What went wrong and what to do. When the fix takes several steps, `fix`
 *  leads into them and `steps` lists them, so a page can number them;
 *  `after` is a line for after the steps (what to do if one can't be done). */
export interface Said { reason: string; fix: string; steps?: string[]; after?: string }

/** The part of a Supabase reading that didn't come: the plan, or on the
 *  free plan the database's size, which its 500 MB quota is checked by. */
export type Gap = Said & { what: "plan" | "size" };

/** How to make a Supabase token that reads everything this page shows. */
const SUPABASE_TOKEN_STEPS = [
  "Open supabase.com/dashboard/account/tokens, choose Generate new token and give it any name.",
  "Set Expires in to Never. It starts at 7 days, and when a token runs out this page stops reading.",
  "Set Resource access to Organization and pick your organization. Do this before the permissions.",
  "Under Permissions, set these four to Read only: Project settings, Disk config, Organization settings, Database. On a paid plan you can leave Database off: it only adds the database's own size.",
  "Choose Review access, then Create token, and copy the token. It is shown once.",
  ...saveInVercel("SUPABASE_ACCESS_TOKEN"),
];

/** How to make a Cloudflare token that reads the account's R2 totals. */
const CLOUDFLARE_TOKEN_STEPS = [
  "In Cloudflare, open My Profile, API Tokens and choose Create token.",
  "Choose Start from scratch, then Start with an Account policy, and pick the account that holds your R2 buckets.",
  "Give it Workers R2 Storage: Read. Not one with Bucket Item in its name.",
  "Create the token. On the last screen, copy it from the first box, not the test command under it.",
  ...saveInVercel("CLOUDFLARE_API_TOKEN"),
];

/** Cloudflare's other way to a token that reads R2, and the way out: this
 *  read is optional. */
const CLOUDFLARE_OTHER_WAY = "Made it this way and still refused? In Cloudflare open R2, Manage API Tokens, make an Admin Read only token and save its Token value instead (not the Access Key ID or the Secret Access Key). This read is optional: to turn it off, remove CLOUDFLARE_API_TOKEN in Vercel and redeploy.";

const TOKEN_STEPS = { Supabase: SUPABASE_TOKEN_STEPS, Cloudflare: CLOUDFLARE_TOKEN_STEPS } as const;

/** The rows on Supabase's token form, by the permission name its API uses.
 *  A Map: the names come from Supabase's answer, and a plain object would
 *  also answer to "constructor". */
const SUPABASE_ROWS = new Map([
  ["project_admin_read", "Project settings"],
  ["infra_disk_config_read", "Disk config"],
  ["database_read", "Database"],
  ["organization_admin_read", "Organization settings"],
]);

/** Why a saved token value can't be used as it is. "otherkey": it is a
 *  different secret from the same provider (a project API key, an R2 key).
 *  "swapped": it looks like the other provider's token or key. */
export type TokenProblem = "command" | "short" | "chars" | "otherkey" | "swapped";

/** Plain words for a saved value that isn't a token. They never repeat any
 *  of the value: it is a secret, or was pasted next to one. */
export function badToken(provider: "Supabase" | "Cloudflare", problem: TokenProblem): Said {
  const v = TOKEN_VAR[provider];
  if (problem === "swapped") return {
    reason: `The value saved in Vercel as ${v} looks like it came from ${provider === "Supabase" ? "Cloudflare" : "Supabase"}, not ${provider}. The two may be in each other's place.`,
    fix: `Put the ${provider} token in ${v}, then redeploy. If you don't have it any more, make a new one:`,
    steps: TOKEN_STEPS[provider],
  };
  if (problem === "otherkey") return {
    reason: provider === "Supabase"
      ? `The value saved in Vercel as ${v} looks like one of the project's API keys, not an access token. They are different things.`
      : `The value saved in Vercel as ${v} looks like an R2 key or the account ID, not an API token. The R2 keys the app already has are a different thing.`,
    fix: provider === "Supabase" ? "Make an access token and save that instead:" : "Make an API token and save that instead:",
    steps: TOKEN_STEPS[provider],
  };
  return {
    reason: problem === "command"
      ? `The value saved in Vercel as ${v} isn't a token. It looks like a whole command or a line of text was pasted there.`
      : problem === "short"
        ? `The value saved in Vercel as ${v} is too short to be a token. Part of it may have been cut off.`
        : `The value saved in Vercel as ${v} has characters a token never has.`,
    fix: "Save the token alone:",
    steps: [
      `In Vercel, open the project's Settings, then Environment Variables, and edit ${v}.`,
      "Clear the value and paste only the token: one unbroken run with no spaces or quotes. It can have _ and - in it.",
      `Choose Save, then redeploy: ${REDEPLOY}`,
    ],
    after: provider === "Supabase"
      ? "Don't have the token any more? Supabase shows it only once. Make a new one at supabase.com/dashboard/account/tokens: set Expires in to Never, Resource access to Organization, and Read only on Project settings, Disk config, Organization settings and Database."
      : "Don't have the token any more? Cloudflare shows it only once. Open My Profile, API Tokens, the three dots beside the token, and choose Roll for a new one. If there is no Roll, make a new token there: Create token, an Account policy, Workers R2 Storage: Read.",
  };
}

/** Plain words for a failed call to a provider's API. `detail` is a word
 *  this app set ("timeout", "shape"), a short error code, the provider's
 *  own error line, or for a 403 from Supabase the permissions it said are
 *  missing ("missing:a,b"). Never the text of an exception. */
export function readFailure(provider: "Supabase" | "Cloudflare", call: string, status: number | null, detail: string): Said {
  const tokenVar = TOKEN_VAR[provider];
  const steps = TOKEN_STEPS[provider];
  // One part of a reading (the plan, the database's size), not the reading:
  // the same token has just read the disk.
  const part = call.includes("organization") || call.includes("database's size");
  if (status === 401) return {
    reason: provider === "Supabase"
      ? `Supabase turned down the access token (${call}). It may have expired or been deleted.`
      // Cloudflare answers 401 to a token made for single buckets too.
      : `Cloudflare turned down the API token (${call}). It may have expired, been replaced with Roll, or been deleted, or it is a token made for single buckets.`,
    fix: "Make a new token:",
    steps,
    ...(provider === "Cloudflare" ? { after: CLOUDFLARE_OTHER_WAY } : {}),
  };
  if (status === 403 && provider === "Supabase") {
    const rows = detail.startsWith("missing:")
      ? detail.slice(8).split(",").flatMap((p) => SUPABASE_ROWS.get(p) ?? [])
      : [];
    return {
      reason: `The Supabase token isn't allowed to read ${call}.` + (rows.length ? ` It is missing: ${rows.join(", ")}.` : ""),
      fix: call.includes("organization")
        // Supabase names what is missing only for a token that reaches the
        // organization; a token made for one project gets a bare refusal.
        ? (rows.length
          ? `A token's access can't be changed. To show the plan, make a new one with ${rows.length > 1 ? "those rows" : "that row"} set:`
          // It named something, so it did reach the organization.
          : detail.startsWith("missing:")
            ? "A token's access can't be changed. To show the plan, make a new one:"
            : "A token made for one project can't read the plan, and a token's access can't be changed. To show the plan, make a new one:")
        : call.includes("database's size")
          ? "It needs Database set to Read only, and a token's access can't be changed. Make a new one:"
          : "A token's access can't be changed, so make a new one:",
      steps,
    };
  }
  if (status === 403) return {
    reason: `The Cloudflare token isn't allowed to read ${call}.`,
    // Cloudflare doesn't publish the permission, so the words don't claim it.
    fix: "Cloudflare doesn't say which permission this read needs. The closest is Workers R2 Storage: Read on an Account policy for this account. A token for single buckets doesn't work. Make a new one:",
    steps,
    after: CLOUDFLARE_OTHER_WAY,
  };
  if (status === 404) return {
    reason: `${provider} says ${call} doesn't exist for this ${provider === "Supabase" ? "project" : "account"}.`,
    fix: provider === "Supabase"
      ? "Check that the token's account is in this project's organization. If the app uses a custom domain, set SUPABASE_PROJECT_REF."
      : "Check R2_ACCOUNT_ID in Vercel.",
  };
  if (status === 429) return { reason: `Too many requests to ${provider}'s API just now (${call}).`, fix: LATER };
  if (status !== null && status >= 500) return { reason: `${provider}'s API had an error (HTTP ${status}, ${call}).`, fix: LATER };
  if (detail === "timeout") return { reason: `${provider} didn't answer in time (${call}).`, fix: LATER };
  if (detail === "shape") return {
    reason: `${provider} sent an answer the app doesn't understand (${call}).`,
    fix: `${provider}'s API may have changed. Tell whoever maintains the app.`,
  };
  // Any other refusal isn't one that waiting fixes.
  if (status !== null) return {
    reason: `${provider} refused ${call} (HTTP ${status}${detail ? `: ${detail}` : ""}).`,
    fix: part
      ? "Waiting won't fix this. Tell whoever maintains the app."
      : `Waiting won't fix this. Check ${tokenVar} in Vercel holds only the token. If it does, tell whoever maintains the app.`,
  };
  return { reason: `Couldn't reach ${provider} (${call}${detail ? `: ${detail}` : ""}).`, fix: LATER };
}

export const NOT_CONNECTED: Record<"Supabase" | "Cloudflare", Said> = {
  Supabase: {
    reason: "Not connected to Supabase, so the app can't read your plan or how full the database disk is.",
    fix: "Make an access token and save it in Vercel:",
    steps: SUPABASE_TOKEN_STEPS,
  },
  Cloudflare: {
    reason: "Optional: not connected to Cloudflare's API, so the account total across every bucket isn't read. This app's own bucket is still measured exactly.",
    fix: "It takes an API token, which is not one of the R2 keys the app already has:",
    steps: CLOUDFLARE_TOKEN_STEPS,
  },
};

/** What a reading without the plan can't tell you. */
export const GAP_WORDS = {
  plan: {
    lead: "Plan not read.",
    cost: "The disk reading doesn't need it. Without the plan the app can't say whether the disk grows on its own, and on the free plan its 500 MB database quota isn't checked.",
    fold: "How to show the plan",
  },
  size: {
    lead: "Database size not read.",
    cost: "So the free plan's 500 MB database quota isn't checked. The disk reading doesn't need it.",
    fold: "How to check the quota",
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
 *  Supabase raise one; a failed or missing read, and a part of the reading
 *  that can't come with this token, raise their own notice, so no check
 *  goes quiet without anyone knowing. The workspace budget has its own
 *  notice (runStorageAlerts). */
export function storageNotices(input: {
  rows: LimitRow[];
  supabase: ProviderRead<SupabaseFacts> | null;
  now?: Date;
}): StorageNotice[] {
  const out: StorageNotice[] = [];
  const now = input.now ?? new Date();
  // Three cases, never two: a plan that wasn't read is not the free plan.
  const plan = input.supabase?.facts?.plan ?? null;
  const paid = isPaidPlan(plan);
  const free = plan === "free";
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
            : free
              ? "At 95% the database stops taking changes. Upgrade the plan in Supabase or free up space in Admin → Storage."
              : "At 95% the database stops taking changes unless the disk can grow. The app couldn't read the plan, so check the disk in Supabase, or free up space in Admin → Storage.")
          : (paid
            ? `At 90% Supabase grows it by half on its own, unless the spend cap blocks that. Disk past ${PUBLISHED.supabase.paidIncludedDiskGb} GB costs $${PUBLISHED.supabase.extraDiskPerGbMonth} per GB a month.`
            : free
              ? "The free plan's disk doesn't grow. At 95% the database stops taking changes."
              : "At 95% the database stops taking changes unless the disk can grow. The app couldn't read the plan, so it can't say whether this disk grows on its own.")),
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
      body: `${NOT_CONNECTED.Supabase.reason} The steps to connect it are in ${STEPS_ARE_IN}.`,
    });
  } else if (s?.failure) {
    // One missed night is noise; two in a row is a broken read.
    const since = new Date(s.failure.since).getTime();
    if (Number.isFinite(since) && now.getTime() - since >= 36 * 3600 * 1000) {
      out.push({
        kind: "storage_platform_read", everyDays: 7,
        title: "Can't read storage limits from Supabase",
        // The page numbers the steps; a notice only says where they are.
        // And by now waiting has not worked, so it doesn't say to wait.
        body: `Failing since ${ago(s.failure.since, now)}: ${s.failure.reason} ` +
          (s.failure.steps?.length ? `The steps to fix it are in ${STEPS_ARE_IN}.`
            : fixesItself(s.failure) ? "It hasn't cleared by itself. Tell whoever maintains the app."
            : s.failure.fix) +
          (s.facts ? ` Until it works again, the app uses the last good reading, from ${ago(s.readAt, now)}.` : ""),
      });
    }
  } else if (s?.gap && !fixesItself(s.gap)) {
    // Only a gap that waiting won't close. One that clears by itself (a
    // busy night at Supabase) says nothing.
    out.push({
      kind: "storage_platform_gap", everyDays: 30,
      title: s.gap.what === "plan" ? "Supabase plan isn't read" : "Free plan's 500 MB quota isn't checked",
      body: `${s.gap.reason} ${GAP_WORDS[s.gap.what].cost} ` +
        (s.gap.steps?.length ? `The steps are in ${STEPS_ARE_IN}.` : s.gap.fix),
    });
  }
  return out;
}

/** Notice kinds this check used to send. Unread ones are cleared, so a
 *  notice measured against a guessed plan doesn't sit in the bell. */
export const RETIRED_NOTICE_KINDS = ["storage_platform_db", "storage_platform_r2"] as const;
/** Every kind storageNotices sends (a test holds the two together). */
export const NOTICE_KINDS = ["storage_platform_disk", "storage_platform_disk_max", "storage_platform_db_quota", "storage_platform_read", "storage_platform_gap"] as const;

/** Notice kinds this read has made untrue: the read works again, so an
 *  unread "can't read" or "not connected" notice is out of date, and so is
 *  a gap notice once nothing is missing. Unread ones are cleared. */
export function settledNoticeKinds(s: ProviderRead<SupabaseFacts> | null): string[] {
  if (!s?.live) return [];
  return ["storage_platform_read", ...(s.gap ? [] : ["storage_platform_gap"])];
}
