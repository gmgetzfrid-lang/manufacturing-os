// lib/packageReturnsServer.ts - the server side of work order package
// returns (server only: it holds the service key).
//
// Two ways in, both without an account:
//   * a package's own code, printed as the QR on its cover: opens that one
//     package and nothing else. The code is the returns link's id, the
//     package's key and a signature only this server can make, so it can't
//     be guessed or edited into another package.
//   * a contractor's returns link (/submit/<token>, an intake link with
//     purpose "package-returns"): the project's packages that are out in the
//     field.
//   * on a computer, the short code printed under the cover QR (the work
//     order and 6 letters and numbers, typed at <site>/r): it stands for the
//     package's own code, so it opens that one package and nothing else.
// Either way: sending only, and the package's blank forms to fill in.
// Nothing can be deleted or browsed, and nothing sent can be downloaded.

import { createHmac, timingSafeEqual } from "crypto";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { EMPTY_PROJECT_PACKAGES, packagesKey, type ProjectPackages, type ReturnsSettings, type WoPackage } from "@/lib/woPackagesCore";

export const RETURNS_PURPOSE = "package-returns";

// The QR codes on printed packages are signed. PACKAGE_CODE_SECRET, when set,
// signs new ones (so rotating the database key never breaks a printout);
// codes signed before it was set (with the database key) still open.
const keyed = (k: string) => createHmac("sha256", k).update("wo-package-codes/v1").digest();
const secrets = () => [process.env.PACKAGE_CODE_SECRET, process.env.SUPABASE_SERVICE_ROLE_KEY].filter((k): k is string => !!k && !!k.trim()).map(keyed);
const secret = () => secrets()[0] ?? keyed("dev-only");
const b64url = (b: Buffer) => b.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
// Version 1 (the first prints) signs "link|key"; later versions (after
// "Stop the QR") sign "link|key|v<n>" and add ".<n>" to the code.
const signWith = (s: Buffer, linkId: string, key: string, v = 1) => b64url(createHmac("sha256", s).update(v > 1 ? `${linkId}|${key}|v${v}` : `${linkId}|${key}`).digest()).slice(0, 22);
const sign = (linkId: string, key: string, v = 1) => signWith(secret(), linkId, key, v);

/** The code for a package's QR: link id, package key, signature (and its version, after the first). */
export function packageCode(linkId: string, key: string, version = 1): string {
  const v = Math.max(1, Math.floor(version));
  return `${linkId.replace(/-/g, "")}.${b64url(Buffer.from(key, "utf8"))}.${sign(linkId, key, v)}${v > 1 ? `.${v}` : ""}`;
}

