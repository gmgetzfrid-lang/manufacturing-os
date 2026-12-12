// lib/pfd/read.ts - one sheet of a process flow diagram, read into the
// things on it and the flows between them, each with where on the sheet it
// was seen so a person can check it against the drawing.

import type { Body, Parts } from "./parts";
import { layerKind, sortParts } from "./parts";
import { buildNet, ways, type Net, type Way } from "./flow";
import { textLines, tidy, wordBoxes, type Word } from "./words";
import { INSTRUMENT } from "./instrument";
import type { Box, Prim, Pt } from "./vectors";

/** An equipment tag: letters, a dash, a number, maybe a letter ("E-101A",
 *  "P-103A", "V-201"). Read lettering often drops the dash. */
const TAG = /^([A-Z]{1,3})-?(\d{1,4}[A-Z]{0,2})$/;
/** "E-101A/B", "P-101/102": one label for two. */
const TAG_PAIR = /^([A-Z]{1,3})-?(\d{1,4}[A-Z]{0,2})\/(\d{0,4}[A-Z]{0,2})$/;

/** A tag written the one way ("E-101A"), or null. Fixes the usual misreads
 *  of CAD lettering (O for 0 in the number, 8 for B at the end). */

export function asTag(raw: string): string | null {
  const t = tidy(raw).replace(/\s+/g, "");
  const m = TAG.exec(t);
  if (!m || INSTRUMENT.test(m[1])) return null;
  const num = m[2].replace(/O/g, "0");
  return `${m[1]}-${num}`;
}

/** The tags one label stands for: "E-101A" is one, "P-103/103A" and
 *  "E-101A/B" are two drawn as one symbol. */
export function tagsOf(raw: string): string[] {
  const bit = tidy(raw).replace(/\s+/g, "");
  const pair = TAG_PAIR.exec(bit);
  if (pair && !INSTRUMENT.test(pair[1]) && pair[3]) {
    const tail = /^\d/.test(pair[3]) ? pair[3] : pair[2].replace(/[A-Z]+$/, "") + pair[3];
    return [`${pair[1]}-${pair[2].replace(/O/g, "0")}`, `${pair[1]}-${tail.replace(/O/g, "0")}`];
  }
  const one = asTag(bit);
  return one ? [one] : [];
}

/** Tags in a "TO V-201" / "FROM P-110" / "FM. E-101" note, and which way. */
export function toFrom(text: string): { dir: "to" | "from"; tags: string[] } | null {
  const t = tidy(text);
  const m = /\b(TO|FROM|FM)\.?\s+(.+)$/.exec(t);
  if (!m) return null;
  const tags: string[] = [];
  for (const bit of m[2].split(/\s+/)) tags.push(...tagsOf(bit));
  return tags.length ? { dir: m[1] === "TO" ? "to" : "from", tags } : null;
}

export interface PfdThing {
  /** "tag:E-101A" for equipment; "end:<page>:<its note>" for a line's end
   *  at a sheet connector or loose ("end:2:TO-STORAGE", a "#2" on the
   *  second with the same note). The same on a second read of the drawing,
   *  so what people said about a flow stays with it. */
  key: string;
  kind: "equipment" | "connector" | "end";
  /** "E-101A", or the tag a connector names ("V-201"). */
  tag: string | null;
  /** What the drawing calls it ("REFLUX/FEED EXCHANGER"), or
   *  the connector's note ("OVERHEAD VAPOR FROM V-201"). */
  name: string | null;
  page: number;
  box: Box;
  oos: boolean;
  /** The sheet a connector goes to. */
  sheet?: number | null;
  /** Drawn as a symbol on this sheet, or only named in a note ("TO V-201"). */
  seen: "symbol" | "note";
}

export interface PfdValve { box: Box; nc: boolean }

export interface PfdLink {
  key: string;
  from: string; to: string;
  page: number;
  /** The pipe as lines, page points, to draw over the sheet. */
  path: Array<[Pt, Pt]>;
  box: Box;
  color: string;
  /** The stream it carries, from the CAD layer ("SIDE DRAW"). */
  stream: string | null;
  /** Direction shown by arrows the whole way. */
  sure: boolean;
  /** No arrow anywhere on it: only "joined", not which way. */
  undirected: boolean;
  /** Only flows if a normally closed valve is opened: a bypass. */
  nc: boolean;
  valves: PfdValve[];
  oos: boolean;
}

