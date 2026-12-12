// lib/materialsByWo.ts - the materials register by work order. Every
// material is tied to a work order, so the register reads as a list of work
// orders, each with its items (its bill of materials) and what on it is
// delinquent. Pure: no database, no browser.
//
// Delinquent is about dates and what came: a line not in hand when its
// need-by date has passed, coming after its need-by date, not in hand and
// checked by its verify-by date, or short or wrong. Missing information (no
// spec, no need-by date, no owner, a question nobody answered) is its own
// list: it needs someone, but it isn't late yet.

import {
  QUESTION_LIMIT_H, ageWord, arrived, closed, questionAgeH, specIncomplete, unverified, verifyDate,
  type Material, type MaterialFields,
} from "@/lib/materials";
import { woNumbers } from "@/lib/bom";

/** "2026-12-01" → "12/1". */
export const shortDay = (d: string) => { const [, m, day] = d.split("-"); return `${Number(m)}/${Number(day)}`; };
const endOf = (d: string) => Date.parse(`${d}T23:59:59Z`);

/** Why a line is delinquent, or null when it isn't. */
export function delinquent(m: Pick<MaterialFields, "status" | "needBy" | "eta" | "verifyBy">, now: number): string | null {
  if (closed(m.status)) return null;
  if (m.status === "short") return "Short or wrong";
  const inHand = arrived(m.status);
  if (!inHand && m.needBy && now > endOf(m.needBy)) return `Needed ${shortDay(m.needBy)}, not in hand`;
  if (!inHand && m.needBy && m.eta && m.eta > m.needBy) return `Comes ${shortDay(m.eta)}, needed ${shortDay(m.needBy)}`;
  if (unverified(m, now)) {
    const d = verifyDate(m)!;
    return inHand ? `Received, not checked by ${shortDay(d)}` : `Not in hand by ${shortDay(d)}`;
  }
  return null;
}

/** What a line is missing before it can go smoothly (not late yet). */
export function missingInfo(m: MaterialFields, now: number): string[] {
  if (closed(m.status)) return [];
  const out: string[] = [];
  if (specIncomplete(m)) out.push(m.specMissing.trim() ? `Spec missing: ${m.specMissing.trim()}` : "No spec");
  if (!m.needBy && !arrived(m.status)) out.push("No need-by date");
  const age = questionAgeH(m, now);
  if (age >= QUESTION_LIMIT_H) out.push(`Question open ${ageWord(age)}`);
  if (!m.owner.trim()) out.push("No warehouse owner");
  if (!m.crewOwner.trim()) out.push("No crew owner");
  return out;
}

/** The work order a line is on: its first work order number, else what
 *  was written, else none (""). */
export function woKey(workOrder: string): string {
  const n = woNumbers(workOrder)[0];
  if (n) return n;
  const t = workOrder.trim();
  return t ? `t:${t.toLowerCase()}` : "";
}

export interface WoMaterials {
  /** woKey: the WO number, "t:<text>" or "" (no work order). */
  key: string;
  /** The work order as shown: its number, or the text written. */
  wo: string;
  /** Its lines in bill of materials order (line number, then as added); cancelled last. */
  lines: Material[];
  /** Lines not cancelled. */
  live: number;
  /** In hand (received, checked or used). */
  inHand: number;
  used: number;
  /** Lines delinquent, most overdue first. */
  late: Material[];
  /** Lines missing information. */
  missing: number;
  /** The earliest need-by date of a line not in hand yet. */
  needBy: string | null;
  /** Every live line is in hand (and there is one). */
  allInHand: boolean;
}

/** The register by work order: delinquent work orders first (the most
 *  overdue first), then those with material still coming (soonest need-by
 *  first), then those with everything in hand; lines on no work order last. */
export function byWorkOrder(rows: Material[], now: number): WoMaterials[] {
  const m = new Map<string, Material[]>();
  for (const r of rows) { const k = woKey(r.workOrder); m.set(k, [...(m.get(k) ?? []), r]); }
  const groups = [...m.entries()].map(([key, list]): WoMaterials => {
    const lines = list.slice().sort((a, b) =>
      Number(a.status === "cancelled") - Number(b.status === "cancelled")
      || (a.lineNo ?? Number.MAX_SAFE_INTEGER) - (b.lineNo ?? Number.MAX_SAFE_INTEGER)
      || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
    const live = lines.filter((r) => r.status !== "cancelled");
    const late = live.filter((r) => delinquent(r, now)).sort((a, b) => (a.needBy ?? "9").localeCompare(b.needBy ?? "9"));
    const coming = live.filter((r) => !arrived(r.status) && r.needBy).map((r) => r.needBy!).sort();
    const inHand = live.filter((r) => arrived(r.status)).length;
    return {
      key, wo: key.startsWith("t:") ? list[0].workOrder.trim() : key, lines, live: live.length, inHand,
      used: live.filter((r) => r.status === "used").length, late, missing: live.filter((r) => missingInfo(r, now).length > 0).length,
      needBy: coming[0] ?? null, allInHand: live.length > 0 && inHand === live.length,
    };
  });
  const rank = (g: WoMaterials) => (!g.key ? 3 : g.late.length ? 0 : g.allInHand || !g.live ? 2 : 1);
  return groups.sort((a, b) => rank(a) - rank(b)
    || (a.late[0]?.needBy ?? "9").localeCompare(b.late[0]?.needBy ?? "9")
    || (a.needBy ?? "9").localeCompare(b.needBy ?? "9")
    || a.wo.localeCompare(b.wo, undefined, { numeric: true }));
}

/** Every live line on this work order is in hand (and there is one), so its
 *  group folds with the others at the end of the list. Worked out from all
 *  the lines: the groups on screen may still be narrowed to one phase. */
export function allInHandOn(all: Material[], key: string): boolean {
  const live = all.filter((r) => r.status !== "cancelled" && woKey(r.workOrder) === key);
  return live.length > 0 && live.every((r) => arrived(r.status));
}

/** A notice's link names a line (?line=): the line it asks for, its work
 *  order's group, and whether that group sits in the "everything in hand"
 *  fold, so the register can clear the way to it. Null when the line is no
 *  longer on the register. */
export function findAskedLine(rows: Material[], lineId: string): { line: Material; key: string; inHand: boolean } | null {
  const line = rows.find((r) => r.id === lineId);
  if (!line) return null;
  const key = woKey(line.workOrder);
  return { line, key, inHand: allInHandOn(rows, key) };
}
