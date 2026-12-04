// Storage limits come only from what Supabase reports (or the budget an
// admin set). No read, no limit: never a guessed plan. These pin that, and
// that a failed read says so instead of going quiet.

import { describe, it, expect } from "vitest";
import {
  limitRows, storageNotices, workspaceFileBytes, ago,
  type ProviderRead, type SupabaseFacts,
} from "../storageLimits";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
const NOW = new Date("2026-12-04T12:00:00Z");

const facts = (over: Partial<SupabaseFacts> = {}, disk?: Partial<SupabaseFacts["disk"]>): SupabaseFacts => ({
  ref: "cmntbaftnnhrqzzicpiu", plan: "pro", diskType: "gp3", autoscaleMaxBytes: null, dbBytes: 1600 * MiB,
  ...over,
  disk: { sizeBytes: 8 * GiB, usedBytes: 2 * GiB, at: "2026-12-04T11:59:00Z", ...disk },
});
const live = (f: SupabaseFacts): ProviderRead<SupabaseFacts> =>
  ({ connected: true, facts: f, readAt: NOW.toISOString(), live: true, failure: null });
const notConnected: ProviderRead<SupabaseFacts> = { connected: false, facts: null, readAt: null, live: false, failure: null };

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
    expect(n.body).toContain("SUPABASE_ACCESS_TOKEN");
    expect(n.everyDays).toBe(30);
  });

  it("a read failing for a night is quiet; for two nights it says so", () => {
    const failing = (hours: number): ProviderRead<SupabaseFacts> => ({
      connected: true, facts: facts(), readAt: new Date(NOW.getTime() - (hours + 24) * 3600e3).toISOString(), live: false,
      failure: { reason: "Supabase turned down the access token (the project). It may have expired or been revoked.", fix: "Make a new token.", since: new Date(NOW.getTime() - hours * 3600e3).toISOString() },
    });
    expect(storageNotices({ rows: [], supabase: failing(20), now: NOW })).toEqual([]);
    const [n] = storageNotices({ rows: [], supabase: failing(40), now: NOW });
    expect(n.title).toBe("Can't read storage limits from Supabase");
    expect(n.body).toContain("Failing since 40 hours ago: Supabase turned down the access token");
    expect(n.body).toContain("the last good reading, from 2 days ago");
  });

  it("an alarm from a saved reading says it's the last good one", () => {
    const f = facts({}, { usedBytes: 6.8 * GiB });
    const read: ProviderRead<SupabaseFacts> = { connected: true, facts: f, readAt: "2026-12-02T12:00:00Z", live: false, failure: { reason: "r", fix: "f", since: "2026-12-04T03:00:00Z" } };
    const [n] = storageNotices({ rows: limitRows({ supabase: read }), supabase: read, now: NOW });
    expect(n.body).toContain("This is the last good reading");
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
