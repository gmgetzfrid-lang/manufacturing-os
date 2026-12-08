// lib/mapQuery.ts: Find on Home's site map, read as a plain sentence. Pure.
//
// "pumps in crude", "drafts changed this week", "documents checked out by
// rosa", "equipment with no documents": the words it understands become
// chips (each one can be taken off), what's left is searched as text the
// way Find always did, and one line says what was found. A few words on
// their own drive the map instead ("flatten", "tour", "reset").

import type { GraphNode, GraphEdge, GraphNodeType } from "@/lib/orgGraph";
import type { FindHit } from "@/lib/siteShowcase";
import { findOnMap, agoShort } from "@/lib/siteShowcase";
import { categoryOf } from "@/lib/estateTree";
import { gapWhy } from "@/lib/estate/reach";

export type ChipKind = "kind" | "type" | "area" | "project" | "library" | "status" | "person" | "time" | "gap" | "text";
export interface QueryChip { key: string; kind: ChipKind; label: string; /** [start, end) of the words it came from in the typed text (character offsets) */ span: [number, number] }
export type MapCommand = { verb: "shape"; shape: "tower" | "flat" | "ball" | "vase" } | { verb: "apart"; on: boolean } | { verb: "tour" } | { verb: "present" } | { verb: "reset" } | { verb: "fit" } | { verb: "top" } | { verb: "side" };
export interface ParsedQuery { chips: QueryChip[]; /** leftover words, searched as text */ rest: string; command: MapCommand | null; /** reads like a question for the AI ("why…", "what…", ends with ?) */ question: boolean }
/** Areas the busiest first (a unit drawn twice is one; `code` lets "unit 20"
 *  find it); types, statuses and people the most common first. */
export interface QueryVocab { areas: Array<{ id: string; label: string; code?: string }>; projects: Array<{ id: string; label: string }>; libraries: Array<{ id: string; label: string }>; types: string[]; statuses: string[]; people: string[] }

// ── Helpers (the same rules Find uses in siteShowcase) ─────────────────
const DAY = 86_400_000;
/** Links that tie a document to a piece of equipment. */
const TIES = new Set(["tag", "mention", "finding", "plot"]);
const FIND_TYPES = new Set<GraphNodeType>(["document", "asset", "unit", "project", "library"]);
const KIND_WORD: Record<string, string> = { document: "Document", asset: "Equipment", unit: "Operating area", project: "Project", library: "Library" };
const NOUN: Record<string, [string, string]> = { asset: ["piece of equipment", "pieces of equipment"], document: ["document", "documents"], unit: ["operating area", "operating areas"], project: ["project", "projects"], library: ["library", "libraries"] };
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** "pumps" → "pump", "furnaces" → "furnace", "libraries" → "library". */
const sing = (w: string) => {
  const l = w.toLowerCase();
  if (l.length > 4 && l.endsWith("ies")) return `${w.slice(0, -3)}y`;
  if (/(ch|sh|ss|x)es$/.test(l)) return w.slice(0, -2);
  return l.length > 3 && /[^s]s$/.test(l) ? w.slice(0, -1) : w;
};
const plural = (w: string) => (sing(w) !== w ? w : /(ch|sh|x)$/i.test(w) ? `${w}es` : `${w}s`);
/** Every word singular: "Heaters / Furnaces" → "Heater / Furnace". */
const one = (s: string) => s.replace(/[A-Za-z&]+/g, sing);
/** "Pumps" reads "pumps" mid-sentence; "P&IDs" and "IFC" keep their case. */
const lowerTitle = (s: string) => s.replace(/\b[A-Z][a-z]+\b/g, (w) => w.toLowerCase());
const low1 = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
const n0 = (x: number) => x.toLocaleString("en-US");
const count = (n: number, [a, b]: [string, string]) => `${n0(n)} ${n === 1 ? a : b}`;
const byLabel = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
const add = (m: Map<string, Set<string>>, k: string, v: string) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };
const valOf = (c: QueryChip) => c.key.slice(c.key.indexOf(":") + 1);
const unitCode = (u: GraphNode) => (u.id.startsWith("cbunit:") ? u.id.slice(7) : u.sub ?? "");

// ── What the graph says, indexed once per edges list ───────────────────
type Links = Map<string, Set<string>>;
/** `area` is each unit node's area (a codebook unit and a legacy unit with
 *  the same name or number are one, the codebook one); `members` is what
 *  sits in each area, project and library. */
interface Index { byId: Map<string, GraphNode>; area: Map<string, string>; type: Map<string, string>; assetArea: Links; docArea: Links; assetProj: Links; docProj: Links; docLib: Links; assetDocs: Links; docAssets: Links; members: Links }

function areasOf(nodes: GraphNode[]): Map<string, string> {
  const out = new Map<string, string>(), seen = new Map<string, string>();
  const units = nodes.filter((n) => n.type === "unit").sort((a, b) => Number(b.id.startsWith("cbunit:")) - Number(a.id.startsWith("cbunit:")));
  for (const u of units) {
    const keys = [`l:${squash(u.label)}`, ...(unitCode(u) ? [`c:${squash(unitCode(u))}`] : [])];
    const id = keys.map((k) => seen.get(k)).find(Boolean) ?? u.id;
    out.set(u.id, id);
    for (const k of keys) if (!seen.has(k)) seen.set(k, id);
  }
  return out;
}

