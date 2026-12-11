// scopeTally - the scope's numbers said with what they count, the same way
// on the Unit at a glance card and the work order list: "34 work orders on
// 21 pieces of equipment, 21 packages", never a bare 34. And the one pick
// of unit and equipment type the two share: picked in either, both follow.

import { NONE, typeLabel } from "@/lib/woClass";
import type { Codebook } from "@/lib/codebook";

type Wo = { wo: string; equipment?: string; tag?: string; category?: string };

/** A work order's piece of equipment (a typed job with none is its own). */
export const equipmentOf = (x: Wo): string => x.equipment || x.tag || `wo:${x.wo}`;

export interface Tally { wos: number; equipment: number; packages: number }

/** Work orders, pieces of equipment and packages in a list. `pkgOf` gives
 *  a work order's package (shared by the work orders on one exchanger). */
export function tally(list: Wo[], pkgOf?: (wo: string) => string | undefined): Tally {
  const eq = new Set<string>(), pk = new Set<string>();
  for (const x of list) { eq.add(equipmentOf(x)); pk.add(pkgOf?.(x.wo) ?? x.wo); }
  return { wos: list.length, equipment: eq.size, packages: pk.size };
}

const n = (k: number, one: string, many: string) => `${k} ${k === 1 ? one : many}`;

/** "34 work orders on 21 pieces of equipment, 21 packages" (`of`: "34 of
 *  69 work orders ..."; `packages` false leaves them out; `short`: "WOs"). */
export function tallyWords(t: Tally, o: { of?: number; packages?: boolean; short?: boolean } = {}): string {
  const wos = o.of != null ? `${t.wos} of ${n(o.of, "work order", "work orders")}` : n(t.wos, o.short ? "WO" : "work order", o.short ? "WOs" : "work orders");
  const eq = `on ${n(t.equipment, "piece", "pieces")} of equipment`;
  return [`${wos} ${eq}`, o.packages === false ? "" : n(t.packages, "package", "packages")].filter(Boolean).join(", ");
}

/** An equipment type's name wherever it's picked: the codebook's, else
 *  its code with what the list calls that work ("Type 46 (Maint)"). */
export function typeName(code: string, book: Codebook, list: Wo[]): string {
  if (code === NONE) return "No type set";
  const named = book.equipmentTypes.find((t) => t.code === code)?.label;
  if (named) return named;
  const count = new Map<string, number>();
  for (const x of list) if (x.category) count.set(x.category, (count.get(x.category) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? `${typeLabel(code, book)} (${top})` : typeLabel(code, book);
}

// The shared pick, kept while you're in the app.
export const SCOPE_PICK = "mfgos:scope-pick";
export interface ScopePick { units: string[]; types: string[] }
const keyOf = (projectId: string) => `mfgos:scope-class:${projectId}`;

export function readScopePick(projectId: string): ScopePick {
  try {
    const v = JSON.parse(window.sessionStorage.getItem(keyOf(projectId)) ?? "null") as { units?: unknown; types?: unknown } | null;
    return v && Array.isArray(v.units) && Array.isArray(v.types) ? { units: v.units.map(String), types: v.types.map(String) } : { units: [], types: [] };
  } catch { return { units: [], types: [] }; }
}

export function writeScopePick(projectId: string, v: ScopePick): void {
  try { window.sessionStorage.setItem(keyOf(projectId), JSON.stringify(v)); } catch { /* a convenience */ }
  window.dispatchEvent(new CustomEvent<{ projectId: string; pick: ScopePick }>(SCOPE_PICK, { detail: { projectId, pick: v } }));
}

// Which packages the list shows (by where they stand), set from elsewhere:
// Unit at a glance's "See them in the list", the path's "See all".
export const SCOPE_STATE = "mfgos:scope-state";
export const scopeStateKey = (projectId: string) => `mfgos:scope-pkg:${projectId}`;
export function showScopeState(projectId: string, state: string): void {
  try { window.sessionStorage.setItem(scopeStateKey(projectId), state); } catch { /* a convenience */ }
  window.dispatchEvent(new CustomEvent<{ projectId: string; state: string }>(SCOPE_STATE, { detail: { projectId, state } }));
}
