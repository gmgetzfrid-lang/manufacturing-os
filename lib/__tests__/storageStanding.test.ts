// "Where it stands" on the Storage page, as words. These pin what each
// gauge says in every state: the room left only from a reading, an old
// reading dated, where Cloudflare's cost starts in the page's own sizes
// (never a limit, never a "left"), and dollars only from a whole count.

import { describe, it, expect } from "vitest";
import {
  databaseGauge, filesGauge, budgetGauge, budgetParts, heroWords, standStamp, connectionsFold, supabaseNotes, cloudflareNotes,
  r2Rate, r2Storage,
  type BucketCount, type BudgetParts, type Say,
} from "../storageStanding";
import { limitRows, readFailure, type CloudflareFacts, type ProviderRead, type SupabaseFacts } from "../storageLimits";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const NOW = new Date("2026-12-15T19:52:00Z");
const AT = NOW.toISOString();
const YESTERDAY = "2026-12-14T23:10:00Z";

/** Sizes as the page writes them (1,024 to the next unit); times fixed. */
const say: Say = {
  bytes: (n) => {
    if (!n || n < 1) return "0 B";
    const u = ["B", "KB", "MB", "GB", "TB"];
    let v = n, i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
  },
  time: (iso) => `T(${iso.slice(11, 16)})`,
  dateTime: (iso) => `DT(${iso.slice(0, 16)})`,
  date: (iso) => `D(${iso.slice(0, 10)})`,
  count: (n, word) => `${n.toLocaleString("en-US")} ${n === 1 ? word : `${word}s`}`,
};

const facts = (over: Partial<SupabaseFacts> = {}, disk?: Partial<SupabaseFacts["disk"]>): SupabaseFacts => ({
  ref: "abcdefghijklmnopqrst", plan: "pro", diskType: "gp3", autoscaleMaxBytes: null, dbBytes: 1400 * MiB,
  ...over,
  disk: { sizeBytes: 7.8 * GiB, usedBytes: 1.7 * GiB, at: AT, ...disk },
});
const live = (f: SupabaseFacts): ProviderRead<SupabaseFacts> => ({ connected: true, facts: f, readAt: AT, live: true, failure: null, gap: null });
const off: ProviderRead<SupabaseFacts> = { connected: false, facts: null, readAt: null, live: false, failure: null, gap: null };
/** The disk was read; the plan wasn't (a token made for one project). */
const noPlan = (f: SupabaseFacts): ProviderRead<SupabaseFacts> =>
  ({ ...live({ ...f, plan: null }), gap: { what: "plan", ...readFailure("Supabase", "the organization's plan", 403, "") } });
const stale = (f: SupabaseFacts, failure = readFailure("Supabase", "the database disk", 401, "")): ProviderRead<SupabaseFacts> =>
  ({ connected: true, facts: { ...f, disk: { ...f.disk, at: YESTERDAY } }, readAt: YESTERDAY, live: false, failure: { ...failure, since: AT }, gap: null });

const cfLive = (bytes: number, objects = 3306): ProviderRead<CloudflareFacts> =>
  ({ connected: true, facts: { bytes, objects, standardBytes: bytes }, readAt: AT, live: true, failure: null, gap: null });
const cfOff: ProviderRead<CloudflareFacts> = { connected: false, facts: null, readAt: null, live: false, failure: null, gap: null };
const bucket = (over: Partial<BucketCount> = {}): BucketCount =>
  ({ bytes: 6.4 * GiB, objects: 3306, truncated: false, live: true, readAt: AT, newest: "2026-12-10T17:32:00Z", ...over });

const tables = { bytes: 1400 * MiB, count: 148 };
const db = (supabase: ProviderRead<SupabaseFacts> | null, canFree = true) => databaseGauge({ supabase, tables, canFree, say });
const files = (b: BucketCount | null, cloudflare: ProviderRead<CloudflareFacts> | null, now = NOW) =>
  filesGauge({ bucket: b, estimate: { bytes: 4.9 * GiB, revisions: 4210, photos: 880, knowledge: 0 }, cloudflare, say, now });

/** A read that failed with nothing saved before it. */
const failedSupabase = (status: number): ProviderRead<SupabaseFacts> =>
  ({ connected: true, facts: null, readAt: null, live: false, failure: { ...readFailure("Supabase", "the database disk", status, ""), since: AT }, gap: null });
const failedCloudflare = (status: number): ProviderRead<CloudflareFacts> =>
  ({ connected: true, facts: null, readAt: null, live: false, failure: { ...readFailure("Cloudflare", "the account total", status, ""), since: AT }, gap: null });
const LATER = "Nothing to do. The app tries again each time this page opens and every night.";
/** What more disk costs, on every gauge whose plan and disk type say it. */
const PRICE = { text: "The plan includes 8 GB of disk. Each GB more is $0.125 a month.", strong: false };

describe("r2 price", () => {
  it("is today's price until the announced change, then the new one", () => {
    expect(r2Rate(new Date("2027-03-14T23:59:59Z"))).toEqual({ perGb: 0.015, next: { perGb: 0.0185, from: "2027-03-15" } });
    expect(r2Rate(new Date("2027-03-15T00:00:00Z"))).toEqual({ perGb: 0.0185, next: null });
  });

  it("counts Cloudflare's GB as 1,000 MB and rounds use up to a whole GB", () => {
    const under = r2Storage(6.4 * GiB, NOW);
    expect(under.freeBytes).toBe(10e9);
    expect(under).toMatchObject({ zone: "under", pct: 69, billedGb: 0, perMonth: 0, freePct: null });
    // 12 GiB is 12.9 GB as Cloudflare counts: 13 billed, 3 past the free 10.
    const over = r2Storage(12 * GiB, NOW);
    expect(over).toMatchObject({ zone: "over", pct: 100, countedGb: 13, billedGb: 3, freePct: 78 });
    expect(over.perMonth).toBeCloseTo(0.045, 6);
    expect(r2Storage(12 * GiB, new Date("2027-04-01T00:00:00Z")).perMonth).toBeCloseTo(0.0555, 6);
    expect(r2Storage(Number.NaN, NOW)).toMatchObject({ zone: "under", pct: 0, billedGb: 0 });
  });

  it("cost starts with the first GB Cloudflare bills, counted its way", () => {
    expect(r2Storage(10e9 - 1, NOW)).toMatchObject({ zone: "under", billedGb: 0 });
    expect(r2Storage(10e9, NOW)).toMatchObject({ zone: "under", countedGb: 10, billedGb: 0 });
    // The page writes 9.5 GB; Cloudflare counts 10.2, rounds up to 11, bills 1.
    expect(r2Storage(9.5 * GiB, NOW)).toMatchObject({ zone: "over", countedGb: 11, billedGb: 1 });
  });
});