const indexCache = new WeakMap<GraphEdge[], { nodes: GraphNode[]; ix: Index }>();
function indexOf(nodes: GraphNode[], edges: GraphEdge[]): Index {
  const hit = indexCache.get(edges);
  if (hit && hit.nodes === nodes) return hit.ix;
  const byId = new Map(nodes.map((n) => [n.id, n])), area = areasOf(nodes), type = new Map<string, string>();
  for (const n of nodes) if (n.type === "asset") type.set(n.id, categoryOf(n.label, n.sub, n.category));
  const ix: Index = { byId, area, type, assetArea: new Map(), docArea: new Map(), assetProj: new Map(), docProj: new Map(), docLib: new Map(), assetDocs: new Map(), docAssets: new Map(), members: new Map() };
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const pick = (t: GraphNodeType) => (a.type === t ? a : b.type === t ? b : null);
    const doc = pick("document"), eq = pick("asset");
    if (TIES.has(e.type)) { if (doc && eq) { add(ix.docAssets, doc.id, eq.id); add(ix.assetDocs, eq.id, doc.id); } continue; }
    const other = e.type === "unit" ? pick("unit") : e.type === "project" ? pick("project") : e.type === "library" ? pick("library") : null;
    if (!other) continue;
    const to = e.type === "unit" ? area.get(other.id)! : other.id;
    if (eq && e.type !== "library") add(e.type === "unit" ? ix.assetArea : ix.assetProj, eq.id, to);
    else if (doc) add(e.type === "unit" ? ix.docArea : e.type === "project" ? ix.docProj : ix.docLib, doc.id, to);
  }
  // A document is where its equipment is, and on its equipment's projects.
  for (const [d, eqs] of ix.docAssets) for (const q of eqs) {
    for (const ar of ix.assetArea.get(q) ?? []) add(ix.docArea, d, ar);
    for (const p of ix.assetProj.get(q) ?? []) add(ix.docProj, d, p);
  }
  for (const m of [ix.assetArea, ix.docArea, ix.assetProj, ix.docProj, ix.docLib]) for (const [id, at] of m) for (const x of at) add(ix.members, x, id);
  indexCache.set(edges, { nodes, ix });
  return ix;
}

// ── The words the parser knows ─────────────────────────────────────────
const vocabCache = new WeakMap<GraphNode[], { edges: GraphEdge[]; v: QueryVocab }>();
export function queryVocab(nodes: GraphNode[], edges: GraphEdge[]): QueryVocab {
  const hit = vocabCache.get(nodes), ix = indexOf(nodes, edges);
  if (hit && hit.edges === edges) return hit.v;
  /** Distinct values, the most common first. */
  const tally = (list: Array<string | undefined>) => {
    const m = new Map<string, { label: string; n: number }>();
    for (const s of list) { const t = s?.trim(); if (!t) continue; const was = m.get(squash(t)); if (was) was.n++; else m.set(squash(t), { label: t, n: 1 }); }
    return [...m.values()].sort((a, b) => b.n - a.n || byLabel(a.label, b.label)).map((x) => x.label);
  };
  const size = (id: string) => [...(ix.members.get(id) ?? [])].filter((m) => ix.byId.get(m)?.type === "asset").length;
  const named = (t: GraphNodeType) => nodes.filter((n) => n.type === t).map((n) => ({ id: n.id, label: n.label })).sort((a, b) => byLabel(a.label, b.label));
  const docs = nodes.filter((n) => n.type === "document");
  const v: QueryVocab = {
    areas: nodes.filter((n) => n.type === "unit" && ix.area.get(n.id) === n.id)
      .map((n) => ({ id: n.id, label: n.label, code: unitCode(n) || undefined, n: size(n.id) }))
      .sort((a, b) => b.n - a.n || byLabel(a.label, b.label)).map(({ id, label, code }) => ({ id, label, code })),
    projects: named("project"), libraries: named("library"),
    types: tally(nodes.filter((n) => n.type === "asset").map((n) => ix.type.get(n.id))),
    statuses: tally(docs.map((d) => d.meta?.status)),
    people: tally(docs.map((d) => d.meta?.checkedOutBy).filter((p) => p !== "someone")),
  };
  vocabCache.set(nodes, { edges, v });
  return v;
}

const FILLER = new Set(("show me find all the which that are is was were with in on for a an of any every list get give what where who whose why how when " +
  "does do did can could should would explain to by and or from at my our has have there those these please just only see things items everything anything stuff someone anyone somebody anybody it its whats").split(" "));
const QUESTION = new Set("why what how who when which where does do is are can should explain whats".split(" "));
const ARTICLE = new Set(["the", "a", "an", "any", "my", "our"]);
const KINDS: Record<string, GraphNodeType> = { document: "document", doc: "document", drawing: "document", file: "document", equipment: "asset", asset: "asset", pieceofequipment: "asset", area: "unit", operatingarea: "unit", unit: "unit", project: "project", library: "library" };
const KIND_LABEL: Record<string, string> = { document: "Documents", asset: "Equipment", unit: "Operating areas", project: "Projects", library: "Libraries" };
const TIME_LABEL: Record<string, string> = { today: "Changed today", yesterday: "Changed yesterday", week: "Changed this week", month: "Changed this month" };
const PERIODS: Record<string, string> = {};
for (const [span, words] of [["today", "today"], ["yesterday", "yesterday"], ["week", "this week|last week|past week|last 7 days|past 7 days|last seven days|recent|recently|lately"], ["month", "this month|last month|past month|last 30 days|past 30 days|last thirty days"]])
  for (const w of words.split("|")) PERIODS[squash(w)] = span;
