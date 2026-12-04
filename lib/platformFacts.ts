// lib/platformFacts.ts: SERVER-ONLY. Reads the hosting limits from the
// providers themselves, so a plan change or a disk that grew shows up on
// the next read with nothing to update by hand.
//
//   Supabase Management API (SUPABASE_ACCESS_TOKEN): the organization's
//     plan, the database disk's real size and use, the autoscale ceiling,
//     and pg_database_size().
//   Cloudflare API (CLOUDFLARE_API_TOKEN, optional): R2 totals across every
//     bucket on the account. R2 itself has no size limit.
//
// Never throws. Every call has a time limit and one retry; any failure
// comes back as plain words (reason + fix). The last good reading is kept
// in platform_settings, so a failed read falls back to it, marked with its
// date, instead of to a guess.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  readFailure, type CloudflareFacts, type ProviderRead, type SupabaseFacts,
} from "@/lib/storageLimits";

export const FACTS_KEY = "storage_facts";
const SUPABASE_API = "https://api.supabase.com";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const GiB = 1024 * 1024 * 1024;

/** The last good readings, kept between runs. */
export interface SavedFacts {
  supabase?: { facts: SupabaseFacts; readAt: string } | null;
  supabaseFailSince?: string | null;
  cloudflare?: { facts: CloudflareFacts; readAt: string } | null;
  cloudflareFailSince?: string | null;
  /** The last complete walk of this app's bucket. */
  bucket?: { bytes: number; objects: number; byOrg: Record<string, number>; readAt: string } | null;
}

type Got = { ok: true; data: unknown } | { ok: false; status: number | null; detail: string };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One GET/POST with a time limit and one retry on a timeout, a dropped
 *  connection, 429 or 5xx. Stops early when the deadline is near. */
async function call(url: string, init: RequestInit, deadline: number): Promise<Got> {
  for (let attempt = 1; ; attempt++) {
    const left = deadline - Date.now();
    if (left < 500) return { ok: false, status: null, detail: "timeout" };
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), Math.min(8000, left));
    let retry: { ok: false; status: number | null; detail: string } | null = null;
    try {
      const res = await fetch(url, { ...init, signal: ctl.signal, cache: "no-store" });
      const text = await res.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = undefined; }
      if (res.ok) {
        if (data === undefined) return { ok: false, status: res.status, detail: "shape" };
        return { ok: true, data };
      }
      const failed = { ok: false as const, status: res.status, detail: errorWords(data) };
      if (res.status === 429 || res.status >= 500) retry = failed; else return failed;
    } catch (e) {
      retry = { ok: false, status: null, detail: ctl.signal.aborted ? "timeout" : String((e as Error)?.message ?? e).slice(0, 120) };
    } finally {
      clearTimeout(timer);
    }
    if (attempt >= 2 || deadline - Date.now() < 3000) return retry;
    await sleep(1500);
  }
}

function errorWords(data: unknown): string {
  if (!data || typeof data !== "object") return "";
  const d = data as { message?: unknown; error?: unknown; errors?: Array<{ message?: unknown }> };
  const m = typeof d.message === "string" ? d.message
    : typeof d.error === "string" ? d.error
    : Array.isArray(d.errors) && typeof d.errors[0]?.message === "string" ? d.errors[0].message : "";
  return String(m).slice(0, 160);
}

/** A number from JSON that may arrive as a string ("12345"). */
export function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** The project ref: from the Supabase URL's host, or SUPABASE_PROJECT_REF
 *  when the app reaches Supabase through a custom domain. */