/** A package code read back, or null when it isn't one this server made. */
export function readPackageCode(code: string): { linkId: string; key: string; version: number } | null {
  const m = /^([0-9a-f]{32})\.([A-Za-z0-9_-]{1,120})\.([A-Za-z0-9_-]{22})(?:\.(\d{1,4}))?$/.exec(code.trim());
  if (!m) return null;
  const h = m[1];
  const linkId = `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  let key: string;
  try { key = Buffer.from(m[2].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"); } catch { return null; }
  const version = m[4] ? Number(m[4]) : 1;
  if (!Number.isInteger(version) || version < 1) return null;
  const got = Buffer.from(m[3]);
  const all = secrets();
  const ok = (all.length ? all : [keyed("dev-only")]).some((sec) => { const want = Buffer.from(signWith(sec, linkId, key, version)); return want.length === got.length && timingSafeEqual(want, got); });
  return ok ? { linkId, key, version } : null;
}

// ─── The short code for a computer ───────────────────────────────────────
// "301470-K7Q4MD": the package's key, then 6 letters and numbers only this
// server can make for that package's code (its link, key and QR version).
// Crockford's letters: no I, L, O or U, so it reads back from paper; I and
// L are read as 1 and O as 0.
const CROCK = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const deskWith = (s: Buffer, linkId: string, key: string, v: number): string => {
  const h = createHmac("sha256", s).update(`desk|${linkId}|${key}|v${v}`).digest();
  let out = "", acc = 0, bits = 0, i = 0;
  while (out.length < 6) {
    if (bits < 5) { acc = ((acc << 8) | h[i++]) & 0xffff; bits += 8; }
    out += CROCK[(acc >> (bits - 5)) & 31];
    bits -= 5;
  }
  return out;
};
/** Keys a person can type get a computer code (work order numbers do). */
export const deskable = (key: string) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(key);

/** The short code printed under a package's cover QR, or null for a key no one could type. */
export function deskCode(linkId: string, key: string, version = 1): string | null {
  return deskable(key) ? `${key}-${deskWith(secret(), linkId, key, Math.max(1, Math.floor(version)))}` : null;
}

/** A short code as typed: spaces and the dash are optional, any case. */
export function readDeskCode(input: string): { key: string; check: string } | null {
  const s = String(input ?? "").replace(/\s+/g, "");
  if (s.length < 7 || s.length > 60) return null;
  const check = s.slice(-6).toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
  if (![...check].every((c) => CROCK.includes(c))) return null;
  const key = s.slice(0, -6).replace(/[-_.]+$/, "");
  return deskable(key) ? { key, check } : null;
}

const MAX_QR_VERSION = 20;
/** The package code a short code stands for: the projects with a package
 *  by that key, their returns links, every QR version. Null when none. */
export async function openDeskCode(input: string): Promise<{ code: string } | null> {
  const d = readDeskCode(input);
  if (!d) return null;
  const want = Buffer.from(d.check);
  const all = secrets();
  // The key as typed, then in capitals (a work order "A-301470" typed in small letters).
  for (const key of [...new Set([d.key, d.key.toUpperCase()])]) {
    const { data: rows } = await supabaseAdmin.from("org_configurations").select("key")
      .like("key", "wo_packages:%").contains("data", { packages: { [key]: {} } }).limit(20);
    const projects = [...new Set(((rows ?? []) as Array<{ key: string }>).map((r) => r.key.slice("wo_packages:".length)).filter((id) => /^[0-9a-f-]{36}$/i.test(id)))];
    if (!projects.length) continue;
    const { data: links } = await supabaseAdmin.from("project_intake_links").select("id")
      .in("project_id", projects).eq("purpose", RETURNS_PURPOSE).is("revoked_at", null).limit(50);
    for (const l of (links ?? []) as Array<{ id: string }>) {
      for (let v = 1; v <= MAX_QR_VERSION; v++) {
        const hit = (all.length ? all : [keyed("dev-only")]).some((sec) => timingSafeEqual(Buffer.from(deskWith(sec, l.id, key, v)), want));
        if (hit) return { code: packageCode(l.id, key, v) };
      }
    }
  }
  return null;
}

export interface ReturnsLink { id: string; org_id: string; project_id: string; company_name: string; expires_at: string | null; revoked_at: string | null; purpose?: string | null }

/** The link behind a code or a token, if it's live and is a returns link. */
export async function openReturns(input: { code?: string | null; token?: string | null }): Promise<{ link: ReturnsLink; only: string | null; version: number | null } | { error: string; status: number }> {
  let linkQ;
  let only: string | null = null;
  let version: number | null = null;
  if (input.code) {
    if (input.code.length > 200) return { error: "This code isn't valid. Scan the QR on the package's cover again.", status: 404 };
    const c = readPackageCode(input.code);
    if (!c) return { error: "This code isn't valid. Scan the QR on the package's cover again.", status: 404 };
    only = c.key;
    version = c.version;
    linkQ = supabaseAdmin.from("project_intake_links").select("id, org_id, project_id, company_name, expires_at, revoked_at, purpose").eq("id", c.linkId).maybeSingle();
  } else if (input.token && /^[A-Za-z0-9_-]{16,128}$/.test(input.token)) {
    linkQ = supabaseAdmin.from("project_intake_links").select("id, org_id, project_id, company_name, expires_at, revoked_at, purpose").eq("token", input.token).maybeSingle();
  } else return { error: "This link isn't valid.", status: 400 };
  const { data } = await linkQ;
  const link = data as ReturnsLink | null;
  if (!link || link.purpose !== RETURNS_PURPOSE) return { error: "This link wasn't found. Check it was copied in full.", status: 404 };
  if (link.revoked_at) return { error: "This link has been turned off. Ask your project contact for a new one.", status: 410 };
  if (link.expires_at && Date.parse(link.expires_at) < Date.now()) return { error: "This link has expired. Ask your project contact for a new one.", status: 410 };
  return { link, only, version };
}

export async function readPackagesAdmin(orgId: string, projectId: string): Promise<{ data: ProjectPackages; updatedAt: string | null }> {
  const { data } = await supabaseAdmin.from("org_configurations").select("data, updated_at").eq("org_id", orgId).eq("key", packagesKey(projectId)).maybeSingle();
  const row = data as { data?: ProjectPackages | null; updated_at?: string | null } | null;
  const d = row?.data ?? null;
  return { data: { ...EMPTY_PROJECT_PACKAGES, ...(d ?? {}), packages: d?.packages ?? {} }, updatedAt: row?.updated_at ?? null };
}

/** One package changed from its latest copy (retried when someone saved in between). */
export async function updatePackageAdmin(orgId: string, projectId: string, key: string, fn: (p: WoPackage) => WoPackage): Promise<WoPackage> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, updatedAt } = await readPackagesAdmin(orgId, projectId);
    const cur = data.packages[key];
    if (!cur) throw new Error("That package isn't there any more.");
    const now = new Date().toISOString();
    const next = { ...fn(cur), updatedAt: now };
    const all: ProjectPackages = { ...data, packages: { ...data.packages, [key]: next } };
    const q = supabaseAdmin.from("org_configurations").update({ data: all, updated_at: now }).eq("org_id", orgId).eq("key", packagesKey(projectId));
    const { data: rows, error } = await (updatedAt ? q.eq("updated_at", updatedAt) : q.is("updated_at", null)).select("key");
    if (error) throw new Error(error.message);
    if ((rows ?? []).length) return next;
  }
  throw new Error("The package kept changing. Try again in a moment.");
}

/** The project's settings for scans from outside, changed from their latest copy. */
export async function updateReturnsSettingsAdmin(orgId: string, projectId: string, fn: (r: ReturnsSettings) => ReturnsSettings): Promise<ReturnsSettings> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data: row } = await supabaseAdmin.from("org_configurations").select("data, updated_at").eq("org_id", orgId).eq("key", packagesKey(projectId)).maybeSingle();
    const cur = (row as { data?: ProjectPackages | null; updated_at?: string | null } | null);
    const now = new Date().toISOString();
    if (!cur) {
      const returns = fn({});
      const { error } = await supabaseAdmin.from("org_configurations").insert({ org_id: orgId, key: packagesKey(projectId), data: { ...EMPTY_PROJECT_PACKAGES, returns }, updated_at: now });
      if (!error) return returns;
      continue; // someone made it in between
    }
    const data = { ...EMPTY_PROJECT_PACKAGES, ...(cur.data ?? {}), packages: cur.data?.packages ?? {} };
    const returns = fn(data.returns ?? {});
    const q = supabaseAdmin.from("org_configurations").update({ data: { ...data, returns }, updated_at: now }).eq("org_id", orgId).eq("key", packagesKey(projectId));
    const { data: rows, error } = await (cur.updated_at ? q.eq("updated_at", cur.updated_at) : q.is("updated_at", null)).select("key");
    if (error) throw new Error(error.message);
    if ((rows ?? []).length) return returns;
  }
  throw new Error("The settings kept changing. Try again in a moment.");
}

/** Packages a returns link may see: one (a package's own code), or the
 *  project's packages that are out in the field (approved or printed). */
export function visiblePackages(all: ProjectPackages, only: string | null): WoPackage[] {
  const list = Object.values(all.packages);
  if (only) return list.filter((p) => p.key === only && p.status !== "filed");
  return list.filter((p) => p.status === "approved" || p.status === "issued").sort((a, b) => (a.equipment ?? "").localeCompare(b.equipment ?? "") || a.key.localeCompare(b.key));
}