describe("databaseGauge", () => {
  it("his screen: the disk read, the plan not. The room left leads", () => {
    const g = db(noPlan(facts()));
    expect(g).toEqual({
      key: "database", name: "Database", sub: "Supabase", status: null,
      figure: "6.1 GB left",
      caption: "1.7 GB used of the 7.8 GB disk",
      dated: null,
      bar: { pct: 22, band: "ok", faded: false, freePct: null, label: "Database disk: 22% used" },
      line: "Stops taking changes at 7.4 GB (95% full) unless the disk can grow.",
      more: [],
      details: [{ text: "Plan not read, so the app can't say if the disk grows on its own or what more disk costs.", strong: false }],
      link: { label: "How to show the plan", to: "supabase" },
    });
  });

  it("a paid plan says the disk grows and what more disk costs; only Pro names the spend cap", () => {
    const pro = db(live(facts()));
    expect(pro.sub).toBe("Supabase, Pro plan");
    expect(pro.line).toBe("Grows by half on its own at 7.0 GB (90% full), unless the spend cap blocks it.");
    expect(pro).toMatchObject({ status: null, details: [PRICE], link: null });
    const team = db(live(facts({ plan: "team" })));
    expect(team.sub).toBe("Supabase, Team plan");
    expect(team.line).toBe("Grows by half on its own at 7.0 GB (90% full).");
    // No price for a disk type it doesn't hold for, a plan with its own
    // terms, or a plan not read.
    expect(db(live(facts({ diskType: "io2" }))).details).toEqual([]);
    expect(db(live(facts({ plan: "enterprise" }))).details).toEqual([]);
    expect(db(live(facts({ plan: "free", dbBytes: null }))).details).toEqual([]);
  });

  it("a growth limit Supabase reports is in the sentence until it is near, then has its own bar", () => {
    const far = db(live(facts({ autoscaleMaxBytes: 60 * GiB })));
    expect(far.line).toBe("Grows by half on its own at 7.0 GB (90% full), up to 60 GB, unless the spend cap blocks it.");
    expect(far.more).toEqual([]);
    expect(far.details).toEqual([PRICE]);
    // Never dropped: where the sentence doesn't carry it, a quiet line does.
    const limit = { text: "Growth limit set in Supabase: 60 GB.", strong: false };
    const unread = db(noPlan(facts({ autoscaleMaxBytes: 60 * GiB })));
    expect(unread.details[0]).toEqual(limit);
    const at85 = db(live(facts({ autoscaleMaxBytes: 60 * GiB }, { sizeBytes: 8 * GiB, usedBytes: 6.8 * GiB })));
    expect(at85.line).not.toContain("60 GB");
    expect(at85.details).toEqual([limit, PRICE]);
    // Near it: its own bar, without the used size a second time. Half of
    // 9 GB doesn't fit under 10, so it doesn't say "by half".
    const near = db(live(facts({ autoscaleMaxBytes: 10 * GiB }, { sizeBytes: 9 * GiB, usedBytes: 7.1 * GiB })));
    expect(near.status).toEqual({ tone: "warn", word: "Near its growth limit" });
    expect(near.line).toBe("Grows on its own at 8.1 GB (90% full), unless the spend cap blocks it.");
    expect(near.more).toEqual([{
      key: "disk_max", label: "Growth limit", caption: "the disk can grow to 10 GB",
      bar: { pct: 71, band: "warn", faded: false, freePct: null, label: "Disk growth limit: 71% used" },
      line: "Past that it can't grow on its own. Raise it in Supabase.",
    }]);
  });

  it("a disk already at its growth limit is never said to grow", () => {
    const max = { autoscaleMaxBytes: 10 * GiB };
    // The size read runs a little under the disk's own: 9.8 of 10 is there.
    expect(db(live(facts(max, { sizeBytes: 9.8 * GiB, usedBytes: 5 * GiB }))).line).toMatch(/^At its growth limit/);
    const calm = db(live(facts(max, { sizeBytes: 10 * GiB, usedBytes: 5 * GiB })));
    expect(calm.line).toBe("At its growth limit, so it can't grow on its own. Stops taking changes at 9.5 GB (95% full).");
    expect(calm).toMatchObject({ status: null, details: [PRICE], more: [] });
    // One bar, the disk's own: the growth limit is the same size.
    const near = db(live(facts(max, { sizeBytes: 10 * GiB, usedBytes: 7.5 * GiB })));
    expect(near.status).toEqual({ tone: "warn", word: "Near its growth limit" });
    expect(near.more).toEqual([]);
    expect(near.details).toEqual([{ text: "Raise the growth limit in Supabase, or free up space below.", strong: true }, PRICE]);
    const at85 = db(live(facts(max, { sizeBytes: 10 * GiB, usedBytes: 8.5 * GiB })));
    expect(at85.line).toBe("At its growth limit, so it can't grow on its own. Stops taking changes at 9.5 GB (95% full), 1.0 GB from now.");
    // Never the spend cap: the limit is what stops it.
    const at92 = db(live(facts(max, { sizeBytes: 10 * GiB, usedBytes: 9.2 * GiB })), false);
    expect(at92.line).toBe("Stops taking changes at 9.5 GB (95% full), 307 MB from now. At its growth limit, so it can't grow on its own.");
    expect(at92.details).toEqual([{ text: "Raise the growth limit in Supabase, or ask an Admin or Doc Control to free up space.", strong: true }, PRICE]);
    for (const g of [calm, near, at85, at92]) expect([g.line, ...g.details.map((d) => d.text)].join(" ")).not.toMatch(/Grows|spend cap/);
  });

  it("the free plan: a fixed disk, and its 500 MB quota as a line until it is near", () => {
    const calm = db(live(facts({ plan: "free", dbBytes: 300 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 0.9 * GiB })));
    expect(calm).toMatchObject({
      sub: "Supabase, Free plan", status: null, figure: "1.1 GB left", caption: "921.6 MB used of the 2.0 GB disk".replace("921.6 MB", "922 MB"),
      line: "Fixed size on the free plan. Stops taking changes at 1.9 GB (95% full).",
      more: [],
      details: [{ text: "Free plan quota: 300 MB of data against 500 MB. Supabase counts the month's average across your projects.", strong: false }],
    });
    const near = db(live(facts({ plan: "free", dbBytes: 380 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 0.9 * GiB })));
    expect(near.status).toEqual({ tone: "warn", word: "Near the quota" });
    expect(near.more).toEqual([{
      key: "db_quota", label: "Free plan quota", caption: "380 MB of data against 500 MB",
      bar: { pct: 76, band: "warn", faded: false, freePct: null, label: "Free plan database quota: 76% used" },
      line: "Supabase counts the month's average across your projects. Over it, Supabase may restrict the project until you upgrade.",
    }]);
    expect(near.details).toEqual([{ text: "Free up space below, or upgrade the plan in Supabase.", strong: true }]);
    // A full disk and a full quota at once: what to do is said once.
    const both = db(live(facts({ plan: "free", dbBytes: 1400 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 1.7 * GiB })));
    expect(both.status).toEqual({ tone: "bad", word: "Act now" });
    expect(both.details).toEqual([{ text: "Free up space below, or upgrade the plan in Supabase.", strong: true }]);
    expect(both.more[0].line).not.toMatch(/Free up space/);
  });

  it("getting full: how far the next step is, and who acts", () => {
    const at85 = { sizeBytes: 8 * GiB, usedBytes: 6.8 * GiB };
    const pro = db(live(facts({}, at85)));
    expect(pro.status).toEqual({ tone: "warn", word: "Getting full" });
    expect(pro.figure).toBe("1.2 GB left");
    expect(pro.line).toBe("Grows by half on its own at 7.2 GB (90% full), 410 MB from now, unless the spend cap blocks it.");
    expect(pro.details).toEqual([PRICE]);
    expect(pro.bar).toMatchObject({ pct: 85, band: "warn" });

    const free = facts({ plan: "free", dbBytes: null }, { sizeBytes: 2 * GiB, usedBytes: 1.7 * GiB });
    expect(db(live(free)).line).toBe("Fixed size on the free plan. Stops taking changes at 1.9 GB (95% full), 205 MB from now.");
    expect(db(live(free)).details).toEqual([{ text: "Free up space below, or upgrade the plan in Supabase.", strong: true }]);
    // Someone who can't free space is told who can.
    expect(db(live(free), false).details).toEqual([{ text: "Ask an Admin or Doc Control to free up space, or upgrade the plan in Supabase.", strong: true }]);

    const unread = db(noPlan(facts({}, at85)));
    expect(unread.line).toBe("Stops taking changes at 7.6 GB (95% full), 819 MB from now, unless the disk can grow.");
    // Said once: the line that asks for the check carries "plan not read".
    expect(unread.details).toEqual([{ text: "Plan not read, so check the disk in Supabase.", strong: true }]);
    expect(unread.link).toEqual({ label: "How to show the plan", to: "supabase" });
  });

  it("act now: the stop first, and never a claim that the cap is what blocks it", () => {
    const at92 = { sizeBytes: 8 * GiB, usedBytes: 7.36 * GiB };
    const pro = db(live(facts({}, at92)));
    expect(pro.status).toEqual({ tone: "bad", word: "Act now" });
    expect(pro.line).toBe("Stops taking changes at 7.6 GB (95% full), 246 MB from now. Supabase grows the disk at 90% unless the spend cap blocks it.");
    expect(pro.details).toEqual([{ text: "Turn the cap off or raise the disk in Supabase, or free up space below.", strong: true }, PRICE]);
    const team = db(live(facts({ plan: "team" }, at92)));
    expect(team.line).toBe("Stops taking changes at 7.6 GB (95% full), 246 MB from now. Supabase grows the disk at 90%.");
    expect(team.details).toEqual([{ text: "Raise the disk in Supabase, or free up space below.", strong: true }, PRICE]);

    const past = { sizeBytes: 8 * GiB, usedBytes: 7.7 * GiB };
    expect(db(live(facts({}, past))).line).toBe("Past 95% full: the database may have stopped taking changes. Supabase grows the disk at 90% unless the spend cap blocks it.");
    // 94.7% rounds to 95, but it isn't past the stop.
    expect(db(live(facts({}, { sizeBytes: 8 * GiB, usedBytes: 7.58 * GiB }))).line).toMatch(/^Stops taking changes at 7\.6 GB \(95% full\), 20 MB from now\./);
    const free = db(live(facts({ plan: "free", dbBytes: null }, { sizeBytes: 2 * GiB, usedBytes: 1.93 * GiB })), false);
    expect(free.line).toBe("Past 95% full: the database may have stopped taking changes.");
    expect(free.details).toEqual([{ text: "Upgrade the plan in Supabase, or ask an Admin or Doc Control to free up space.", strong: true }]);
    expect(free.bar).toMatchObject({ pct: 97, band: "crit" });
  });

  it("no reading: what the app counted, and no bar, percent or room left", () => {
    const notSet = db(off);
    expect(notSet).toMatchObject({
      status: { tone: "warn", word: "Not connected" },
      figure: "Room left not read", caption: "1.4 GB in 148 tables, counted by the app", bar: null, dated: null,
      line: "The app can't read the disk's size or how full it is until Supabase is connected.",
      details: [], link: { label: "How to connect Supabase", to: "supabase" },
    });
    expect(db(null)).toMatchObject({ status: null, figure: "Room left not read", bar: null, line: null, link: null });

    const refused = db(failedSupabase(401));
    expect(refused).toMatchObject({
      status: { tone: "warn", word: "Couldn't read" }, bar: null,
      line: "Supabase didn't give the disk's size or how full it is.",
      details: [{ text: "The fix is under Connections.", strong: true }],
      link: { label: "How to fix it", to: "supabase" },
    });
    const busy = db(failedSupabase(503));
    expect(busy.details).toEqual([{ text: `Supabase's API had an error (HTTP 503, the database disk). ${LATER}`, strong: false }]);
    expect(busy.link).toBeNull();
  });

  it("an old reading is dated, faded and never looks live", () => {
    const g = db(stale(facts()));
    expect(g).toMatchObject({
      status: { tone: "warn", word: "Today's read failed" },
      figure: "6.1 GB left", dated: "Last good reading: DT(2026-12-14T23:10)",
      details: [{ text: "The fix is under Connections.", strong: true }, PRICE],
      link: { label: "How to fix it", to: "supabase" },
    });
    expect(g.bar).toMatchObject({ pct: 22, faded: true });
    const busy = db(stale(facts(), readFailure("Supabase", "the database disk", 503, "")));
    expect(busy.details).toEqual([{ text: `Supabase's API had an error (HTTP 503, the database disk). ${LATER}`, strong: false }, PRICE]);
    expect(busy.link).toBeNull();
    // An old "act now" stays red, and leads with why it is old. How far
    // off the stop is isn't said "from now" on an old reading. Its tag is
    // about the disk, so the line names the failed read: "the fix" alone
    // would read as the fix for the full disk.
    const old = db(stale(facts({}, { sizeBytes: 8 * GiB, usedBytes: 7.36 * GiB })));
    expect(old.status).toEqual({ tone: "bad", word: "Act now" });
    expect(old.line).toBe("Stops taking changes at 7.6 GB (95% full). Supabase grows the disk at 90% unless the spend cap blocks it.");
    expect(old.details[0]).toEqual({ text: "Today's read failed. The fix is under Connections.", strong: true });
    expect(old.link).toEqual({ label: "How to fix the read", to: "supabase" });
    expect(old.more.every((m) => m.bar.faded)).toBe(true);
  });

  it("a part that wasn't read is one quiet line, or nothing to do", () => {
    const later = { what: "plan" as const, ...readFailure("Supabase", "the organization's plan", 503, "") };
    const g = db({ ...live(facts({ plan: null })), gap: later });
    expect(g.details).toEqual([{ text: `Plan not read just now. ${LATER}`, strong: false }]);
    expect(g.link).toBeNull();

    const size = { what: "size" as const, ...readFailure("Supabase", "the database's size", 403, "") };
    const free = db({ ...live(facts({ plan: "free", dbBytes: null }, { sizeBytes: 2 * GiB, usedBytes: 0.9 * GiB })), gap: size });
    expect(free.details).toEqual([{ text: "Database size not read, so the free plan's 500 MB quota isn't checked.", strong: false }]);
    expect(free.link).toEqual({ label: "How to check the quota", to: "supabase" });
  });

  it("says when Supabase's own measurement trails the read", () => {
    const fresh = db(live(facts({}, { at: "2026-12-15T19:45:00Z" })));
    expect(fresh.details).toEqual([PRICE]);
    const hours = db(live(facts({}, { at: "2026-12-15T17:52:00Z" })));
    expect(hours.details).toEqual([PRICE, { text: "Supabase measured it at T(17:52).", strong: false }]);
    const day = db(live(facts({}, { at: "2026-12-14T19:00:00Z" })));
    expect(day.details).toEqual([PRICE, { text: "Supabase measured it at DT(2026-12-14T19:00).", strong: false }]);
    // A few hours back but the evening before: the day is said.
    const overnight = db({ ...live(facts({}, { at: "2026-12-14T22:30:00Z" })), readAt: "2026-12-15T09:00:00Z" });
    expect(overnight.details).toEqual([PRICE, { text: "Supabase measured it at DT(2026-12-14T22:30).", strong: false }]);
  });
});

