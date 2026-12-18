// What a person looks up while building a package or writing its step-out:
// the work orders as the list has them (every column, nothing left behind),
// where each stands on the schedule, the other work on the same equipment,
// and the materials listed for it. Pure: the panel that draws these is
// components/projects/packages/LookUp.

import type { ScopeWO, WoOnSchedule } from "@/lib/woIntake";
import type { WoPackage } from "@/lib/woPackagesCore";
import { bomLinesFor, describe } from "@/lib/bom";
import { STATUS_WORD, type Material } from "@/lib/materials";
import { delinquent, shortDay } from "@/lib/materialsByWo";

/** A work order by its number ("WO 1001"); one typed in with no number, by its words. */
export const woName = (g: Pick<ScopeWO, "wo" | "what">) => (/^\d/.test(g.wo) ? `WO ${g.wo}` : g.what || g.wo);

/** Where a package stands, in the builder's own words. */
export const PACKAGE_WORD: Record<WoPackage["status"], string> = {
  draft: "Draft", approved: "Approved", issued: "Printed for the field", filed: "Filed",
};

export interface WoFact {
  wo: string;
  name: string;
  what: string;
  notes: string;
  conditional: boolean;
  /** Every other column of the list, as "heading, value" (blank ones left out). */
  pairs: Array<[string, string]>;
  /** Where it stands on the schedule; null while the schedule isn't read. */
  schedule: string | null;
}

/** One line for where a work order stands on the schedule. */
export function scheduleLine(on: WoOnSchedule | undefined, read: boolean): string | null {
  if (!read) return null;
  if (!on) return "Not on the schedule yet";
  if (on.cancelled) return "Cancelled on the schedule";
  if (!on.steps) return "On the schedule";
  return `On the schedule: ${on.done} of ${on.steps} step${on.steps === 1 ? "" : "s"} done`;
}

/** The package's work orders, each with everything the list says about it. */
export function woFacts(group: ScopeWO[], byWo?: Record<string, WoOnSchedule> | null): WoFact[] {
  return group.map((g) => ({
    wo: g.wo, name: woName(g), what: g.what, notes: g.notes ?? "", conditional: !!g.conditional,
    pairs: Object.entries(g.extra ?? {})
      .map(([k, v]) => [k.trim(), String(v ?? "").trim()] as [string, string])
      .filter(([k, v]) => k && v),
    schedule: scheduleLine(byWo?.[g.wo], !!byWo),
  }));
}

export interface AlsoOn { wo: string; name: string; what: string; status: string }

/** The project's other work orders on the same equipment (by its number in
 *  the list), each with where its package stands. None when the work has no
 *  equipment number. */
export function alsoOn(items: ScopeWO[] | null | undefined, group: ScopeWO[], packages: Record<string, WoPackage> | null | undefined): AlsoOn[] {
  const mine = new Set(group.map((g) => g.wo));
  const norm = (s: string | undefined) => (s ?? "").trim().toLowerCase();
  const eq = new Set(group.map((g) => norm(g.equipment)).filter(Boolean));
  if (!eq.size) return [];
  const pkgOf = new Map<string, WoPackage>();
  for (const p of Object.values(packages ?? {})) for (const w of p.wos) pkgOf.set(w, p);
  return (items ?? [])
    .filter((x) => !mine.has(x.wo) && eq.has(norm(x.equipment)))
    .map((x) => { const p = pkgOf.get(x.wo); return { wo: x.wo, name: woName(x), what: x.what, status: p ? PACKAGE_WORD[p.status] : "No package yet" }; });
}

export interface MatLine {
  id: string;
  /** "4" or "4 · 2 in": how many, and the size when it has one. */
  qty: string;
  what: string;
  status: string;
  /** "needed 5/4", when it has a date. */
  need: string | null;
  /** Why it is late, when it is. */
  late: string | null;
}
export interface WoMats { wo: string; lines: MatLine[]; late: number }

/** The materials listed for each of the package's work orders: the late
 *  ones first, then in bill of materials order. */
export function materialsFor(register: Material[], wos: string[], now: number): WoMats[] {
  return wos.map((wo) => {
    const lines = bomLinesFor(register, [wo]).map((m): MatLine => ({
      id: m.id,
      qty: [m.qty.trim(), m.size.trim()].filter(Boolean).join(" · "),
      what: describe(m) || "(no description)",
      status: STATUS_WORD[m.status],
      need: m.needBy ? `needed ${shortDay(m.needBy)}` : null,
      late: delinquent(m, now),
    }));
    // (A stable sort: the late lines keep their bill of materials order among themselves.)
    const sorted = [...lines.filter((l) => l.late), ...lines.filter((l) => !l.late)];
    return { wo, lines: sorted, late: lines.filter((l) => l.late).length };
  });
}

/** "6 items, 2 late" / "1 item" / "Nothing listed". */
export function matsSummary(m: Pick<WoMats, "lines" | "late">): string {
  const n = m.lines.length;
  if (!n) return "Nothing listed";
  return `${n} item${n === 1 ? "" : "s"}${m.late ? `, ${m.late} late` : ""}`;
}
