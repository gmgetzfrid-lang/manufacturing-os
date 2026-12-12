// lib/pfd/book.ts - all the sheets of a PFD book read into one flow map.
//
// The same piece of equipment shows on more than one sheet (drawn on one,
// named in a connector note "TO V-201" on another), and the same flow can be
// drawn on two sheets. This joins them: one thing per tag, one link per
// pair, with every place on every sheet it was seen, so a person checking
// it can look at each.

import type { Box, Pt } from "./vectors";
import type { PfdPage } from "./read";

/** Bump when the reader changes what it finds, so maps say which reader
 *  made them. */
export const PFD_READER = "pfd-reader-1";

export interface PfdSeen { page: number; box: Box; path?: Array<[Pt, Pt]> }

export interface PfdBookThing {
  key: string;
  tag: string | null;
  kind: "equipment" | "connector" | "end";
  name: string | null;
  oos: boolean;
  /** Drawn as a symbol somewhere in the book (not only named in a note). */
  drawn: boolean;
  /** The equipment number the sheet's list gives it ("2030.21A"). */
  number?: string;
  seen: PfdSeen[];
}

export interface PfdBookLink {
  key: string;
  from: string; to: string;
  color: string;
  /** The stream it carries ("SIDE DRAW"), when the drawing says. */
  stream: string | null;
  /** No arrow shown: only that they are joined. */
  undirected: boolean;
  /** Direction shown by arrows the whole way on some sheet. */
  sure: boolean;
  /** Only flows through a normally closed valve. */
  nc: boolean;
  oos: boolean;
  seen: PfdSeen[];
}

export interface PfdBookBypass { key: string; tag: string; seen: PfdSeen[] }

export interface PfdBook {
  reader: string;
  /** Sheets read. */
  pages: number;
  /** Sheets in the file, when it has more than were read. */
  sheetsInFile?: number;
  /** Each sheet's size in points, by sheet number. */
  sizes?: Record<number, [number, number]>;
  things: PfdBookThing[];
  links: PfdBookLink[];
  bypasses: PfdBookBypass[];
  /** Equipment that run side by side: same feed, same destination. */
  parallel: string[][];
  /** Line color to the stream it stands for, from the sheets' legends. */
  legend: Record<string, string>;
}

const r1 = (v: number) => Math.round(v * 10) / 10;
const rbox = (b: Box): Box => [r1(b[0]), r1(b[1]), r1(b[2]), r1(b[3])];
const rpath = (p: Array<[Pt, Pt]>): Array<[Pt, Pt]> => p.map(([a, b]) => [[r1(a[0]), r1(a[1])], [r1(b[0]), r1(b[1])]]);

export function mergeBook(pages: PfdPage[]): PfdBook {
  const things = new Map<string, PfdBookThing>();
  for (const pg of pages) for (const t of pg.things) {
    const cur = things.get(t.key);
    const seen = { page: pg.page, box: rbox(t.box) };
    if (!cur) { things.set(t.key, { key: t.key, tag: t.tag, kind: t.kind, name: t.name, oos: t.oos, drawn: t.seen === "symbol", seen: [seen] }); continue; }
    cur.seen.push(seen);
    // A drawn symbol's description (from the sheet's equipment list) beats
    // a connector's note.
    if (t.seen === "symbol" && (!cur.drawn || !cur.name)) { cur.name = t.name ?? cur.name; cur.drawn = true; cur.oos = t.oos; }
    else if (!cur.name) cur.name = t.name;
  }
  // Equipment named in a sheet's list gets that description too.
  for (const pg of pages) for (const l of pg.listed) {
    const t = things.get(`tag:${l.tag}`);
    if (t && l.name && (!t.drawn || !t.name)) t.name = l.name;
    if (t && l.oos) t.oos = true;
    if (t && l.number) t.number = l.number;
  }

  const links = new Map<string, PfdBookLink>();
  for (const pg of pages) for (const l of pg.links) {
    const key = l.undirected ? [l.from, l.to].sort().join("~") : `${l.from}>${l.to}${l.nc ? ":nc" : ""}`;
    const seen: PfdSeen = { page: pg.page, box: rbox(l.box), path: rpath(l.path) };
    const cur = links.get(key);
    if (cur) { cur.seen.push(seen); cur.sure ||= l.sure; cur.oos &&= l.oos; cur.stream ??= l.stream; continue; }
    links.set(key, { key, from: l.from, to: l.to, color: l.color, stream: l.stream, undirected: l.undirected, sure: l.sure, nc: l.nc, oos: l.oos, seen: [seen] });
  }
  // "Joined" is said already by a link with a direction between the two.
  for (const [k, l] of links) {
    if (!l.undirected) continue;
    if (links.has(`${l.from}>${l.to}`) || links.has(`${l.to}>${l.from}`)) links.delete(k);
  }

  const bypasses = new Map<string, PfdBookBypass>();
  for (const pg of pages) for (const b of pg.bypasses) for (const tag of b.tags) {
    const key = `bypass:${tag}`;
    const seen = { page: pg.page, box: rbox(b.box) };
    const cur = bypasses.get(key);
    if (cur) { if (!cur.seen.some((s) => s.page === seen.page && Math.abs(s.box[0] - seen.box[0]) < 1)) cur.seen.push(seen); }
    else bypasses.set(key, { key, tag, seen: [seen] });
  }

  // Side by side: equipment with the same feeds and destinations.
  const ins = new Map<string, Set<string>>(), outs = new Map<string, Set<string>>();
  for (const l of links.values()) {
    if (l.nc || l.undirected) continue;
    (outs.get(l.from) ?? outs.set(l.from, new Set()).get(l.from)!).add(l.to);
    (ins.get(l.to) ?? ins.set(l.to, new Set()).get(l.to)!).add(l.from);
  }
  const sig = (k: string) => `${[...(ins.get(k) ?? [])].sort().join(",")}|${[...(outs.get(k) ?? [])].sort().join(",")}`;
  const groups = new Map<string, string[]>();
  for (const t of things.values()) {
    if (t.kind !== "equipment" || !ins.get(t.key)?.size || !outs.get(t.key)?.size) continue;
    const g = groups.get(sig(t.key));
    if (g) g.push(t.key); else groups.set(sig(t.key), [t.key]);
  }

  return {
    reader: PFD_READER,
    pages: pages.length,
    things: [...things.values()],
    links: [...links.values()],
    bypasses: [...bypasses.values()],
    parallel: [...groups.values()].filter((g) => g.length > 1),
    legend: Object.assign({}, ...pages.map((p) => p.legend)),
    // Each sheet's size: the check panel cuts a claim's piece of the drawing inside it.
    sizes: Object.fromEntries(pages.map((p) => [p.page, p.size])),
  };
}
