// The reads from Supabase and Cloudflare never throw and never invent a
// number: a good answer becomes facts, anything else becomes plain words
// (why, and what to do), and the last good reading carries on, dated.

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  readSupabaseFacts, readCloudflareFacts, cloudflareTotals, queryBytes, projectRef, mergeRead, num,
} from "../platformFacts";

const REF = "cmntbaftnnhrqzzicpiu";
const ENV = { SUPABASE_ACCESS_TOKEN: "t", NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` };
const GiB = 1024 ** 3;
const soon = () => Date.now() + 20000;

type Reply = { status?: number; body?: unknown; raw?: string } | Error;
function mockFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (!key) return new Response("{}", { status: 404 });
    const r = routes[key];
    const reply = Array.isArray(r) ? (r.length > 1 ? r.shift()! : r[0]) : r;
    if (reply instanceof Error) throw reply;
    return new Response(reply.raw ?? JSON.stringify(reply.body ?? {}), { status: reply.status ?? 200 });
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}
afterEach(() => vi.unstubAllGlobals());

const good = {
  [`/v1/projects/${REF}`]: { body: { ref: REF, organization_slug: "kern-org" } },
  [`/v1/projects/${REF}/config/disk/util`]: { body: { timestamp: "2026-12-04T11:59:00Z", metrics: { fs_size_bytes: 8 * GiB, fs_avail_bytes: 6 * GiB, fs_used_bytes: 2 * GiB } } },
  [`/v1/projects/${REF}/config/disk`]: { body: { attributes: { type: "gp3", size_gb: 8, iops: 3000 } } },
  [`/v1/projects/${REF}/config/disk/autoscale`]: { body: { growth_percent: null, min_increment_gb: null, max_size_gb: 200 } },
  [`/v1/projects/${REF}/database/query/read-only`]: { status: 201, body: [{ bytes: "1717986918" }] },
  [`/v1/organizations/kern-org`]: { body: { id: "o", name: "Kern", plan: "pro" } },
};

describe("readSupabaseFacts", () => {
  it("not connected without a token, and calls nothing", async () => {
    const calls = mockFetch({});
    const r = await readSupabaseFacts(soon(), {});
    expect(r).toMatchObject({ ok: false, connected: false });
    expect(calls).toHaveLength(0);
  });

  it("reads the plan, the disk, the autoscale ceiling and the database size", async () => {
    mockFetch(good);
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r).toEqual({ ok: true, facts: {
      ref: REF, plan: "pro",
      disk: { sizeBytes: 8 * GiB, usedBytes: 2 * GiB, at: "2026-12-04T11:59:00.000Z" },
      diskType: "gp3", autoscaleMaxBytes: 200 * GiB, dbBytes: 1717986918,
    } });
  });

  it("the extras may fail: the reading still stands without them", async () => {
    mockFetch({ ...good,
      [`/v1/projects/${REF}/config/disk`]: { status: 403 },
      [`/v1/projects/${REF}/config/disk/autoscale`]: { status: 500 },
      [`/v1/projects/${REF}/database/query/read-only`]: { status: 403 },
    });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r.ok && r.facts).toMatchObject({ plan: "pro", diskType: null, autoscaleMaxBytes: null, dbBytes: null });
  });

  it("a turned-down token says so and says how to fix it", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}`]: { status: 401, body: { message: "Unauthorized" } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r).toMatchObject({ ok: false, connected: true });
    if (!r.ok) {
      expect(r.reason).toBe("Supabase turned down the access token (the project). It may have expired or been revoked.");
      expect(r.fix).toContain("replace SUPABASE_ACCESS_TOKEN in Vercel");
    }
  });

  it("a token without access to the disk names that read", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}/config/disk/util`]: { status: 403 } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(!r.ok && r.reason).toBe("The Supabase token isn't allowed to read the database disk.");
  });

  it("disk numbers that can't be right are a failed read, not a reading", async () => {
    for (const metrics of [{}, { fs_size_bytes: 0, fs_used_bytes: 0 }, { fs_size_bytes: 100, fs_used_bytes: 500 }, { fs_size_bytes: "x", fs_used_bytes: 1 }]) {
      mockFetch({ ...good, [`/v1/projects/${REF}/config/disk/util`]: { body: { metrics } } });
      const r = await readSupabaseFacts(soon(), ENV);
      expect(!r.ok && r.reason).toBe("Supabase sent an answer the app doesn't understand (the database disk).");
    }
  });

  it("a plan it doesn't name is a failed read", async () => {
    mockFetch({ ...good, [`/v1/organizations/kern-org`]: { body: { id: "o", name: "Kern" } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(!r.ok && r.reason).toContain("the organization's plan");
  });

  it("an answer that isn't JSON is a failed read", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}`]: { raw: "<html>gateway</html>" } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(!r.ok && r.reason).toContain("doesn't understand (the project)");
  });

  it("tries once more after a 503 or a dropped connection", async () => {
    const calls = mockFetch({ ...good,
      [`/v1/projects/${REF}`]: [{ status: 503 }, good[`/v1/projects/${REF}`]],
      [`/v1/organizations/kern-org`]: [new TypeError("fetch failed"), good[`/v1/organizations/kern-org`]],
    });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r.ok).toBe(true);
    expect(calls.filter((c) => c.endsWith(`/v1/projects/${REF}`))).toHaveLength(2);
  }, 10000);

  it("gives up in time and says so", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}`]: { status: 503 } });
    const r = await readSupabaseFacts(Date.now() + 1000, ENV);
    expect(!r.ok && r.reason).toMatch(/HTTP 503|didn't answer in time/);
  });
});

describe("readCloudflareFacts", () => {
  const ACCT = "0123456789abcdef0123456789abcdef";
  it("not connected without a token (optional)", async () => {
    mockFetch({});
    expect(await readCloudflareFacts(soon(), {})).toMatchObject({ ok: false, connected: false });
  });
  it("sums stored objects in both storage classes", async () => {
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { body: { success: true, errors: [], result: {
      standard: { published: { payloadSize: 3000, metadataSize: 100, objects: 10 }, uploaded: { payloadSize: 999, objects: 1 } },
      infrequentAccess: { published: { payloadSize: "400", metadataSize: 0, objects: 2 } },
    } } } });
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: "t", R2_ACCOUNT_ID: ACCT });
    expect(r).toEqual({ ok: true, facts: { bytes: 3500, objects: 12, standardBytes: 3100 } });
  });
  it("a refused token says which permission to give it", async () => {
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { status: 403, body: { success: false, errors: [{ message: "Authentication error" }] } } });
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: "t", R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.fix).toContain("Workers R2 Storage, Read");
  });
  it("a bad account ID is caught before any call", async () => {
    const calls = mockFetch({});
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: "t", R2_ACCOUNT_ID: "nope" });
    expect(!r.ok && r.reason).toContain("R2_ACCOUNT_ID");
    expect(calls).toHaveLength(0);
  });
});

describe("parsing", () => {
  it("cloudflareTotals refuses an answer with no totals", () => {
    expect(cloudflareTotals({ success: false })).toBeNull();
    expect(cloudflareTotals({ success: true, result: {} })).toBeNull();
  });
  it("queryBytes reads rows as an array or under result", () => {
    expect(queryBytes([{ bytes: 5 }])).toBe(5);
    expect(queryBytes({ result: [{ bytes: "7" }] })).toBe(7);
    expect(queryBytes({ error: "x" })).toBeNull();
  });
  it("num takes numbers and numeric strings only", () => {
    expect(num(3)).toBe(3);
    expect(num("4.5")).toBe(4.5);
    expect(num("")).toBeNull();
    expect(num(null)).toBeNull();
    expect(num("abc")).toBeNull();
  });
  it("projectRef comes from the supabase.co address, or the override", () => {
    expect(projectRef({ NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` })).toBe(REF);
    expect(projectRef({ NEXT_PUBLIC_SUPABASE_URL: "https://db.example.com" })).toBeNull();
    expect(projectRef({ NEXT_PUBLIC_SUPABASE_URL: "https://db.example.com", SUPABASE_PROJECT_REF: REF })).toBe(REF);
  });
});

