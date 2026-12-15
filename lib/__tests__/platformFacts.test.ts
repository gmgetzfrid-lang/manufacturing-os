// The reads from Supabase and Cloudflare never throw and never invent a
// number: a good answer becomes facts, anything else becomes plain words
// (why, and what to do), and the last good reading carries on, dated.
//
// The tokens are pasted by hand, so the words never repeat any part of a
// saved value, whatever was pasted and however the call failed.

import { describe, it, expect, vi, afterEach } from "vitest";
import {
  readSupabaseFacts, readCloudflareFacts, cloudflareTotals, queryBytes, projectRef, mergeRead, num,
  tokenFrom, withoutSecrets,
} from "../platformFacts";

// Made-up values in the providers' shapes. None is a real token or project.
const REF = "abcdefghijklmnopqrst";
const SB_TOKEN = `sbp_fc${"a1".repeat(20)}`;
const CF_TOKEN = `cfut_${"Zz9".repeat(13)}Z${"0a1b2c3d"}`;
/** Cloudflare's older shape: 40 letters, digits, - and _. */
const CF_OLD_TOKEN = `${"aB3-_x".repeat(6)}9zQ4`;
const ENV = { SUPABASE_ACCESS_TOKEN: SB_TOKEN, NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co` };
const GiB = 1024 ** 3;
const soon = () => Date.now() + 20000;

/** The test command Cloudflare shows under the token, with the token in it. */
const CF_COMMAND = `curl -X GET "https://api.cloudflare.com/client/v4/user/tokens/verify" \\\n     -H "Authorization: Bearer ${CF_TOKEN}" \\\n     -H "Content-Type:application/json"`;

/** Everything a failed read says: why, what to do, the steps, and the line after them. */
const all = (r: { reason: string; fix: string; steps?: string[]; after?: string }) =>
  [r.reason, r.fix, ...(r.steps ?? []), ...(r.after ? [r.after] : [])].join(" ");

/** No word of a pasted value may come back in what the app says. */
function saysNothingOf(value: string, r: { reason: string; fix: string; steps?: string[]; after?: string }) {
  const said = all(r);
  for (const piece of value.split(/[\s"]+/)) {
    if (piece.length >= 6) expect(said).not.toContain(piece);
  }
}

/** Not even a stretch of it: a key cut short is still the key. For a bare
 *  secret only (the words do name the variable a value was saved under). */
function noStretchOf(secret: string, r: Parameters<typeof saysNothingOf>[1]) {
  const said = all(r);
  for (let i = 0; i + 8 <= secret.length; i++) expect(said).not.toContain(secret.slice(i, i + 8));
}

type Reply = { status?: number; body?: unknown; raw?: string } | Error;
/** What each call sent as its Authorization header, newest last. */
let sent: string[] = [];
function mockFetch(routes: Record<string, Reply | Reply[]>) {
  const calls: string[] = [];
  sent = [];
  const fn = vi.fn(async (url: string, init?: { headers?: Record<string, string> }) => {
    calls.push(url);
    sent.push(init?.headers?.Authorization ?? "");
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
  [`/v1/projects/${REF}`]: { body: { ref: REF, organization_slug: "plant-org" } },
  [`/v1/projects/${REF}/config/disk/util`]: { body: { timestamp: "2026-12-04T11:59:00Z", metrics: { fs_size_bytes: 8 * GiB, fs_avail_bytes: 6 * GiB, fs_used_bytes: 2 * GiB } } },
  [`/v1/projects/${REF}/config/disk`]: { body: { attributes: { type: "gp3", size_gb: 8, iops: 3000 } } },
  [`/v1/projects/${REF}/config/disk/autoscale`]: { body: { growth_percent: null, min_increment_gb: null, max_size_gb: 200 } },
  [`/v1/projects/${REF}/database/query/read-only`]: { status: 201, body: [{ bytes: "1717986918" }] },
  [`/v1/organizations/plant-org`]: { body: { id: "o", name: "Plant", plan: "pro" } },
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
    expect(r).toEqual({ ok: true, gap: null, facts: {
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
    // A token that is turned down is turned down on every call.
    mockFetch(Object.fromEntries(Object.keys(good).map((k) => [k, { status: 401, body: { message: "Unauthorized" } }])));
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r).toMatchObject({ ok: false, connected: true });
    if (!r.ok) {
      expect(r.reason).toBe("Supabase turned down the access token (the database disk). It may have expired or been deleted.");
      expect(r.fix).toBe("Make a new token:");
      expect(r.steps?.join(" ")).toContain("Set Expires in to Never.");
      expect(r.steps?.join(" ")).toContain("Add SUPABASE_ACCESS_TOKEN with the token as its value. If it is already there, open the three dots to its right to edit it instead.");
      expect(r.steps?.at(-1)).toBe("Redeploy so the app picks it up: in Deployments, set the All Environments filter to Production, open the three dots on the top one and choose Redeploy, then Redeploy again in the window that opens. When it finishes, open the app at its usual address: a link to an older deployment keeps showing the old copy.");
    }
  });

  it("on a preview the steps save the token for Preview, where this copy reads it", async () => {
    const down = Object.fromEntries(Object.keys(good).map((k) => [k, { status: 401, body: { message: "Unauthorized" } }]));
    mockFetch(down);
    const r = await readSupabaseFacts(soon(), { ...ENV, VERCEL_ENV: "preview" });
    if (!r.ok) {
      expect(r.steps?.at(-2)).toContain("Make sure Preview is among its environments (this is the preview site)");
      expect(r.steps?.at(-1)).toBe("Redeploy so this preview picks it up: in Deployments, set the All Environments filter to Preview, find the top one for this preview's branch, open its three dots and choose Redeploy, then Redeploy again in the window that opens. When it finishes, open the new deployment (it is now the top one): a link to an older one keeps showing the old copy.");
    }
    expect(r.ok).toBe(false);
    // With the branch Vercel names, the step filters by it: Preview holds every branch's deployments.
    mockFetch(down);
    const named = await readSupabaseFacts(soon(), { ...ENV, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature/new-thing" });
    if (!named.ok) expect(named.steps?.at(-1)).toContain("set the Branch filter to feature/new-thing, open the three dots on the top one and choose Redeploy");
    expect(named.ok).toBe(false);
    // A value that isn't a branch name never reaches the sentence.
    mockFetch(down);
    const odd = await readSupabaseFacts(soon(), { ...ENV, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "x <b>y</b>" });
    if (!odd.ok) {
      expect(all(odd)).not.toContain("<b>");
      expect(odd.steps?.at(-1)).toContain("set the All Environments filter to Preview");
    }
    expect(odd.ok).toBe(false);
    // A value pasted wrong, with no call made: the same.
    const bad = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: "not a token at all", VERCEL_ENV: "preview" });
    if (!bad.ok) expect(bad.steps?.at(-1)).toContain("set the All Environments filter to Preview");
    expect(bad.ok).toBe(false);
  });

  it("every way a Supabase read fails on a preview gives the preview's steps, never the live site's", async () => {
    const PREVIEW = { ...ENV, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature/new-thing" };
    const free = { ...good, [`/v1/organizations/plant-org`]: { body: { id: "o", name: "Plant", plan: "free" } } };
    const cases: Array<[string, Record<string, Reply | Reply[]>, Record<string, string>]> = [
      ["not a token", good, { SUPABASE_ACCESS_TOKEN: "it is in the other browser tab somewhere" }],
      ["a project key", good, { SUPABASE_ACCESS_TOKEN: `sb_secret_${"k9".repeat(15)}` }],
      ["the other provider's token", good, { SUPABASE_ACCESS_TOKEN: CF_TOKEN }],
      ["turned down", Object.fromEntries(Object.keys(good).map((k) => [k, { status: 401 }])), {}],
      ["the disk refused", { ...good, [`/v1/projects/${REF}/config/disk/util`]: { status: 403 } }, {}],
      ["the plan refused", { ...good, [`/v1/organizations/plant-org`]: { status: 403 } }, {}],
      ["the size refused on the free plan", { ...free, [`/v1/projects/${REF}/database/query/read-only`]: { status: 403 } }, {}],
    ];
    for (const [what, routes, env] of cases) {
      mockFetch(routes);
      const r = await readSupabaseFacts(soon(), { ...PREVIEW, ...env });
      const steps = (r.ok ? r.gap?.steps : r.steps)?.join(" ") ?? "";
      expect(steps, what).toContain("set the Branch filter to feature/new-thing");
      expect(steps, what).not.toMatch(/filter to Production|Keep Production among/);
    }
  });

  it("a local copy's steps point at .env.local, never at Vercel", async () => {
    mockFetch(Object.fromEntries(Object.keys(good).map((k) => [k, { status: 401 }])));
    const r = await readSupabaseFacts(soon(), { ...ENV, NODE_ENV: "development" });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.steps?.at(-1)).toContain("Open .env.local in the app's folder and add a line that starts SUPABASE_ACCESS_TOKEN=");
      expect(all(r)).not.toMatch(/Vercel|redeploy/i);
    }
    const bad = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: "not a token at all", NODE_ENV: "development" });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.reason).toContain("The value saved in .env.local as CLOUDFLARE_API_TOKEN");
      expect(all(bad)).not.toMatch(/Vercel|redeploy/i);
    }
    // The two checks made before any call say the same place.
    const LOCAL = { NODE_ENV: "development" };
    const noRef = await readSupabaseFacts(soon(), { ...LOCAL, SUPABASE_ACCESS_TOKEN: SB_TOKEN, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" });
    expect(noRef).toMatchObject({ ok: false, fix: "Set SUPABASE_PROJECT_REF in .env.local to the project's ref (Supabase, Project Settings, General), then restart the app." });
    const noAcct = await readCloudflareFacts(soon(), { ...LOCAL, CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: "nope" });
    expect(noAcct).toMatchObject({ ok: false, fix: "Check R2_ACCOUNT_ID in .env.local (Cloudflare, R2, Account details)." });
    // On Vercel they say Vercel, as before.
    const onVercel = await readSupabaseFacts(soon(), { VERCEL_ENV: "production", SUPABASE_ACCESS_TOKEN: SB_TOKEN, NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321" });
    expect(onVercel).toMatchObject({ ok: false, fix: "Set SUPABASE_PROJECT_REF in Vercel to the project's ref (Supabase, Project Settings, General), then redeploy." });
    const acctVercel = await readCloudflareFacts(soon(), { VERCEL_ENV: "preview", CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: "nope" });
    expect(acctVercel).toMatchObject({ ok: false, fix: "Check R2_ACCOUNT_ID in Vercel (Cloudflare, R2, Account details)." });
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

  it("a token made for one project still gives the disk; only the plan is missing", async () => {
    mockFetch({ ...good, [`/v1/organizations/plant-org`]: { status: 403, body: { message: "Forbidden" } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.facts).toMatchObject({ plan: null, disk: { sizeBytes: 8 * GiB, usedBytes: 2 * GiB }, autoscaleMaxBytes: 200 * GiB });
      expect(r.gap?.what).toBe("plan");
      expect(r.gap?.reason).toBe("The Supabase token isn't allowed to read the organization's plan.");
      expect(r.gap?.fix).toContain("A token made for one project can't read the plan");
      expect(r.gap?.steps).toContain("Set Resource access to Organization and pick your organization. Do this before the permissions.");
      expect(r.gap?.steps?.join(" ")).toContain("Organization settings");
      expect(all(r.gap!)).not.toContain("Nothing to do");
    }
  });

  it("a plan it doesn't name, or a plan read that answers 503, leaves the disk standing too", async () => {
    mockFetch({ ...good, [`/v1/organizations/plant-org`]: { body: { id: "o", name: "Plant" } } });
    const unnamed = await readSupabaseFacts(soon(), ENV);
    expect(unnamed.ok && unnamed.facts.plan).toBeNull();
    expect(unnamed.ok && unnamed.gap?.reason).toBe("Supabase sent an answer the app doesn't understand (the organization's plan).");

    mockFetch({ ...good, [`/v1/organizations/plant-org`]: { status: 503 } });
    const down = await readSupabaseFacts(Date.now() + 2500, ENV);
    expect(down.ok && down.facts.plan).toBeNull();
    expect(down.ok && down.gap?.reason).toMatch(/HTTP 503|didn't answer in time/);
  });

  it("a read that never answers is cut off at its time limit, and said as that", async () => {
    vi.useFakeTimers();
    try {
      // The disk read hangs until it is cut off; the others answer.
      const answers = good as Record<string, { status?: number; body: unknown }>;
      vi.stubGlobal("fetch", vi.fn((url: string, init?: { signal?: AbortSignal }) => {
        if (!url.endsWith("/config/disk/util")) {
          const key = Object.keys(answers).find((k) => url.endsWith(k))!;
          return Promise.resolve(new Response(JSON.stringify(answers[key].body), { status: answers[key].status ?? 200 }));
        }
        return new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }));
      const reading = readSupabaseFacts(Date.now() + 2000, ENV);
      await vi.advanceTimersByTimeAsync(2100);
      const r = await reading;
      expect(!r.ok && r.reason).toBe("Supabase didn't answer in time (the database disk).");
      expect(!r.ok && r.fix).toContain("Nothing to do.");
    } finally {
      vi.useRealTimers();
    }
  });

  it("names the rows Supabase says the token is missing", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}/config/disk/util`]: { status: 403, body: { message: "Forbidden", missing_permissions: ["infra_disk_config_read"] } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(!r.ok && r.reason).toBe("The Supabase token isn't allowed to read the database disk. It is missing: Disk config.");
    expect(!r.ok && r.fix).toBe("A token's access can't be changed, so make a new one:");
  });

  it("on the free plan, a database size that can't be read is said: the 500 MB quota hangs on it", async () => {
    const free = { ...good, [`/v1/organizations/plant-org`]: { body: { id: "o", name: "Plant", plan: "free" } } };
    mockFetch({ ...free, [`/v1/projects/${REF}/database/query/read-only`]: { status: 403, body: { message: "Forbidden", missing_permissions: ["database_read"] } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r.ok && r.facts).toMatchObject({ plan: "free", dbBytes: null });
    expect(r.ok && r.gap).toMatchObject({
      what: "size",
      reason: "The Supabase token isn't allowed to read the database's size. It is missing: Database.",
      fix: "It needs Database set to Read only, and a token's access can't be changed. Make a new one:",
    });
    // An answer with no size in it is the same hole, said as what it is.
    mockFetch({ ...free, [`/v1/projects/${REF}/database/query/read-only`]: { status: 201, body: [] } });
    const empty = await readSupabaseFacts(soon(), ENV);
    expect(empty.ok && empty.gap).toMatchObject({ what: "size", reason: "Supabase sent an answer the app doesn't understand (the database's size)." });
    // With the size read, the free plan has no gap; on a paid plan a missing size is only detail.
    mockFetch(free);
    const whole = await readSupabaseFacts(soon(), ENV);
    expect(whole.ok && whole.gap).toBeNull();
    mockFetch({ ...good, [`/v1/projects/${REF}/database/query/read-only`]: { status: 403 } });
    const paid = await readSupabaseFacts(soon(), ENV);
    expect(paid.ok && paid.gap).toBeNull();
  });

  it("a project API key saved as the token is named as that, before any call", async () => {
    for (const key of [`eyJ${"hbGciOi".repeat(8)}.x.y`, `sb_secret_${"k9".repeat(15)}`, `sb_publishable_${"k9".repeat(15)}`]) {
      const calls = mockFetch(good);
      const r = await readSupabaseFacts(soon(), { ...ENV, SUPABASE_ACCESS_TOKEN: key });
      expect(r).toMatchObject({ ok: false, connected: true });
      if (!r.ok) {
        expect(r.reason).toContain("looks like one of the project's API keys, not an access token");
        saysNothingOf(key, r);
        noStretchOf(key, r);
      }
      expect(calls).toHaveLength(0);
    }
    // The same value as a key the app already has, whatever it looks like.
    for (const other of ["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_SUPABASE_ANON_KEY"]) {
      const calls = mockFetch(good);
      const same = await readSupabaseFacts(soon(), { ...ENV, [other]: SB_TOKEN });
      expect(!same.ok && same.reason).toContain("looks like one of the project's API keys, not an access token");
      if (!same.ok) noStretchOf(SB_TOKEN, same);
      expect(calls).toHaveLength(0);
    }
  });

  it("a pasted command is read for its token on this side too, and a line with none is named", async () => {
    mockFetch(good);
    const r = await readSupabaseFacts(soon(), { ...ENV, SUPABASE_ACCESS_TOKEN: `curl -H "Authorization: Bearer ${SB_TOKEN}" https://api.supabase.com/v1/projects` });
    expect(r.ok).toBe(true);
    expect(sent.length).toBeGreaterThan(0);
    expect(new Set(sent)).toEqual(new Set([`Bearer ${SB_TOKEN}`]));

    for (const value of ["see my notes", "supabase.com/dashboard/account/tokens"]) {
      const calls = mockFetch(good);
      const none = await readSupabaseFacts(soon(), { ...ENV, SUPABASE_ACCESS_TOKEN: value });
      expect(none).toMatchObject({ ok: false, connected: true });
      expect(!none.ok && none.reason).toBe("The value saved in Vercel as SUPABASE_ACCESS_TOKEN isn't a token. It looks like a whole command or a line of text was pasted there.");
      expect(calls).toHaveLength(0);
    }
  });

  it("an answer that isn't JSON is a failed read", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}/config/disk/util`]: { raw: "<html>gateway</html>" } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(!r.ok && r.reason).toContain("doesn't understand (the database disk)");
  });

  it("the project read is only the way to the plan: when it alone fails, the disk still stands", async () => {
    // A token with Disk config but without Project settings.
    const calls = mockFetch({ ...good, [`/v1/projects/${REF}`]: { status: 403, body: { message: "Forbidden", missing_permissions: ["project_admin_read"] } } });
    const r = await readSupabaseFacts(soon(), ENV);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.facts.disk).toMatchObject({ sizeBytes: 8 * GiB, usedBytes: 2 * GiB });
      expect(r.facts.plan).toBeNull();
      expect(r.gap?.what).toBe("plan");
      expect(r.gap?.reason).toBe("The Supabase token isn't allowed to read the organization's plan. It is missing: Project settings.");
      expect(r.gap?.steps?.join(" ")).toContain("Project settings (in Project), Disk config (in Infrastructure and delivery), Organization settings (in Account and organization)");
    }
    // No organization to ask for without the project's answer.
    expect(calls.some((u) => u.includes("/v1/organizations/"))).toBe(false);
    // Same when the project's answer names no organization.
    mockFetch({ ...good, [`/v1/projects/${REF}`]: { body: { ref: REF } } });
    const bare = await readSupabaseFacts(soon(), ENV);
    expect(bare).toMatchObject({ ok: true, gap: { what: "plan" }, facts: { plan: null } });
  });

  it("a Cloudflare token or an R2 key saved as the Supabase token is never sent to Supabase", async () => {
    for (const value of [CF_TOKEN, `cfat_${"Zz9".repeat(13)}Z0a1b2c3d`, "0f".repeat(32), "0f".repeat(16)]) {
      const calls = mockFetch(good);
      const r = await readSupabaseFacts(soon(), { ...ENV, SUPABASE_ACCESS_TOKEN: value });
      expect(r).toMatchObject({ ok: false, connected: true });
      if (!r.ok) {
        expect(r.reason).toBe("The value saved in Vercel as SUPABASE_ACCESS_TOKEN looks like it came from Cloudflare, not Supabase. The two may be in each other's place.");
        expect(r.fix).toContain("Put the Supabase token in SUPABASE_ACCESS_TOKEN");
        saysNothingOf(value, r);
        noStretchOf(value, r);
      }
      expect(calls).toHaveLength(0);
    }
    // Cloudflare's older tokens carry no mark: the same value as an R2 key, or a pasted line that names Cloudflare.
    for (const env of [
      { SUPABASE_ACCESS_TOKEN: CF_OLD_TOKEN, R2_SECRET_ACCESS_KEY: CF_OLD_TOKEN },
      { SUPABASE_ACCESS_TOKEN: `CLOUDFLARE_API_TOKEN=${CF_OLD_TOKEN}` },
      { SUPABASE_ACCESS_TOKEN: `curl "https://api.cloudflare.com/client/v4/user/tokens/verify" -H "Authorization: Bearer ${CF_OLD_TOKEN}"` },
    ]) {
      const calls = mockFetch(good);
      const r = await readSupabaseFacts(soon(), { ...ENV, ...env });
      expect(!r.ok && r.reason).toContain("came from Cloudflare");
      if (!r.ok) noStretchOf(CF_OLD_TOKEN, r);
      expect(calls).toHaveLength(0);
    }
  });

  it("tries once more after a 503 or a dropped connection", async () => {
    const calls = mockFetch({ ...good,
      [`/v1/projects/${REF}`]: [{ status: 503 }, good[`/v1/projects/${REF}`]],
      [`/v1/organizations/plant-org`]: [new TypeError("fetch failed"), good[`/v1/organizations/plant-org`]],
    });
    const r = await readSupabaseFacts(soon(), ENV);
    // Both came through on the second try: the plan is read, nothing is missing.
    expect(r).toMatchObject({ ok: true, gap: null, facts: { plan: "pro" } });
    expect(calls.filter((c) => c.endsWith(`/v1/projects/${REF}`))).toHaveLength(2);
    expect(calls.filter((c) => c.endsWith(`/v1/organizations/plant-org`))).toHaveLength(2);
  }, 10000);

  it("gives up in time and says so", async () => {
    mockFetch({ ...good, [`/v1/projects/${REF}/config/disk/util`]: { status: 503 } });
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
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(r).toEqual({ ok: true, facts: { bytes: 3500, objects: 12, standardBytes: 3100 } });
  });

  const totals = { [`/accounts/${ACCT}/r2/metrics`]: { body: { success: true, result: { standard: { published: { payloadSize: 10, metadataSize: 0, objects: 1 } } } } } };

  it("the whole test command pasted as the token: the token inside it is used", async () => {
    mockFetch(totals);
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_COMMAND, R2_ACCOUNT_ID: ACCT });
    expect(r.ok).toBe(true);
    expect(sent).toEqual([`Bearer ${CF_TOKEN}`]);
  });

  it("a value with no token in it is named in plain words, never repeated, and nothing is called", async () => {
    const pasted = [
      'curl -X GET "https://api.cloudflare.com/client/v4/user/tokens/verify" -H "Content-Type:application/json"',
      "it is in the other browser tab somewhere",
      `Bearer ${CF_TOKEN} Bearer ${CF_TOKEN.replace("Zz9", "Yy8")}`,
    ];
    for (const value of pasted) {
      const calls = mockFetch(totals);
      const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: value, R2_ACCOUNT_ID: ACCT });
      expect(r).toMatchObject({ ok: false, connected: true });
      if (!r.ok) {
        expect(r.reason).toBe("The value saved in Vercel as CLOUDFLARE_API_TOKEN isn't a token. It looks like a whole command or a line of text was pasted there.");
        expect(r.fix).toBe("Save the token alone:");
        expect(r.steps?.[0]).toBe("In Vercel, open the project's Settings, then Environment Variables. Open the three dots to the right of CLOUDFLARE_API_TOKEN to edit it.");
        expect(all(r)).toContain("paste only the token");
        expect(r.steps).toHaveLength(3);
        expect(r.after).toContain("choose Roll");
        expect(all(r)).not.toContain("Nothing to do");
        saysNothingOf(value, r);
        noStretchOf(CF_TOKEN, r);
      }
      expect(calls).toHaveLength(0);
    }
  });

  it("an R2 key or the account ID saved as the token is named as that, before any call", async () => {
    const secret = "0f".repeat(32);
    for (const env of [
      { CLOUDFLARE_API_TOKEN: secret },
      { CLOUDFLARE_API_TOKEN: ACCT },
      { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_SECRET_ACCESS_KEY: CF_TOKEN },
    ]) {
      const calls = mockFetch(totals);
      const r = await readCloudflareFacts(soon(), { R2_ACCOUNT_ID: ACCT, ...env });
      expect(!r.ok && r.reason).toContain("looks like an R2 key or the account ID, not an API token");
      if (!r.ok) { saysNothingOf(env.CLOUDFLARE_API_TOKEN, r); noStretchOf(env.CLOUDFLARE_API_TOKEN, r); }
      expect(calls).toHaveLength(0);
    }
  });

  it("a Supabase token or key saved as the Cloudflare token is never sent to Cloudflare", async () => {
    const jwt = `eyJ${"hbGciOi".repeat(6)}.${"eyJpc3Mi".repeat(4)}.${"c2ln".repeat(8)}`;
    for (const env of [
      { CLOUDFLARE_API_TOKEN: SB_TOKEN },
      { CLOUDFLARE_API_TOKEN: jwt },
      { CLOUDFLARE_API_TOKEN: `SUPABASE_ACCESS_TOKEN=${SB_TOKEN}` },
      { CLOUDFLARE_API_TOKEN: CF_OLD_TOKEN, SUPABASE_SERVICE_ROLE_KEY: CF_OLD_TOKEN },
      { CLOUDFLARE_API_TOKEN: `curl https://api.supabase.com/v1/projects -H "Authorization: Bearer ${CF_OLD_TOKEN}"` },
    ]) {
      const calls = mockFetch(totals);
      const r = await readCloudflareFacts(soon(), { R2_ACCOUNT_ID: ACCT, ...env });
      expect(r).toMatchObject({ ok: false, connected: true });
      if (!r.ok) {
        expect(r.reason).toBe("The value saved in Vercel as CLOUDFLARE_API_TOKEN looks like it came from Supabase, not Cloudflare. The two may be in each other's place.");
        expect(r.steps?.join(" ")).toContain("Add CLOUDFLARE_API_TOKEN with the token as its value. If it is already there, open the three dots to its right to edit it instead.");
        saysNothingOf(env.CLOUDFLARE_API_TOKEN, r);
        for (const secret of [SB_TOKEN, jwt, CF_OLD_TOKEN]) noStretchOf(secret, r);
      }
      expect(calls).toHaveLength(0);
    }
  });

  it("an error that quotes the request never reaches the words", async () => {
    // What the runtime throws for a header it won't send: the value, quoted.
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: new TypeError(`Headers.append: "Bearer ${CF_TOKEN}" is an invalid header value.`) });
    const r = await readCloudflareFacts(Date.now() + 1000, { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.reason).toBe("Couldn't reach Cloudflare (R2 totals).");
    if (!r.ok) { saysNothingOf(CF_TOKEN, r); noStretchOf(CF_TOKEN, r); }
  });

  it("a call that never got an answer is named by its error code only", async () => {
    const e = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND", message: `getaddrinfo ENOTFOUND for a request with ${CF_TOKEN}` } });
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: e });
    const r = await readCloudflareFacts(Date.now() + 1000, { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.reason).toBe("Couldn't reach Cloudflare (R2 totals: ENOTFOUND).");
    // The code can sit on the error itself.
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }) });
    const reset = await readCloudflareFacts(Date.now() + 1000, { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!reset.ok && reset.reason).toBe("Couldn't reach Cloudflare (R2 totals: ECONNRESET).");
  });

  it("a code that isn't shaped like a code is left out, whatever it holds", async () => {
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: Object.assign(new TypeError("fetch failed"), { cause: { code: `Bearer ${CF_TOKEN}` } }) });
    const r = await readCloudflareFacts(Date.now() + 1000, { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.reason).toBe("Couldn't reach Cloudflare (R2 totals).");
    if (!r.ok) noStretchOf(CF_TOKEN, r);
  });

  it("a provider that repeats the token in its error has it taken out", async () => {
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { status: 400, body: { success: false, errors: [{ message: `Invalid token ${CF_TOKEN}` }] } } });
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.reason).toBe("Cloudflare refused R2 totals (HTTP 400: Invalid token the token).");
    expect(!r.ok && r.fix).not.toContain("Nothing to do");
  });
  it("a provider that repeats the token cut short or in another letter case has that taken out too", async () => {
    for (const echo of [CF_TOKEN.slice(0, 30), CF_TOKEN.toUpperCase(), CF_TOKEN.slice(8), CF_TOKEN.slice(0, 22), CF_TOKEN.slice(-9)]) {
      mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { status: 400, body: { success: false, errors: [{ message: `Invalid token ${echo}...` }] } } });
      const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
      expect(!r.ok && r.reason).toBe("Cloudflare refused R2 totals (HTTP 400: Invalid token [hidden]...).");
    }
  });
  it("a token that isn't allowed is told apart from one turned down", async () => {
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { status: 403, body: { success: false, errors: [{ message: "Authentication error" }] } } });
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!r.ok && r.reason).toBe("The Cloudflare token isn't allowed to read R2 totals.");
    expect(!r.ok && r.fix).toContain("Cloudflare doesn't say which permission this read needs.");
    expect(!r.ok && all(r)).toContain("Give it Workers R2 Storage: Read.");
    mockFetch({ [`/accounts/${ACCT}/r2/metrics`]: { status: 401, body: { success: false, errors: [{ message: "Authentication error" }] } } });
    const down = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: ACCT });
    expect(!down.ok && down.reason).toContain("Cloudflare turned down the API token (R2 totals).");
  });
  it("every way a Cloudflare read fails on a preview gives the preview's steps, never the live site's", async () => {
    const PREVIEW = { R2_ACCOUNT_ID: ACCT, CLOUDFLARE_API_TOKEN: CF_TOKEN, VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "feature/new-thing" };
    const cases: Array<[string, number | null, Record<string, string>]> = [
      ["not a token", null, { CLOUDFLARE_API_TOKEN: "it is in the other browser tab somewhere" }],
      ["an R2 key", null, { CLOUDFLARE_API_TOKEN: "0f".repeat(32) }],
      ["the other provider's token", null, { CLOUDFLARE_API_TOKEN: SB_TOKEN }],
      ["turned down", 401, {}],
      ["not allowed", 403, {}],
    ];
    for (const [what, status, env] of cases) {
      mockFetch(status ? { [`/accounts/${ACCT}/r2/metrics`]: { status, body: { success: false, errors: [{ message: "Authentication error" }] } } } : totals);
      const r = await readCloudflareFacts(soon(), { ...PREVIEW, ...env });
      expect(r.ok, what).toBe(false);
      const steps = (!r.ok ? r.steps : [])?.join(" ") ?? "";
      expect(steps, what).toContain("set the Branch filter to feature/new-thing");
      expect(steps, what).not.toMatch(/filter to Production|Keep Production among/);
    }
  });
  it("a bad account ID is caught before any call", async () => {
    const calls = mockFetch({});
    const r = await readCloudflareFacts(soon(), { CLOUDFLARE_API_TOKEN: CF_TOKEN, R2_ACCOUNT_ID: "nope" });
    expect(!r.ok && r.reason).toContain("R2_ACCOUNT_ID");
    expect(calls).toHaveLength(0);
  });
});