const VERBS = new Set(["changed", "updated", "modified", "edited", "revised"]);
const TIME_SKIP = new Set(["in", "within", "during", "over", "the", "since"]);
const GAPS: Record<string, "bare" | "untied"> = {};
for (const p of "with no documents|with no docs|with no drawings|with no files|with no document|no documents|no document|no docs|no drawings|no files|without documents|without docs|without drawings|without any documents|bare|undocumented|missing documents".split("|")) GAPS[squash(p)] = "bare";
for (const p of "untied|not tied|not tied to equipment|not tied to any equipment|tied to no equipment|with no equipment|no equipment|without equipment|unlinked|not linked|orphaned".split("|")) GAPS[squash(p)] = "untied";
const GAP_LABEL = { bare: "No documents", untied: "Not tied yet" };
/** Words that name no type on their own ("Other equipment"). */
const GENERIC = new Set(["equipment", "other", "special", "package", "misc", "general", "unknown"]);
/** Other words for a type, used when the data's types don't say them. */
const SYNONYMS: Array<[string, string]> = [
  ["heat exchanger", "exchanger"], ["cooler", "exchanger"], ["condenser", "exchanger"], ["reboiler", "exchanger"], ["chiller", "exchanger"], ["fin fan", "exchanger"], ["air cooler", "exchanger"],
  ["furnace", "heater"], ["fired heater", "heater"], ["heater", "furnace"], ["drum", "vessel"], ["vessel", "drum"], ["separator", "vessel"], ["accumulator", "vessel"], ["knockout drum", "vessel"],
  ["column", "tower"], ["tower", "column"], ["fractionator", "tower"], ["stripper", "tower"], ["absorber", "tower"], ["blower", "compressor"], ["strainer", "filter"], ["psv", "valve"], ["relief valve", "valve"],
];

const COMMANDS = new Map<string, MapCommand>();
for (const [words, c] of [
  ["flat|flatten|flattened|lay flat|2d", { verb: "shape", shape: "flat" }], ["explode|exploded|spread|spread out|pull apart|apart|more space|more room", { verb: "apart", on: true }], ["together|close up|put back together", { verb: "apart", on: false }],
  ["ball|sphere|round|globe", { verb: "shape", shape: "ball" }], ["vase", { verb: "shape", shape: "vase" }], ["tower|stack|stacked", { verb: "shape", shape: "tower" }],
  ["tour|guided tour", { verb: "tour" }], ["present|presentation", { verb: "present" }], ["reset|clear|start over", { verb: "reset" }],
  ["fit|fit all|zoom fit|fit screen", { verb: "fit" }], ["top|top view|from above|top down|overhead|plan view", { verb: "top" }], ["side|side view|from side|eye level", { verb: "side" }],
] as Array<[string, MapCommand]>) for (const w of words.split("|")) COMMANDS.set(w, c);
const CMD_FILL = new Set("please make it the map turn into a an go switch to show me start take now view".split(" "));

/** A command only when the whole text is one: "make it flat", never "flat gasket". */
function commandOf(q: string): MapCommand | null {
  const words = q.toLowerCase().replace(/[^a-z0-9\s]+/g, " ").split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 6) return null;
  return COMMANDS.get(words.join(" ")) ?? COMMANDS.get(words.filter((w) => !CMD_FILL.has(w)).join(" ")) ?? null;
}

// ── Parsing ────────────────────────────────────────────────────────────
interface Tok { w: string; sq: string; s: number; e: number; poss: boolean; raw: string }
interface Named { id: string; label: string; full: string; starts: string[]; words: Set<string>; alias: Set<string> }
interface Prep { areas: Named[]; projects: Named[]; libraries: Named[]; types: Array<{ words: string[]; types: string[] }>; statuses: Map<string, string>; people: Array<{ name: string; full: string; first: string }> }
interface Cand { len: number; exact: number; pri: number; kind: ChipKind; key: string; label: string }

