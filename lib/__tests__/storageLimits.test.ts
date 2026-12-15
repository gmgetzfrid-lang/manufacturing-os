// Storage limits come only from what Supabase reports (or the budget an
// admin set). No read, no limit: never a guessed plan. These pin that, and
// that a failed read says so instead of going quiet.

import { describe, it, expect } from "vitest";
import {
  limitRows, storageNotices, settledNoticeKinds, workspaceFileBytes, ago, readFailure, badToken, planName, notConnected as offWords, siteNote, siteNotes, NOTICE_KINDS,
  type ProviderRead, type SupabaseFacts,
} from "../storageLimits";
import type { SiteFacts } from "../siteFacts";

/** The fix as the page shows it, in one line: the lead-in, the steps, the line after them. */
const fixText = (s: { fix: string; steps?: string[]; after?: string }) =>
  [s.fix, ...(s.steps ?? []), ...(s.after ? [s.after] : [])].join(" ");

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const NOW = new Date("2026-12-04T12:00:00Z");

const facts = (over: Partial<SupabaseFacts> = {}, disk?: Partial<SupabaseFacts["disk"]>): SupabaseFacts => ({
  ref: "abcdefghijklmnopqrst", plan: "pro", diskType: "gp3", autoscaleMaxBytes: null, dbBytes: 1600 * MiB,
  ...over,
  disk: { sizeBytes: 8 * GiB, usedBytes: 2 * GiB, at: "2026-12-04T11:59:00Z", ...disk },
});
const live = (f: SupabaseFacts): ProviderRead<SupabaseFacts> =>
  ({ connected: true, facts: f, readAt: NOW.toISOString(), live: true, failure: null, gap: null });
const notConnected: ProviderRead<SupabaseFacts> = { connected: false, facts: null, readAt: null, live: false, failure: null, gap: null };
/** The disk was read; the plan wasn't. */
const noPlan = (f: SupabaseFacts): ProviderRead<SupabaseFacts> =>
  ({ ...live({ ...f, plan: null }), gap: { what: "plan", ...readFailure("Supabase", "the organization's plan", 403, "") } });

describe("limitRows", () => {
  it("has no limit at all when Supabase isn't read (no default plan)", () => {
    expect(limitRows({ supabase: notConnected })).toEqual([]);
    expect(limitRows({ supabase: { ...notConnected, connected: true, failure: { reason: "x", fix: "y", since: NOW.toISOString() } } })).toEqual([]);
  });

  it("on a paid plan, the limit is the disk Supabase reports, not 500 MB", () => {
    const [disk, ...rest] = limitRows({ supabase: live(facts()) });
    expect(rest).toHaveLength(0);
    expect(disk).toMatchObject({ key: "disk", limitBytes: 8 * GiB, usedBytes: 2 * GiB, pct: 25, band: "ok", from: "Supabase", stale: false });
    expect(disk.atLimit).toMatch(/Grows by half on its own at 90%/);
  });

  it("a disk that grew is read as the new limit", () => {
    const [disk] = limitRows({ supabase: live(facts({}, { sizeBytes: 12 * GiB, usedBytes: 9 * GiB })) });
    expect(disk.limitBytes).toBe(12 * GiB);
    expect(disk.pct).toBe(75);
  });

  it("adds the autoscale ceiling when Supabase reports one", () => {
    const rows = limitRows({ supabase: live(facts({ autoscaleMaxBytes: 10 * GiB }, { usedBytes: 7.5 * GiB })) });
    expect(rows.map((r) => r.key)).toEqual(["disk", "disk_max"]);
    expect(rows[1]).toMatchObject({ pct: 75, band: "warn" });
  });

  it("on the free plan, adds the 500 MB database quota", () => {
    const rows = limitRows({ supabase: live(facts({ plan: "free", dbBytes: 450 * MiB }, { sizeBytes: 2 * GiB, usedBytes: 1 * GiB })) });
    expect(rows.map((r) => r.key)).toEqual(["db_quota", "disk"]);
    expect(rows[0]).toMatchObject({ pct: 90, band: "crit", limitBytes: 500 * MiB });
  });

  it("adds the workspace budget and sorts tightest first", () => {
    const rows = limitRows({ supabase: live(facts()), workspace: { quotaBytes: 4 * GiB, usedBytes: 3 * GiB } });
    expect(rows.map((r) => [r.key, r.pct])).toEqual([["workspace", 75], ["disk", 25]]);
    expect(rows[0].from).toBe("an admin");
  });

  it("the one that needs someone leads, even when another is fuller", () => {
    // A disk at 78% is still calm (told at 80%); a budget at 72% is not (told at 70%).
    const f = facts({}, { usedBytes: 6.24 * GiB });
    const rows = limitRows({ supabase: live(f), workspace: { quotaBytes: 10 * GiB, usedBytes: 7.2 * GiB } });
    expect(rows.map((r) => [r.key, r.pct, r.band])).toEqual([["workspace", 72, "warn"], ["disk", 78, "ok"]]);
  });

  it("only Pro has a spend cap to name", () => {
    const disk = (plan: string) => limitRows({ supabase: live(facts({ plan })) })[0].atLimit;
    expect(disk("pro")).toBe("Grows by half on its own at 90%, unless the spend cap blocks it. At 95% the database stops taking changes.");
    expect(disk("team")).toBe("Grows by half on its own at 90%. At 95% the database stops taking changes.");
    const notice = (plan: string, used: number) => {
      const f = facts({ plan }, { usedBytes: used * GiB });
      return storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW })[0].body;
    };
    expect(notice("team", 6.8)).toContain("At 90% Supabase grows it by half on its own. Disk past 8 GB costs $0.125 per GB a month.");
    expect(notice("team", 7.36)).toContain("Supabase grows the disk at 90%: if it hasn't, raise the disk in Supabase, or free up space in Admin → Storage.");
    expect(notice("pro", 7.36)).toContain("Supabase grows the disk at 90% unless the spend cap blocks it: turn the cap off or raise the disk in Supabase, or free up space in Admin → Storage.");
    expect(notice("team", 6.8) + notice("team", 7.36)).not.toMatch(/spend cap/);
  });

  it("a notice never says a disk grows when its plan or its growth limit doesn't say so", () => {
    const body = (over: Parameters<typeof facts>[0], used: number) => {
      const f = facts(over, { usedBytes: used * GiB });
      return storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW })
        .find((n) => n.kind === "storage_platform_disk")!.body;
    };
    // Enterprise and Platform set their own terms: no "grows", no price.
    expect(body({ plan: "enterprise" }, 6.8)).toContain("At 95% the database stops taking changes unless the disk can grow. Check the disk in Supabase.");
    expect(body({ plan: "enterprise" }, 7.36)).toContain("unless the disk can grow. Check the disk in Supabase, or free up space in Admin → Storage.");
    expect(body({ plan: "enterprise" }, 6.8) + body({ plan: "enterprise" }, 7.36)).not.toMatch(/grows|\$|couldn't read the plan/);
    // The disk price holds for general purpose (gp3) disks only.
    expect(body({ plan: "pro", diskType: "io2" }, 6.8)).not.toMatch(/\$/);
    // Already as big as it may grow: the limit stops it, not the spend cap.
    const atMax = { plan: "pro", autoscaleMaxBytes: 8 * GiB };
    expect(body(atMax, 6.8)).toContain("The disk is at its growth limit, so it can't grow on its own. At 95% the database stops taking changes.");
    expect(body(atMax, 7.36)).toContain("The disk is at its growth limit, so it can't grow on its own: raise the limit in Supabase, or free up space in Admin → Storage.");
    expect(body(atMax, 6.8) + body(atMax, 7.36)).not.toMatch(/grows|spend cap/);
    // The size read runs a little under the disk's own (8 GB reads as
    // 7.8): the notice says the same as the page's gauge.
    const f = facts({ plan: "pro", autoscaleMaxBytes: 8 * GiB }, { sizeBytes: 7.8 * GiB, usedBytes: 6.7 * GiB });
    const near = storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW }).find((n) => n.kind === "storage_platform_disk")!.body;
    expect(near).toContain("The disk is at its growth limit");
    expect(near).not.toMatch(/grows|spend cap/);
    // Half of 8 GB doesn't fit under a 10 GB limit: "grows", not "by half".
    expect(body({ plan: "team", autoscaleMaxBytes: 10 * GiB }, 6.8)).toContain("At 90% Supabase grows it on its own.");
  });

  it("without the plan, the disk is still the limit, and nothing is assumed about the plan", () => {
    const rows = limitRows({ supabase: noPlan(facts({ dbBytes: 900 * MiB, autoscaleMaxBytes: 10 * GiB }, { usedBytes: 7.5 * GiB })) });
    // No free-plan quota row: a plan that wasn't read is not the free plan.
    expect(rows.map((r) => r.key)).toEqual(["disk", "disk_max"]);
    expect(rows[0]).toMatchObject({ pct: 94, band: "crit", limitBytes: 8 * GiB, stale: false });
    expect(rows[0].atLimit).toBe("At 95% the database stops taking changes unless the disk can grow.");
    expect(planName(null)).toBe("");
  });

  it("marks a saved reading as stale", () => {
    const [disk] = limitRows({ supabase: { ...live(facts()), live: false, failure: { reason: "r", fix: "f", since: NOW.toISOString() } } });
    expect(disk.stale).toBe(true);
  });
});