describe("filesGauge", () => {
  it("his screen: no size limit, and what storage costs at this size", () => {
    expect(files(bucket(), cfLive(6.4 * GiB))).toEqual({
      key: "files", name: "Files", sub: "Cloudflare R2", status: null,
      figure: "No size limit",
      caption: "6.4 GB in 3,306 files. Cost starts past 9.3 GB.",
      dated: null,
      bar: { pct: 69, band: "ok", faded: false, freePct: null, label: "Share of the storage Cloudflare doesn't bill for" },
      line: "Storage costs $0 a month at this size. Once cost starts, it is $0.015 per GB a month.",
      more: [], details: [], link: null,
    });
  });

  it("never says left, free or a percent, and the bar is never amber or red", () => {
    for (const g of [files(bucket(), cfLive(6.4 * GiB)), files(bucket({ bytes: 9.5 * GiB }), cfOff), files(bucket({ bytes: 40 * GiB }), cfLive(40 * GiB)), files(null, cfOff)]) {
      const words = [g.figure, g.caption, g.line, ...g.details.map((d) => d.text)].join(" ");
      expect(words).not.toMatch(/\bleft\b|%|limit reached|\bfull\b/);
      expect(g.figure).toBe("No size limit");
      if (g.bar) expect(g.bar.band).toBe("ok");
    }
  });

  it("without Cloudflare's key the cost is for this app's files alone", () => {
    const g = files(bucket(), cfOff);
    expect(g.line).toBe("Storage costs $0 a month at this size, for this app's files alone. Once cost starts, it is $0.015 per GB a month.");
    // The numbers above are Cloudflare's already, so the key reads as the
    // extra it is, never as "Cloudflare isn't connected".
    expect(g.details).toEqual([{ text: "Optional: Cloudflare's total for the whole account isn't read.", strong: false }]);
    expect(g.link).toEqual({ label: "How to read the account total", to: "cloudflare" });
    expect(g.status).toBeNull();
  });

  it("past the free storage: about what it costs, at the price in force", () => {
    const g = files(bucket({ bytes: 12 * GiB }), cfLive(12 * GiB));
    expect(g.caption).toBe("12 GB in 3,306 files. Cost started at 9.3 GB.");
    // The dollars only: how Cloudflare counted them is in the fold.
    expect(g.line).toBe("Storage costs about $0.05 a month at this size.");
    expect(g.bar).toEqual({ pct: 100, band: "ok", faded: false, freePct: 78, label: "Past the storage Cloudflare doesn't bill for" });
    expect(files(bucket({ bytes: 12 * GiB }), cfLive(12 * GiB), new Date("2027-04-01T00:00:00Z")).line)
      .toBe("Storage costs about $0.06 a month at this size.");
    expect(files(bucket({ bytes: 12 * GiB }), cfOff).line)
      .toBe("Storage costs at least $0.05 a month at this size, for this app's files alone.");
    expect(files(bucket({ bytes: 1200 * GiB }), cfLive(1200 * GiB)).line)
      .toBe("Storage costs about $19.19 a month at this size.");
  });

  it("where cost starts is in the page's own sizes, so it checks against the size beside it", () => {
    // Just under: the page writes 9.2 GB, and 9.3 is where cost starts.
    const under = files(bucket({ bytes: 9.88e9 }), cfLive(9.88e9));
    expect(under.caption).toBe("9.2 GB in 3,306 files. Cost starts past 9.3 GB.");
    expect(under.line).toBe("Storage costs $0 a month at this size. Once cost starts, it is $0.015 per GB a month.");
    // Just over: Cloudflare counts 10.2 GB, rounds up to 11 and bills 1.
    const over = files(bucket({ bytes: 9.5 * GiB }), cfLive(9.5 * GiB));
    expect(over.caption).toBe("9.5 GB in 3,306 files. Cost started at 9.3 GB.");
    expect(over.line).toBe("Storage costs about $0.02 a month at this size.");
    expect(over.bar).toMatchObject({ pct: 100, freePct: 98 });
  });

  it("an account total above this app's count is used for the bar and the cost, and said", () => {
    const account = (gib: number): ProviderRead<CloudflareFacts> => ({ ...cfLive(gib * GiB, 5000) });
    const why = { text: "The account's total is more than this app's count: other buckets, or files deleted lately that Cloudflare still counts. The bar and the cost use the account's total.", strong: false };
    const g = files(bucket(), account(8.5));
    expect(g.caption).toBe("6.4 GB in 3,306 files; 8.5 GB on the account. Cost starts past 9.3 GB.");
    expect(g.line).toBe("Storage costs $0 a month at the account's size. Once cost starts, it is $0.015 per GB a month.");
    expect(g.details).toEqual([why]);
    expect(g.bar).toMatchObject({ pct: 91 });
    const over = files(bucket(), account(12));
    expect(over.caption).toBe("6.4 GB in 3,306 files; 12 GB on the account. Cost started at 9.3 GB.");
    expect(over.line).toBe("Storage costs about $0.05 a month at the account's size.");
    // Cloudflare's total lags a little: a small difference is nothing.
    expect(files(bucket(), account(6.42))).toMatchObject({ caption: "6.4 GB in 3,306 files. Cost starts past 9.3 GB.", details: [] });
  });

  it("a Cloudflare key that needs a fix is said in full color; one that clears by itself is not", () => {
    const refused = files(bucket(), failedCloudflare(403));
    expect(refused.details).toEqual([{ text: "The account total isn't read: the Cloudflare key needs a fix.", strong: true }]);
    expect(refused.link).toEqual({ label: "How to fix it", to: "cloudflare" });
    expect(refused.line).toContain("for this app's files alone");
    const busy = files(bucket(), failedCloudflare(503));
    expect(busy.details).toEqual([{ text: `Cloudflare's API had an error (HTTP 503, the account total). ${LATER}`, strong: false }]);
    expect(busy.link).toBeNull();
  });

  it("an old count is dated, and Cloudflare's live total is said beside it, never added", () => {
    const g = files(bucket({ live: false, readAt: YESTERDAY }), cfLive(8.5 * GiB));
    expect(g).toMatchObject({
      status: { tone: "warn", word: "Today's count failed" },
      caption: "6.4 GB in 3,306 files. Cost starts past 9.3 GB.",
      dated: "Last full count: DT(2026-12-14T23:10)",
      line: "Storage costs $0 a month at that size, for this app's files alone. Once cost starts, it is $0.015 per GB a month.",
      details: [
        { text: "Counting the files failed just now.", strong: false },
        { text: "Cloudflare's total for the account just now: 8.5 GB.", strong: false },
      ],
    });
    // Why it failed is said with it, once.
    const why = filesGauge({ bucket: bucket({ live: false, readAt: YESTERDAY }), estimate: { bytes: 0, revisions: 0, photos: 0, knowledge: 0 }, countError: "The bucket didn't answer.", cloudflare: cfOff, say, now: NOW });
    expect(why.details[0]).toEqual({ text: "Counting the files failed just now. The bucket didn't answer.", strong: false });
    expect(g.bar).toMatchObject({ pct: 69, faded: true });
  });

  it("never counted: an estimate with no bar and no dollars", () => {
    const g = files(null, cfOff);
    expect(g).toMatchObject({
      status: { tone: "warn", word: "Estimate" }, figure: "No size limit",
      caption: "About 4.9 GB, from the app's records: 4,210 revisions, 880 photos",
      bar: null,
      line: "Storage is $0.015 per GB a month past 9.3 GB. An estimate isn't enough to say what you pay.",
      details: [
        { text: "Measuring the bucket failed. Not counted here: knowledge PDFs, request attachments, output templates, orphaned files.", strong: false },
        { text: "Optional: Cloudflare's total for the whole account isn't read.", strong: false },
      ],
      link: { label: "How to read the account total", to: "cloudflare" },
    });
    expect(g.line).not.toMatch(/\$0 a month|about \$/);
    expect(files(null, cfLive(6.4 * GiB)).details[1]).toEqual({ text: "Cloudflare's total for the account just now: 6.4 GB.", strong: false });
    const withKnowledge = filesGauge({ bucket: null, estimate: { bytes: 5 * GiB, revisions: 1, photos: 2, knowledge: 12 }, cloudflare: cfOff, say, now: NOW });
    expect(withKnowledge.caption).toBe("About 5.0 GB, from the app's records: 1 revision, 2 photos, 12 knowledge files");
    // What the records do count is never listed as missing.
    expect(withKnowledge.details[0].text).toBe("Measuring the bucket failed. Not counted here: request attachments, output templates, orphaned files.");
  });

  it("a count that stopped early is a floor: at least, never $0", () => {
    const g = files(bucket({ truncated: true, bytes: 40 * GiB, objects: 500000 }), cfLive(45 * GiB));
    expect(g.status).toEqual({ tone: "warn", word: "Counted in part" });
    expect(g.caption).toBe("At least 40 GB in 500,000 files. Cost started at 9.3 GB.");
    expect(g.line).toBe("Storage costs at least $0.50 a month at this size.");
    // The gap to the account's total is the uncounted part, not other buckets.
    expect(g.details).toEqual([
      { text: "The bucket has more than 500,000 files, so counting stopped early.", strong: false },
      { text: "Cloudflare's total for the account just now: 45 GB.", strong: false },
    ]);
    const small = files(bucket({ truncated: true, bytes: 3 * GiB, objects: 500000 }), cfLive(3 * GiB));
    expect(small.line).toBe("Storage is $0.015 per GB a month past 9.3 GB. A count in part isn't enough to say what you pay.");
  });
});