describe("mergeRead", () => {
  const NOW = "2026-12-04T12:00:00.000Z";
  const saved = { facts: { v: 1 }, readAt: "2026-12-03T03:00:00.000Z" };
  it("a good read is kept for next time", () => {
    const m = mergeRead({ ok: true, facts: { v: 2 } }, saved, "2026-12-03T00:00:00Z", NOW);
    expect(m.read).toEqual({ connected: true, facts: { v: 2 }, readAt: NOW, live: true, failure: null });
    expect(m.save).toEqual({ facts: { v: 2 }, readAt: NOW });
    expect(m.failSince).toBeNull();
  });
  it("a failed read carries the last good one, and remembers when failing started", () => {
    const m = mergeRead({ ok: false, connected: true, reason: "r", fix: "f" }, saved, "2026-12-03T03:00:00.000Z", NOW);
    expect(m.read).toMatchObject({ facts: { v: 1 }, readAt: saved.readAt, live: false, failure: { reason: "r", fix: "f", since: "2026-12-03T03:00:00.000Z" } });
    expect(m.save).toBe(saved);
    expect(m.failSince).toBe("2026-12-03T03:00:00.000Z");
  });
  it("the first failure starts the clock now", () => {
    expect(mergeRead({ ok: false, connected: true, reason: "r", fix: "f" }, null, null, NOW).failSince).toBe(NOW);
  });
  it("without a token nothing is shown as current", () => {
    const m = mergeRead({ ok: false, connected: false, reason: "", fix: "" }, saved, null, NOW);
    expect(m.read).toEqual({ connected: false, facts: null, readAt: null, live: false, failure: null });
  });
});
