// packageSync - a project's packages against its work order list as it is
// now. The list can come in again at any time with work orders added,
// dropped or moved to other equipment. Each package keeps who it is: it
// goes with the group that shares the most of its work orders, never by
// whichever number happens to sort first. A draft takes the new work
// orders as they come (its cover, title, contents and bill of materials go
// by them); what changed stays marked on it until someone has looked,
// with the pages that change calls for. An approved or printed package
// keeps what was approved until someone updates it. A package none of
// whose work orders is in the list any more is said, to delete.

import { isTypedItem, packageGroups, type ScopeWO } from "@/lib/woIntake";
import { formsFor, groupProfile, type KitForm, type PackageKit, type PkgItem, type ProjectPackages, type WoPackage } from "@/lib/woPackagesCore";

/** The project's packages by their groups in the list: one group per piece
 *  of equipment and kind of work (lib/woIntake packageGroups), keyed by the
 *  package it already has, else by its first work order. */
export function groupsWithPackages(items: ScopeWO[], packages: Record<string, WoPackage> = {}): Map<string, ScopeWO[]> {
  const groups = [...packageGroups(items).values()];
  const built = Object.values(packages);
  const keyOf = new Map<number, string>();
  if (built.length) {
    // Each package scored against each group it shares work orders with:
    // the most shared first, then the group holding its own number.
    const covers = new Map(built.map((p) => [p.key, new Set([p.key, ...p.wos])]));
    const pairs: Array<{ gi: number; key: string; n: number; own: boolean }> = [];
    groups.forEach((g, gi) => {
      for (const p of built) {
        const s = covers.get(p.key)!;
        const n = g.reduce((k, x) => k + (s.has(x.wo) ? 1 : 0), 0);
        if (n) pairs.push({ gi, key: p.key, n, own: g.some((x) => x.wo === p.key) });
      }
    });
    pairs.sort((a, b) => b.n - a.n || Number(b.own) - Number(a.own) || a.gi - b.gi);
    const taken = new Set<string>();
    for (const q of pairs) if (!keyOf.has(q.gi) && !taken.has(q.key)) { keyOf.set(q.gi, q.key); taken.add(q.key); }
  }
  const out = new Map<string, ScopeWO[]>();
  groups.forEach((g, gi) => {
    // A group without a package: its first number no other package goes by.
    const k = keyOf.get(gi) ?? (g.find((x) => !packages[x.wo] && !out.has(x.wo)) ?? g.find((x) => !out.has(x.wo)) ?? g[0]).wo;
    out.set(k, g);
  });
  return out;
}

/** Packages built and approved, counted from the packages themselves (the
 *  marks on the list's rows say it only for packages attached as files).
 *  One per group in the list: built when it has a package (or the list
 *  says it has one), approved once that package is past draft. */
export function packageCountsLive(items: ScopeWO[], packages?: Record<string, WoPackage> | null): { total: number; built: number; approved: number } {
  const groups = groupsWithPackages(items, packages ?? {});
  let built = 0, approved = 0;
  for (const [key, g] of groups) {
    const p = packages?.[key];
    if (p || g.some((x) => x.pkg || x.drafted)) built++;
    if (p ? p.status !== "draft" : g.length > 0 && g.every((x) => x.approved)) approved++;
  }
  return { total: groups.size, built, approved };
}

/** Each work order's package key (see groupsWithPackages). */
export function packageKeyOf(items: ScopeWO[], packages: Record<string, WoPackage> = {}): Map<string, string> {
  const m = new Map<string, string>();
  for (const [k, g] of groupsWithPackages(items, packages)) for (const x of g) m.set(x.wo, k);
  return m;
}

const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const sameSet = (a: string[], b: string[]) => a.length === b.length && new Set([...a, ...b]).size === a.length;

/** Drafts brought to the list as it is now: their work orders, equipment
 *  and jobs, with what changed marked. Approved and printed packages are
 *  left as they are (see packageChanges). The same list again changes
 *  nothing. */
