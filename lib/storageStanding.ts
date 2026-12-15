// lib/storageStanding.ts: what the Storage page says under "Where it
// stands". Gauges built the same way in every state: the database (the
// disk Supabase reports, the one limit that stops work), the files
// (Cloudflare R2, which has no size limit, so its gauge is about cost) and
// the workspace's own budget when an admin set one.
//
// Every gauge reads top to bottom: the answer (the room left, or "No size
// limit"), what is used, a bar, one sentence on what happens next or what
// it costs, and a detail line only when something is missing, old or needs
// someone.
//
// Pure: no network and no clock or number format of its own. The page
// passes how it writes sizes and times, so every state is tested as words.
//
// The rules it keeps (see lib/storageLimits):
//   - A limit, a bar or a "left" shows only from a reading. With no
//     reading there is no bar and no percent, and the gauge says what the
//     app itself counted instead.
//   - An old reading carries its date right under the number, and its bar
//     is faded.
//   - R2 has no limit. Its bar is measured against the storage Cloudflare
//     doesn't bill for, is always gray, and never carries a percent or a
//     "left": the free storage is "where cost starts".
//   - Dollars say "storage" and "at this size", and "about" or "at least" above zero:
//     Cloudflare bills the month's average, not today's size.
//   - Cloudflare bills 1,000 MB to the GB and the app writes 1,024. Where
//     cost starts is written the way the page writes every size (9.3 GB),
//     so it can be set against the size beside it; the cost is worked out
//     Cloudflare's way, and the fold says how it was counted.
//   - No sum or difference is made from a live number and a saved one,
//     but for the budget's total, which then carries the files' date.
//   - One part failing never hides the rest: the disk shows without the
//     plan, and the app's own bucket shows without Cloudflare's key.

import {
  AT_MAX, HOSTING_FOLD, PUBLISHED, fixesItself, growsByItself, limitRows, planName,
  type Band, type CloudflareFacts, type LimitRow, type ProviderRead, type Said, type SupabaseFacts,
} from "@/lib/storageLimits";

/** How the page writes a size, a clock time, a date with its time, a date
 *  alone and a count with its word ("3,306 files"). */
export interface Say {
  bytes(n: number): string;
  time(iso: string): string;
  dateTime(iso: string): string;
  date(iso: string): string;
  count(n: number, word: string): string;
}

export interface GaugeBar {
  /** 0 to 100, how much of the bar is filled. */
  pct: number;
  band: Band;
  /** From an old reading. */
  faded: boolean;
  /** Files past the free storage: how much of the full bar is the free
   *  part (the rest, after a gap, is what is billed). Null otherwise. */
  freePct: number | null;
  /** What the bar shows, for a screen reader. */
  label: string;
}

/** A second limit under a gauge's own, once it is near (the free plan's
 *  quota, the disk's growth limit). */
export interface GaugeMeter {
  key: "db_quota" | "disk_max";
  label: string;
  caption: string;
  bar: GaugeBar;
  line: string;
}

/** Which part of the fold a gauge's link opens. */
export type StandTarget = "supabase" | "cloudflare";
export interface GaugeLink { label: string; to: StandTarget }
/** `strong`: it needs someone, so it is written in full text color. */
export interface GaugeDetail { text: string; strong: boolean }