describe("storageNotices", () => {
  it("the old 290% case: a paid plan with a 1.4 GB database sends nothing", () => {
    const f = facts({ dbBytes: 1452 * MiB }, { usedBytes: 2.3 * GiB });
    expect(storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW })).toEqual([]);
  });

  it("disk at 85% on a paid plan: a heads-up that it grows at 90%", () => {
    const f = facts({}, { usedBytes: 6.8 * GiB });
    const [n, ...more] = storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW });
    expect(more).toHaveLength(0);
    expect(n.kind).toBe("storage_platform_disk");
    expect(n.title).toBe("Database disk 85% full");
    expect(n.body).toContain("Supabase reports 6.8 GB used of the 8.0 GB disk.");
    expect(n.body).toContain("At 90% Supabase grows it by half on its own, unless the spend cap blocks that.");
    expect(n.body).not.toMatch(/500 MB|free plan/);
  });

  it("disk at 92%: act now, and it says what to do", () => {
    const f = facts({}, { usedBytes: 7.36 * GiB });
    const [n] = storageNotices({ rows: limitRows({ supabase: live(f) }), supabase: live(f), now: NOW });
    expect(n.title).toBe("Database disk 92% full: act now");
    expect(n.body).toContain("At 95% the database stops taking changes.");
    expect(n.everyDays).toBe(1);
  });

  it("not connected: one notice that says how to connect, and no alarms", () => {
    const [n, ...more] = storageNotices({ rows: [], supabase: notConnected, now: NOW });
    expect(more).toHaveLength(0);
    expect(n.kind).toBe("storage_platform_read");
    expect(n.title).toBe("Storage limits aren't connected");
    // Short: the page numbers the steps, the notice says where they are.
    expect(n.body).toBe("Not connected to Supabase, so the app can't read your plan or how full the database disk is. The steps to connect it are in Admin → Storage, under Connections.");
    expect(n.everyDays).toBe(30);
  });

  it("a read failing for a night is quiet; for two nights it says so", () => {
    const failing = (hours: number): ProviderRead<SupabaseFacts> => ({
      connected: true, facts: facts(), readAt: new Date(NOW.getTime() - (hours + 24) * 3600e3).toISOString(), live: false, gap: null,
      failure: { reason: "Supabase turned down the access token (the project). It may have expired or been deleted.", fix: "Make a new token.", since: new Date(NOW.getTime() - hours * 3600e3).toISOString() },
    });
    expect(storageNotices({ rows: [], supabase: failing(20), now: NOW })).toEqual([]);
    const [n] = storageNotices({ rows: [], supabase: failing(40), now: NOW });
    expect(n.title).toBe("Can't read storage limits from Supabase");
    expect(n.body).toContain("Failing since 40 hours ago: Supabase turned down the access token");
    expect(n.body).toContain("the last good reading, from 2 days ago");
  });

  it("a notice about a failing read is short: it says where the steps are, and never says to wait", () => {
    const failingWith = (said: { reason: string; fix: string; steps?: string[] }): ProviderRead<SupabaseFacts> => ({
      connected: true, facts: null, readAt: null, live: false, gap: null,
      failure: { ...said, since: new Date(NOW.getTime() - 60 * 3600e3).toISOString() },
    });
    const [turnedDown] = storageNotices({ rows: [], supabase: failingWith(readFailure("Supabase", "the database disk", 401, "")), now: NOW });
    expect(turnedDown.body).toBe("Failing since 2 days ago: Supabase turned down the access token (the database disk). It may have expired or been deleted. The steps to fix it are in Admin → Storage, under Connections.");
    // Two nights of timeouts: waiting has not worked, so the notice doesn't say to wait.
    const [slow] = storageNotices({ rows: [], supabase: failingWith(readFailure("Supabase", "the database disk", null, "timeout")), now: NOW });
    expect(slow.body).toBe("Failing since 2 days ago: Supabase didn't answer in time (the database disk). It hasn't cleared by itself. Tell whoever maintains the app.");
    expect(slow.body).not.toContain("Nothing to do");
    // A fix with no steps is said as it is.
    const [shape] = storageNotices({ rows: [], supabase: failingWith(readFailure("Supabase", "the database disk", null, "shape")), now: NOW });
    expect(shape.body).toContain("Supabase's API may have changed. Tell whoever maintains the app.");
  });

  it("an alarm from a saved reading says it's the last good one", () => {
    const f = facts({}, { usedBytes: 6.8 * GiB });
    const read: ProviderRead<SupabaseFacts> = { connected: true, facts: f, readAt: "2026-12-02T12:00:00Z", live: false, gap: null, failure: { reason: "r", fix: "f", since: "2026-12-04T03:00:00Z" } };
    const [n] = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
    expect(n.body).toContain("This is the last good reading");
  });
});