export function syncPackages(all: ProjectPackages, items: ScopeWO[], at = new Date().toISOString()): { next: ProjectPackages; changed: string[] } {
  const changed: string[] = [];
  const packages = { ...all.packages };
  for (const [key, g] of groupsWithPackages(items, all.packages)) {
    const pkg = packages[key];
    if (!pkg || pkg.status !== "draft") continue;
    const prof = groupProfile(g);
    const wosMoved = !sameSet(pkg.wos, prof.wos);
    if (!wosMoved && sameList(pkg.wos, prof.wos) && pkg.equipment === prof.equipment && pkg.description === prof.description) continue;
    const was = pkg.listChange?.was ?? pkg.wos;
    // Back to the work orders it had: nothing to look at.
    const mark = !wosMoved ? pkg.listChange : sameSet(was, prof.wos) ? undefined : { at, was };
    const { listChange: _old, ...rest } = pkg;
    void _old;
    packages[key] = { ...rest, ...prof, ...(mark ? { listChange: mark } : {}), updatedAt: at };
    changed.push(key);
  }
  return { next: changed.length ? { ...all, packages } : all, changed };
}

export interface PackageChange {
  key: string;
  pkg: WoPackage;
  /** Its work orders in the list now; null when none of them is. */
  group: ScopeWO[] | null;
  /** Work orders on the list now that it didn't have. */
  added: string[];
  /** Work orders it had that aren't on the list now (or went to other equipment). */
  dropped: string[];
  /** The package already lists the new work orders (a draft). */
  applied: boolean;
  /** Kit forms the added work calls for that it doesn't have. */
  addForms: KitForm[];
  /** Kit forms on it that no work order on it calls for now (blank ones). */
  dropForms: PkgItem[];
}

/** Every package the list has changed since someone last looked: drafts
 *  brought up to date and still marked, approved or printed ones whose
 *  work orders moved, and ones with no work order left (not filed ones). */
export function packageChanges(all: ProjectPackages, items: ScopeWO[], kit?: PackageKit | null): PackageChange[] {
  const out: PackageChange[] = [];
  const groups = groupsWithPackages(items, all.packages);
  const byWo = new Map(items.map((x) => [x.wo, x]));
  for (const pkg of Object.values(all.packages)) {
    // Filed is the record: the list after it doesn't change it.
    if (pkg.status === "filed") continue;
    const g = groups.get(pkg.key) ?? null;
    const now = g ? g.filter((x) => !isTypedItem(x.wo)).map((x) => x.wo) : [];
    const was = pkg.listChange?.was ?? pkg.wos;
    const added = now.filter((w) => !was.includes(w));
    const dropped = was.filter((w) => !now.includes(w));
    if (g && !added.length && !dropped.length) continue;
    const applied = !!g && sameSet(pkg.wos, now);
    const have = new Set(pkg.items.map((i) => i.formId).filter(Boolean));
    const addForms = kit && added.length
      ? formsFor(kit, added.map((w) => byWo.get(w)).filter((x): x is ScopeWO => !!x)).filter((f) => f.for.length && !have.has(f.id))
      : [];
    const calledFor = new Set(kit && g ? formsFor(kit, g).map((f) => f.id) : []);
    const dropForms = kit && g && dropped.length
      ? pkg.items.filter((i) => i.kind === "form" && i.formId && !i.signed && kit.forms.some((f) => f.id === i.formId && f.for.length) && !calledFor.has(i.formId))
      : [];
    out.push({ key: pkg.key, pkg, group: g, added, dropped, applied, addForms, dropForms });
  }
  return out;
}

/** "WO 400101, 400102" (or the equipment when it lists none). */
export const packageName = (p: Pick<WoPackage, "wos" | "equipment">) => (p.wos.length ? `WO ${p.wos.join(", ")}` : p.equipment);

/** The change in a few words: "+ WO 400105, − WO 400102". */
export function changeWords(c: Pick<PackageChange, "added" | "dropped" | "group">): string {
  if (!c.group) return "No work order left in the list";
  return [c.added.length ? `+ WO ${c.added.join(", ")}` : "", c.dropped.length ? `− WO ${c.dropped.join(", ")}` : ""].filter(Boolean).join(", ");
}

/** What a printed copy is missing: the work orders the list added or
 *  dropped since it was printed (null when the print is up to date, or the
 *  package isn't out in the field). Updated to the new list and printed
 *  again since: that print has it. */
export function printedCopyChange(pkg: WoPackage, c: PackageChange | undefined): { added: string[]; dropped: string[]; gone: boolean } | null {
  if (pkg.status !== "issued" || !c || (!c.added.length && !c.dropped.length)) return null;
  if (c.applied && pkg.listChange && pkg.issuedAt && pkg.issuedAt > pkg.listChange.at) return null;
  return { added: c.added, dropped: c.dropped, gone: !c.group };
}