describe("tokenFrom", () => {
  it("takes a token as it is, in either provider's shape", () => {
    for (const t of [SB_TOKEN, CF_TOKEN, `sbp_${"0f".repeat(20)}`, CF_OLD_TOKEN]) {
      expect(tokenFrom(t)).toEqual({ token: t, problem: null });
    }
  });
  it("finds the token in what people really paste", () => {
    for (const v of [
      `  ${CF_TOKEN}\n`, `"${CF_TOKEN}"`, `'${CF_TOKEN}'`, `Bearer ${CF_TOKEN}`, `bearer  ${CF_TOKEN}`,
      `CLOUDFLARE_API_TOKEN=${CF_TOKEN}`, `CLOUDFLARE_API_TOKEN="${CF_TOKEN}"`, `Authorization: Bearer ${CF_TOKEN}`, CF_COMMAND,
      `token=${CF_TOKEN}`, `cloudflare_api_token = ${CF_TOKEN}`, `export CLOUDFLARE_API_TOKEN=${CF_TOKEN}`, `export CLOUDFLARE_API_TOKEN='${CF_TOKEN}'`,
    ]) {
      expect(tokenFrom(v)).toEqual({ token: CF_TOKEN, problem: null });
    }
    // The same token twice is still one token; single quotes work too.
    expect(tokenFrom(`${CF_COMMAND}\n${CF_COMMAND}`)).toEqual({ token: CF_TOKEN, problem: null });
    expect(tokenFrom(`curl -H 'Authorization: Bearer ${CF_TOKEN}'`)).toEqual({ token: CF_TOKEN, problem: null });
  });
  it("a web address is not a token, though every character of one could be", () => {
    for (const v of ["supabase.com/dashboard/account/tokens", "dash.cloudflare.com/profile/api-tokens", "api.cloudflare.com/client/v4/user/tokens/verify"]) {
      expect(tokenFrom(v)).toEqual({ token: null, problem: "command" });
    }
    // An address in front doesn't hide the token in the line.
    expect(tokenFrom(`api.cloudflare.com/client/v4/user/tokens/verify -H "Authorization: Bearer ${CF_TOKEN}"`)).toEqual({ token: CF_TOKEN, problem: null });
    // A token with dots in it (three parts, no slash after a dotted name) is still taken.
    const dotted = `${"ab12".repeat(6)}.${"cd34".repeat(6)}.${"ef56".repeat(6)}`;
    expect(tokenFrom(dotted)).toEqual({ token: dotted, problem: null });
  });
  it("keeps the = signs that end a token, and takes none in the middle", () => {
    const padded = `${"QUJDREVGR0hJSktMTU5PUA".repeat(2)}==`;
    expect(tokenFrom(padded)).toEqual({ token: padded, problem: null });
    expect(tokenFrom(`NAME=${padded}`)).toEqual({ token: padded, problem: null });
    expect(tokenFrom(`${"a1".repeat(12)}=${"b2".repeat(12)}=${"c3".repeat(12)}`).token).toBeNull();
  });
  it("doesn't dig through a value far longer than anything a provider shows", () => {
    expect(tokenFrom(`${"x".repeat(5000)} Bearer ${CF_TOKEN}`)).toEqual({ token: null, problem: "command" });
    expect(tokenFrom(`x${'"'.repeat(70000)}x`)).toEqual({ token: null, problem: "command" });
  });
  it("says what kind of problem, and nothing else, when there is no one token", () => {
    expect(tokenFrom(undefined)).toEqual({ token: null, problem: "empty" });
    expect(tokenFrom("  \n")).toEqual({ token: null, problem: "empty" });
    expect(tokenFrom('""')).toEqual({ token: null, problem: "empty" });
    expect(tokenFrom("curl https://api.cloudflare.com/client/v4/user/tokens/verify")).toEqual({ token: null, problem: "command" });
    expect(tokenFrom("my token is in the other tab")).toEqual({ token: null, problem: "command" });
    expect(tokenFrom(`Bearer ${CF_TOKEN} and Bearer ${SB_TOKEN}`)).toEqual({ token: null, problem: "command" });
    expect(tokenFrom("abc123")).toEqual({ token: null, problem: "short" });
    expect(tokenFrom(`${CF_TOKEN}<>{}`)).toEqual({ token: null, problem: "chars" });
  });
});