describe("storageNotices without the plan", () => {
  it("a plan this token can never read raises one quiet notice a month, with the steps", () => {
    const read = noPlan(facts());
    const notices = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "storage_platform_gap", everyDays: 30, title: "Supabase plan isn't read" });
    expect(notices[0].body).toContain("The Supabase token isn't allowed to read the organization's plan.");
    expect(notices[0].body).toContain("The disk reading doesn't need it.");
    expect(notices[0].body).toContain("on the free plan its 500 MB database quota isn't checked");
    expect(notices[0].body.endsWith("The steps are in Admin → Storage, under Connections.")).toBe(true);
    expect(notices[0].body).not.toContain("Set Resource access");
    expect(notices[0].body.length).toBeLessThan(420);
  });

  it("a plan that only a busy night kept back says nothing in the bell", () => {
    const read = { ...noPlan(facts()), gap: { what: "plan" as const, ...readFailure("Supabase", "the organization's plan", 503, "") } };
    expect(read.gap.steps).toBeUndefined();
    expect(storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW })).toEqual([]);
  });

  it("a plan that waiting won't bring back is said too, even with no steps to give", () => {
    // Supabase answered, but named no plan; or refused in a way a new token doesn't fix.
    for (const [status, detail, ends] of [
      [null, "shape", "Supabase's API may have changed. Tell whoever maintains the app."],
      [422, "", "Waiting won't fix this. Tell whoever maintains the app."],
    ] as const) {
      const read = { ...noPlan(facts()), gap: { what: "plan" as const, ...readFailure("Supabase", "the organization's plan", status, detail) } };
      expect(read.gap.steps).toBeUndefined();
      const notices = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
      expect(notices).toHaveLength(1);
      expect(notices[0]).toMatchObject({ kind: "storage_platform_gap", everyDays: 30, title: "Supabase plan isn't read" });
      expect(notices[0].body.endsWith(ends)).toBe(true);
      expect(notices[0].body).not.toContain("The steps are in");
      expect(notices[0].body).not.toContain("Nothing to do");
    }
  });

  it("on the free plan, a database size the token can't read says the quota isn't checked", () => {
    const read = { ...live(facts({ plan: "free", dbBytes: null })), gap: { what: "size" as const, ...readFailure("Supabase", "the database's size", 403, "missing:database_read") } };
    const notices = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ kind: "storage_platform_gap", everyDays: 30, title: "Free plan's 500 MB quota isn't checked" });
    expect(notices[0].body).toContain("It is missing: Database.");
  });

  it("clears what a working read has made untrue: can't-read notices, and the gap notice once nothing is missing", () => {
    expect(settledNoticeKinds(live(facts()))).toEqual(["storage_platform_read", "storage_platform_gap"]);
    expect(settledNoticeKinds(noPlan(facts()))).toEqual(["storage_platform_read"]);
    expect(settledNoticeKinds(notConnected)).toEqual([]);
    expect(settledNoticeKinds({ ...live(facts()), live: false, failure: { reason: "r", fix: "f", since: NOW.toISOString() } })).toEqual([]);
    expect(settledNoticeKinds(null)).toEqual([]);
  });

  it("on the free plan a high disk says it won't grow, and what to do", () => {
    const at = (used: number) => {
      const read = live(facts({ plan: "free", dbBytes: 100 * MiB }, { usedBytes: used * GiB }));
      return storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW }).find((n) => n.title.includes("% full"))!;
    };
    expect(at(6.8).body).toContain("The free plan's disk doesn't grow. At 95% the database stops taking changes.");
    expect(at(7.36).body).toContain("At 95% the database stops taking changes. Upgrade the plan in Supabase or free up space in Admin → Storage.");
    for (const used of [6.8, 7.36]) expect(at(used).body).not.toMatch(/couldn't read the plan|grows it by half|spend cap/);
  });

  it("every kind of notice this check sends is on the list of kinds", () => {
    const kinds = new Set<string>();
    const add = (read: ProviderRead<SupabaseFacts>) => {
      for (const n of storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW })) kinds.add(n.kind);
    };
    add(live(facts({}, { usedBytes: 7.36 * GiB })));
    add(live(facts({ autoscaleMaxBytes: 10 * GiB }, { usedBytes: 7.9 * GiB })));
    add(live(facts({ plan: "free", dbBytes: 480 * MiB })));
    add(notConnected);
    add({ ...live(facts()), live: false, failure: { reason: "r", fix: "f", since: "2026-12-01T00:00:00Z" } });
    add(noPlan(facts()));
    expect([...kinds].sort()).toEqual([...NOTICE_KINDS].sort());
  });

  it("a high disk still warns, and doesn't call an unread plan free or paid", () => {
    for (const [used, title] of [[6.8, "Database disk 85% full"], [7.36, "Database disk 92% full: act now"]] as const) {
      const read = noPlan(facts({}, { usedBytes: used * GiB }));
      const [n, ...more] = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
      expect(more.map((x) => x.kind)).toEqual(["storage_platform_gap"]);
      expect(n.title).toBe(title);
      expect(n.body).toContain("At 95% the database stops taking changes unless the disk can grow.");
      expect(n.body).toContain("couldn't read the plan");
      expect(n.body).not.toMatch(/free plan|Upgrade the plan|grows it by half|spend cap/);
    }
  });
});