export interface PfdPage {
  page: number;
  size: [number, number];
  title: string | null;
  things: PfdThing[];
  links: PfdLink[];
  /** The sheet's legend: a line's color to the stream it stands for. */
  legend: Record<string, string>;
  /** Normally closed bypasses: the valve, and the equipment its label
   *  names ("E-101A/B BYPASS"). */
  bypasses: Array<{ tags: string[]; box: Box }>;
  /** Equipment in the sheet's list with no symbol found for it. */
  listed: Array<{ tag: string; number: string; name: string | null; oos: boolean }>;
  /** How many words were read, and how many pipes. */
  counts: { words: number; pipes: number; ends: number };
}

const gap = (a: Box, b: Box) => Math.hypot(Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]));
const center = (b: Box): Pt => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const grow = (b: Box, x: number, y = x): Box => [b[0] - x, b[1] - y, b[2] + x, b[3] + y];
const inside = (p: Pt, b: Box) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];

/** The words on a page, ready to be read. */
export function pageWords(prims: Prim[]) {
  const parts = sortParts(prims);
  return { parts, words: wordBoxes(parts.strokes) };
}

/** A page's flows, once its words have been read. */
/** A stream's name from its CAD layer: "400 SIDE DRAW" is "SIDE DRAW",
 *  "P-GASOIL" is "GASOIL". Null for layers that name no stream. */
export function streamName(layer: string): string | null {
  const n = layer.toUpperCase().replace(/^\d{3,5}[\s_-]+/, "").replace(/^[A-Z][-_]/, "").replace(/[_]+/g, " ").trim();
  if (!/[A-Z]{3}/.test(n) || /^(LINE|LINES|PIPE|PIPING|DEFAULT|LAYER)\b/.test(n)) return null;
  return n;
}