describe("withoutSecrets", () => {
  it("takes saved secrets, and pieces of a mis-pasted one, out of another library's error", () => {
    const env = { R2_SECRET_ACCESS_KEY: "0f".repeat(32), CLOUDFLARE_API_TOKEN: CF_COMMAND };
    const said = withoutSecrets(`Bad header "Bearer ${CF_TOKEN}" near ${"0f".repeat(32)} for bucket files`, env);
    expect(said).toBe('Bad header "Bearer [hidden]" near [hidden] for bucket files');
    expect(withoutSecrets("The specified bucket does not exist", env)).toBe("The specified bucket does not exist");
    expect(withoutSecrets("x", {})).toBe("x");
  });
  it("hides a secret saved with its name in front, and one an error shows in another letter case", () => {
    const key = "0A1B2C3D".repeat(4);
    const env = { CLOUDFLARE_API_TOKEN: `CLOUDFLARE_API_TOKEN=${CF_TOKEN}`, R2_ACCESS_KEY_ID: key, R2_ACCOUNT_ID: "0123456789abcdef0123456789abcdef" };
    expect(withoutSecrets(`bad header Bearer ${CF_TOKEN}`, env)).toBe("bad header Bearer [hidden]");
    expect(withoutSecrets(`getaddrinfo ENOTFOUND ${key.toLowerCase()}.r2.cloudflarestorage.com`, env)).toBe("getaddrinfo ENOTFOUND [hidden].r2.cloudflarestorage.com");
    expect(withoutSecrets("no such host 0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com", env)).toBe("no such host [hidden].r2.cloudflarestorage.com");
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
    expect(m.read).toEqual({ connected: true, facts: { v: 2 }, readAt: NOW, live: true, failure: null, gap: null });
    expect(m.save).toEqual({ facts: { v: 2 }, readAt: NOW });
    expect(m.failSince).toBeNull();
  });
  it("a failed read carries the last good one, and remembers when failing started", () => {
    const m = mergeRead({ ok: false, connected: true, reason: "r", fix: "f" }, saved, "2026-12-03T03:00:00.000Z", NOW);
    expect(m.read).toMatchObject({ facts: { v: 1 }, readAt: saved.readAt, live: false, failure: { reason: "r", fix: "f", since: "2026-12-03T03:00:00.000Z" } });
    expect(m.save).toBe(saved);
    expect(m.failSince).toBe("2026-12-03T03:00:00.000Z");
  });
  it("a failed read keeps its numbered steps and the line after them", () => {
    const m = mergeRead({ ok: false, connected: true, reason: "r", fix: "f:", steps: ["one", "two"], after: "a" }, saved, null, NOW);
    expect(m.read.failure).toEqual({ reason: "r", fix: "f:", since: NOW, steps: ["one", "two"], after: "a" });
    // And adds neither when the read gave none.
    expect(mergeRead({ ok: false, connected: true, reason: "r", fix: "f" }, saved, null, NOW).read.failure).toEqual({ reason: "r", fix: "f", since: NOW });
  });
  it("the first failure starts the clock now", () => {
    expect(mergeRead({ ok: false, connected: true, reason: "r", fix: "f" }, null, null, NOW).failSince).toBe(NOW);
  });
  it("without a token nothing is shown as current", () => {
    const m = mergeRead({ ok: false, connected: false, reason: "", fix: "" }, saved, null, NOW);
    expect(m.read).toEqual({ connected: false, facts: null, readAt: null, live: false, failure: null, gap: null });
  });
  it("a reading with a part missing is still live, is kept, and says what is missing", () => {
    const m = mergeRead({ ok: true, facts: { v: 3 }, gap: { what: "plan", reason: "r", fix: "f" } }, saved, "2026-12-03T00:00:00Z", NOW);
    expect(m.read).toEqual({ connected: true, facts: { v: 3 }, readAt: NOW, live: true, failure: null, gap: { what: "plan", reason: "r", fix: "f" } });
    expect(m.save).toEqual({ facts: { v: 3 }, readAt: NOW });
    expect(m.failSince).toBeNull();
  });
});