describe("what a failed read says", () => {
  it("a turned-down token says how to make one that lasts", () => {
    const s = readFailure("Supabase", "the project", 401, "Unauthorized");
    expect(s.steps).toContain("Set Expires in to Never. It starts at 7 days, and when a token runs out this page stops reading.");
    expect(s.steps?.at(-2)).toBe("In Vercel, open the project's Settings, then Environment Variables. Add SUPABASE_ACCESS_TOKEN with the token as its value. If it is already there, open the three dots to its right to edit it instead. Keep Production among its environments, and choose Save.");
    expect(s.steps?.at(-1)).toBe("Redeploy so the app picks it up: in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy, then Redeploy again in the window that opens. When it finishes, open the app at its usual address: a link to an older deployment keeps showing the old copy.");
    // The four rows sit in sections that start closed: each is named with its section.
    expect(fixText(s)).toContain("Project settings (in Project), Disk config (in Infrastructure and delivery), Organization settings (in Account and organization) and Database (in Database)");
    const c = readFailure("Cloudflare", "R2 totals", 401, "");
    expect(c.reason).toContain("or it is a token made for single buckets");
    expect(c.steps).toContain("Choose Start from scratch, then Start with an Account policy, and pick the account that holds your R2 buckets.");
    expect(fixText(c)).toContain("copy it from the first box, not the test command under it");
    // One line for a notice: the lead-in, then every step.
    expect(fixText(s).startsWith("Make a new token: Open supabase.com/dashboard/account/tokens")).toBe(true);
    // Cloudflare's other way in, and the way out, come after the steps.
    expect(c.after).toContain("make an Admin Read only token and save its Token value instead");
    expect(c.after).toContain("This read is optional");
    expect(s.after).toBeUndefined();
  });

  it("only what waiting can fix says there is nothing to do", () => {
    const nothing = (status: number | null, detail: string) => readFailure("Cloudflare", "R2 totals", status, detail).fix.startsWith("Nothing to do.");
    expect(nothing(429, "")).toBe(true);
    expect(nothing(503, "")).toBe(true);
    expect(nothing(null, "timeout")).toBe(true);
    expect(nothing(null, "ECONNRESET")).toBe(true);
    for (const status of [400, 401, 403, 404, 422]) expect(nothing(status, "")).toBe(false);
    expect(nothing(null, "shape")).toBe(false);
  });

  it("a saved value that isn't a token names the variable and the way out, for each kind of problem", () => {
    for (const provider of ["Supabase", "Cloudflare"] as const) {
      const v = provider === "Supabase" ? "SUPABASE_ACCESS_TOKEN" : "CLOUDFLARE_API_TOKEN";
      for (const problem of ["command", "short", "chars", "otherkey", "swapped"] as const) {
        const said = badToken(provider, problem);
        expect(said.reason).toContain(`The value saved in Vercel as ${v}`);
        expect(fixText(said)).toContain(v);
        expect(fixText(said)).toMatch(/[Rr]edeploy/);
        expect(fixText(said)).not.toContain("Nothing to do");
      }
    }
    // Each kind says its own thing.
    expect(badToken("Cloudflare", "short").reason).toBe("The value saved in Vercel as CLOUDFLARE_API_TOKEN is too short to be a token. Part of it may have been cut off.");
    expect(badToken("Cloudflare", "chars").reason).toBe("The value saved in Vercel as CLOUDFLARE_API_TOKEN has characters a token never has.");
    expect(badToken("Supabase", "command").reason).toBe("The value saved in Vercel as SUPABASE_ACCESS_TOKEN isn't a token. It looks like a whole command or a line of text was pasted there.");
  });

  it("a permission name the app doesn't know is left out, never looked up as something else", () => {
    expect(readFailure("Supabase", "the database disk", 403, "missing:constructor,__proto__,toString,nope_read").reason)
      .toBe("The Supabase token isn't allowed to read the database disk.");
    expect(readFailure("Supabase", "the database disk", 403, "missing:nope_read,database_read").reason)
      .toBe("The Supabase token isn't allowed to read the database disk. It is missing: Database.");
  });

  it("the steps a token is pasted by say what a token looks like", () => {
    for (const provider of ["Supabase", "Cloudflare"] as const) {
      const steps = badToken(provider, "command").steps ?? [];
      expect(steps[1]).toBe("Clear the value and paste only the token: one unbroken run with no spaces or quotes. It can have _ and - in it.");
      // The live site is the one to redeploy: the newest deployment is often a preview.
      expect(steps[0]).toBe(`In Vercel, open the project's Settings, then Environment Variables. Open the three dots to the right of ${provider === "Supabase" ? "SUPABASE_ACCESS_TOKEN" : "CLOUDFLARE_API_TOKEN"} to edit it.`);
      expect(steps[2]).toBe("Choose Save, then redeploy: in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy, then Redeploy again in the window that opens. When it finishes, open the app at its usual address: a link to an older deployment keeps showing the old copy.");
      // And if the token is gone, the line after says how to make one that works.
      expect(badToken(provider, "short").after).toContain(provider === "Supabase" ? "Resource access to Organization" : "Workers R2 Storage: Read");
    }
  });

  it("Cloudflare's refusal doesn't claim a permission Cloudflare never published", () => {
    const c = readFailure("Cloudflare", "R2 totals", 403, "Authentication error");
    expect(c.fix).toBe("Cloudflare doesn't say which permission this read needs. The closest is Workers R2 Storage: Read on an Account policy for this account. A token for single buckets doesn't work. Make a new one:");
    expect(c.after).toContain("Made it this way and still refused?");
    expect(c.after).toContain("remove CLOUDFLARE_API_TOKEN in Vercel and redeploy");
  });

  it("a refusal that waiting won't fix says so, and names the token only when the token is in doubt", () => {
    expect(readFailure("Cloudflare", "R2 totals", 400, "Invalid request headers").fix)
      .toBe("Waiting won't fix this. Check CLOUDFLARE_API_TOKEN in Vercel holds only the token. If it does, tell whoever maintains the app.");
    // The same token has just read the disk: it isn't the token.
    expect(readFailure("Supabase", "the database's size", 400, "").fix).toBe("Waiting won't fix this. Tell whoever maintains the app.");
    expect(readFailure("Supabase", "the organization's plan", 422, "").fix).toBe("Waiting won't fix this. Tell whoever maintains the app.");
  });

  it("the not-connected words tell the R2 keys and the API token apart, and say Cloudflare is optional up front", () => {
    expect(offWords("Cloudflare").reason.startsWith("Optional: ")).toBe(true);
    expect(offWords("Cloudflare").fix).toContain("not one of the R2 keys the app already has");
    // Cloudflare's own steps, never Supabase's.
    expect(offWords("Cloudflare").steps?.join(" ")).toContain("Give it Workers R2 Storage: Read.");
    expect(offWords("Cloudflare").steps?.join(" ")).not.toContain("SUPABASE_ACCESS_TOKEN");
    expect(offWords("Supabase").steps?.join(" ")).toContain("Set Resource access to Organization");
  });

  it("no line is too small a phrase to act on: nothing says 'read access' without saying where", () => {
    const all = [
      readFailure("Supabase", "the organization's plan", 403, ""),
      readFailure("Supabase", "the database disk", 403, "missing:infra_disk_config_read,database_read"),
    ];
    expect(all[0].fix).toContain("A token made for one project can't read the plan");
    // An Organization token that only lacks a row isn't told it was made for one project.
    const lacksRow = readFailure("Supabase", "the organization's plan", 403, "missing:organization_admin_read");
    expect(lacksRow.reason).toBe("The Supabase token isn't allowed to read the organization's plan. It is missing: Organization settings.");
    expect(lacksRow.fix).toBe("A token's access can't be changed. To show the plan, make a new one with that row set:");
    // It named a permission the app doesn't know: it still reached the organization, so it isn't a one-project token.
    expect(readFailure("Supabase", "the organization's plan", 403, "missing:some_new_read").fix).toBe("A token's access can't be changed. To show the plan, make a new one:");
    expect(all[1].reason).toBe("The Supabase token isn't allowed to read the database disk. It is missing: Disk config, Database.");
    for (const a of all) expect(fixText(a)).toContain("supabase.com/dashboard/account/tokens");
    // And the bare phrase is nowhere in what the page can say.
    const everything = [
      ...all, lacksRow, offWords("Supabase"), offWords("Cloudflare"),
      ...[401, 403, 404, 429, 503, 400].flatMap((st) => [readFailure("Supabase", "the database disk", st, ""), readFailure("Cloudflare", "R2 totals", st, "")]),
      ...(["command", "short", "chars", "otherkey", "swapped"] as const).flatMap((p) => [badToken("Supabase", p), badToken("Cloudflare", p)]),
    ];
    for (const s of everything) expect(`${s.reason} ${fixText(s)}`).not.toMatch(/read access/i);
  });
});