describe("budgetGauge", () => {
  const parts: BudgetParts = { recordsBytes: 1400 * MiB, filesBytes: 6.4 * GiB, filesMeasured: true, filesAsOf: null, filesAtLeast: false, workspaces: 1 };
  const row = (quotaGiB: number, usedGiB = 7.8) =>
    limitRows({ supabase: null, workspace: { quotaBytes: quotaGiB * GiB, usedBytes: usedGiB * GiB } }).find((r) => r.key === "workspace");
  const budget = (quotaGiB: number, over: Partial<Parameters<typeof budgetGauge>[0]> = {}) =>
    budgetGauge({ row: row(quotaGiB), parts, canEdit: true, canFree: true, say, ...over });

  it("is nothing when no budget is set", () => {
    expect(budgetGauge({ row: undefined, parts, canEdit: true, canFree: true, say })).toBeNull();
    expect(budgetGauge({ row: limitRows({ supabase: live(facts()) })[0], parts, canEdit: true, canFree: true, say })).toBeNull();
  });

  it("says what is left, what it counts, and that it is his own", () => {
    expect(budget(20)).toEqual({
      key: "budget", name: "Workspace budget", sub: null, status: null,
      figure: "12 GB left", caption: "7.8 GB used of your 20 GB budget", dated: null,
      bar: { pct: 39, band: "ok", faded: false, freePct: null, label: "Workspace budget: 39% used" },
      line: "Records 1.4 GB + files 6.4 GB. Your own budget, not a hosting limit. Admins are told at 70% and 90%.",
      more: [], details: [], link: null,
    });
    expect(budget(20, { canEdit: false, canFree: false })!.sub).toBe("set by an admin");
  });

  it("getting full, act now and over", () => {
    expect(budget(10)!.status).toEqual({ tone: "warn", word: "Getting full" });
    const crit = budget(8)!;
    expect(crit.status).toEqual({ tone: "bad", word: "Act now" });
    expect(crit.figure).toBe("205 MB left");
    expect(crit.line).toBe("Records 1.4 GB + files 6.4 GB. Your own budget, not a hosting limit. Take a full backup and free up space below, or raise the budget.");
    expect(budget(8, { canEdit: false, canFree: false })!.line)
      .toBe("Records 1.4 GB + files 6.4 GB. Your own budget, not a hosting limit. Ask an Admin or Doc Control to free up space.");
    const over = budget(6)!;
    expect(over.figure).toBe("1.8 GB over");
    expect(over.bar).toMatchObject({ pct: 100, band: "crit" });
  });

  it("names what the total is made of", () => {
    expect(budgetParts(parts, say)).toBe("Records 1.4 GB + files 6.4 GB.");
    expect(budgetParts({ ...parts, filesBytes: 2.1 * GiB, workspaces: 3 }, say)).toBe("Records 1.4 GB (every workspace) + this workspace's files 2.1 GB.");
    expect(budgetParts({ ...parts, filesBytes: 4.9 * GiB, filesMeasured: false }, say)).toBe("Records 1.4 GB + files about 4.9 GB (an estimate).");
    // The app's records aren't split by workspace, so an estimate is everyone's.
    expect(budgetParts({ ...parts, filesBytes: 4.9 * GiB, filesMeasured: false, workspaces: 3 }, say)).toBe("Records 1.4 GB + files about 4.9 GB (an estimate), both for every workspace.");
  });

  it("files from an old count date the total; a count in part makes it a floor", () => {
    const old = budget(20, { parts: { ...parts, filesAsOf: YESTERDAY } })!;
    expect(old.dated).toBe("Files as of the last full count: DT(2026-12-14T23:10)");
    expect(old.bar).toMatchObject({ pct: 39, faded: true });
    const part = budget(20, { parts: { ...parts, filesAtLeast: true } })!;
    expect(part).toMatchObject({ figure: "At most 12 GB left", caption: "At least 7.8 GB used of your 20 GB budget", dated: null });
    expect(part.line).toContain("Records 1.4 GB + files at least 6.4 GB.");
    expect(budget(6, { parts: { ...parts, filesAtLeast: true } })!.figure).toBe("1.8 GB over");
  });
});