export interface Gauge {
  key: "database" | "files" | "budget";
  name: string;
  /** After the name, quiet: "Supabase, Pro plan". */
  sub: string | null;
  /** Only when something needs someone. A calm day has no word here. */
  status: { tone: "warn" | "bad"; word: string } | null;
  /** The answer, large: "6.1 GB left", "No size limit". */
  figure: string;
  /** What is used, and what the bar is measured against. */
  caption: string;
  /** An old reading's date, in full text color right under the caption. */
  dated: string | null;
  bar: GaugeBar | null;
  /** What happens next, or what it costs. */
  line: string | null;
  more: GaugeMeter[];
  /** What is missing, old or needs someone, and what more disk costs. */
  details: GaugeDetail[];
  link: GaugeLink | null;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2027-03-15" as "Mar 15, 2027", the same in every time zone. */
function dayWords(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return `${MONTHS[(m || 1) - 1]} ${d}, ${y}`;
}
const upper = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** A price per GB, as Cloudflare writes it: "$0.015". */
const rateWords = (perGb: number) => `$${String(Number(perGb.toFixed(4)))}`;
/** Money for a month: "$0.09", "$14.85". Half a cent rounds up (3 GB at
 *  $0.015 is $0.05, not the $0.04 a float gives). */
const usd = (n: number) => `$${(Math.round(n * 100 + 1e-6) / 100).toFixed(2)}`;

/** What Cloudflare charges for a GB of Standard storage a month on `now`,
 *  and the price that comes after it, when one is published. */
export function r2Rate(now: Date = new Date()): { perGb: number; next: { perGb: number; from: string } | null } {
  const r = PUBLISHED.r2;
  const changed = now.getTime() >= Date.parse(`${r.next.from}T00:00:00Z`);
  return changed ? { perGb: r.next.perGbMonth, next: null } : { perGb: r.perGbMonth, next: { perGb: r.next.perGbMonth, from: r.next.from } };
}

/** Standard storage against the first 10 GB Cloudflare doesn't bill, at
 *  one size, counted Cloudflare's way: 1,000 MB to the GB, rounded up to
 *  a whole GB. `zone` "over": at least one GB is billed. */
export function r2Storage(bytes: number, now: Date = new Date()) {
  const r = PUBLISHED.r2;
  const size = Math.max(0, Number.isFinite(bytes) ? bytes : 0);
  const freeBytes = r.freeGbMonth * r.bytesPerGb;
  // Cloudflare rounds use up to a whole GB, then takes off the free 10.
  const countedGb = Math.ceil(size / r.bytesPerGb - 1e-9);
  const billedGb = Math.max(0, countedGb - r.freeGbMonth);
  const zone: "under" | "over" = billedGb > 0 ? "over" : "under";
  return {
    freeBytes, zone, countedGb, billedGb,
    perMonth: billedGb * r2Rate(now).perGb,
    /** How full the bar is. */
    pct: Math.min(100, Math.round((size / freeBytes) * 100)),
    /** Past the free storage: the free part's share of the whole bar. */
    freePct: zone === "over" ? Math.round((freeBytes / size) * 100) : null,
  };
}

/** What a failed read means for a gauge: nothing to do, or where the fix
 *  is and a link to it. */
function failureDetail(failure: Said | null | undefined, to: StandTarget, unsaid = false): { details: GaugeDetail[]; link: GaugeLink | null } {
  if (!failure) return { details: [], link: null };
  if (fixesItself(failure)) return { details: [{ text: `${failure.reason} ${failure.fix}`, strong: false }], link: null };
  const steps = !!failure.steps?.length;
  // `unsaid`: nothing else in the gauge says a read failed (its tag is
  // about a full disk), so "the fix" would read as the fix for the disk.
  const lead = unsaid ? "Today's read failed. " : "";
  return {
    details: [{ text: `${lead}${steps ? "The fix is" : "The reason is"} under ${HOSTING_FOLD}.`, strong: true }],
    link: { label: steps ? (unsaid ? "How to fix the read" : "How to fix it") : "Why", to },
  };
}

// ── The database ─────────────────────────────────────────────────────────

export interface DatabaseInput {
  supabase: ProviderRead<SupabaseFacts> | null | undefined;
  /** The tables as the app itself counted them. */
  tables: { bytes: number; count: number };
  /** Whether this reader can free up space on the page. */
  canFree: boolean;
  say: Say;
}

/** How long Supabase's own time for the disk may trail the read before the
 *  gauge says so, and before the reading stops counting as one made just
 *  now. */
const MEASURED_LAG_MS = 15 * 60 * 1000;
const NOT_LIVE_LAG_MS = 12 * 60 * 60 * 1000;
/** How far Supabase's own time for the disk trails the app's read. */
function diskLag(s: ProviderRead<SupabaseFacts> | null | undefined): number {
  const at = s?.facts?.disk.at;
  return at && s?.readAt ? Date.parse(s.readAt) - Date.parse(at) : 0;
}
const freeUpWords = (canFree: boolean) => (canFree ? "free up space below" : "ask an Admin or Doc Control to free up space");

export function databaseGauge(i: DatabaseInput): Gauge {
  const { say } = i;
  const s = i.supabase ?? null;
  const f = s?.facts ?? null;
  const base = { key: "database" as const, name: "Database", sub: "Supabase" as string | null, dated: null as string | null, bar: null as GaugeBar | null, more: [] as GaugeMeter[], details: [] as GaugeDetail[], link: null as GaugeLink | null };

  if (!s || !f) {
    // No reading: what the app itself counted, and no bar or percent.
    const none = { ...base, figure: "Room left not read", caption: `${say.bytes(i.tables.bytes)} in ${say.count(i.tables.count, "table")}, counted by the app` };
    if (!s) return { ...none, status: null, line: null };
    if (!s.connected) return {
      ...none, status: { tone: "warn", word: "Not connected" },
      line: "The app can't read the disk's size or how full it is until Supabase is connected.",
      link: { label: "How to connect Supabase", to: "supabase" },
    };
    return {
      ...none, status: { tone: "warn", word: "Couldn't read" },
      line: "Supabase didn't give the disk's size or how full it is.",
      ...failureDetail(s.failure, "supabase"),
    };
  }

  const rows = limitRows({ supabase: s });
  const disk = rows.find((r) => r.key === "disk")!;
  const quota = rows.find((r) => r.key === "db_quota") ?? null;
  const max = rows.find((r) => r.key === "disk_max") ?? null;
  const stale = !s.live;
  const { readOnlyPct: stopAt, growsAtPct: growAt } = PUBLISHED.supabase;
  const size = f.disk.sizeBytes;
  const used = f.disk.usedBytes;
  const stopBytes = (size * stopAt) / 100;
  const growBytes = (size * growAt) / 100;
  const stop = `${say.bytes(stopBytes)} (${stopAt}% full)`;
  const grow = `${say.bytes(growBytes)} (${growAt}% full)`;
  // How far off, from a reading made just now only: an old one's distance
  // is not "from now".
  const fromNow = (b: number) => (stale ? "" : `, ${say.bytes(Math.max(0, b - used))} from now`);
  const free = f.plan === "free";
  // A disk already as big as Supabase lets it grow can't grow, whatever
  // the plan. The size read is the filesystem's, a little under the
  // disk's own, so within 5% counts as there.
  const atMax = !free && !!max && max.limitBytes <= size * AT_MAX;
  const grows = growsByItself(f.plan) && !atMax;
  // "By half" only when half fits under the growth limit.
  const byHalf = !max || size * 1.5 <= max.limitBytes ? "Grows by half" : "Grows";
  const cantGrow = "At its growth limit, so it can't grow on its own.";
  const raiseMax = `Raise the growth limit in Supabase, or ${freeUpWords(i.canFree)}.`;
  // Only Pro has a spend cap; this app can't read whether it is on.
  const cap = f.plan === "pro";
  const freeUp = freeUpWords(i.canFree);
  const gap = stale ? null : s.gap;
  const planUnread = !f.plan;

  let line: string;
  const details: GaugeDetail[] = [];
  if (disk.band === "ok") {
    line = free ? `Fixed size on the free plan. Stops taking changes at ${stop}.`
      : atMax ? `${cantGrow} Stops taking changes at ${stop}.`
      : grows ? `${byHalf} on its own at ${grow}${max && max.band === "ok" ? `, up to ${say.bytes(max.limitBytes)}` : ""}${cap ? ", unless the spend cap blocks it" : ""}.`
      : `Stops taking changes at ${stop} unless the disk can grow.`;
    // Calm by the disk's own bands, but past 70% of all it can ever be.
    if (atMax && max!.band !== "ok") details.push({ text: raiseMax, strong: true });
  } else if (disk.band === "warn") {
    if (free) {
      line = `Fixed size on the free plan. Stops taking changes at ${stop}${fromNow(stopBytes)}.`;
      details.push({ text: `${upper(freeUp)}, or upgrade the plan in Supabase.`, strong: true });
    } else if (atMax) {
      line = `${cantGrow} Stops taking changes at ${stop}${fromNow(stopBytes)}.`;
      details.push({ text: raiseMax, strong: true });
    } else if (grows) {
      line = `${byHalf} on its own at ${grow}${fromNow(growBytes)}${cap ? ", unless the spend cap blocks it" : ""}.`;
    } else {
      line = `Stops taking changes at ${stop}${fromNow(stopBytes)}, unless the disk can grow.`;
      details.push({ text: `${planUnread ? "Plan not read, so check" : "Check"} the disk in Supabase.`, strong: true });
    }
  } else {
    // By the bytes, not the rounded percent: 94.6% isn't past 95%.
    const past = used >= stopBytes ? `Past ${stopAt}% full: the database may have stopped taking changes.` : null;
    if (free) {
      line = past ?? `Fixed size on the free plan. Stops taking changes at ${stop}${fromNow(stopBytes)}.`;
      details.push({ text: `Upgrade the plan in Supabase, or ${freeUp}.`, strong: true });
    } else if (atMax) {
      line = `${past ?? `Stops taking changes at ${stop}${fromNow(stopBytes)}.`} ${cantGrow}`;
      details.push({ text: raiseMax, strong: true });
    } else if (grows) {
      line = `${past ?? `Stops taking changes at ${stop}${fromNow(stopBytes)}.`} Supabase grows the disk at ${growAt}%${cap ? " unless the spend cap blocks it" : ""}.`;
      details.push({ text: `${cap ? "Turn the cap off or raise" : "Raise"} the disk in Supabase, or ${freeUp}.`, strong: true });
    } else {
      line = past ?? `Stops taking changes at ${stop}${fromNow(stopBytes)}, unless the disk can grow.`;
      details.push({ text: `${planUnread ? "Plan not read, so check" : "Check"} the disk in Supabase, or ${freeUp}.`, strong: true });
    }
  }

  // A growth limit read from Supabase is always on the page: in the line,
  // in its own bar once it is near, or here.
  if (max && !atMax && max.band === "ok" && !line.includes("up to")) details.push({ text: `Growth limit set in Supabase: ${say.bytes(max.limitBytes)}.`, strong: false });
  // What more disk costs, where the plan and the disk's kind say it (the
  // included 8 GB and the price hold for general purpose, gp3, disks).
  if (growsByItself(f.plan) && f.diskType === "gp3") {
    const p = PUBLISHED.supabase;
    details.push({ text: `The plan includes ${p.paidIncludedDiskGb} GB of disk. Each GB more is $${p.extraDiskPerGbMonth} a month.`, strong: false });
  }

  // Another Supabase limit is a line until it is near; then it gets its
  // own small bar. A disk already at its growth limit has one bar: its own.
  const more: GaugeMeter[] = [];
  if (max && max.band !== "ok" && !atMax) more.push({
    key: "disk_max", label: "Growth limit",
    // What is used is in the caption above, once.
    caption: `the disk can grow to ${say.bytes(max.limitBytes)}`,
    bar: { pct: Math.min(100, max.pct), band: max.band, faded: stale, freePct: null, label: `Disk growth limit: ${max.pct}% used` },
    line: "Past that it can't grow on its own. Raise it in Supabase.",
  });
  if (quota) {
    const data = `${say.bytes(quota.usedBytes)} of data against ${say.bytes(quota.limitBytes)}`;
    const average = "Supabase counts the month's average across your projects.";
    if (quota.band === "ok") details.push({ text: `Free plan quota: ${data}. ${average}`, strong: false });
    else {
      more.push({
        key: "db_quota", label: "Free plan quota", caption: data,
        bar: { pct: Math.min(100, quota.pct), band: quota.band, faded: stale, freePct: null, label: `Free plan database quota: ${quota.pct}% used` },
        line: `${average} Over it, Supabase may restrict the project until you upgrade.`,
      });
      // What to do is said once: a full disk has already said it above.
      if (!details.some((d) => d.strong)) details.push({ text: `${upper(freeUp)}, or upgrade the plan in Supabase.`, strong: true });
    }
  }

  const bands = [disk.band, max?.band, quota?.band];
  let link: GaugeLink | null = null;
  if (stale) {
    // The failed read leads: it is why every number here is an old one.
    // When the tag is about a full disk, the line names the failed read.
    const failed = failureDetail(s.failure, "supabase", bands.some((b) => b === "warn" || b === "crit"));
    details.unshift(...failed.details);
    link = failed.link;
  } else if (gap?.what === "plan") {
    if (fixesItself(gap)) details.push({ text: `Plan not read just now. ${gap.fix}`, strong: false });
    else {
      // At a high disk the line above already says the plan wasn't read.
      if (disk.band === "ok") details.push({ text: "Plan not read, so the app can't say if the disk grows on its own or what more disk costs.", strong: false });
      link = { label: gap.steps?.length ? "How to show the plan" : "Why", to: "supabase" };
    }
  } else if (gap?.what === "size") {
    const unchecked = "so the free plan's 500 MB quota isn't checked.";
    if (fixesItself(gap)) details.push({ text: `Database size not read just now, ${unchecked} ${gap.fix}`, strong: false });
    else {
      details.push({ text: `Database size not read, ${unchecked}`, strong: false });
      link = { label: gap.steps?.length ? "How to check the quota" : "Why", to: "supabase" };
    }
  }
  // Supabase stamps the disk reading itself; say so when it trails the
  // read, with the day unless it is the read's own day.
  if (!stale && f.disk.at && s.readAt && diskLag(s) > MEASURED_LAG_MS) {
    const sameDay = say.date(f.disk.at) === say.date(s.readAt);
    details.push({ text: `Supabase measured it at ${sameDay ? say.time(f.disk.at) : say.dateTime(f.disk.at)}.`, strong: false });
  }

  return {
    ...base,
    sub: f.plan ? `Supabase, ${planName(f.plan)} plan` : "Supabase",
    status: bands.includes("crit") ? { tone: "bad", word: "Act now" }
      : disk.band === "warn" ? { tone: "warn", word: "Getting full" }
      : max?.band === "warn" ? { tone: "warn", word: "Near its growth limit" }
      : quota?.band === "warn" ? { tone: "warn", word: "Near the quota" }
      : stale ? { tone: "warn", word: "Today's read failed" }
      : null,
    figure: `${say.bytes(Math.max(0, size - used))} left`,
    caption: `${say.bytes(used)} used of the ${say.bytes(size)} disk`,
    // Supabase's own time for it when there is one: the page's top line
    // dates an old reading the same way.
    dated: stale && (f.disk.at ?? s.readAt) ? `Last good reading: ${say.dateTime((f.disk.at ?? s.readAt)!)}` : null,
    bar: { pct: Math.min(100, disk.pct), band: disk.band, faded: stale, freePct: null, label: `Database disk: ${disk.pct}% used` },
    line, more, details, link,
  };
}

// ── The files ────────────────────────────────────────────────────────────

/** This app's bucket, walked file by file: today's count, or the last full
 *  one when today's failed (`live` false). */
export interface BucketCount { bytes: number; objects: number; truncated: boolean; live: boolean; readAt: string | null; newest: string | null }

export interface FilesInput {
  /** Null when there has never been a count. */
  bucket: BucketCount | null;
  /** What the app's own records add up to, for when there is no count. */
  estimate: { bytes: number; revisions: number; photos: number; knowledge: number };
  /** Why today's count failed, in plain words, when it did. */
  countError?: string | null;
  cloudflare: ProviderRead<CloudflareFacts> | null | undefined;
  say: Say;
  now?: Date;
}

/** An account total counts as more than this app's bucket only past both
 *  of these: under them it is Cloudflare's lag or rounding. */
const OTHER_BUCKETS = { share: 0.01, bytes: 50 * 1024 * 1024 };
/** How far Cloudflare's total for the account sits above this app's own
 *  count. Only a whole count of today's is set against it: an old or part
 *  count differs from it for other reasons. 0 when it isn't above. */
function accountAbove(b: BucketCount | null, account: CloudflareFacts | null): number {
  if (!b || !b.live || b.truncated || !account) return 0;
  const above = account.standardBytes - b.bytes;
  return above > Math.max(b.bytes * OTHER_BUCKETS.share, OTHER_BUCKETS.bytes) ? above : 0;
}

export function filesGauge(i: FilesInput): Gauge {
  const { say } = i;
  const now = i.now ?? new Date();
  const cf = i.cloudflare ?? null;
  const r = PUBLISHED.r2;
  // Where cost starts, written the way the page writes the size beside it.
  const start = say.bytes(r.freeGbMonth * r.bytesPerGb);
  const rate = `${rateWords(r2Rate(now).perGb)} per GB a month`;
  // Only a reading made just now feeds the bar or the cost.
  const account = cf?.live && cf.facts ? cf.facts : null;
  const b = i.bucket;
  const base = { key: "files" as const, name: "Files", sub: "Cloudflare R2" as string | null, figure: "No size limit", dated: null as string | null, more: [] as GaugeMeter[] };

  // Why the count isn't a whole one of today's leads: it is what the
  // status word is about. Then what a missing or failed account read means.
  const details: GaugeDetail[] = [];
  let link: GaugeLink | null = null;
  const why = i.countError ? ` ${i.countError}` : "";
  if (!b) details.push({ text: `Measuring the bucket failed.${why} Not counted here: ${i.estimate.knowledge > 0 ? "" : "knowledge PDFs, "}request attachments, output templates, orphaned files.`, strong: false });
  else if (!b.live) details.push({ text: `Counting the files failed just now.${why}`, strong: false });
  else if (b.truncated) details.push({ text: "The bucket has more than 500,000 files, so counting stopped early.", strong: false });
  // Without a whole count of today's, Cloudflare's live total is said
  // beside it, never added to it.
  if ((!b || !b.live || b.truncated) && account) details.push({ text: `Cloudflare's total for the account just now: ${say.bytes(account.bytes)}.`, strong: false });
  if (cf && !account) {
    if (!cf.connected) {
      // The numbers above are Cloudflare's already: this key is an extra.
      details.push({ text: "Optional: Cloudflare's total for the whole account isn't read.", strong: false });
      link = { label: "How to read the account total", to: "cloudflare" };
    } else if (cf.failure) {
      if (fixesItself(cf.failure)) details.push({ text: `${cf.failure.reason} ${cf.failure.fix}`, strong: false });
      else {
        const steps = !!cf.failure.steps?.length;
        details.push({ text: steps ? "The account total isn't read: the Cloudflare key needs a fix." : `The account total isn't read. ${HOSTING_FOLD} says why.`, strong: true });
        link = { label: steps ? "How to fix it" : "Why", to: "cloudflare" };
      }
    }
  }

  if (!b) {
    // Never counted: an estimate, with no bar and no dollars.
    const e = i.estimate;
    const parts = [say.count(e.revisions, "revision"), say.count(e.photos, "photo"), ...(e.knowledge > 0 ? [say.count(e.knowledge, "knowledge file")] : [])];
    return {
      ...base, status: { tone: "warn", word: "Estimate" },
      caption: `About ${say.bytes(e.bytes)}, from the app's records: ${parts.join(", ")}`,
      bar: null,
      line: `Storage is ${rate} past ${start}. An estimate isn't enough to say what you pay.`,
      details, link,
    };
  }

  const stale = !b.live;
  const whole = !stale && !b.truncated;
  // The account is what Cloudflare bills. When its total is above this
  // app's count, the bar and the cost use it, and the gauge says so: the
  // rest is other buckets, or files deleted lately that Cloudflare still
  // counts (its total can lag).
  const above = accountAbove(b, account);
  if (above > 0) details.push({ text: "The account's total is more than this app's count: other buckets, or files deleted lately that Cloudflare still counts. The bar and the cost use the account's total.", strong: false });
  const cost = r2Storage(b.bytes + above, now);
  // The app's bucket alone: other buckets on the account aren't in it.
  const alone = account && !stale ? "" : ", for this app's files alone";
  const size = above > 0 ? "the account's size" : stale ? "that size" : "this size";
  const least = !whole || !account;
  const line = cost.zone === "under"
    ? (b.truncated ? `Storage is ${rate} past ${start}. A count in part isn't enough to say what you pay.` : `Storage costs $0 a month at ${size}${alone}. Once cost starts, it is ${rate}.`)
    // The dollars only: how Cloudflare counts them is in the fold.
    : `Storage costs ${least ? "at least" : "about"} ${usd(cost.perMonth)} a month at ${size}${alone}.`;

  return {
    ...base,
    status: stale ? { tone: "warn", word: "Today's count failed" } : b.truncated ? { tone: "warn", word: "Counted in part" } : null,
    caption: `${b.truncated ? "At least " : ""}${say.bytes(b.bytes)} in ${say.count(b.objects, "file")}${above > 0 ? `; ${say.bytes(account!.standardBytes)} on the account` : ""}. ${
      cost.zone === "under" ? `Cost starts past ${start}.` : `Cost started at ${start}.`}`,
    dated: stale && b.readAt ? `Last full count: ${say.dateTime(b.readAt)}` : null,
    bar: { pct: cost.pct, band: "ok", faded: stale, freePct: cost.freePct, label: cost.zone === "over" ? "Past the storage Cloudflare doesn't bill for" : "Share of the storage Cloudflare doesn't bill for" },
    line, details, link,
  };
}

// ── The workspace's own budget ───────────────────────────────────────────

/** What a budget's "used" is made of. */
export interface BudgetParts {
  recordsBytes: number;
  filesBytes: number;
  /** False: the files are an estimate from the app's records. */
  filesMeasured: boolean;
  /** Set when the files are the last full count, not today's. */
  filesAsOf: string | null;
  /** The count stopped early, so the files are at least this. */
  filesAtLeast: boolean;
  workspaces: number;
}

export interface BudgetInput {
  /** The workspace row from limitRows; none when no budget is set. */
  row: LimitRow | null | undefined;
  parts: BudgetParts;
  /** Whether this reader may change the budget. */
  canEdit: boolean;
  canFree: boolean;
  say: Say;
}

/** The two things a budget counts, so its total is never a riddle. With
 *  more than one workspace the records are every workspace's, and so is an
 *  estimate of the files (the app's records aren't split by workspace). */
export function budgetParts(p: BudgetParts, say: Say): string {
  const records = say.bytes(p.recordsBytes);
  const estimate = `about ${say.bytes(p.filesBytes)} (an estimate)`;
  const files = !p.filesMeasured ? estimate : `${p.filesAtLeast ? "at least " : ""}${say.bytes(p.filesBytes)}`;
  if (p.workspaces <= 1) return `Records ${records} + files ${files}.`;
  return p.filesMeasured
    ? `Records ${records} (every workspace) + this workspace's files ${files}.`
    : `Records ${records} + files ${estimate}, both for every workspace.`;
}

/** The budget an admin set for records and files together. Null when none
 *  is set: the page then offers to set one, quietly. */
export function budgetGauge(i: BudgetInput): Gauge | null {
  const { row, say } = i;
  if (!row || row.key !== "workspace") return null;
  const over = row.usedBytes > row.limitBytes;
  // Files from an old count, or from one that stopped early, make the
  // total an old or a low one: it says so.
  const { filesAsOf: asOf, filesAtLeast: atLeast } = i.parts;
  return {
    key: "budget", name: "Workspace budget", sub: i.canEdit ? null : "set by an admin",
    status: row.band === "crit" ? { tone: "bad", word: "Act now" } : row.band === "warn" ? { tone: "warn", word: "Getting full" } : null,
    figure: over ? `${say.bytes(row.usedBytes - row.limitBytes)} over` : `${atLeast ? "At most " : ""}${say.bytes(row.limitBytes - row.usedBytes)} left`,
    caption: `${atLeast ? "At least " : ""}${say.bytes(row.usedBytes)} used of your ${say.bytes(row.limitBytes)} budget`,
    dated: asOf ? `Files as of the last full count: ${say.dateTime(asOf)}` : null,
    bar: { pct: Math.min(100, row.pct), band: row.band, faded: !!asOf, freePct: null, label: `Workspace budget: ${row.pct}% used` },
    line: `${budgetParts(i.parts, say)} Your own budget, not a hosting limit. ${row.band !== "crit" ? "Admins are told at 70% and 90%."
      : i.canFree ? `Take a full backup and free up space below${i.canEdit ? ", or raise the budget" : ""}.`
      : "Ask an Admin or Doc Control to free up space."}`,
    more: [], details: [], link: null,
  };
}

// ── The page's top line, the stamp and the fold under the gauges ─────────

export interface HeroInput {
  /** The tightest limit read (or the budget), when there is one. */
  top: LimitRow | null;
  supabase: ProviderRead<SupabaseFacts> | null | undefined;
  /** Set when the budget's files are the last full count, not today's. */
  filesAsOf?: string | null;
  say: Say;
}

/** The page's title and the line under it: what is full, and what to do. */
export function heroWords(i: HeroInput): { title: string; sub: string } {
  const { top, say } = i;
  const s = i.supabase ?? null;
  const unread = s?.connected
    ? `Couldn't read Supabase just now. ${HOSTING_FOLD} below says why.`
    : `Supabase isn't connected in this copy of the app. The steps are under ${HOSTING_FOLD}.`;
  if (!top) return { title: "Database capacity not read.", sub: unread };
  const what = top.key === "disk" ? `Database ${top.pct}% full`
    : top.key === "disk_max" ? `Database disk at ${top.pct}% of its growth limit`
    : top.key === "db_quota" ? `Database at ${top.pct}% of the free plan's 500 MB`
    : `${top.pct}% of your workspace budget used`;
  const verdict = top.band === "crit" ? "Act now: take a full backup, then free up space."
    : top.band === "warn" ? "Time to take a full backup and free up space."
    : "Plenty of room. Take a full backup every quarter.";
  // An old reading never reads as a live one. It is dated as the Database
  // gauge dates it, whichever of Supabase's rows leads.
  const at = s?.facts?.disk.at ?? s?.readAt ?? top.asOf;
  if (top.stale) return {
    title: `${what}${at ? ` on ${say.date(at)}` : ""}.`,
    sub: `Today's read from Supabase failed, so this is the last good reading. ${verdict}`,
  };
  // A budget says nothing about the database. When the disk wasn't read,
  // a budget with room doesn't get to say "plenty of room".
  if (top.key === "workspace" && !s?.facts) {
    return top.band === "ok" ? { title: "Database capacity not read.", sub: unread } : { title: `${what}.`, sub: `${verdict} Database capacity not read.` };
  }
  // The same when the disk's numbers are yesterday's.
  if (top.key === "workspace" && s && !s.live) return { title: `${what}.`, sub: `${verdict} Today's read from Supabase failed: the database's numbers are the last good ones.` };
  // A budget's total made with the last full file count carries its date.
  if (top.key === "workspace" && i.filesAsOf) return { title: `${what}.`, sub: `${verdict} Today's file count failed: the files in this are from ${say.date(i.filesAsOf)}.` };
  // That a budget is his own, not a hosting limit, is said in its gauge.
  return { title: `${what}.`, sub: verdict };
}

/** Beside the section's heading, once: which of the two numbers on the
 *  front were read just now. Anything older says its own date in its
 *  gauge. Cloudflare's account total isn't a number on the front, so it
 *  doesn't change this. */
export function standStamp(i: {
  supabase: ProviderRead<SupabaseFacts> | null | undefined;
  bucket: BucketCount | null;
  measuredAt: string;
  say: Say;
}): string {
  // A disk reading Supabase made half a day ago wasn't read just now, even
  // when the app fetched it just now: its gauge gives its time.
  const disk = !!i.supabase?.live && !!i.supabase.facts && diskLag(i.supabase) <= NOT_LIVE_LAG_MS;
  const files = !!i.bucket?.live;
  const what = disk && files ? "Read live" : disk ? "Database read live" : files ? "Files counted live" : "Nothing read live";
  return `${what} at ${i.say.time(i.measuredAt)}`;
}

/** The fold under the gauges (HOSTING_FOLD): the word on its right, and
 *  whether it stands open. It opens by itself only when a key needs
 *  someone. A plan that wasn't read, the optional Cloudflare key, a
 *  failure that clears by itself and a high disk don't open it: the
 *  gauges say those, and link here. */
export function connectionsFold(
  supabase: ProviderRead<SupabaseFacts> | null | undefined,
  cloudflare: ProviderRead<CloudflareFacts> | null | undefined,
): { tone: "none" | "warn"; word: string | null; open: boolean } {
  const s = supabase ?? null;
  const c = cloudflare ?? null;
  if (!s) return { tone: "none", word: null, open: false };
  const needs = (f: { fix: string } | null | undefined) => !!f && !fixesItself(f);
  const open = !s.connected || needs(s.failure) || needs(c?.failure);
  if (!s.connected) return { tone: "warn", word: "Not connected", open };
  if (open) return { tone: "warn", word: "Needs a fix", open };
  if (s.failure || c?.failure) return { tone: "warn", word: "Read failed", open };
  // The disk was read, so "size not read" would be about the wrong size.
  if (s.gap && !fixesItself(s.gap)) return { tone: "none", word: s.gap.what === "plan" ? "Plan not read" : "Quota not read", open };
  // Cloudflare's key is an extra: without it nothing is down.
  const sb = !!(s.live && s.facts);
  const cfl = !!(c?.live && c.facts);
  return { tone: "none", word: sb && cfl ? "Both live" : sb && !c?.connected ? "Supabase live" : sb || cfl ? "1 of 2 live" : "None live", open };
}

// ── The fine print inside the fold ───────────────────────────────────────

/** Supabase's part of the fold: what the gauge leaves out. */
export function supabaseNotes(i: { supabase: ProviderRead<SupabaseFacts> | null | undefined; tables: { bytes: number; count: number }; say: Say }): string[] {
  const { say } = i;
  const s = i.supabase ?? null;
  const f = s?.facts ?? null;
  const p = PUBLISHED.supabase;
  const out: string[] = [];
  if (s?.failure) out.push(`Failing since ${say.dateTime(s.failure.since)}.`);
  // With no reading the gauge already shows the tables; never twice. The
  // whole database's size is said only from a read made just now: a saved
  // one beside today's tables can come out smaller than they are.
  if (f) out.push(`Your tables: ${say.bytes(i.tables.bytes)} in ${say.count(i.tables.count, "table")}, counted by the app. ${
    f.dbBytes && s?.live ? `The whole database is ${say.bytes(f.dbBytes)} as Supabase reports it; the rest` : "The rest"} of the disk is Postgres's own logs and system files.`);
  // What more disk costs is on the gauge, once. Here it is only named as
  // published, when the gauge shows it.
  const priced = !!f && growsByItself(f.plan) && f.diskType === "gp3";
  out.push(`The ${p.readOnlyPct}% stop${priced ? "," : " and"} the ${p.growsAtPct}% growth${priced ? " and the disk price" : ""} are Supabase's published rules, not read live (checked ${PUBLISHED.checkedOn}).`);
  return out;
}

const millions = (n: number) => `${n / 1e6} million`;

/** One price, as a label and its value. */
export interface PriceRow { label: string; value: string }

/** Cloudflare's part of the fold: no limit, the account's total, how the
 *  gauge's cost was counted, and the whole price as short rows, requests
 *  included. */
export function cloudflareNotes(i: { bucket: BucketCount | null; cloudflare: ProviderRead<CloudflareFacts> | null | undefined; say: Say; now?: Date }): { lines: string[]; prices: PriceRow[]; fine: string } {
  const { say, bucket: b } = i;
  const now = i.now ?? new Date();
  const cf = i.cloudflare ?? null;
  const r = PUBLISHED.r2;
  const { perGb, next } = r2Rate(now);
  const out: string[] = [];
  if (cf?.failure) out.push(`Failing since ${say.dateTime(cf.failure.since)}.`);
  out.push("No size limit: Cloudflare doesn't cap R2 storage, so files never stop for space.");
  const counted = b ? `This app's bucket was counted file by file${b.live || !b.readAt ? "" : ` on ${say.dateTime(b.readAt)}`}.${b.newest ? ` Newest file ${say.dateTime(b.newest)}.` : ""}` : null;
  let total: string | null = null;
  if (cf?.facts) {
    const sum = `${say.bytes(cf.facts.bytes)} in ${say.count(cf.facts.objects, "file")}`;
    // The same total as the bucket's is said in words, not printed again.
    const same = !!b && b.live && !b.truncated && cf.live && Math.abs(cf.facts.bytes - b.bytes) <= Math.max(b.bytes * OTHER_BUCKETS.share, OTHER_BUCKETS.bytes);
    // The Files gauge already gives the account's size when there is no
    // whole count of today's, or when the account is above it: not twice.
    const onGauge = cf.live && (!b || !b.live || b.truncated || accountAbove(b, cf.facts) > 0);
    total = !cf.live ? `Every bucket on the account: ${sum}, last read from Cloudflare${cf.readAt ? ` ${say.dateTime(cf.readAt)}` : " earlier"}.`
      : same ? "Cloudflare's own total for the account matches, read just now. It can lag a little."
      : onGauge ? `Cloudflare's total for the account counts ${say.count(cf.facts.objects, "file")}, read just now. It can lag a little.`
      : `Every bucket on the account: ${sum}, read from Cloudflare just now. Its total can lag a little.`;
  }
  if (counted || total) out.push([counted, total].filter(Boolean).join(" "));
  // The working behind the gauge's dollars, so the sum can be checked: the
  // size the gauge used, counted Cloudflare's way.
  if (b) {
    const cost = r2Storage(b.bytes + accountAbove(b, cf?.live ? cf.facts : null), now);
    if (cost.zone === "over") out.push(`The cost above: Cloudflare counts ${cost.countedGb.toLocaleString("en-US")} GB, ${cost.billedGb.toLocaleString("en-US")} past its free ${r.freeGbMonth}, at ${rateWords(perGb)} each a month.`);
  }
  // The price coming next is the one for an account that has R2 today (a
  // subscription started later pays it from PUBLISHED.r2.next.newFrom).
  const prices: PriceRow[] = [
    { label: "Free each month", value: `${r.freeGbMonth} GB of storage` },
    { label: "Past that", value: `${rateWords(perGb)} per GB a month` },
    ...(next ? [{ label: `From ${dayWords(next.from)}`, value: `${rateWords(next.perGb)} per GB a month` }] : []),
    { label: "Requests", value: `${millions(r.freeClassA)} writes and lists, and ${millions(r.freeClassB)} reads, free each month. Not read by this page.` },
  ];
  const fine = `Cloudflare's GB is about 7% smaller than this page's, so its free ${r.freeGbMonth} GB shows here as ${say.bytes(r.freeGbMonth * r.bytesPerGb)}. It bills the month's average size, rounded up to a whole GB. These are its published prices, not read live (checked ${PUBLISHED.checkedOn}).`;
  return { lines: out, prices, fine };
}