export function readPage(page: number, size: [number, number], parts: Parts, words: Word[]): PfdPage {
  for (const w of words) w.text = tidy(w.text);
  const lines = textLines(words.filter((w) => w.text));
  const lineOf = new Map<Word, Word[]>();
  for (const l of lines) for (const w of l) lineOf.set(w, l);
  const lineText = (l: Word[]) => l.map((w) => w.text).join(" ");
  const B = parts.bodies;

  // Tags that label a bypass valve ("E-101A BYPASS") are not equipment.
  const isBypassLabel = (w: Word) => words.some((o) => o !== w && /^BYPASS/.test(o.text) && gap(o.box, w.box) < 6 && o.box[1] >= w.box[1] - 1);
  const tagWords = words.filter((w) => tagsOf(w.text).length > 0 && !isBypassLabel(w));

  // The sheet's equipment list: a tag over "(2030.21A)" and a description.
  const listed: PfdPage["listed"] = [];
  const listWords = new Set<Word>();
  for (const w of tagWords) {
    const below = words.filter((o) => o.box[1] > w.box[1] + 1 && o.box[1] < w.box[1] + 45 && Math.abs(center(o.box)[0] - center(w.box)[0]) < 45);
    const num = below.find((o) => /^\(\d{4}\.\d{2}[A-Z]?\)$/.test(o.text) && o.box[1] - w.box[3] < 6);
    const tag = asTag(w.text);
    if (!num || !tag) continue;
    listWords.add(w);
    const rows = textLines(below.filter((o) => o !== num && o.box[1] > num.box[1] && !/^Q$|^DESIGN|^\d|MMBTU|GPM/.test(o.text)))
      .sort((a, b) => a[0].box[1] - b[0].box[1]);
    const name = rows.map(lineText).join(" ").replace(/\s+/g, " ").trim();
    const oos = /OUT OF SERVICE|REMOVED/.test(name);
    listed.push({ tag, number: num.text.replace(/[()]/g, ""), name: name.replace(/\(?OUT OF SERVICE\)?/g, "").trim() || null, oos });
  }

  const wordsIn = (box: Box) => words.filter((w) => inside(center(w.box), grow(box, 0.5))).map((w) => w.text).join(" ");
  // Name each piece of equipment from the nearest tag beside it.
  // Equipment, or a shape on a general layer (pumps are often drawn there).
  const equip = B.map((b, i) => ({ b, i })).filter(({ b }) => b.kind === "equipment" || (b.kind === "mark" && !/SH(T|EET)/.test(wordsIn(b.box))));
  const pairs: Array<{ w: Word; i: number; d: number }> = [];
  for (const w of tagWords) {
    if (listWords.has(w)) continue;
    for (const { b, i } of equip) { const d = gap(w.box, b.box); if (d <= 22) pairs.push({ w, i, d }); }
  }
  pairs.sort((a, b) => a.d - b.d);
  const tagOf = new Map<number, string[]>(), usedW = new Set<Word>();
  for (const p of pairs) {
    if (tagOf.has(p.i) || usedW.has(p.w)) continue;
    tagOf.set(p.i, tagsOf(p.w.text)); usedW.add(p.w);
  }

  // Normally closed valves: "NC" next to the valve.
  const closedWords = words.filter((w) => /^(NC|N\.C\.?|LC|L\.C\.?|CSC|C\.S\.C\.?)$/.test(w.text));
  const ncValve = (k: number) => B[k].kind === "valve" && closedWords.some((w) => gap(w.box, B[k].box) <= 9);

  const net: Net = buildNet(parts);
  // Unnamed equipment the pipe goes through (a strainer, a fitting) is
  // part of the line.
  const pass = (k: number) => B[k].kind === "equipment" && !tagOf.has(k) && Math.max(B[k].box[2] - B[k].box[0], B[k].box[3] - B[k].box[1]) < 14;
  const all: Way[] = ways(net, parts, ncValve, pass);

  // Things.
  const things = new Map<string, PfdThing>();
  const keyOfBody = (k: number): string[] => {
    const b = B[k];
    const ts = tagOf.get(k);
    if (ts) return ts.map((t) => {
      const key = `tag:${t}`;
      if (!things.has(key)) {
        const L = listed.find((x) => x.tag === t);
        things.set(key, { key, kind: "equipment", tag: t, name: L?.name ?? null, page, box: b.box, oos: b.oos || !!L?.oos, seen: "symbol" });
      }
      return key;
    });
    // A box the pipe ends at: a sheet connector ("SHT. 2") or an off-plot
    // tag ("OSBL"), named by the note beside it.
    if (b.kind === "mark") return connector(b.box, k);
    return [];
  };
  const noteNear = (box: Box): { text: string; sheet: number | null } => {
    // The note sits beside the end: "OVERHEAD VAPOR" over "FROM V-201", and a
    // connector box holds "SHT. 2".
    const cy = (box[1] + box[3]) / 2;
    const zone: Box = [box[0] - 100, cy - 7.5, box[2] + 100, cy + 7.5];
    const inBox = words.filter((w) => inside(center(w.box), grow(box, 1)));
    const near = [...inBox, ...words.filter((w) => !inBox.includes(w) && inside(center(w.box), zone))];
    const sh = inBox.map((w) => w.text).join(" ");
    const sheetM = /SH(?:T|EET)\.?\s*(\d+)/.exec(sh) ?? /^(\d)$/.exec(inBox.find((w) => /^\d$/.test(w.text))?.text ?? "");
    const rows = textLines(near.filter((w) => !inBox.includes(w) && !/^\d{2,4}$/.test(w.text) && !/^[<>]?\d[\d,]*[<>]?$/.test(w.text)))
      .filter((l) => gap(l.reduce((b, w) => [Math.min(b[0], w.box[0]), Math.min(b[1], w.box[1]), Math.max(b[2], w.box[2]), Math.max(b[3], w.box[3])] as Box, l[0].box), box) < 60)
      .sort((a, b) => a[0].box[1] - b[0].box[1]);
    return { text: rows.map(lineText).join(" ").trim(), sheet: sheetM ? Number(sheetM[1]) : null };
  };
  // A pipe's end at a sheet connector or loose: what its note names. "TO
  // V-201" makes it V-201; "FROM P-104/105" makes it both pumps. A note that is
  // only instrument letters ("FV", "LC") names nothing.
  // An end is keyed by what its note says, not by where it falls in the
  // list of lines: one more line on the sheet would shift every index and
  // orphan the checks already made on the others.
  const endKeys = new Map<number, string>();
  const endSeen = new Map<string, number>();
  const endKey = (id: number, text: string): string => {
    const had = endKeys.get(id);
    if (had) return had;
    const slug = text.replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "END";
    const n = (endSeen.get(slug) ?? 0) + 1;
    endSeen.set(slug, n);
    const key = `end:${page}:${slug}${n > 1 ? `#${n}` : ""}`;
    endKeys.set(id, key);
    return key;
  };
  const connector = (box: Box, id: number): string[] => {
    const { text, sheet } = noteNear(box);
    const tf = toFrom(text);
    if (tf) return tf.tags.map((tag) => {
      const key = `tag:${tag}`;
      if (!things.has(key)) things.set(key, { key, kind: "equipment", tag, name: text, page, box, oos: false, sheet, seen: "note" });
      return key;
    });
    const words_ = text.split(/\s+/).filter((w) => /^[A-Z]{4,}/.test(w) && !/^(MIXING|VALVE|REMOVED|LEGEND|BYPASS|STEAM|CONDENSATE)$/.test(w));
    if (!sheet && words_.length < 2 && !/\b(TO|FROM|FM)\b/.test(text)) return [];
    const key = endKey(id, text);
    if (!things.has(key)) things.set(key, { key, kind: sheet ? "connector" : "end", tag: null, name: text || null, page, box, oos: false, sheet, seen: "note" });
    return [key];
  };

  const links: PfdLink[] = [];
  const seen = new Set<string>();
  const isEquip = (k: string) => things.get(k)?.kind === "equipment";
  // The note at a connector ("TO V-202", "FROM P-110") says which way the
  // pipe flows there; it wins over arrows read elsewhere on the way.
  const endBox = (kind: Way["fromKind"], id: number): Box | null =>
    kind === "body" ? (B[id].kind === "mark" ? B[id].box : null) : grow([...net.pts[id], ...net.pts[id]] as Box, 0.5);
  const noteDir = (kind: Way["fromKind"], id: number) => { const b = endBox(kind, id); return b ? toFrom(noteNear(b).text)?.dir ?? null : null; };
  for (const w0 of all) {
    const fromNote = noteDir(w0.fromKind, w0.from), toNote = noteDir(w0.toKind, w0.to);
    const flip = (fromNote === "to" && toNote !== "to") || (toNote === "from" && fromNote !== "from");
    const told = flip || fromNote === "from" || toNote === "to";
    const w: Way = flip
      ? { ...w0, from: w0.to, fromKind: w0.toKind, to: w0.from, toKind: w0.fromKind, sure: false, undirected: false }
      : told && w0.undirected ? { ...w0, undirected: false } : w0;
    const froms = w.fromKind === "body" ? keyOfBody(w.from) : connector(grow([...net.pts[w.from], ...net.pts[w.from]] as Box, 0.5), 100000 + w.from);
    const tos = w.toKind === "body" ? keyOfBody(w.to) : connector(grow([...net.pts[w.to], ...net.pts[w.to]] as Box, 0.5), 100000 + w.to);
    for (const from of froms) for (const to of tos) {
    if (from === to) continue;
    // Something named at one end at least; out-of-service pipe only
    // between named equipment.
    if (!isEquip(from) && !isEquip(to)) continue;
    if (w.oos && !(isEquip(from) && isEquip(to))) continue;
    const key = `${from}>${to}${w.nc ? ":nc" : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({
      key, from, to, page,
      path: w.edges.map((k) => [net.pts[net.edges[k].u], net.pts[net.edges[k].v]] as [Pt, Pt]),
      box: w.box, color: w.color, stream: w.layer ? streamName(w.layer) : null, sure: w.sure, undirected: w.undirected, nc: w.nc,
      valves: w.valves.map((k) => ({ box: B[k].box, nc: ncValve(k) })), oos: w.oos,
    });
    }
  }
  // A way that only gets through a normally closed valve is a bypass
  // around equipment the open ways already reach in turn (A -> B -> C, and
  // A -> C through B's bypass): keep it as B's bypass, not as a flow. One
  // to a pipe's loose end is a drain or flush connection: left out.
  const open = new Map<string, string[]>();
  for (const l of links) if (!l.nc) { const o = open.get(l.from); if (o) o.push(l.to); else open.set(l.from, [l.to]); }
  const reach = (a: string, c: string) => {
    const seen = new Set([a]), q = [a];
    while (q.length) { const x = q.shift()!; for (const y of open.get(x) ?? []) { if (y === c) return true; if (!seen.has(y)) { seen.add(y); q.push(y); } } }
    return false;
  };
  for (let i = links.length - 1; i >= 0; i--) {
    const l = links[i];
    if (!l.nc) continue;
    if (!isEquip(l.from) || !isEquip(l.to) || reach(l.from, l.to)) links.splice(i, 1);
  }
  const bypasses: PfdPage["bypasses"] = [];
  for (let k = 0; k < B.length; k++) {
    if (!ncValve(k)) continue;
    const label = words.filter((w) => /^BYPASS/.test(w.text) && gap(w.box, B[k].box) < 14);
    const tags = new Set<string>();
    for (const b of label) for (const w of words) {
      if (w === b || gap(w.box, b.box) > 6 || w.box[1] > b.box[1] + 1) continue;
      const pair = TAG_PAIR.exec(w.text.replace(/\s+/g, ""));
      if (pair) { tags.add(`${pair[1]}-${pair[2]}`); tags.add(`${pair[1]}-${/^\d/.test(pair[3]) ? pair[3] : pair[2].replace(/[A-Z]+$/, "") + pair[3]}`); }
      else { const t = asTag(w.text); if (t) tags.add(t); }
    }
    if (tags.size) bypasses.push({ tags: [...tags], box: B[k].box });
  }

  // The legend: CAD keeps each stream on its own layer named for it
  // ("300 FEED", "P-GASOIL"), so a line's color names its stream. Without
  // layers, a short sample line with the name to its right does it.
  const legend: Record<string, string> = {};
  const votes = new Map<string, Map<string, number>>();
  for (const s of parts.segs) {
    if (!s.layer || s.oos || layerKind(s.layer) !== "line") continue;
    const name = streamName(s.layer);
    if (!name) continue;
    const m = votes.get(s.color) ?? new Map<string, number>();
    m.set(name, (m.get(name) ?? 0) + Math.hypot(s.b[0] - s.a[0], s.b[1] - s.a[1]));
    votes.set(s.color, m);
  }
  for (const [color, m] of votes) legend[color] = [...m].sort((x, y) => y[1] - x[1])[0][0];
  if (!parts.layered) {
    const deg = (n: number) => net.at[n].length;
    for (const e of net.edges) {
      if (e.kind !== "pipe" || deg(e.u) !== 1 || deg(e.v) !== 1 || legend[e.color]) continue;
      const a = net.pts[e.u], b = net.pts[e.v];
      const L = Math.abs(b[0] - a[0]);
      if (Math.abs(b[1] - a[1]) > 0.5 || L < 12 || L > 70) continue;
      const xr = Math.max(a[0], b[0]), y = a[1];
      const row = lines.find((l) => { const w = l[0]; return w.box[0] > xr + 1 && w.box[0] < xr + 100 && Math.abs((w.box[1] + w.box[3]) / 2 - y) < 3; });
      const name = row ? lineText(row).replace(/^[-\s]+/, "").trim() : "";
      if (name && /[A-Z]{3}/.test(name)) legend[e.color] = name;
    }
  }

  for (const l of links) if (!l.stream && legend[l.color]) l.stream = legend[l.color];

  // Things no flow reaches are left out (the sheet's list keeps them).
  const used = new Set(links.flatMap((l) => [l.from, l.to]));
  for (const k of [...things.keys()]) if (!used.has(k) && things.get(k)!.kind !== "equipment") things.delete(k);
  const title = (() => {
    const t = lines.map(lineText).find((s) => /PROCESS FLOW DIAGRAM/.test(s));
    return t ? "Process flow diagram" : null;
  })();
  return { page, size, title, things: [...things.values()], links, bypasses, legend, listed, counts: { words: words.length, pipes: net.edges.length, ends: net.loose.length } };
}

export type { Body };