describe("heroWords", () => {
  const hero = (supabase: ProviderRead<SupabaseFacts> | null, workspace?: { quotaBytes: number; usedBytes: number }) =>
    heroWords({ top: limitRows({ supabase, workspace })[0] ?? null, supabase, say });

  it("names what is full", () => {
    expect(hero(noPlan(facts()))).toEqual({ title: "Database 22% full.", sub: "Plenty of room. Take a full backup every quarter." });
    expect(hero(live(facts({}, { sizeBytes: 8 * GiB, usedBytes: 6.8 * GiB })))).toEqual({ title: "Database 85% full.", sub: "Time to take a full backup and free up space." });
    expect(hero(live(facts({}, { sizeBytes: 8 * GiB, usedBytes: 7.36 * GiB })))).toEqual({ title: "Database 92% full.", sub: "Act now: take a full backup, then free up space." });
    expect(hero(live(facts({ autoscaleMaxBytes: 10 * GiB }, { sizeBytes: 10 * GiB, usedBytes: 7.5 * GiB }))).title).toBe("Database disk at 75% of its growth limit.");
    expect(hero(live(facts({ plan: "free", dbBytes: 380 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 0.9 * GiB }))).title).toBe("Database at 76% of the free plan's 500 MB.");
  });

  it("a budget that is tighter than the disk leads", () => {
    expect(hero(live(facts()), { quotaBytes: 20 * GiB, usedBytes: 7.8 * GiB }))
      .toEqual({ title: "39% of your workspace budget used.", sub: "Plenty of room. Take a full backup every quarter." });
    expect(hero(live(facts()), { quotaBytes: 10 * GiB, usedBytes: 7.8 * GiB }))
      .toEqual({ title: "78% of your workspace budget used.", sub: "Time to take a full backup and free up space." });
  });

  it("a budget with room never speaks for a database that wasn't read", () => {
    const calm = { quotaBytes: 20 * GiB, usedBytes: 7.8 * GiB };
    expect(hero(off, calm)).toEqual({ title: "Database capacity not read.", sub: "Supabase isn't connected in this copy of the app. The steps are under Connections." });
    expect(hero(failedSupabase(503), calm).title).toBe("Database capacity not read.");
    // A budget that needs someone still leads, and says the database is unread.
    expect(hero(off, { quotaBytes: 10 * GiB, usedBytes: 7.8 * GiB }))
      .toEqual({ title: "78% of your workspace budget used.", sub: "Time to take a full backup and free up space. Database capacity not read." });
    // Or that its numbers are yesterday's.
    expect(hero(stale(facts()), calm).sub).toBe("Plenty of room. Take a full backup every quarter. Today's read from Supabase failed: the database's numbers are the last good ones.");
  });

  it("an old reading carries the day the gauge shows, whichever row leads", () => {
    // Free plan, today's read failed: the quota row leads (86% of 500 MB).
    // Supabase stamped the disk the day before the read was made.
    const f = facts({ plan: "free", dbBytes: 430 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 0.8 * GiB });
    const old: ProviderRead<SupabaseFacts> = { ...stale(f), facts: { ...f, disk: { ...f.disk, at: "2026-12-08T16:00:00Z" } }, readAt: "2026-12-09T09:00:00Z" };
    expect(limitRows({ supabase: old })[0].key).toBe("db_quota");
    expect(hero(old).title).toBe("Database at 86% of the free plan's 500 MB on D(2026-12-08).");
    expect(db(old).dated).toBe("Last good reading: DT(2026-12-08T16:00)");
    // The disk leading is dated the same way.
    expect(hero(stale(facts({}, { sizeBytes: 8 * GiB, usedBytes: 6.8 * GiB }))).title).toBe("Database 85% full on D(2026-12-14).");
  });

  it("a budget made with an old file count says the files' day", () => {
    const top = limitRows({ supabase: live(facts()), workspace: { quotaBytes: 10 * GiB, usedBytes: 7.8 * GiB } })[0];
    expect(heroWords({ top, supabase: live(facts()), filesAsOf: YESTERDAY, say }))
      .toEqual({ title: "78% of your workspace budget used.", sub: "Time to take a full backup and free up space. Today's file count failed: the files in this are from D(2026-12-14)." });
    // The disk leading says nothing about the files.
    const disk = limitRows({ supabase: live(facts()) })[0];
    expect(heroWords({ top: disk, supabase: live(facts()), filesAsOf: YESTERDAY, say }).sub).toBe("Plenty of room. Take a full backup every quarter.");
  });

  it("no limit read: says so, never a stored total dressed as an answer", () => {
    expect(hero(off)).toEqual({ title: "Database capacity not read.", sub: "Supabase isn't connected in this copy of the app. The steps are under Connections." });
    expect(hero(failedSupabase(503))).toEqual({ title: "Database capacity not read.", sub: "Couldn't read Supabase just now. Connections below says why." });
    expect(hero(null).title).toBe("Database capacity not read.");
  });

  it("an old reading carries its day", () => {
    expect(hero(stale(facts({}, { at: YESTERDAY })))).toEqual({
      title: "Database 22% full on D(2026-12-14).",
      sub: "Today's read from Supabase failed, so this is the last good reading. Plenty of room. Take a full backup every quarter.",
    });
  });
});