export function projectRef(env: Record<string, string | undefined> = process.env): string | null {
  const set = (env.SUPABASE_PROJECT_REF ?? "").trim();
  if (/^[a-z]{20}$/.test(set)) return set;
  try {
    const host = new URL(env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
    const m = host.match(/^([a-z]{20})\.supabase\.(co|in)$/);
    return m ? m[1] : null;
  } catch { return null; }
}

type Read<T> = { ok: true; facts: T } | { ok: false; reason: string; fix: string; connected: boolean };

/** Read this project's plan and disk from Supabase. */
export async function readSupabaseFacts(deadline: number, env: Record<string, string | undefined> = process.env): Promise<Read<SupabaseFacts>> {
  const token = (env.SUPABASE_ACCESS_TOKEN ?? "").trim();
  if (!token) return { ok: false, connected: false, reason: "", fix: "" };
  const ref = projectRef(env);
  if (!ref) return {
    ok: false, connected: true,
    reason: "The app can't tell which Supabase project it uses: its Supabase address isn't a supabase.co one.",
    fix: "Set SUPABASE_PROJECT_REF in Vercel to the project's ref (Supabase, Project Settings, General), then redeploy.",
  };
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const get = (path: string) => call(`${SUPABASE_API}${path}`, { headers }, deadline);
  const fail = (what: string, g: Extract<Got, { ok: false }>): Read<SupabaseFacts> =>
    ({ ok: false, connected: true, ...readFailure("Supabase", what, g.status, g.detail) });
  const shape = (what: string): Read<SupabaseFacts> =>
    ({ ok: false, connected: true, ...readFailure("Supabase", what, null, "shape") });

  // The needed reads first, all at once; the extras after, and they may fail.
  const [project, util, disk, autoscale, size] = await Promise.all([
    get(`/v1/projects/${ref}`),
    get(`/v1/projects/${ref}/config/disk/util`),
    get(`/v1/projects/${ref}/config/disk`),
    get(`/v1/projects/${ref}/config/disk/autoscale`),
    call(`${SUPABASE_API}/v1/projects/${ref}/database/query/read-only`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "select pg_database_size(current_database())::bigint as bytes" }),
    }, deadline),
  ]);

  if (!project.ok) return fail("the project", project);
  const slug = (project.data as { organization_slug?: unknown })?.organization_slug;
  if (typeof slug !== "string" || !/^[\w-]+$/.test(slug)) return shape("the project's organization");

  if (!util.ok) return fail("the database disk", util);
  const m = (util.data as { metrics?: Record<string, unknown>; timestamp?: unknown })?.metrics;
  const sizeBytes = num(m?.fs_size_bytes);
  const usedBytes = num(m?.fs_used_bytes);
  // Numbers that can't be right are a failed read, not a reading.
  if (sizeBytes === null || usedBytes === null || !(sizeBytes > 0) || usedBytes < 0 || usedBytes > sizeBytes * 1.01) {
    return shape("the database disk");
  }
  const at = (util.data as { timestamp?: unknown }).timestamp;

  const org = await get(`/v1/organizations/${encodeURIComponent(slug)}`);
  if (!org.ok) return fail("the organization's plan", org);
  const plan = (org.data as { plan?: unknown })?.plan;
  if (typeof plan !== "string" || !plan) return shape("the organization's plan");

  const attrs = disk.ok ? (disk.data as { attributes?: { type?: unknown } })?.attributes : null;
  const maxGb = autoscale.ok ? num((autoscale.data as { max_size_gb?: unknown })?.max_size_gb) : null;

  return {
    ok: true,
    facts: {
      ref,
      plan: plan.toLowerCase(),
      disk: { sizeBytes, usedBytes, at: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null },
      diskType: typeof attrs?.type === "string" ? attrs.type : null,
      autoscaleMaxBytes: maxGb !== null && maxGb > 0 ? maxGb * GiB : null,
      dbBytes: size.ok ? queryBytes(size.data) : null,
    },
  };
}

/** The read-only query's answer: rows as an array, or under `result`. */
export function queryBytes(data: unknown): number | null {
  const rows = Array.isArray(data) ? data
    : data && typeof data === "object" && Array.isArray((data as { result?: unknown }).result) ? (data as { result: unknown[] }).result
    : null;
  const v = num((rows?.[0] as { bytes?: unknown } | undefined)?.bytes);
  return v !== null && v > 0 ? v : null;
}

