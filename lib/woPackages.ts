// lib/woPackages.ts - work order packages: the workspace's kit and each
// project's packages.
//
// The kit is uploaded once and serves every project: a cover sheet and a
// contents page (both optional: the app draws clean ones), and the blank
// quality forms (flange log, hydro test, vessel closure, exchanger
// closure...), each saying which equipment it's for. A package per piece of
// equipment (its work orders together) is drafted from the kit in one go:
// cover, contents, the forms its equipment needs, its drawings. The planner
// adds photos or drawings, drags the order, approves and prints. Signed
// forms come back (scanned on a phone, uploaded, or sent through a link)
// and take the blank's place. Filing writes the finished PDF to the
// project's network folder and keeps only the path: the working copies are
// deleted.
//
// Where it's kept: workspace settings rows (org_configurations), the kit
// under "package_kit" and each project's packages under
// "wo_packages:<projectId>", so nothing new is needed in the database.
// Saves read the latest first and write only if nobody saved in between
// (else they retry on the fresh copy), so two people don't undo each other.

import { supabase } from "@/lib/supabase";
import { keepLoaded } from "@/lib/warmLoads";
import { EMPTY_KIT, EMPTY_PROJECT_PACKAGES, KIT_KEY, draftGroups, packagesKey, type PackageKit, type ProjectPackages, type WoPackage } from "@/lib/woPackagesCore";

export * from "@/lib/woPackagesCore";

// ── Reading and saving ───────────────────────────────────────

// The last copy of each row this page read or wrote, with its time: a save
// starts from it (one trip to the database, not two) and only reads again
// when someone saved in between. Dec 10: every edit waited for a read, a
// write and then a reload of everything, so rows snapped back and jumped.
const lastSeen = new Map<string, { data: unknown; updatedAt: string | null }>();
const seenKey = (orgId: string, key: string) => `${orgId}|${key}`;

export async function readConfig<T>(orgId: string, key: string): Promise<{ data: T | null; updatedAt: string | null }> {
  const { data, error } = await supabase.from("org_configurations").select("data, updated_at").eq("org_id", orgId).eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);
  const row = data as { data?: T | null; updated_at?: string | null } | null;
  const out = { data: row?.data ?? null, updatedAt: row?.updated_at ?? null };
  if (out.data !== null) lastSeen.set(seenKey(orgId, key), out);
  return out;
}

/** Change a settings row from its latest copy; if someone saved in between,
 *  do it again on theirs (up to 4 times). The first try starts from the copy
 *  this page last read or wrote, and the write only lands if it still is
 *  the latest. */
export async function mutateConfig<T>(orgId: string, key: string, empty: T, fn: (cur: T) => T): Promise<T> {
  const sk = seenKey(orgId, key);
  for (let attempt = 0; attempt < 5; attempt++) {
    const hint = attempt === 0 ? lastSeen.get(sk) : undefined;
    const { data, updatedAt } = hint && hint.updatedAt ? { data: hint.data as T | null, updatedAt: hint.updatedAt } : await readConfig<T>(orgId, key);
    const next = fn(data ?? empty);
    const now = new Date().toISOString();
    if (updatedAt === null && data === null) {
      const { error } = await supabase.from("org_configurations").insert({ org_id: orgId, key, data: next, updated_at: now });
      if (!error) { lastSeen.set(sk, { data: next, updatedAt: now }); return next; }
      if (!/duplicate|unique|23505/i.test(error.message + (error.code ?? ""))) throw new Error(error.message);
      continue; // someone made it first: do it again on theirs
    }
    const q = supabase.from("org_configurations").update({ data: next, updated_at: now }).eq("org_id", orgId).eq("key", key);
    const { data: rows, error } = await (updatedAt ? q.eq("updated_at", updatedAt) : q.is("updated_at", null)).select("key");
    if (error) throw new Error(error.message);
    if ((rows ?? []).length) { lastSeen.set(sk, { data: next, updatedAt: now }); return next; }
    lastSeen.delete(sk); // someone saved in between: read theirs
  }
  throw new Error("Someone else kept saving these packages. Try again in a moment.");
}