describe("standStamp", () => {
  const stamp = (supabase: ProviderRead<SupabaseFacts> | null, b: BucketCount | null) => standStamp({ supabase, bucket: b, measuredAt: AT, say });
  it("says which of the two front numbers were read just now", () => {
    expect(stamp(live(facts()), bucket())).toBe("Read live at T(19:52)");
    expect(stamp(live(facts()), bucket({ live: false }))).toBe("Database read live at T(19:52)");
    expect(stamp(live(facts()), null)).toBe("Database read live at T(19:52)");
    expect(stamp(stale(facts()), bucket())).toBe("Files counted live at T(19:52)");
    expect(stamp(off, bucket())).toBe("Files counted live at T(19:52)");
    expect(stamp(off, null)).toBe("Nothing read live at T(19:52)");
    // Fetched just now, but Supabase measured it yesterday: not "live".
    expect(stamp(live(facts({}, { at: "2026-12-14T06:00:00Z" })), bucket())).toBe("Files counted live at T(19:52)");
    expect(stamp(live(facts({}, { at: "2026-12-15T17:52:00Z" })), bucket())).toBe("Read live at T(19:52)");
  });
});

describe("connectionsFold", () => {
  it("a calm day: closed, with what is live", () => {
    expect(connectionsFold(live(facts()), cfLive(6.4 * GiB))).toEqual({ tone: "none", word: "Both live", open: false });
    // Cloudflare's key is an extra: without it nothing reads as down.
    expect(connectionsFold(live(facts()), cfOff)).toEqual({ tone: "none", word: "Supabase live", open: false });
    expect(connectionsFold(null, null)).toEqual({ tone: "none", word: null, open: false });
  });

  it("a part not read is gray and stays closed", () => {
    expect(connectionsFold(noPlan(facts()), cfLive(6.4 * GiB))).toEqual({ tone: "none", word: "Plan not read", open: false });
    const size = { what: "size" as const, ...readFailure("Supabase", "the database's size", 403, "") };
    expect(connectionsFold({ ...live(facts({ plan: "free", dbBytes: null })), gap: size }, cfOff)).toEqual({ tone: "none", word: "Quota not read", open: false });
  });

  it("opens by itself only when a key needs someone", () => {
    expect(connectionsFold(off, cfOff)).toEqual({ tone: "warn", word: "Not connected", open: true });
    expect(connectionsFold(stale(facts()), cfLive(6.4 * GiB))).toEqual({ tone: "warn", word: "Needs a fix", open: true });
    expect(connectionsFold(live(facts()), failedCloudflare(403))).toEqual({ tone: "warn", word: "Needs a fix", open: true });
    // A failure that clears by itself is said, and nothing opens.
    expect(connectionsFold(stale(facts(), readFailure("Supabase", "the database disk", 503, "")), cfLive(6.4 * GiB))).toEqual({ tone: "warn", word: "Read failed", open: false });
    expect(connectionsFold(live(facts()), failedCloudflare(503))).toEqual({ tone: "warn", word: "Read failed", open: false });
    // A high disk is the gauge's news, not the fold's.
    expect(connectionsFold(live(facts({}, { sizeBytes: 8 * GiB, usedBytes: 7.7 * GiB })), cfLive(6.4 * GiB)).open).toBe(false);
  });

  it("keeps its word short enough for a 320 px phone", () => {
    const words = [connectionsFold(off, cfOff), connectionsFold(stale(facts()), cfOff), connectionsFold(noPlan(facts()), cfOff), connectionsFold(live(facts()), cfLive(1))].map((f) => f.word!);
    for (const w of words) expect(w.length).toBeLessThanOrEqual(14);
  });
});