/** Read R2 totals for the whole Cloudflare account. */
export async function readCloudflareFacts(deadline: number, env: Record<string, string | undefined> = process.env): Promise<Read<CloudflareFacts>> {
  const token = (env.CLOUDFLARE_API_TOKEN ?? "").trim();
  if (!token) return { ok: false, connected: false, reason: "", fix: "" };
  const account = (env.R2_ACCOUNT_ID ?? "").trim();
  if (!/^[0-9a-f]{32}$/i.test(account)) return {
    ok: false, connected: true,
    reason: "R2_ACCOUNT_ID isn't a Cloudflare account ID.",
    fix: "Check R2_ACCOUNT_ID in Vercel (Cloudflare, R2, Account details).",
  };
  const got = await call(`${CLOUDFLARE_API}/accounts/${account}/r2/metrics`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }, deadline);
  if (!got.ok) return { ok: false, connected: true, ...readFailure("Cloudflare", "R2 totals", got.status, got.detail) };
  const facts = cloudflareTotals(got.data);
  if (!facts) return { ok: false, connected: true, ...readFailure("Cloudflare", "R2 totals", null, "shape") };
  return { ok: true, facts };
}

/** Sum the account metrics: stored ("published") objects in both storage
 *  classes, data plus metadata. */
export function cloudflareTotals(data: unknown): CloudflareFacts | null {
  const d = data as { success?: unknown; result?: Record<string, { published?: Record<string, unknown> }> } | null;
  if (!d || d.success === false || !d.result || typeof d.result !== "object") return null;
  const cls = (name: string) => {
    const p = d.result?.[name]?.published;
    if (!p) return { bytes: 0, objects: 0, seen: false };
    return {
      bytes: (num(p.payloadSize) ?? 0) + (num(p.metadataSize) ?? 0),
      objects: num(p.objects) ?? 0,
      seen: true,
    };
  };
  const std = cls("standard");
  const ia = cls("infrequentAccess");
  if (!std.seen && !ia.seen) return null;
  return { bytes: std.bytes + ia.bytes, objects: std.objects + ia.objects, standardBytes: std.bytes };
}

/** Merge a live read with the saved last good one. */
export function mergeRead<T>(
  live: Read<T>,
  saved: { facts: T; readAt: string } | null | undefined,
  failSince: string | null | undefined,
  now: string,
): { read: ProviderRead<T>; save: { facts: T; readAt: string } | null; failSince: string | null } {
  if (live.ok) {
    return {
      read: { connected: true, facts: live.facts, readAt: now, live: true, failure: null },
      save: { facts: live.facts, readAt: now },
      failSince: null,
    };
  }
  if (!live.connected) {
    // No token: nothing is read, and an old reading isn't shown as current.
    return {
      read: { connected: false, facts: null, readAt: null, live: false, failure: null },
      save: saved ?? null,
      failSince: null,
    };
  }
  const since = failSince ?? now;
  return {
    read: {
      connected: true, facts: saved?.facts ?? null, readAt: saved?.readAt ?? null, live: false,
      failure: { reason: live.reason, fix: live.fix, since },
    },
    save: saved ?? null,
    failSince: since,
  };
}

export async function loadSavedFacts(sb: SupabaseClient): Promise<SavedFacts> {
  try {
    const { data } = await sb.from("platform_settings").select("value").eq("key", FACTS_KEY).maybeSingle();
    const v = data?.value;
    return v && typeof v === "object" ? (v as SavedFacts) : {};
  } catch { return {}; }
}

export async function saveFacts(sb: SupabaseClient, value: SavedFacts): Promise<void> {
  try {
    await sb.from("platform_settings").upsert({
      key: FACTS_KEY, value, updated_at: new Date().toISOString(),
    }, { onConflict: "key" });
  } catch { /* the reading still stands; it just isn't kept for next time */ }
}
