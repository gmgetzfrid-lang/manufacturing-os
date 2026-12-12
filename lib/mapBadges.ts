/**
 * The count bubbles on the site map: what each one says, which wins a
 * crowded spot, and where each goes on screen.
 *
 * No three.js and no page in here, so the rules can be tested. The map
 * itself (components/graph/SiteMap3D.tsx) draws the bubbles and moves them.
 */
import type { LitSev } from "@/components/graph/siteMapTypes";

/** One bubble: how many it counts, and of what. */
export type MapBadge = { n: number; sev: LitSev };

/** How many bubbles get an element at most, the most urgent first. More
 *  than can show at once (30 on a wide map), so a zoomed-in corner whose
 *  bubbles rank low still has its own. */
export const BADGE_DRAWN = 150;
/** A bubble's height on screen, in px. */
export const BADGE_H = 20;

/** A count bubble's words: what it counts, short ("3 need you", "2 gaps",
 *  "4 changed", "1 in work"). Owner, Dec 6: "I see some bubbles on there
 *  that say like numbers, but they don't tell me what they are". */
export function badgeText(n: number, sev: LitSev): string {
  const c = n > 999 ? "999+" : n.toLocaleString("en-US");
  if (sev === "late" || sev === "turn") return `${c} need${n === 1 ? "s" : ""} you`;
  if (sev === "gap") return `${c} gap${n === 1 ? "" : "s"}`;
  if (sev === "changed") return `${c} changed`;
  return `${c} in work`;
}

/** About how wide a bubble is (12 px type), for keeping clear of it. */
export function badgeWidth(n: number, sev: LitSev): number {
  return Math.ceil(14 + badgeText(n, sev).length * 6.6);
}

/** Which bubble wins a crowded spot: late, then your turn, gaps, the rest;
 *  the bigger count first. */
export function badgeRank(b: MapBadge): number {
  const order: Record<LitSev, number> = { late: 0, turn: 1, gap: 2, changed: 3, out: 4, draft: 5 };
  return order[b.sev] * 100000 - Math.min(99999, b.n);
}

/**
 * Where each bubble goes now, as [left, top, width] in px: the most urgent
 * first, beside its point, never on another, and only the few most urgent
 * on a phone so the names stay readable (the list under the map has them
 * all).
 *
 * `drawn` says whether a bubble has an element to show it in. One without
 * (it ranks past BADGE_DRAWN) takes no spot and holds no room. It used to,
 * so a zoomed-in corner could lose its counts to bubbles nobody could see.
 *
 * `pointOf` gives the bubble's point as an index into x, y and r (where it
 * is on screen and how big it is drawn), or -1 when it can't show now.
 */
export function badgeSpots(
  badges: Map<string, MapBadge> | undefined,
  W: number,
  drawn: (id: string) => boolean,
  pointOf: (id: string) => number,
  x: ArrayLike<number>,
  y: ArrayLike<number>,
  r: ArrayLike<number>,
): Map<string, [number, number, number]> {
  const out = new Map<string, [number, number, number]>();
  if (!badges?.size) return out;
  const cap = W < 560 ? 4 : W < 900 ? 6 : 30;
  const taken: number[][] = [];
  for (const [id, b] of [...badges].sort((a, c) => badgeRank(a[1]) - badgeRank(c[1]))) {
    if (out.size >= cap) break;
    if (!drawn(id)) continue;
    const i = pointOf(id);
    if (i < 0) continue;
    const w = badgeWidth(b.n, b.sev);
    const x0 = Math.round(x[i] + r[i] + 3), y0 = Math.round(y[i] - BADGE_H / 2);
    if (x0 + w > W - 2 || y0 < 0 || taken.some((t) => x0 < t[2] && x0 + w > t[0] && y0 < t[3] && y0 + BADGE_H > t[1])) continue;
    taken.push([x0 - 3, y0 - 2, x0 + w + 3, y0 + BADGE_H + 2]);
    out.set(id, [x0, y0, w]);
  }
  return out;
}