export async function loadKit(orgId: string): Promise<PackageKit> {
  const { data } = await readConfig<PackageKit>(orgId, KIT_KEY);
  return { ...EMPTY_KIT, ...(data ?? {}), forms: data?.forms ?? [] };
}
export function updateKit(orgId: string, by: string | undefined, fn: (k: PackageKit) => PackageKit): Promise<PackageKit> {
  return mutateConfig(orgId, KIT_KEY, EMPTY_KIT, (k) => ({ ...fn({ ...EMPTY_KIT, ...k, forms: k.forms ?? [] }), updatedAt: new Date().toISOString(), updatedBy: by }));
}

// Everything on the page that shows packages (the list, the glance, the
// scans card, the builder) reads them when one changes: one read for all of
// them, and the copy a save just wrote is handed out without reading at all.
const reading = new Map<string, Promise<ProjectPackages>>();
const justSaved = new Map<string, { at: number; data: ProjectPackages }>();
const JUST_SAVED_MS = 4000;
/** Where a project's packages, as last read or saved here, are kept
 *  (lib/warmLoads; signing out forgets them): a card opened again draws
 *  from them at once while it reads afresh. */
export const packagesKept = (orgId: string, projectId: string) => `packages:${orgId}|${projectId}`;
const fullPackages = (data: ProjectPackages | null): ProjectPackages => ({ ...EMPTY_PROJECT_PACKAGES, ...(data ?? {}), packages: data?.packages ?? {} });

export async function loadPackages(orgId: string, projectId: string): Promise<ProjectPackages> {
  const k = seenKey(orgId, packagesKey(projectId));
  const fresh = justSaved.get(k);
  if (fresh && Date.now() - fresh.at < JUST_SAVED_MS) return fresh.data;
  let p = reading.get(k);
  if (!p) {
    p = readConfig<ProjectPackages>(orgId, packagesKey(projectId)).then(({ data }) => { const all = fullPackages(data); keepLoaded(packagesKept(orgId, projectId), all); return all; }).finally(() => reading.delete(k));
    reading.set(k, p);
  }
  return p;
}
export async function updatePackages(orgId: string, projectId: string, fn: (p: ProjectPackages) => ProjectPackages): Promise<ProjectPackages> {
  const next = await mutateConfig(orgId, packagesKey(projectId), EMPTY_PROJECT_PACKAGES, (p) => fn(fullPackages(p)));
  const all = fullPackages(next);
  justSaved.set(seenKey(orgId, packagesKey(projectId)), { at: Date.now(), data: all });
  keepLoaded(packagesKept(orgId, projectId), all);
  return next;
}
/** Read the packages from the database again, whatever this page last saw
 *  (a scan sent from the field, a save on another computer). */
export function forgetPackages(orgId: string, projectId: string) {
  const k = seenKey(orgId, packagesKey(projectId));
  justSaved.delete(k);
}
/** One package changed (stamped with when). */
export function updatePackage(orgId: string, projectId: string, key: string, fn: (p: WoPackage) => WoPackage): Promise<ProjectPackages> {
  return updatePackages(orgId, projectId, (all) => {
    const cur = all.packages[key];
    if (!cur) throw new Error("That package isn't there any more. Refresh the page.");
    return { ...all, packages: { ...all.packages, [key]: { ...fn(cur), updatedAt: new Date().toISOString() } } };
  });
}


/** Build every package the scope doesn't have yet, from the kit. Returns
 *  the work orders now in a package (for marking them on the scope). */
export async function draftMissing(orgId: string, projectId: string, groups: Map<string, import("@/lib/woIntake").ScopeWO[]>, kit: PackageKit): Promise<string[]> {
  // The rule is draftGroups (lib/woPackagesCore, tested): no draft over a
  // package that is there, or over an attached file. The change can be run
  // again (someone else saved in between), so `made` is the last run's.
  let made: string[] = [];
  await updatePackages(orgId, projectId, (p) => {
    const d = draftGroups(p.packages, groups, kit);
    made = d.made;
    return { ...p, packages: d.packages };
  });
  return made;
}
