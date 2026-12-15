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
//
// The tokens are secrets someone pasted by hand. A saved value is checked
// before any call (tokenFrom), and no words this file returns ever repeat
// any part of one: a failed call is named by its HTTP status, the
// provider's own error line or a short error code, never by the text of an
// exception, which can quote the header that was being sent.
//
// The steps a failure gives are for the copy of the app that is running
// (lib/siteFacts): a preview says to save the token for Preview, not only
// for Production, where it would never reach it.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  badToken, readFailure, type CloudflareFacts, type Gap, type ProviderRead, type Said, type SupabaseFacts, type TokenProblem,
} from "@/lib/storageLimits";
import { siteFacts } from "@/lib/siteFacts";

export const FACTS_KEY = "storage_facts";
const SUPABASE_API = "https://api.supabase.com";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const GiB = 1024 * 1024 * 1024;
/** What the organization read is for, as the failure words name it. */
const PLAN = "the organization's plan";
const SIZE = "the database's size";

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

/** What a token can be made of (the bearer characters of RFC 6750). */
const TOKEN_CHARS = "A-Za-z0-9._~+/-";
const TOKEN = new RegExp(`^[${TOKEN_CHARS}]{20,512}={0,2}$`);
const BEARER = new RegExp(`Bearer\\s+([${TOKEN_CHARS}]{20,512}={0,2})`, "gi");
/** Nothing a provider shows to copy is longer than this. */
const LONGEST_PASTE = 4096;
/** A web address without its https:// (the page a token is made on). Every
 *  character of one can be in a token, so it is told apart by its shape. */
const ADDRESS = /^[\w-]+(\.[\w-]+)+\//;

/** The token inside a saved value. People paste more than the token: quotes
 *  around it, "Bearer" or the variable's name in front, or the whole test
 *  command the provider shows next to it. When exactly one token can be
 *  told apart in there, it is used. Anything else comes back as the kind of
 *  problem, never as any of the text. */
export function tokenFrom(raw: string | undefined): { token: string; problem: null } | { token: null; problem: TokenProblem | "empty" } {
  if ((raw ?? "").length > LONGEST_PASTE) return { token: null, problem: "command" };
  const strip = (v: string) => v.trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  const all = strip(raw ?? "");
  if (!all) return { token: null, problem: "empty" };
  // A name in front: NAME=, token=, export NAME=.
  let v = strip(all.replace(/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_]*\s*=\s*(?=[^=\s])/, ""));
  v = strip(v.replace(/^Bearer\s+/i, ""));
  if (TOKEN.test(v) && !ADDRESS.test(v)) return { token: v, problem: null };
  const inside = new Set<string>();
  for (const m of all.matchAll(BEARER)) inside.add(m[1]);
  if (inside.size === 1) return { token: [...inside][0], problem: null };
  if (/\s/.test(v) || ADDRESS.test(v) || /curl|https?:|authorization|bearer/i.test(v)) return { token: null, problem: "command" };
  return { token: null, problem: v.length < 20 ? "short" : "chars" };
}