describe("which copy of the app the words are for", () => {
  const VARS = ["SUPABASE_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN"];
  const site = (over: Partial<SiteFacts> = {}): SiteFacts => ({ kind: "production", branch: null, builtAt: "2026-12-15T13:29:24.000Z", liveHost: "app.example.com", near: {}, ...over });
  const said = (n: ReturnType<typeof siteNote>) => (n ? `${n.lead} ${n.lines.join(" ")}` : "");
  const text = (n: ReturnType<typeof siteNote>) => n?.lines.join(" ") ?? "";

  // Vercel's own words for each control (read Dec 15, 2026), spelled out once.
  const LIVE = "in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy, then Redeploy again in the window that opens. When it finishes, open the app at its usual address: a link to an older deployment keeps showing the old copy.";
  const OPEN_NEW = "When it finishes, open the new deployment (it is now the top one): a link to an older one keeps showing the old copy.";
  const PREVIEW = `in Deployments, set the All Environments filter to Preview, find the top one for this preview's branch, open its three dots and choose Redeploy, then Redeploy again in the window that opens. ${OPEN_NEW}`;
  const BRANCH = `in Deployments, set the Branch filter to feature/new-thing, open the three dots on the top one and choose Redeploy, then Redeploy again in the window that opens. ${OPEN_NEW}`;
  const onBranch = { kind: "preview", branch: "feature/new-thing" } as const;

  it("the steps save the token for the copy that reads it: Production, or Preview on a preview", () => {
    for (const s of [offWords("Supabase"), offWords("Supabase", "production"), offWords("Supabase", null), offWords("Supabase", { kind: null }), badToken("Supabase", "swapped"), readFailure("Supabase", "the database disk", 401, "", site())]) {
      expect(s.steps?.at(-2)).toContain("Keep Production among its environments, and choose Save.");
      expect(s.steps?.at(-1)).toBe(`Redeploy so the app picks it up: ${LIVE}`);
    }
    for (const s of [offWords("Supabase", "preview"), offWords("Cloudflare", "preview"), badToken("Cloudflare", "otherkey", "preview"), badToken("Supabase", "swapped", "preview"), readFailure("Supabase", "the database disk", 403, "", "preview")]) {
      expect(s.steps?.at(-2)).toContain("Make sure Preview is among its environments (this is the preview site), and Production for the live site, and choose Save.");
      expect(s.steps?.at(-1)).toBe(`Redeploy so this preview picks it up: ${PREVIEW}`);
      expect(s.steps?.join(" ")).not.toContain("Keep Production among");
    }
    // The three steps for a value pasted wrong end the same way.
    expect(badToken("Supabase", "command", "preview").steps?.at(-1)).toBe(`Choose Save, then redeploy: ${PREVIEW}`);
    expect(badToken("Supabase", "command").steps?.at(-1)).toContain("filter to Production");
    // The two tokens in each other's place, on a preview: still the preview's steps.
    expect(badToken("Supabase", "swapped", "preview").fix).toBe("Put the Supabase token in SUPABASE_ACCESS_TOKEN, then redeploy. If you don't have it any more, make a new one:");
  });

  it("a preview that knows its branch names it: Preview holds every branch's deployments", () => {
    for (const s of [offWords("Supabase", onBranch), offWords("Cloudflare", onBranch), badToken("Cloudflare", "swapped", onBranch), readFailure("Cloudflare", "R2 totals", 403, "", onBranch)]) {
      expect(s.steps?.at(-1)).toBe(`Redeploy so this preview picks it up: ${BRANCH}`);
    }
    expect(badToken("Cloudflare", "short", onBranch).steps?.at(-1)).toBe(`Choose Save, then redeploy: ${BRANCH}`);
    // The live site's step never names a branch, whatever it was built from.
    expect(offWords("Supabase", { kind: "production", branch: "master" }).steps?.at(-1)).toBe(`Redeploy so the app picks it up: ${LIVE}`);
  });

  it("a local copy's steps are a file and a restart, never Vercel or a redeploy", () => {
    const local = [
      offWords("Supabase", "development"), offWords("Cloudflare", "development"),
      ...[401, 403, 404, 400].flatMap((st) => [readFailure("Supabase", "the database disk", st, "", "development"), readFailure("Cloudflare", "R2 totals", st, "", "development")]),
      ...(["command", "short", "chars", "otherkey", "swapped"] as const).flatMap((pr) => [badToken("Supabase", pr, "development"), badToken("Cloudflare", pr, "development")]),
    ];
    for (const s of local) expect(`${s.reason} ${fixText(s)}`).not.toMatch(/Vercel|redeploy/i);
    expect(offWords("Supabase", "development").fix).toBe("Make an access token and save it in .env.local:");
    expect(offWords("Supabase", "development").steps?.at(-1))
      .toBe("Open .env.local in the app's folder and add a line that starts SUPABASE_ACCESS_TOKEN= with the token after it (change the line if it is there). Save the file, then stop the app and start it again.");
    expect(badToken("Cloudflare", "command", "development")).toMatchObject({
      reason: "The value saved in .env.local as CLOUDFLARE_API_TOKEN isn't a token. It looks like a whole command or a line of text was pasted there.",
      steps: [
        "Open .env.local in the app's folder and find the line that starts CLOUDFLARE_API_TOKEN=.",
        "Clear what comes after the = sign and paste only the token: one unbroken run with no spaces or quotes. It can have _ and - in it.",
        "Save the file, then stop the app and start it again.",
      ],
    });
    expect(badToken("Supabase", "swapped", "development").fix).toContain("then restart the app.");
    expect(readFailure("Cloudflare", "R2 totals", 401, "", "development").after).toContain("remove CLOUDFLARE_API_TOKEN from .env.local and restart the app.");
    expect(readFailure("Cloudflare", "R2 totals", 404, "", "development").fix).toBe("Check R2_ACCOUNT_ID in .env.local.");
    // Everywhere else the same lines say Vercel.
    expect(readFailure("Cloudflare", "R2 totals", 401, "").after).toContain("remove CLOUDFLARE_API_TOKEN in Vercel and redeploy.");
    expect(readFailure("Cloudflare", "R2 totals", 404, "", "preview").fix).toBe("Check R2_ACCOUNT_ID in Vercel.");
  });

  it("says nothing when every key is seen and none was turned down, or when the copy isn't known", () => {
    expect(siteNote(site(), { missing: [], turnedDown: false, built: "today at 5:29 AM" })).toBeNull();
    expect(siteNote(null, { missing: VARS, turnedDown: true, built: "" })).toBeNull();
    expect(siteNote(undefined, { missing: VARS, turnedDown: false, built: "" })).toBeNull();
  });

  it("a preview without the keys says it is the preview, why a Production key isn't in it, and links the live site", () => {
    const n = siteNote(site({ kind: "preview" }), { missing: VARS, turnedDown: false, built: "today at 8:38 AM" });
    expect(n?.lead).toBe("This is the preview site, not the live one.");
    expect(n?.lines).toEqual([
      "It was built today at 8:38 AM without SUPABASE_ACCESS_TOKEN and CLOUDFLARE_API_TOKEN.",
      "Vercel gives a variable only to the environments chosen on it, so one saved for Production alone never reaches a preview. It reaches the live site from the first deploy after it was saved.",
      "To connect this preview too, add Preview to each variable's environments and redeploy the preview (the last two steps below).",
    ]);
    expect(n?.liveUrl).toBe("https://app.example.com/admin/storage");
    // One key: said for one.
    const one = siteNote(site({ kind: "preview", liveHost: null }), { missing: ["CLOUDFLARE_API_TOKEN"], turnedDown: false, built: "" });
    expect(one?.lines[0]).toBe("It was built without CLOUDFLARE_API_TOKEN.");
    expect(text(one)).toContain("add Preview to the variable's environments");
    expect(one?.liveUrl).toBeNull();
    // A preview can't see the live site: it never says the key is read there.
    for (const note of [n, one]) expect(said(note)).not.toMatch(/(is|are) read on the live site|the live site has/i);
  });

  it("the live site without a key says when it was built and that a later save needs a redeploy", () => {
    const n = siteNote(site(), { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "today at 5:29 AM" });
    expect(n?.lead).toBe("This is the live site.");
    expect(text(n)).toBe(
      "It was built today at 5:29 AM without SUPABASE_ACCESS_TOKEN. "
      + "A variable saved in Vercel after that isn't in it until you redeploy (the last step below). "
      + "If you redeployed after saving, check the variable has Production among its environments and its name is spelled exactly as here.");
    // The live site never links to itself.
    expect(n?.liveUrl).toBeNull();
    const noTime = said(siteNote(site(), { missing: VARS, turnedDown: false, built: "" }));
    expect(noTime).toContain("check each variable has Production");
    // With no build time to point back at, it says "after it was built".
    expect(noTime).toContain("It was built without SUPABASE_ACCESS_TOKEN and CLOUDFLARE_API_TOKEN. A variable saved in Vercel after it was built isn't in it until you redeploy");
    expect(noTime).not.toContain("after that");
  });

  it("a value that was turned down: the copy may still hold the old one", () => {
    expect(said(siteNote(site(), { missing: [], turnedDown: true, built: "Dec 14 at 3:10 PM" })))
      .toBe("This is the live site. It was built Dec 14 at 3:10 PM. A value changed in Vercel after that isn't in it until you redeploy.");
    expect(said(siteNote(site({ kind: "preview" }), { missing: [], turnedDown: true, built: "today at 8:38 AM" })))
      .toBe("This is the preview site, not the live one. It was built today at 8:38 AM and uses the value saved for Preview, which can differ from the live site's. A value changed in Vercel isn't in it until the preview is redeployed.");
    // Both at once: one key missing, the other refused.
    const both = said(siteNote(site(), { missing: ["CLOUDFLARE_API_TOKEN"], turnedDown: true, built: "today at 5:29 AM" }));
    expect(both).toContain("without CLOUDFLARE_API_TOKEN.");
    expect(both.endsWith("A value changed in Vercel isn't in it until you redeploy either.")).toBe(true);
    const prev = said(siteNote(site({ kind: "preview" }), { missing: ["CLOUDFLARE_API_TOKEN"], turnedDown: true, built: "" }));
    expect(prev).toContain("This preview uses the value saved for Preview");
  });

  it("one key missing and the other refused: the note says which one was refused", () => {
    const o = { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: true, refused: ["CLOUDFLARE_API_TOKEN"], built: "today at 8:38 AM" };
    expect(siteNote(site({ kind: "preview" }), o)?.lines.at(-1))
      .toBe("CLOUDFLARE_API_TOKEN is in it but was turned down: this preview uses the value saved for Preview, which can differ from the live site's. A value changed in Vercel isn't in it until the preview is redeployed.");
    expect(siteNote(site(), o)?.lines.at(-1))
      .toBe("CLOUDFLARE_API_TOKEN is in it but was turned down. A value changed in Vercel isn't in it until you redeploy either.");
    // Nothing missing: only one thing is being talked about, so no name is needed.
    expect(said(siteNote(site(), { missing: [], turnedDown: true, refused: ["SUPABASE_ACCESS_TOKEN"], built: "" })))
      .toBe("This is the live site. A value changed in Vercel isn't in it until you redeploy.");
    expect(said(siteNote(site({ kind: "preview" }), { missing: [], turnedDown: true, refused: ["SUPABASE_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN"], built: "" })))
      .not.toContain("in it but");
  });

  it("a copy built for Production is only called the live site at the live site's own address", () => {
    const o = { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "Dec 10 at 3:10 PM" };
    // At the live address, with no address known, or with no live address to compare: as before.
    for (const host of ["app.example.com", "APP.example.com ", undefined, null, ""]) {
      const n = siteNote(site(), { ...o, host });
      expect(n?.lead, String(host)).toBe("This is the live site.");
      expect(n?.liveUrl, String(host)).toBeNull();
    }
    expect(siteNote(site({ liveHost: null }), { ...o, host: "old-build-abc123.vercel.app" })?.lead).toBe("This is the live site.");
    // Open somewhere else (every deployment keeps a link of its own): it can't know it is the live one.
    const old = siteNote(site(), { ...o, host: "old-build-abc123.vercel.app" });
    expect(old?.lead).toBe("This copy was built for the live site.");
    expect(old?.lines[0]).toBe("You don't have it open at the live site's own address (app.example.com), so it may be an older copy: a link to one deployment keeps showing that copy.");
    expect(old?.lines[1]).toBe("It was built Dec 10 at 3:10 PM without SUPABASE_ACCESS_TOKEN.");
    expect(old?.liveUrl).toBe("https://app.example.com/admin/storage");
    // The address the reader has open is compared, never printed.
    expect(said(old)).not.toContain("old-build");
    // A preview and a local copy are named by what they are, whatever address they are open at.
    expect(siteNote(site({ kind: "preview" }), { ...o, host: "old-build-abc123.vercel.app" })?.lead).toBe("This is the preview site, not the live one.");
    expect(siteNote(site({ kind: "development" }), { ...o, host: "localhost:3000" })?.lead).toBe("This is a local copy of the app.");
  });

  it("with no build time to give, a turned-down value is still said in whole sentences", () => {
    expect(said(siteNote(site(), { missing: [], turnedDown: true, built: "" })))
      .toBe("This is the live site. A value changed in Vercel isn't in it until you redeploy.");
    expect(said(siteNote(site({ kind: "preview" }), { missing: [], turnedDown: true, built: "" })))
      .toBe("This is the preview site, not the live one. This preview uses the value saved for Preview, which can differ from the live site's. A value changed in Vercel isn't in it until the preview is redeployed.");
    expect(said(siteNote(site({ kind: null }), { missing: [], turnedDown: true, built: "" })))
      .toBe("About this copy of the app. A value changed in Vercel isn't in it until you redeploy.");
    for (const kind of ["production", "preview", null] as const) {
      expect(said(siteNote(site({ kind }), { missing: [], turnedDown: true, built: "" }))).not.toMatch(/It was built\.|It was built and|after that/);
    }
  });

  it("a variable saved under another name is pointed at by name, before any general advice", () => {
    const near = { SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"], CLOUDFLARE_API_TOKEN: ["CF_API_TOKEN", "CLOUDFLARE_TOKEN"] };
    const n = siteNote(site({ near }), { missing: VARS, turnedDown: false, built: "" });
    // Each key was found under another name: that is the lead, and the general advice steps back.
    expect(n?.lines).toEqual([
      "It was built without SUPABASE_ACCESS_TOKEN and CLOUDFLARE_API_TOKEN.",
      "It has a variable named SUPABASE_TOKEN, and the app only reads SUPABASE_ACCESS_TOKEN. If that one holds the token, rename it (the three dots to its right) and redeploy.",
      "It has variables named CF_API_TOKEN and CLOUDFLARE_TOKEN, and the app only reads CLOUDFLARE_API_TOKEN. If one of those holds the token, rename it (the three dots to its right) and redeploy.",
    ]);
    // Three names are listed with a comma.
    const three = siteNote(site({ near: { CLOUDFLARE_API_TOKEN: ["CF_API_TOKEN", "CLOUDFLARE_API_KEY", "CLOUDFLARE_TOKEN"] } }), { missing: ["CLOUDFLARE_API_TOKEN"], turnedDown: false, built: "" });
    expect(three?.lines[1]).toContain("It has variables named CF_API_TOKEN, CLOUDFLARE_API_KEY and CLOUDFLARE_TOKEN, and the app only reads");
    // One key found under another name, the other not found at all: the general advice still shows.
    const half = siteNote(site({ near: { SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"] } }), { missing: VARS, turnedDown: false, built: "" });
    expect(half?.lines).toHaveLength(3);
    expect(half?.lines[1]).toContain("variable named SUPABASE_TOKEN");
    expect(half?.lines[2]).toContain("A variable saved in Vercel after it was built isn't in it until you redeploy (the last step below).");
    // Only for a key that is missing: a near name beside the right one is nobody's problem.
    expect(said(siteNote(site({ near: { CLOUDFLARE_API_TOKEN: ["CF_API_TOKEN"] } }), { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "" }))).not.toContain("CF_API_TOKEN");
  });

  it("on a preview a near name leads too: the Production reason comes second, and nothing sends the reader to the live site", () => {
    const near = { SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"], CLOUDFLARE_API_TOKEN: ["CF_API_TOKEN", "CLOUDFLARE_TOKEN"] };
    const prev = siteNote(site({ kind: "preview", near }), { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "" });
    expect(prev?.lines).toEqual([
      "It was built without SUPABASE_ACCESS_TOKEN.",
      "It has a variable named SUPABASE_TOKEN, and the app only reads SUPABASE_ACCESS_TOKEN. If that one holds the token, rename it (the three dots to its right) and redeploy.",
      "If not, SUPABASE_ACCESS_TOKEN may be saved for Production alone, which never reaches a preview: add Preview to its environments and redeploy the preview (the last two steps below).",
    ]);
    expect(prev?.liveUrl).toBeNull();
    const two = siteNote(site({ kind: "preview", near }), { missing: VARS, turnedDown: false, built: "" });
    expect(two?.lines.at(-1)).toBe("If not, SUPABASE_ACCESS_TOKEN and CLOUDFLARE_API_TOKEN may be saved for Production alone, which never reaches a preview: add Preview to each variable's environments and redeploy the preview (the last two steps below).");
    expect(two?.liveUrl).toBeNull();
    // One of two found under another name: the general advice and the live link stay.
    const half = siteNote(site({ kind: "preview", near: { SUPABASE_ACCESS_TOKEN: ["SUPABASE_TOKEN"] } }), { missing: VARS, turnedDown: false, built: "" });
    expect(half?.lines).toHaveLength(4);
    expect(half?.liveUrl).toBe("https://app.example.com/admin/storage");
  });

  it("links the live site only from a preview that lacks a key", () => {
    const off = { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "" };
    expect(siteNote(site({ kind: "preview" }), off)?.liveUrl).toBe("https://app.example.com/admin/storage");
    expect(siteNote(site({ kind: "preview" }), { missing: [], turnedDown: true, built: "" })?.liveUrl).toBeNull();
    expect(siteNote(site({ kind: "preview", liveHost: null }), off)?.liveUrl).toBeNull();
    for (const kind of ["production", "development", null] as const) expect(siteNote(site({ kind }), off)?.liveUrl).toBeNull();
  });

  it("a local copy points at .env.local, and a copy off Vercel still says when it was built", () => {
    expect(said(siteNote(site({ kind: "development" }), { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "today at 9:00 AM" })))
      .toBe("This is a local copy of the app. It reads .env.local, not Vercel. Add SUPABASE_ACCESS_TOKEN there and restart it.");
    expect(said(siteNote(site({ kind: "development" }), { missing: [], turnedDown: true, built: "" }))).toContain("Change the value there and restart it.");
    expect(said(siteNote(site({ kind: null }), { missing: ["SUPABASE_ACCESS_TOKEN"], turnedDown: false, built: "today at 9:00 AM" })))
      .toContain("About this copy of the app. It was built today at 9:00 AM without SUPABASE_ACCESS_TOKEN.");
  });

  it("the words carry no dash and no clock time of the server's", () => {
    // The copy knows its own build time (an ISO stamp); only the reader's page turns it into a time of day.
    for (const kind of ["production", "preview", "development", null] as const) {
      for (const o of [{ missing: VARS, turnedDown: false, built: "" }, { missing: [], turnedDown: true, built: "" }, { missing: ["CLOUDFLARE_API_TOKEN"], turnedDown: true, built: "" }]) {
        const t = said(siteNote(site({ kind }), o));
        expect(t).not.toMatch(/[–—]|\d{1,2}:\d{2}|2026|undefined|null/);
        expect(t.length).toBeGreaterThan(20);
      }
    }
  });
});

describe("where the page says which copy it is", () => {
  const preview: SiteFacts = { kind: "preview", branch: "feature/new-thing", builtAt: "2026-12-15T16:38:36.000Z", liveHost: "app.example.com", near: {} };
  const on = { connected: true, failure: null, gap: null };
  const off = { connected: false, failure: null, gap: null };
  const refused = { connected: true, failure: { steps: ["Make a new token."] }, gap: null };
  const BUILT = "today at 8:38 AM";

  it("neither key: one note at the top that names both, and none beside Cloudflare's steps", () => {
    const n = siteNotes(preview, off, off, BUILT);
    expect(n.top?.lines[0]).toBe("It was built today at 8:38 AM without SUPABASE_ACCESS_TOKEN and CLOUDFLARE_API_TOKEN.");
    expect(n.cloudflare).toBeNull();
    expect(n.gap).toBeNull();
  });

  it("only Supabase's key missing: the top note names it alone", () => {
    const n = siteNotes(preview, off, on, BUILT);
    expect(n.top?.lines[0]).toBe("It was built today at 8:38 AM without SUPABASE_ACCESS_TOKEN.");
    expect(n.cloudflare).toBeNull();
  });

  it("only the optional Cloudflare key missing: said beside its own steps, never at the top", () => {
    const n = siteNotes(preview, on, off, BUILT);
    expect(n.top).toBeNull();
    expect(n.cloudflare?.lines[0]).toBe("It was built today at 8:38 AM without CLOUDFLARE_API_TOKEN.");
    // Nothing was turned down, so nothing about a saved value is said.
    expect(n.cloudflare?.lines.join(" ")).not.toContain("uses the value saved for Preview");
    expect(n.gap).toBeNull();
  });

  it("Supabase's value refused and Cloudflare not set: the top is about the refusal, Cloudflare keeps its own note", () => {
    const n = siteNotes(preview, refused, off, BUILT);
    expect(n.top?.lines.join(" ")).toContain("uses the value saved for Preview");
    expect(n.top?.lines.join(" ")).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(n.top?.liveUrl).toBeNull();
    expect(n.cloudflare?.lines[0]).toBe("It was built today at 8:38 AM without CLOUDFLARE_API_TOKEN.");
  });

  it("Supabase's key missing and Cloudflare's value refused: one top note that tells the two apart", () => {
    const n = siteNotes(preview, off, refused, BUILT);
    expect(n.top?.lines[0]).toBe("It was built today at 8:38 AM without SUPABASE_ACCESS_TOKEN.");
    expect(n.top?.lines.at(-1)).toContain("CLOUDFLARE_API_TOKEN is in it but was turned down: this preview uses the value saved for Preview");
    expect(n.cloudflare).toBeNull();
  });

  it("passes on the address the reader has open", () => {
    const live: SiteFacts = { ...preview, kind: "production", branch: "master" };
    expect(siteNotes(live, off, on, BUILT, "app.example.com").top?.lead).toBe("This is the live site.");
    expect(siteNotes(live, off, on, BUILT, "old-build-abc123.vercel.app").top?.lead).toBe("This copy was built for the live site.");
    expect(siteNotes(live, on, off, BUILT, "old-build-abc123.vercel.app").cloudflare?.lead).toBe("This copy was built for the live site.");
    expect(siteNotes(live, { connected: true, failure: null, gap: { steps: ["Make a new token."] } }, on, BUILT, "old-build-abc123.vercel.app").gap?.lead).toBe("This copy was built for the live site.");
  });

  it("Cloudflare's value refused: said at the top, once", () => {
    const n = siteNotes(preview, on, refused, BUILT);
    expect(n.top?.lines.join(" ")).toContain("uses the value saved for Preview");
    expect(n.cloudflare).toBeNull();
    expect(n.gap).toBeNull();
  });

  it("a plan that wasn't read: the note sits beside the steps for that", () => {
    const n = siteNotes(preview, { connected: true, failure: null, gap: { steps: ["Make a new token."] } }, on, BUILT);
    expect(n.top).toBeNull();
    expect(n.cloudflare).toBeNull();
    expect(n.gap?.lines).toEqual(["It was built today at 8:38 AM and uses the value saved for Preview, which can differ from the live site's. A value changed in Vercel isn't in it until the preview is redeployed."]);
  });

  it("nothing wrong, a failure that fixes itself, or a read still loading: no note", () => {
    const none = { top: null, cloudflare: null, gap: null };
    expect(siteNotes(preview, on, on, BUILT)).toEqual(none);
    // Too many requests, a timeout: no steps, nothing for the reader to do.
    expect(siteNotes(preview, { connected: true, failure: {}, gap: null }, on, BUILT)).toEqual(none);
    expect(siteNotes(preview, null, null, BUILT)).toEqual(none);
    expect(siteNotes(preview, undefined, undefined, BUILT)).toEqual(none);
    expect(siteNotes(null, off, off, BUILT)).toEqual(none);
  });
});

describe("workspaceFileBytes", () => {
  it("one workspace: every file in the bucket; several: its own folder", () => {
    const bucket = { bytes: 1000, byOrg: { a: 600, b: 300 } };
    expect(workspaceFileBytes(bucket, "a", 1)).toBe(1000);
    expect(workspaceFileBytes(bucket, "a", 2)).toBe(600);
    expect(workspaceFileBytes(bucket, "c", 2)).toBe(0);
  });
});

describe("ago", () => {
  it("says how long ago without a clock time", () => {
    expect(ago("2026-12-04T11:30:00Z", NOW)).toBe("less than an hour ago");
    expect(ago("2026-12-04T09:00:00Z", NOW)).toBe("3 hours ago");
    expect(ago("2026-12-01T12:00:00Z", NOW)).toBe("3 days ago");
    expect(ago(null, NOW)).toBe("an unknown time ago");
  });
});
