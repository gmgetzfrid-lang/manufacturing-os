// Storage limits come only from what Supabase reports (or the budget an
// admin set). No read, no limit: never a guessed plan. These pin that, and
// that a failed read says so instead of going quiet.

import { describe, it, expect } from "vitest";
import {
  limitRows, storageNotices, settledNoticeKinds, workspaceFileBytes, ago, readFailure, badToken, planName, NOT_CONNECTED, NOTICE_KINDS,
  type ProviderRead, type SupabaseFacts,
} from "../storageLimits";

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
    expect(n.body).toBe("Not connected to Supabase, so the app can't read your plan or how full the database disk is. The steps to connect it are in Admin → Storage, under Hosting limits.");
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
    expect(turnedDown.body).toBe("Failing since 2 days ago: Supabase turned down the access token (the database disk). It may have expired or been deleted. The steps to fix it are in Admin → Storage, under Hosting limits.");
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
    expect(notices[0].body.endsWith("The steps are in Admin → Storage, under Hosting limits.")).toBe(true);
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
    expect(s.steps?.at(-2)).toBe("In Vercel, open the project's Settings, then Environment Variables. Add SUPABASE_ACCESS_TOKEN (or edit it if it is there) with the token as its value. Keep Production among its environments, and choose Save.");
    expect(s.steps?.at(-1)).toBe("Redeploy so the app picks it up: in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy.");
    expect(fixText(s)).toContain("Project settings, Disk config, Organization settings");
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
      expect(steps[2]).toBe("Choose Save, then redeploy: in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy.");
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
    expect(NOT_CONNECTED.Cloudflare.reason.startsWith("Optional: ")).toBe(true);
    expect(NOT_CONNECTED.Cloudflare.fix).toContain("not one of the R2 keys the app already has");
    expect(NOT_CONNECTED.Supabase.steps?.join(" ")).toContain("Set Resource access to Organization");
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
      ...all, lacksRow, NOT_CONNECTED.Supabase, NOT_CONNECTED.Cloudflare,
      ...[401, 403, 404, 429, 503, 400].flatMap((st) => [readFailure("Supabase", "the database disk", st, ""), readFailure("Cloudflare", "R2 totals", st, "")]),
      ...(["command", "short", "chars", "otherkey", "swapped"] as const).flatMap((p) => [badToken("Supabase", p), badToken("Cloudflare", p)]),
    ];
    for (const s of everything) expect(`${s.reason} ${fixText(s)}`).not.toMatch(/read access/i);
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