/** The saved values that must never show in words the app writes. */
const SECRET_VARS = ["SUPABASE_ACCESS_TOKEN", "CLOUDFLARE_API_TOKEN", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_ACCOUNT_ID", "SUPABASE_SERVICE_ROLE_KEY"] as const;

/** A line of error text from another library, with every saved secret and
 *  every long piece of one taken out (a value pasted wrong can be a whole
 *  command, and an error can quote part of it). */
export function withoutSecrets(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const name of SECRET_VARS) {
    const v = (env[name] ?? "").trim();
    // Whole, then by spaces, quotes and = : , ; (NAME=value, Bearer:value).
    // In any letter case: a host name in an error comes back lower-cased.
    for (const piece of [v, ...v.slice(0, LONGEST_PASTE).split(/[\s"'`=:,;]+/)]) {
      if (piece.length < 8) continue;
      out = out.replace(new RegExp(piece.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), "[hidden]");
    }
  }
  return out.replace(/\s+/g, " ").trim().slice(0, 300);
}

const sameAs = (token: string, ...others: Array<string | undefined>) =>
  others.some((o) => !!o && o.trim() === token);
/** An R2 access key ID or a Cloudflare account ID (32 hex), or an R2 secret (64 hex). */
const HEX_KEY = /^([0-9a-f]{32}|[0-9a-f]{64})$/i;

/** A short code for a call that never got an answer (ENOTFOUND,
 *  ECONNRESET, ...). Only a code: an exception's message can quote the
 *  request, token and all. */
function errorCode(e: unknown): string {
  const of = (x: unknown) => (x && typeof x === "object" ? (x as { code?: unknown }).code : null);
  const code = of((e as { cause?: unknown })?.cause) ?? of(e);
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{2,39}$/.test(code) ? code : "";
}

/** One GET/POST with a time limit and one retry on a timeout, a dropped
 *  connection, 429 or 5xx. Stops early when the deadline is near. */
async function call(url: string, init: RequestInit, deadline: number, secret: string): Promise<Got> {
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
      const failed = { ok: false as const, status: res.status, detail: missingPermissions(data) ?? errorWords(data, secret) };
      if (res.status === 429 || res.status >= 500) retry = failed; else return failed;
    } catch (e) {
      retry = { ok: false, status: null, detail: ctl.signal.aborted ? "timeout" : errorCode(e) };
    } finally {
      clearTimeout(timer);
    }
    if (attempt >= 2 || deadline - Date.now() < 3000) return retry;
    await sleep(1500);
  }
}

/** Supabase names the permissions a refused token lacks. As "missing:a,b",
 *  so the fix can name the rows to set. */
function missingPermissions(data: unknown): string | null {
  const list = data && typeof data === "object" ? (data as { missing_permissions?: unknown }).missing_permissions : null;
  if (!Array.isArray(list)) return null;
  const names = list.filter((p): p is string => typeof p === "string" && /^[a-z_]{3,60}$/.test(p)).slice(0, 8);
  return names.length ? `missing:${names.join(",")}` : null;
}

/** The provider's own error line, on one line, with the token taken out in
 *  case the provider repeated it. */
function errorWords(data: unknown, secret: string): string {
  if (!data || typeof data !== "object") return "";
  const d = data as { message?: unknown; error?: unknown; errors?: Array<{ message?: unknown }> };
  const m = typeof d.message === "string" ? d.message
    : typeof d.error === "string" ? d.error
    : Array.isArray(d.errors) && typeof d.errors[0]?.message === "string" ? d.errors[0].message : "";
  const line = String(m).replace(/\s+/g, " ").trim();
  const said = secret ? line.split(secret).join("the token") : line;
  // A provider can repeat a token cut short or in another letter case: a
  // run that is part of the token is hidden at any length from 8 up, and
  // no error line needs a run of key characters 24 long.
  const inToken = secret.toLowerCase();
  return said.replace(/[A-Za-z0-9_~+=-]{8,}/g, (run) =>
    run.length >= 24 || (inToken && inToken.includes(run.toLowerCase())) ? "[hidden]" : run).slice(0, 160);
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

/** One live read. `gap` is set when the read worked but one part of it
 *  didn't come: the numbers that did are still a reading. */
type Read<T> =
  | { ok: true; facts: T; gap?: Gap | null }
  | ({ ok: false; connected: boolean } & Said);

/** Read this project's plan and disk from Supabase. */
export async function readSupabaseFacts(deadline: number, env: Record<string, string | undefined> = process.env): Promise<Read<SupabaseFacts>> {
  const saved = tokenFrom(env.SUPABASE_ACCESS_TOKEN);
  if (saved.problem === "empty") return { ok: false, connected: false, reason: "", fix: "" };
  const site = siteFacts(env);
  if (saved.problem) return { ok: false, connected: true, ...badToken("Supabase", saved.problem, site) };
  const token = saved.token;
  // A project API key (a JWT, or the newer sb_ keys) is not an access token.
  if (/^(eyJ|sb_secret_|sb_publishable_)/.test(token) || sameAs(token, env.SUPABASE_SERVICE_ROLE_KEY, env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return { ok: false, connected: true, ...badToken("Supabase", "otherkey", site) };
  }
  // A Cloudflare token or R2 key saved here is never sent to Supabase.
  // (Its older tokens have no mark of their own, so a pasted line that
  // names Cloudflare counts too.)
  if (/^cf[ua]t_/.test(token) || HEX_KEY.test(token) || /cloudflare/i.test(env.SUPABASE_ACCESS_TOKEN ?? "")
    || sameAs(token, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_ACCOUNT_ID)) {
    return { ok: false, connected: true, ...badToken("Supabase", "swapped", site) };
  }
  const ref = projectRef(env);
  if (!ref) return {
    ok: false, connected: true,
    reason: "The app can't tell which Supabase project it uses: its Supabase address isn't a supabase.co one.",
    fix: site.kind === "development"
      ? "Set SUPABASE_PROJECT_REF in .env.local to the project's ref (Supabase, Project Settings, General), then restart the app."
      : "Set SUPABASE_PROJECT_REF in Vercel to the project's ref (Supabase, Project Settings, General), then redeploy.",
  };
  const headers = { Authorization: `Bearer ${token}`, Accept: "application/json" };
  const get = (path: string) => call(`${SUPABASE_API}${path}`, { headers }, deadline, token);
  const fail = (what: string, g: Extract<Got, { ok: false }>): Read<SupabaseFacts> =>
    ({ ok: false, connected: true, ...readFailure("Supabase", what, g.status, g.detail, site) });
  const shape = (what: string): Read<SupabaseFacts> =>
    ({ ok: false, connected: true, ...readFailure("Supabase", what, null, "shape", site) });

  // All at once. Only the disk's use is needed; the others may fail (the
  // project read only leads to the plan, which is asked for after).
  const [project, util, disk, autoscale, size] = await Promise.all([
    get(`/v1/projects/${ref}`),
    get(`/v1/projects/${ref}/config/disk/util`),
    get(`/v1/projects/${ref}/config/disk`),
    get(`/v1/projects/${ref}/config/disk/autoscale`),
    call(`${SUPABASE_API}/v1/projects/${ref}/database/query/read-only`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ query: "select pg_database_size(current_database())::bigint as bytes" }),
    }, deadline, token),
  ]);

  // The disk is the reading. The project read is only the way to the plan,
  // so when it alone fails the disk still stands. (A token that is turned
  // down fails the disk read too, and says so.)
  if (!util.ok) return fail("the database disk", util);
  const m = (util.data as { metrics?: Record<string, unknown>; timestamp?: unknown })?.metrics;
  const sizeBytes = num(m?.fs_size_bytes);
  const usedBytes = num(m?.fs_used_bytes);
  // Numbers that can't be right are a failed read, not a reading.
  if (sizeBytes === null || usedBytes === null || !(sizeBytes > 0) || usedBytes < 0 || usedBytes > sizeBytes * 1.01) {
    return shape("the database disk");
  }
  const at = (util.data as { timestamp?: unknown }).timestamp;

  // The plan comes from the organization, which a token can be kept out of
  // while it still reads the project. The disk is the limit that stops
  // work, so it stands as a reading without the plan; the plan is then
  // unknown (never guessed) and the reading says what is missing.
  const slug = project.ok ? (project.data as { organization_slug?: unknown })?.organization_slug : null;
  const org = typeof slug === "string" && /^[\w-]+$/.test(slug) ? await get(`/v1/organizations/${encodeURIComponent(slug)}`) : null;
  const named = org?.ok ? (org.data as { plan?: unknown })?.plan : null;
  const plan = typeof named === "string" && named ? named.toLowerCase() : null;
  // The call the plan stopped at, when one was refused or failed.
  const planStop = !project.ok ? project : org && !org.ok ? org : null;
  const dbBytes = size.ok ? queryBytes(size.data) : null;
  // On the free plan the 500 MB quota is checked by the database's size,
  // so a reading without it has a hole too. On a paid plan it is only a
  // line of detail, and nothing is said.
  const gap: Gap | null = !plan
    ? { what: "plan", ...(planStop ? readFailure("Supabase", PLAN, planStop.status, planStop.detail, site) : readFailure("Supabase", PLAN, null, "shape", site)) }
    : plan === "free" && dbBytes === null
      ? { what: "size", ...(size.ok ? readFailure("Supabase", SIZE, null, "shape", site) : readFailure("Supabase", SIZE, size.status, size.detail, site)) }
      : null;

  const attrs = disk.ok ? (disk.data as { attributes?: { type?: unknown } })?.attributes : null;
  const maxGb = autoscale.ok ? num((autoscale.data as { max_size_gb?: unknown })?.max_size_gb) : null;

  return {
    ok: true,
    gap,
    facts: {
      ref,
      plan,
      disk: { sizeBytes, usedBytes, at: typeof at === "string" && !Number.isNaN(Date.parse(at)) ? new Date(at).toISOString() : null },
      diskType: typeof attrs?.type === "string" ? attrs.type : null,
      autoscaleMaxBytes: maxGb !== null && maxGb > 0 ? maxGb * GiB : null,
      dbBytes,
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
  const saved = tokenFrom(env.CLOUDFLARE_API_TOKEN);
  if (saved.problem === "empty") return { ok: false, connected: false, reason: "", fix: "" };
  const site = siteFacts(env);
  if (saved.problem) return { ok: false, connected: true, ...badToken("Cloudflare", saved.problem, site) };
  const token = saved.token;
  // The R2 access key ID (32 hex), its secret (64 hex) and the account ID
  // (32 hex) sit next to the token in Cloudflare, and none of them is one.
  if (HEX_KEY.test(token) || sameAs(token, env.R2_ACCESS_KEY_ID, env.R2_SECRET_ACCESS_KEY, env.R2_ACCOUNT_ID)) {
    return { ok: false, connected: true, ...badToken("Cloudflare", "otherkey", site) };
  }
  // A Supabase token or key saved here is never sent to Cloudflare.
  if (/^(sbp_|eyJ|sb_secret_|sb_publishable_)/.test(token) || /supabase/i.test(env.CLOUDFLARE_API_TOKEN ?? "")
    || sameAs(token, env.SUPABASE_SERVICE_ROLE_KEY, env.NEXT_PUBLIC_SUPABASE_ANON_KEY)) {
    return { ok: false, connected: true, ...badToken("Cloudflare", "swapped", site) };
  }
  const account = (env.R2_ACCOUNT_ID ?? "").trim();
  if (!/^[0-9a-f]{32}$/i.test(account)) return {
    ok: false, connected: true,
    reason: "R2_ACCOUNT_ID isn't a Cloudflare account ID.",
    fix: `Check R2_ACCOUNT_ID in ${site.kind === "development" ? ".env.local" : "Vercel"} (Cloudflare, R2, Account details).`,
  };
  const got = await call(`${CLOUDFLARE_API}/accounts/${account}/r2/metrics`,
    { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } }, deadline, token);
  if (!got.ok) return { ok: false, connected: true, ...readFailure("Cloudflare", "R2 totals", got.status, got.detail, site) };
  const facts = cloudflareTotals(got.data);
  if (!facts) return { ok: false, connected: true, ...readFailure("Cloudflare", "R2 totals", null, "shape", site) };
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
      read: { connected: true, facts: live.facts, readAt: now, live: true, failure: null, gap: live.gap ?? null },
      save: { facts: live.facts, readAt: now },
      failSince: null,
    };
  }
  if (!live.connected) {
    // No token: nothing is read, and an old reading isn't shown as current.
    return {
      read: { connected: false, facts: null, readAt: null, live: false, failure: null, gap: null },
      save: saved ?? null,
      failSince: null,
    };
  }
  const since = failSince ?? now;
  return {
    read: {
      connected: true, facts: saved?.facts ?? null, readAt: saved?.readAt ?? null, live: false,
      failure: {
        reason: live.reason, fix: live.fix, since,
        ...(live.steps ? { steps: live.steps } : {}), ...(live.after ? { after: live.after } : {}),
      },
      gap: null,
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