describe("the fine print in the fold", () => {
  it("Supabase: the tables against the whole database, and where the rules come from", () => {
    const RULES = "The 95% stop and the 90% growth are Supabase's published rules, not read live (checked Dec 15, 2026).";
    // What more disk costs is on the gauge, so it isn't here a second time:
    // the fold only says the price is a published one too.
    expect(supabaseNotes({ supabase: live(facts({ dbBytes: 1500 * MiB })), tables, say })).toEqual([
      "Your tables: 1.4 GB in 148 tables, counted by the app. The whole database is 1.5 GB as Supabase reports it; the rest of the disk is Postgres's own logs and system files.",
      "The 95% stop, the 90% growth and the disk price are Supabase's published rules, not read live (checked Dec 15, 2026).",
    ]);
    // No price on the gauge (another disk type, or a plan that doesn't grow): none named here.
    expect(supabaseNotes({ supabase: live(facts({ diskType: "io2" })), tables, say }).at(-1)).toBe(RULES);
    expect(supabaseNotes({ supabase: live(facts({ plan: "enterprise" })), tables, say }).at(-1)).toBe(RULES);
    expect(supabaseNotes({ supabase: noPlan(facts({ dbBytes: null })), tables, say })).toEqual([
      "Your tables: 1.4 GB in 148 tables, counted by the app. The rest of the disk is Postgres's own logs and system files.",
      RULES,
    ]);
  });

  it("Supabase: with no reading the tables aren't repeated, and a failure says since when", () => {
    expect(supabaseNotes({ supabase: off, tables, say })).toEqual(["The 95% stop and the 90% growth are Supabase's published rules, not read live (checked Dec 15, 2026)."]);
    expect(supabaseNotes({ supabase: stale(facts()), tables, say })[0]).toBe("Failing since DT(2026-12-15T19:52).");
    // A saved database size is never set beside today's tables.
    expect(supabaseNotes({ supabase: stale(facts()), tables, say })[1]).toBe("Your tables: 1.4 GB in 148 tables, counted by the app. The rest of the disk is Postgres's own logs and system files.");
  });

  it("Cloudflare: no limit, the count, the whole price and what isn't read", () => {
    expect(cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(6.4 * GiB), say, now: NOW })).toEqual({
      lines: [
        "No size limit: Cloudflare doesn't cap R2 storage, so files never stop for space.",
        "This app's bucket was counted file by file. Newest file DT(2026-12-10T17:32). Cloudflare's own total for the account matches, read just now. It can lag a little.",
      ],
      // The whole price as short rows, not a paragraph.
      prices: [
        { label: "Free each month", value: "10 GB of storage" },
        { label: "Past that", value: "$0.015 per GB a month" },
        { label: "From Mar 15, 2027", value: "$0.0185 per GB a month" },
        { label: "Requests", value: "1 million writes and lists, and 10 million reads, free each month. Not read by this page." },
      ],
      fine: "Cloudflare's GB is about 7% smaller than this page's, so its free 10 GB shows here as 9.3 GB. It bills the month's average size, rounded up to a whole GB. These are its published prices, not read live (checked Dec 15, 2026).",
    });
  });

  it("Cloudflare: past the free storage, how the gauge's dollars were counted", () => {
    // The page's 12 GB is 13 as Cloudflare counts: said here, so the sum checks.
    const over = cloudflareNotes({ bucket: bucket({ bytes: 12 * GiB }), cloudflare: cfLive(12 * GiB), say, now: NOW });
    expect(over.lines[2]).toBe("The cost above: Cloudflare counts 13 GB, 3 past its free 10, at $0.015 each a month.");
    // The same size the gauge used: the account's total when it is above.
    const account = cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(12 * GiB, 5000), say, now: NOW });
    expect(account.lines[2]).toBe("The cost above: Cloudflare counts 13 GB, 3 past its free 10, at $0.015 each a month.");
    const big = cloudflareNotes({ bucket: bucket({ bytes: 1200 * GiB }), cloudflare: cfOff, say, now: NOW });
    expect(big.lines.at(-1)).toBe("The cost above: Cloudflare counts 1,289 GB, 1,279 past its free 10, at $0.015 each a month.");
    // Under it there is no cost to explain.
    expect(cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(6.4 * GiB), say, now: NOW }).lines.join(" ")).not.toContain("The cost above");
  });

  it("Cloudflare: a bigger account, an old total, a failure, and the price after the change", () => {
    // The gauge already gives the account's size: here only its count.
    const other = cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(8.5 * GiB, 5000), say, now: NOW }).lines;
    expect(other[1]).toBe("This app's bucket was counted file by file. Newest file DT(2026-12-10T17:32). Cloudflare's total for the account counts 5,000 files, read just now. It can lag a little.");
    // An account total under the app's count (it lags) isn't on the gauge.
    const behind = cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(5 * GiB, 3000), say, now: NOW }).lines;
    expect(behind[1]).toContain("Every bucket on the account: 5.0 GB in 3,000 files, read from Cloudflare just now. Its total can lag a little.");
    const saved: ProviderRead<CloudflareFacts> = { ...cfLive(6.4 * GiB), live: false, readAt: YESTERDAY, failure: { ...readFailure("Cloudflare", "the account total", 503, ""), since: AT } };
    const old = cloudflareNotes({ bucket: bucket({ live: false, readAt: YESTERDAY, newest: null }), cloudflare: saved, say, now: NOW }).lines;
    expect(old[0]).toBe("Failing since DT(2026-12-15T19:52).");
    expect(old[2]).toBe("This app's bucket was counted file by file on DT(2026-12-14T23:10). Every bucket on the account: 6.4 GB in 3,306 files, last read from Cloudflare DT(2026-12-14T23:10).");
    const off2 = cloudflareNotes({ bucket: null, cloudflare: cfOff, say, now: NOW });
    expect(off2.lines).toEqual(["No size limit: Cloudflare doesn't cap R2 storage, so files never stop for space."]);
    expect(off2.prices).toHaveLength(4);
    // After the change there is one price, and no "from" row.
    const later = cloudflareNotes({ bucket: bucket(), cloudflare: cfLive(6.4 * GiB), say, now: new Date("2027-06-01T00:00:00Z") });
    expect(later.prices.map((p) => p.label)).toEqual(["Free each month", "Past that", "Requests"]);
    expect(later.prices[1].value).toBe("$0.0185 per GB a month");
  });
});