/** Words with where they sit; "rosa's" is "rosa", marked as owning. */
function tokensOf(q: string): Tok[] {
  return [...q.matchAll(/\S+/g)].map((m) => {
    const w = m[0].toLowerCase().replace(/^[^a-z0-9&]+|[^a-z0-9&]+$/g, ""), poss = /['’]s$/.test(w), s = m.index ?? 0, base = poss ? w.slice(0, -2) : w;
    return { w: base, sq: squash(base), s, e: s + m[0].length, poss, raw: m[0].replace(/^[("'“‘]+|[?!.,;:)"'”’]+$/g, "") };
  });
}
const joined = (t: Tok[], i: number, L: number, f = (x: Tok) => x.sq) => t.slice(i, i + L).map(f).join("");

const named = (id: string, label: string, alias: string[] = []): Named => {
  const words = label.split(/[^A-Za-z0-9]+/).map(squash).filter(Boolean);
  return { id, label, full: squash(label), starts: words.map((_, i) => words.slice(i).join("")), words: new Set(words), alias: new Set(alias.map(squash)) };
};

const prepCache = new WeakMap<QueryVocab, Prep>();
function prep(v: QueryVocab): Prep {
  if (prepCache.has(v)) return prepCache.get(v)!;
  // Type phrases: each part's noun ("valve"), the whole part ("relief
  // valve") and a code in brackets ("psv"), all singular.
  const phrases = new Map<string, Set<string>>();
  const put = (words: string[], t: string) => { if (words.length && !words.every((w) => GENERIC.has(w))) add(phrases, words.join(" "), t); };
  for (const t of v.types) for (const part of t.split(/\s*[/,]\s*/)) {
    const words = part.replace(/\([^)]*\)/g, " ").split(/\s+/).map((w) => sing(squash(w))).filter(Boolean);
    put(words.slice(-1), t);
    if (words.length > 1) put(words, t);
    const code = part.match(/\(([^)]+)\)/)?.[1];
    if (code) put([squash(code)], t);
  }
  for (const [syn, noun] of SYNONYMS) if (!phrases.has(syn) && phrases.has(noun)) phrases.set(syn, new Set(phrases.get(noun)));
  const p: Prep = {
    areas: v.areas.map((a) => named(a.id, a.label, a.code ? [`unit ${a.code}`] : [])),
    projects: v.projects.map((x) => named(x.id, x.label)),
    libraries: v.libraries.map((x) => named(x.id, x.label)),
    types: [...phrases].map(([k, ts]) => ({ words: k.split(" "), types: [...ts] })),
    statuses: new Map(v.statuses.flatMap((s): Array<[string, string]> => [[squash(s), s], [`${squash(s)}s`, s]])),
    people: v.people.map((name) => ({ name, full: squash(name), first: squash(name.split(/\s+/)[0]) })),
  };
  prepCache.set(v, p);
  return p;
}

/** The longest name at i: whole name or alias (2), one whole word of it
 *  (1), or the start of the name or of any word in it (0), 3+ letters. */
function nameAt(t: Tok[], i: number, list: Named[]): { len: number; exact: number; item: Named } | null {
  for (let L = Math.min(5, t.length - i); L >= 1; L--) {
    const s = joined(t, i, L);
    if (s.length < 3) continue;
    let best: { len: number; exact: number; item: Named } | null = null;
    for (const it of list) {
      const exact = it.full === s || it.alias.has(s) ? 2 : it.words.has(s) ? 1 : it.starts.some((x) => x.startsWith(s)) ? 0 : -1;
      if (exact > (best?.exact ?? -1)) best = { len: L, exact, item: it };
    }
    if (best) return best;
  }
  return null;
}

/** A person by first name or the start of the full name ("rosa", "rosa k"). */
function personAt(t: Tok[], i: number, P: Prep, only?: number): { len: number; name: string } | null {
  for (let L = only ?? Math.min(3, t.length - i); L >= (only ?? 1); L--) {
    const s = joined(t, i, L);
    const p = s && P.people.find((x) => x.first === s || (s.length >= 3 && x.full.startsWith(s)));
    if (p) return { len: L, name: p.name };
  }
  return null;
}

/** Everything that could start at word i. */
function candidates(t: Tok[], i: number, P: Prep): Cand[] {
  const out: Cand[] = [];
  const fixed = (len: number, kind: ChipKind, key: string, label: string, pri: number) => out.push({ len, exact: 2, pri, kind, key, label });
  for (let L = Math.min(5, t.length - i); L >= 1; L--) {
    const s = joined(t, i, L);
    if (GAPS[s]) fixed(L, "gap", `gap:${GAPS[s]}`, GAP_LABEL[GAPS[s]], 9);
    if (PERIODS[s]) fixed(L, "time", `time:${PERIODS[s]}`, TIME_LABEL[PERIODS[s]], 9);
    const st = L <= 3 ? P.statuses.get(s) : undefined;
    if (st) fixed(L, "status", `status:${st}`, st, 8);
    const k = L <= 3 ? KINDS[joined(t, i, L, (x) => sing(x.sq))] : undefined;
    if (k) fixed(L, "kind", `kind:${k}`, KIND_LABEL[k], 7);
  }
  // "changed" alone is this week; "changed in the last 30 days" is a month.
  if (VERBS.has(t[i].w)) {
    let k = i + 1;
    while (k < t.length && TIME_SKIP.has(t[k].w)) k++;
    let span = "week", len = 1;
    for (let L = Math.min(3, t.length - k); L >= 1; L--) if (PERIODS[joined(t, k, L)]) { span = PERIODS[joined(t, k, L)]; len = k + L - i; break; }
    fixed(len, "time", `time:${span}`, TIME_LABEL[span], 9);
  }
  // "checked out", "checked out by/to rosa", "rosa's".
  for (const L of [2, 1]) if (i + L <= t.length && ["checkedout", "checkout", "checkouts"].includes(joined(t, i, L))) {
    const by = t[i + L];
    const who = by && (by.w === "by" || by.w === "to") ? personAt(t, i + L + 1, P) : null;
    if (who) fixed(L + 1 + who.len, "person", `person:${who.name}`, `Checked out to ${who.name}`, 9);
    else fixed(L, "person", "person:*", "Checked out", 9);
    break;
  }
  for (let L = 1; L <= 3 && i + L <= t.length; L++) if (t[i + L - 1].poss) {
    const who = personAt(t, i, P, L);
    if (who) fixed(L, "person", `person:${who.name}`, `Checked out to ${who.name}`, 9);
    break;
  }
  if (FILLER.has(t[i].w)) return out;
  // Equipment types: the longest phrase wins; a word that names several
  // ("valves") takes them all.
  let best = 0;
  const types = new Set<string>();
  for (const ph of P.types) {
    const L = ph.words.length;
    if (L < best || i + L > t.length || !ph.words.every((w, k) => sing(t[i + k].sq) === w)) continue;
    if (L > best) { best = L; types.clear(); }
    for (const x of ph.types) types.add(x);
  }
  if (best) {
    const list = [...types], said = t.slice(i, i + best).map((x, k) => (k === best - 1 ? plural(x.w) : x.w)).join(" ");
    out.push({ len: best, exact: 2, pri: 6, kind: "type", key: `type:${list.join("|")}`, label: list.length === 1 ? list[0] : said.replace(/^./, (c) => c.toUpperCase()) });
  }
  const a = nameAt(t, i, P.areas);
  if (a) out.push({ len: a.len, exact: a.exact, pri: 5, kind: "area", key: `area:${a.item.id}`, label: a.item.label });
  const l = nameAt(t, i, P.libraries);
  if (l) out.push({ len: l.len, exact: l.exact, pri: 4, kind: "library", key: `library:${l.item.id}`, label: l.item.label });
  // A project needs "on/for" before it or "project" after it.
  const p = nameAt(t, i, P.projects);
  if (p) {
    let j = i - 1;
    while (j >= 0 && ARTICLE.has(t[j].w)) j--;
    const before = j >= 0 && ["on", "for", "under"].includes(t[j].w);
    const after = i + p.len < t.length && ["project", "projects", "job"].includes(t[i + p.len].sq);
    if (before || after) out.push({ len: p.len + (after ? 1 : 0), exact: p.exact, pri: 10, kind: "project", key: `project:${p.item.id}`, label: p.item.label });
  }
  return out;
}

export function parseMapQuery(q: string, vocab: QueryVocab): ParsedQuery {
  const text = q.trim();
  const command = commandOf(text);
  if (command) return { chips: [], rest: "", command, question: false };
  const t = tokensOf(q);
  const question = text.endsWith("?") || (t.length > 0 && QUESTION.has(t[0].w));
  const P = prep(vocab);
  const chips: QueryChip[] = [];
  const used = t.map(() => false);
  for (let i = 0; i < t.length;) {
    let c: Cand | null = null;
    if (t[i].sq) for (const x of candidates(t, i, P)) if (!c || x.len > c.len || (x.len === c.len && (x.exact > c.exact || (x.exact === c.exact && x.pri > c.pri)))) c = x;
    if (!c) { i++; continue; }
    chips.push({ key: c.key, kind: c.kind, label: c.label, span: [t[i].s, t[i + c.len - 1].e] });
    for (let k = i; k < i + c.len; k++) used[k] = true;
    i += c.len;
  }
  if (!chips.length) {
    // A question searches what it's about, not its question words: "why
    // is P-26 late?" looks for P-26 (a tag-like word wins), and the
    // question itself goes to Intelligence.
    if (question) {
      const words = t.filter((x) => x.sq && !FILLER.has(x.w));
      const tags = words.filter((x) => /\d/.test(x.raw));
      return { chips, rest: (tags.length ? tags : words).map((x) => x.raw).join(" "), command: null, question };
    }
    return { chips, rest: text, command: null, question };
  }
  // What's left, a run at a time between chips, is searched as text.
  const rest: string[] = [];
  let run: Tok[] = [];
  const flush = () => {
    const w = run.filter((x) => x.sq && !FILLER.has(x.w)), label = w.map((x) => x.raw).join(" ");
    if (w.length) { rest.push(label); chips.push({ key: `text:${squash(label)}`, kind: "text", label, span: [w[0].s, w[w.length - 1].e] }); }
    run = [];
  };
  t.forEach((x, k) => (used[k] ? flush() : run.push(x)));
  flush();
  chips.sort((a, b) => a.span[0] - b.span[0]);
  return { chips, rest: rest.join(" "), command: null, question };
}

// ── Running it on the graph ────────────────────────────────────────────
type Groups = Array<[ChipKind, QueryChip[]]>;
/** Asked of a piece of equipment through the documents tied to it. */
const DOC_SIDE = new Set<ChipKind>(["status", "person", "time", "library"]);
const SELF: Partial<Record<GraphNodeType, ChipKind>> = { unit: "area", project: "project", library: "library" };

function within(at: string | undefined, span: string, now: number): boolean {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t) || t > now + DAY) return false;
  const today = startOfDay(now);
  return span === "today" ? t >= today : span === "yesterday" ? t >= today - DAY && t < today : t >= today - (span === "month" ? 29 : 6) * DAY;
}

/** What the sentence is about: what was named ("documents"), else the
 *  first thing that reads as a noun (a type is equipment; a status or a
 *  library is documents), else what the rest implies. Only places: what's
 *  in them, and the place itself. */
function subjectOf(chips: QueryChip[], g: Map<ChipKind, QueryChip[]>): { kinds: Set<GraphNodeType>; place: QueryChip | null } {
  const said = new Set(chips.filter((c) => c.kind === "kind").map((c) => valOf(c) as GraphNodeType));
  if (said.size) return { kinds: said, place: null };
  const noun = chips.find((c) => c.kind === "type" || c.kind === "status" || c.kind === "library");
  if (noun) return { kinds: new Set([noun.kind === "type" ? "asset" : "document"]), place: null };
  const gap = g.get("gap");
  if (g.has("person") || g.has("time") || gap?.some((c) => valOf(c) === "untied")) return { kinds: new Set(["document"]), place: null };
  if (gap) return { kinds: new Set(["asset"]), place: null };
  const places = [...(g.get("area") ?? []), ...(g.get("project") ?? [])];
  const kinds = new Set<GraphNodeType>(["asset", "document"]);
  if (places.length !== 1) return { kinds, place: null };
  kinds.add(places[0].kind === "area" ? "unit" : "project");
  return { kinds, place: places[0] };
}

export function runMapQuery(p: ParsedQuery, nodes: GraphNode[], edges: GraphEdge[], opts: { now?: number } = {}): { hits: FindHit[]; answer: string } {
  const chips = p.chips.filter((c) => c.kind !== "text");
  if (!chips.length) return { hits: findOnMap(p.rest, nodes, edges), answer: "" };
  const ix = indexOf(nodes, edges);
  const now = opts.now ?? Date.now();
  // Chips of one kind are either-or ("pumps and exchangers"); kinds all hold.
  const g = new Map<ChipKind, QueryChip[]>();
  for (const c of chips) if (c.kind !== "kind" && !g.get(c.kind)?.some((x) => x.key === c.key)) g.set(c.kind, [...(g.get(c.kind) ?? []), c]);
  const groups: Groups = [...g];
  const { kinds, place } = subjectOf(chips, g);
  const ago = (at: string) => `changed ${agoShort(Date.parse(at), now)}`;

  const tiedOfType = (d: string, v: string) => { const ts = v.split("|"); for (const a of ix.docAssets.get(d) ?? []) if (ts.includes(ix.type.get(a)!)) return a; return null; };
  const docHas = (d: string, c: QueryChip): boolean => {
    const v = valOf(c), m = ix.byId.get(d)?.meta;
    switch (c.kind) {
      case "area": return !!ix.docArea.get(d)?.has(v);
      case "project": return !!ix.docProj.get(d)?.has(v);
      case "library": return !!ix.docLib.get(d)?.has(v);
      case "status": return squash(m?.status ?? "") === squash(v);
      case "person": return v === "*" ? !!m?.checkedOutBy : m?.checkedOutBy === v;
      case "time": return within(m?.updatedAt, v, now);
      // The Gaps view's rule: site-wide and comparison documents never are.
      case "gap": return v === "untied" && gapWhy(m?.reach, !!ix.docArea.get(d)?.size, !!ix.docAssets.get(d)?.size) !== null;
      case "type": return tiedOfType(d, v) !== null;
      default: return true;
    }
  };
  const assetHas = (a: string, c: QueryChip): boolean => {
    const v = valOf(c);
    return c.kind === "type" ? v.split("|").includes(ix.type.get(a)!) : c.kind === "area" ? !!ix.assetArea.get(a)?.has(v)
      : c.kind === "project" ? !!ix.assetProj.get(a)?.has(v) : c.kind === "gap" ? v === "bare" && !ix.assetDocs.get(a)?.size : true;
  };
  const docOk = (d: string, gs: Groups) => gs.every(([, cs]) => cs.some((c) => docHas(d, c)));
  /** The tied document that answers the document side of the ask. */
  const docFor = (a: string, side: Groups) => { for (const d of ix.assetDocs.get(a) ?? []) if (docOk(d, side)) return d; return null; };
  const split = (gs: Groups) => [gs.filter(([k]) => !DOC_SIDE.has(k)), gs.filter(([k]) => DOC_SIDE.has(k))];
  const assetOk = (a: string, own: Groups, side: Groups) => own.every(([, cs]) => cs.some((c) => assetHas(a, c))) && (!side.length || docFor(a, side) !== null);
  const [own, side] = split(groups);
  /** An area, project or library: it is the one named, and something in it
   *  answers the rest. Counts what does, by kind. */
  const boxOk = (n: GraphNode) => {
    const self = SELF[n.type]!, id = n.type === "unit" ? ix.area.get(n.id)! : n.id, inside = new Map<GraphNodeType, number>();
    if (g.get(self) && !g.get(self)!.some((c) => valOf(c) === id)) return { ok: false, inside };
    const gs = groups.filter(([k]) => k !== self);
    if (!gs.length) return { ok: true, inside };
    const [o, s] = split(gs);
    for (const m of ix.members.get(id) ?? []) {
      const t = ix.byId.get(m)!.type;
      if (t === "asset" ? assetOk(m, o, s) : docOk(m, gs)) inside.set(t, (inside.get(t) ?? 0) + 1);
    }
    return { ok: inside.size > 0, inside };
  };

  // Why each one is on the list, in a few words.
  const first = (k: ChipKind, f: (c: QueryChip) => boolean) => g.get(k)?.find(f);
  const assetWhy = (a: string) => {
    const parts = [one(ix.type.get(a)!)];
    for (const k of ["area", "project"] as const) { const c = first(k, (x) => assetHas(a, x)); if (c) parts.push(`${k === "area" ? "in" : "on"} ${c.label}`); }
    if (g.get("gap")?.some((c) => valOf(c) === "bare")) parts.push("no documents");
    const d = side.length ? ix.byId.get(docFor(a, side)!)! : null;
    if (d) parts.push(g.has("time") && d.meta?.updatedAt ? `${d.label} ${ago(d.meta.updatedAt)}` : g.has("person") ? `${d.label} checked out` : g.has("status") ? `${d.meta?.status} ${d.label}` : d.label);
    return parts.slice(0, 3).join(" · ");
  };
  const docWhy = (n: GraphNode, via: string | null) => {
    const m = n.meta, parts = [m?.status || KIND_WORD.document];
    const eq = via ?? (g.get("type") ?? []).map((c) => tiedOfType(n.id, valOf(c))).find(Boolean);
    if (eq) parts.push(`on ${ix.byId.get(eq)!.label}`);
    if (g.has("person") && m?.checkedOutBy) parts.push(`checked out to ${m.checkedOutBy}`);
    if (g.has("time") && m?.updatedAt) parts.push(ago(m.updatedAt));
    for (const k of ["area", "project", "library"] as const) { const c = first(k, (x) => docHas(n.id, x)); if (c) parts.push(`${k === "project" ? "on" : "in"} ${c.label}`); }
    if (g.get("gap")?.some((c) => valOf(c) === "untied")) parts.push("not tied yet");
    return parts.slice(0, 3).join(" · ");
  };

  // The text matches by name as Find does, or a document by its
  // equipment's name ("P-101 drafts").
  const text = squash(p.rest).length >= 2 ? new Map(findOnMap(p.rest, nodes, edges).map((h) => [h.id, h.score])) : null;
  const viaEq = (d: string) => { for (const a of ix.docAssets.get(d) ?? []) if ((text?.get(a) ?? 0) >= 2) return a; return null; };
  const hits: FindHit[] = [], counts = new Map<GraphNodeType, number>();
  for (const n of nodes) {
    if (!FIND_TYPES.has(n.type) || !kinds.has(n.type) || (n.type === "unit" && ix.area.get(n.id) !== n.id)) continue;
    const via = text && !text.has(n.id) && n.type === "document" ? viaEq(n.id) : null;
    const score = text ? text.get(n.id) ?? (via ? 1 : 0) : 1;
    if (!score) continue;
    let why: string | null = null;
    if (n.type === "asset") { if (assetOk(n.id, own, side)) why = assetWhy(n.id); }
    else if (n.type === "document") { if (docOk(n.id, groups)) why = docWhy(n, via); }
    else { const b = boxOk(n); if (b.ok) why = [KIND_WORD[n.type], ...[...b.inside].map(([k, x]) => count(x, NOUN[k]))].join(" · "); }
    if (why === null) continue;
    hits.push({ id: n.id, label: n.label, type: n.type, score, why });
    counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
  }
  const placeId = place && valOf(place);
  hits.sort((a, b) => Number(b.id === placeId) - Number(a.id === placeId) || (text ? b.score - a.score : 0) || byLabel(a.label, b.label));
  return { hits, answer: sentence(g, kinds, place, counts, text ? p.rest : "") };
}

/** One plain line: "12 pumps in Crude Unit.", "No drafts changed this week." */
function sentence(g: Map<ChipKind, QueryChip[]>, kinds: Set<GraphNodeType>, place: QueryChip | null, counts: Map<GraphNodeType, number>, rest: string): string {
  const types = g.get("type") ?? [], status = g.get("status") ?? [], libs = g.get("library") ?? [];
  const labels = (k: ChipKind) => (g.get(k) ?? []).map((c) => c.label).join(" or ");
  const used = new Set<ChipKind>();
  const typeNoun = (many: boolean) => types.map((c) => (many ? lowerTitle(c.label) : one(lowerTitle(c.label)))).join(" or ");
  const prepStatus = (s: string) => /^(in|on|under|for|awaiting) /.test(s);
  // A library whose name is a plural noun names the documents: "4 P&IDs".
  const libNoun = libs.length === 1 && /s$/i.test(libs[0].label) && libs[0].label.split(/\s+/).length <= 2 ? libs[0].label : null;
  /** "drafts", "issued documents", "documents in review", "issued P&IDs". */
  const docNoun = (many: boolean): string => {
    const docs = libNoun ? lowerTitle(many ? libNoun : one(libNoun)) : many ? "documents" : "document";
    if (libNoun) used.add("library");
    if (!status.length) return docs;
    used.add("status");
    return status.map((c) => { const s = lowerTitle(c.label); return squash(s) === "draft" && !libNoun ? (many ? "drafts" : "draft") : prepStatus(s) ? `${docs} ${s}` : `${s} ${docs}`; }).join(" or ");
  };
  const placeType = place?.kind === "area" ? "unit" : place ? "project" : null;
  const order = (["asset", "document", "unit", "project", "library"] as GraphNodeType[]).filter((k) => kinds.has(k) && k !== placeType);
  const nouns = new Map<GraphNodeType, [string, string]>();
  for (const k of order) {
    if (k === "asset" && types.length) used.add("type");
    nouns.set(k, k === "asset" && types.length ? [typeNoun(false), typeNoun(true)] : k === "document" ? [docNoun(false), docNoun(true)] : NOUN[k]);
  }
  // Equipment, areas and projects are asked about through what's tied to
  // them: "pumps with drafts changed this week", "projects with pumps".
  const boxes = order.every((k) => k !== "asset" && k !== "document");
  const sideNoun = (boxes || (order.length === 1 && order[0] === "asset")) && [...DOC_SIDE].some((k) => g.has(k)) ? docNoun(true) : null;
  const q: string[] = [];
  if (types.length && !used.has("type")) q.push(`${boxes ? "with" : "on"} ${typeNoun(true)}`);
  if (g.has("area") && place?.kind !== "area") q.push(`in ${labels("area")}`);
  if (g.has("project") && place?.kind !== "project") q.push(`on ${labels("project")}`);
  const docBits = [
    g.has("library") && !used.has("library") ? `in ${labels("library")}` : "",
    g.has("person") ? (g.get("person") ?? []).map((c) => low1(c.label)).join(" or ") : "",
    g.has("time") ? (g.get("time") ?? []).map((c) => low1(c.label)).join(" or ") : "",
  ].filter(Boolean);
  if (sideNoun) q.push(["with", sideNoun, ...docBits].join(" "));
  else q.push(...docBits);
  const gap = new Set((g.get("gap") ?? []).map(valOf));
  if (gap.has("bare")) q.push("with no documents");
  if (gap.has("untied")) q.push("not tied yet");
  if (rest) q.push(`matching "${rest}"`);
  const tail = q.length ? ` ${q.join(" ")}` : "";
  const parts = order.filter((k) => counts.get(k)).map((k) => count(counts.get(k)!, nouns.get(k)!));
  const none = order.map((k) => (k === "asset" && !types.length ? "equipment" : nouns.get(k)![1])).join(" or ");
  const s = place ? (parts.length ? `${place.label}: ${parts.join(" and ")}${tail}` : `${place.label} has no equipment or documents${tail}`)
    : parts.length ? `${parts.join(" and ")}${tail}` : `No ${none}${tail}`;
  return s.endsWith(".") ? s : `${s}.`;
}

// ── Chips the person takes off, and examples to try ────────────────────
const DANGLE = new Set(["in", "on", "by", "with", "to", "for", "at", "from", "of", "under", "within", "and", "or"]);

/** The text with that chip's words taken out, and the "in" / "on" / "by" /
 *  "with" that led into them. Only filler left reads as nothing. */
export function dropChip(q: string, chip: QueryChip): string {
  const words = q.slice(0, chip.span[0]).split(/\s+/).filter(Boolean);
  let k = words.length;
  while (k > 0 && ARTICLE.has(words[k - 1].toLowerCase())) k--;
  if (k > 0 && DANGLE.has(words[k - 1].toLowerCase())) words.length = k - 1;
  const after = q.slice(chip.span[1]).split(/\s+/).filter(Boolean);
  if (!words.length) while (after.length && ["with", "by", "and", "or"].includes(after[0].toLowerCase())) after.shift();
  const all = [...words, ...after];
  while (all.length && ["and", "or"].includes(all[all.length - 1].toLowerCase())) all.pop();
  return all.every((w) => FILLER.has(squash(w))) ? "" : all.join(" ").replace(/^[\s,;]+|[\s,;]+$/g, "");
}

/** Four short things to try, made from the site's own names. */
export function queryExamples(vocab: QueryVocab): string[] {
  const type = vocab.types.find((t) => !t.split(/\s*\/\s*/)[0].split(/\s+/).every((w) => GENERIC.has(sing(squash(w)))));
  const area = vocab.areas[0];
  const out: string[] = [];
  if (type && area) out.push(`${lowerTitle(type.split(/\s*\/\s*/)[0])} in ${area.label}`);
  out.push("changed this week");
  if (vocab.people.length) out.push("checked out");
  else if (vocab.statuses.some((s) => squash(s) === "draft")) out.push("drafts");
  if (vocab.libraries.length && area) out.push(`${vocab.libraries[0].label} in ${area.label}`);
  if (out.length < 3) out.push("documents with no equipment");
  return [...out.slice(0, 3), vocab.types.length ? "equipment with no documents" : "documents with no equipment"].filter((x, i, a) => a.indexOf(x) === i);
}

// ── Narrowing: how the matches split ───────────────────────────────────
export interface QueryFacet {
  kind: "area" | "type" | "kind" | "status";
  label: string;
  /** How many of the matches it keeps. */
  n: number;
  /** The words added to the sentence to narrow to it (so the chips and
   *  the sentence stay the one truth). */
  words: string;
}

/** Ways to narrow what Find matched, each with how many it keeps: by
 *  operating area, equipment type, kind and status. A way shows only when
 *  it truly splits the matches (two or more groups) and the sentence
 *  doesn't already say it. The biggest groups first, a few each. */
export function queryFacets(hits: Array<{ id: string; type: GraphNodeType }>, p: ParsedQuery, nodes: GraphNode[], edges: GraphEdge[], per = 4): QueryFacet[] {
  if (hits.length < 4) return [];
  const ix = indexOf(nodes, edges);
  const said = new Set(p.chips.map((c) => c.kind));
  const out: QueryFacet[] = [];
  const group = (kind: QueryFacet["kind"], keyOf: (id: string, t: GraphNodeType) => Array<{ key: string; label: string; words: string }>) => {
    const m = new Map<string, QueryFacet>();
    let covered = 0;
    for (const h of hits) {
      const ks = keyOf(h.id, h.type);
      if (ks.length) covered++;
      for (const k of ks) { const was = m.get(k.key); if (was) was.n++; else m.set(k.key, { kind, label: k.label, n: 1, words: k.words }); }
    }
    // A split, not one group holding everything.
    const list = [...m.values()].filter((f) => f.n < hits.length || covered < hits.length);
    if (list.length < 2 && !(list.length === 1 && list[0].n < hits.length)) return;
    out.push(...list.sort((a, b) => b.n - a.n || byLabel(a.label, b.label)).slice(0, per));
  };
  if (!said.has("area")) group("area", (id) => {
    const at = ix.byId.get(id)?.type === "asset" ? ix.assetArea.get(id) : ix.docArea.get(id) ?? (ix.area.get(id) ? new Set([ix.area.get(id)!]) : undefined);
    return [...(at ?? [])].map((a) => ix.byId.get(a)).filter((a): a is GraphNode => !!a).map((a) => ({ key: a.id, label: a.label, words: `in ${a.label}` }));
  });
  if (!said.has("type") && !said.has("kind")) group("kind", (_id, t) => (t === "asset" || t === "document" ? [{ key: t, label: KIND_LABEL[t], words: t === "asset" ? "equipment" : "documents" }] : []));
  if (!said.has("type")) group("type", (id, t) => {
    if (t !== "asset") return [];
    const ty = ix.type.get(id);
    if (!ty) return [];
    const first = lowerTitle(ty.split(/\s*\/\s*/)[0]);
    return [{ key: squash(ty), label: ty, words: first.endsWith("s") ? first : `${first}s` }];
  });
  if (!said.has("status")) group("status", (id, t) => {
    const st = t === "document" ? ix.byId.get(id)?.meta?.status?.trim() : undefined;
    return st ? [{ key: squash(st), label: st, words: st.toLowerCase() }] : [];
  });
  return out;
}
