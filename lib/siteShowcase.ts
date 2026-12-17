// lib/siteShowcase.ts: what Home's site map says and lights. Pure.
//
// The map is the estate globe (lib/estate3d). This file reads the facts
// off the same graph (how much there is, how much is tied together, what
// changed this week, what's in work) and decides what to light for each
// view: what needs you, what changed, the gaps, what's in work. Nothing
// is invented: every count is a list of real ids you can open.

import type { GraphNode, GraphEdge, GraphNodeType } from "@/lib/orgGraph";
import type { MapRole } from "@/components/graph/graphTheme";
import type { LitSev } from "@/components/graph/siteMapTypes";
import { categoryOf } from "@/lib/estateTree";
import { nameHolds, tagKey } from "@/lib/findCore";
import { gapWhy, rulesFor, rulesByType, type AppliesRule, type Reach } from "@/lib/estate/reach";

export { gapWhy };

export type { LitSev };

/** Where Home's map keeps its view (focus, layers, names, Play). /graph
 *  reads Play from it, so one Pause stops motion on both maps. */
export const SITE_VIEW_KEY = "site-map-view";
export function motionPaused(): boolean {
  try { return (JSON.parse(localStorage.getItem(SITE_VIEW_KEY) ?? "null") as { play?: unknown } | null)?.play === false; }
  catch { return false; }
}

/** What the map lights. "team" is what the team did lately (the Team
 *  view: faces where the work happened); the others are the site's lists. */
export type Lens = "needs" | "week" | "gaps" | "work" | "team";

export const LENSES: Array<{ key: Exclude<Lens, "team">; label: string }> = [
  { key: "needs", label: "Needs you" },
  { key: "week", label: "This week" },
  { key: "gaps", label: "Gaps" },
  { key: "work", label: "In work" },
];

export interface SiteFacts {
  areas: number;
  equipment: number;
  documents: number;
  /** Share of the documents that should be tied (a unit's or a piece of
   *  equipment's) that are (0 to 100), null when none should be. Site-wide
   *  and comparison documents are left out: they are never gaps. */
  tiedPct: number | null;
  /** Documents that should be tied and aren't: a unit's document on no
   *  unit and no equipment, an equipment document on no equipment. */
  untied: string[];
  /** Why each untied document is a gap, by id. */
  untiedWhy: Map<string, string>;
  /** Equipment with no documents. */
  bare: string[];
  /** Documents changed in the last 7 days, newest first. */
  week: string[];
  /** Changes per day, oldest first, the last is today (7 numbers). */
  spark: number[];
  /** Checked out to someone, and drafts. */
  out: string[];
  drafts: string[];
}

const DAY = 86_400_000;
/** Links that tie a document to a piece of equipment. */
const TIES = new Set(["tag", "mention", "finding", "plot"]);

const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

export function siteFacts(nodes: GraphNode[], edges: GraphEdge[], now = Date.now()): SiteFacts {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const docs = nodes.filter((n) => n.type === "document");
  const assets = nodes.filter((n) => n.type === "asset");
  const areas = new Set(nodes.filter((n) => n.type === "unit").map((n) => n.label.trim().toLowerCase())).size;
  const tiedDocs = new Set<string>(), usedAssets = new Set<string>(), onUnit = new Set<string>();
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const doc = a.type === "document" ? a : b.type === "document" ? b : null;
    if (!doc) continue;
    if (e.type === "unit") { if ((a.type === "unit" || b.type === "unit")) onUnit.add(doc.id); continue; }
    if (!TIES.has(e.type)) continue;
    const eq = a.type === "asset" ? a : b.type === "asset" ? b : null;
    if (eq) { tiedDocs.add(doc.id); usedAssets.add(eq.id); }
  }
  const untiedWhy = new Map<string, string>();
  let gapable = 0, held = 0;
  for (const d of docs) {
    const reach = d.meta?.reach;
    if (reach === "site" || reach === "compare") continue;
    gapable++;
    const why = gapWhy(reach, onUnit.has(d.id), tiedDocs.has(d.id));
    if (why) untiedWhy.set(d.id, why); else held++;
  }
  const today = startOfDay(now);
  const weekStart = today - 6 * DAY;
  const spark = [0, 0, 0, 0, 0, 0, 0];
  const changed: Array<{ id: string; at: number }> = [];
  for (const d of docs) {
    const at = d.meta?.updatedAt ? Date.parse(d.meta.updatedAt) : NaN;
    if (!Number.isFinite(at) || at < weekStart || at > now + DAY) continue;
    changed.push({ id: d.id, at });
    spark[Math.min(6, Math.max(0, Math.floor((startOfDay(at) - weekStart) / DAY)))]++;
  }
  changed.sort((a, b) => b.at - a.at);
  return {
    areas,
    equipment: assets.length,
    documents: docs.length,
    tiedPct: gapable ? Math.round((held / gapable) * 100) : null,
    untied: [...untiedWhy.keys()],
    untiedWhy,
    bare: assets.filter((a) => !usedAssets.has(a.id)).map((a) => a.id),
    week: changed.map((c) => c.id),
    spark,
    out: docs.filter((d) => d.meta?.checkedOutBy).map((d) => d.id),
    drafts: docs.filter((d) => (d.meta?.status ?? "").toLowerCase() === "draft").map((d) => d.id),
  };
}

/** The graph node a Home item points at: the document in `?doc=`, the
 *  project or equipment in the path. Null when it points at none. */
export function nodeForLink(link: string, nodes: GraphNode[] | Map<string, GraphNode>): string | null {
  const has = (id: string) => (nodes instanceof Map ? nodes.has(id) : nodes.some((n) => n.id === id));
  const [path, query = ""] = link.split("#")[0].split("?");
  const doc = new URLSearchParams(query).get("doc");
  if (doc && has(`doc:${doc}`)) return `doc:${doc}`;
  const proj = path.match(/^\/projects\/([^/?#]+)/)?.[1];
  if (proj && has(`proj:${proj}`)) return `proj:${proj}`;
  const tag = path.match(/^\/assets\/([^/?#]+)/)?.[1];
  if (tag) {
    const want = `/assets/${tag}`;
    const list = nodes instanceof Map ? [...nodes.values()] : nodes;
    const hit = list.find((n) => n.type === "asset" && n.href.split("?")[0] === want);
    if (hit) return hit.id;
  }
  return null;
}

/** One line in a view's list: what it is, why it's lit, where it sits. */
export interface LitItem {
  /** The graph node (a document, equipment, project). */
  id: string;
  /** Where it sits on the globe (itself, or what it is folded into). */
  at: string;
  title: string;
  detail: string;
  color: string;
  /** How serious: late, your turn, a gap, changed, checked out, draft. */
  sev: LitSev;
  href: string;
  /** The Today item behind it, for "Needs you". */
  needKey?: string;
  /** A gap's kind: equipment with no documents ("bare"), or a unit's or
   *  equipment document not tied yet ("untied"). */
  gap?: "bare" | "untied";
  /** A document's library and folder, in words ("Procedures › Emergency
   *  Planning and Response"), so a row under a group says where it's filed. */
  where?: string;
}

/** A folder as filedAt needs it: its name and the folder it sits in. */
export interface FolderLine { name: string; parentId: string | null }

/** Where a document is filed, in words: its library, then its folders
 *  ("Procedures › PSM › Emergency Planning and Response"; a deep one keeps
 *  its first and last two: "Site Standards › … › Piping › Valves"). Null
 *  for anything else, or when neither is known. */
export function filedAt(n: GraphNode, nodes: Map<string, GraphNode>, folders?: Map<string, FolderLine>): string | null {
  if (n.type !== "document") return null;
  const lib = /^\/documents\/([^/?#]+)/.exec(n.href)?.[1];
  const libLabel = lib ? nodes.get(`lib:${lib}`)?.label : undefined;
  const chain: string[] = [];
  let f = n.meta?.folderId ?? null, guard = 0;
  while (f && guard++ < 32) {
    const x = folders?.get(f);
    if (!x) break;
    if (x.name.trim()) chain.unshift(x.name.trim());
    f = x.parentId;
  }
  const path = chain.length > 3 ? [chain[0], "\u2026", ...chain.slice(-2)] : chain;
  const parts = [libLabel?.trim(), ...path].filter((x): x is string => !!x);
  return parts.length ? parts.join(" \u203a ") : null;
}

export interface NeedLike {
  key: string; name: string; todo: string; link: string; overdue: boolean; yourTurn: boolean;
}

export interface LensColors { late: string; turn: string; changed: string; gap: string; out: string; draft: string }

/** Worst first: late, then your turn or a gap, then the news (changed,
 *  checked out, draft). */
export const SEV_RANK: Record<LitSev, number> = { late: 0, turn: 1, gap: 1, changed: 2, out: 2, draft: 2 };

/** What a view lights, in its order: the lights by globe point (the
 *  strongest color wins where two share one) and how serious each is,
 *  the lit points in list order (they ripple once in that order), the
 *  list, how many items aren't on the map, and the site-wide total
 *  (the same in every view: items + offMap).
 *
 *  "Needs you" is what's late or waiting on you, the same set the Today
 *  card counts (needsYouNow): news is not on it. */
export function lensItems(lens: Lens, args: {
  nodes: Map<string, GraphNode>; facts: SiteFacts; place: Map<string, string>;
  needs: NeedLike[]; colors: LensColors; now?: number;
  /** Folders by id, so a document's row says where it's filed. */
  folders?: Map<string, FolderLine>;
}): { lights: Map<string, string>; lightSev: Map<string, LitSev>; ripple: string[]; items: LitItem[]; offMap: number; total: number } {
  const { nodes, facts, place, needs, colors } = args;
  const items: LitItem[] = [];
  let offMap = 0;
  const add = (id: string, sev: LitSev, detail: string, needKey?: string, title?: string, gap?: LitItem["gap"]) => {
    const n = nodes.get(id);
    const at = place.get(id);
    if (!n || !at) { offMap++; return; }
    const where = filedAt(n, nodes, args.folders);
    items.push({ id, at, title: title ?? n.label, detail, color: colors[sev], sev, href: n.href, needKey, ...(gap ? { gap } : {}), ...(where ? { where } : {}) });
  };
  if (lens === "needs") {
    // One row per thing: notices about the same document (a weekly
    // reminder sent again, a review and its owner-behind) are one row, at
    // its worst, saying each thing asked. Dec 9: one procedure listed 14
    // times, and "14 need you" counted notices, not documents.
    const one = new Map<string, { sev: LitSev; todos: string[]; key: string; name: string }>();
    const offKeys = new Set<string>();
    for (const r of needs) {
      if (!r.overdue && !r.yourTurn) continue;
      const id = nodeForLink(r.link, nodes);
      if (!id) { offKeys.add(r.link.replace(/([?&])n=[^&#]*&?/, "$1").replace(/[?&]$/, "")); continue; }
      const sev: LitSev = r.overdue ? "late" : "turn";
      const was = one.get(id);
      if (!was) { one.set(id, { sev, todos: [r.todo], key: r.key, name: r.name }); continue; }
      if (!was.todos.includes(r.todo)) was.todos.push(r.todo);
      if (SEV_RANK[sev] < SEV_RANK[was.sev]) { was.sev = sev; was.key = r.key; }
    }
    offMap += offKeys.size;
    for (const [id, o] of one) add(id, o.sev, o.todos.join(" \u00b7 "), o.key, o.name);
  } else if (lens === "week") {
    const now = args.now ?? Date.now();
    for (const id of facts.week) {
      const at = nodes.get(id)?.meta?.updatedAt;
      add(id, "changed", at ? `Changed ${agoShort(Date.parse(at), now)}` : "Changed this week");
    }
  } else if (lens === "gaps") {
    for (const id of facts.bare) add(id, "gap", "No documents tied to it", undefined, undefined, "bare");
    for (const id of facts.untied) add(id, "gap", facts.untiedWhy.get(id) ?? "Not tied to any equipment", undefined, undefined, "untied");
  } else {
    const out = new Set(facts.out);
    for (const id of facts.out) add(id, "out", `Checked out to ${nodes.get(id)?.meta?.checkedOutBy ?? "someone"}`);
    for (const id of facts.drafts) if (!out.has(id)) add(id, "draft", "Draft");
  }
  // One light per globe point: the worst item there (the first of equals,
  // which is the list's order).
  const lights = new Map<string, string>();
  const lightSev = new Map<string, LitSev>();
  const ripple: string[] = [];
  for (const it of items) {
    const was = lightSev.get(it.at);
    if (!was) ripple.push(it.at);
    if (!was || SEV_RANK[it.sev] < SEV_RANK[was]) { lights.set(it.at, it.color); lightSev.set(it.at, it.sev); }
  }
  return { lights, lightSev, ripple, items, offMap, total: items.length + offMap };
}

/** One thing the team did, as the Team view needs it. */
export interface TeamLike { id: string; node: string | null }

/** The Team view: each piece of the team's work lit where it happened
 *  (the newest first; one light per point), in the shape the other views
 *  use. Work on something not on the map still counts (it's listed, not
 *  lit). `at` says where each entry sits on the map. */
export function teamLens(entries: TeamLike[], args: { place: Map<string, string>; color: string }): ReturnType<typeof lensItems> & { at: Map<string, string> } {
  const lights = new Map<string, string>();
  const lightSev = new Map<string, LitSev>();
  const ripple: string[] = [];
  const at = new Map<string, string>();
  let offMap = 0;
  for (const e of entries) {
    const p = e.node ? args.place.get(e.node) : undefined;
    if (!p) { offMap++; continue; }
    at.set(e.id, p);
    if (!lights.has(p)) { lights.set(p, args.color); lightSev.set(p, "changed"); ripple.push(p); }
  }
  return { lights, lightSev, ripple, items: [], offMap, total: entries.length, at };
}

/** What a view's list says above its rows: the site-wide number, then
 *  how many of them this view draws. "10 need you. 7 are on the map in
 *  this view, 3 elsewhere." */
export function lensSummary(lens: Lens, total: number, onMap: number): string {
  const n = (x: number) => x.toLocaleString("en-US");
  const head = lens === "needs" ? (total ? `${n(total)} need${total === 1 ? "s" : ""} you` : "Nothing needs you right now")
    : lens === "week" ? (total ? `${n(total)} document${total === 1 ? "" : "s"} changed in the last 7 days` : "No documents changed this week")
    : lens === "gaps" ? (total ? `${n(total)} gap${total === 1 ? "" : "s"}: equipment with no documents, and unit or equipment documents not tied yet` : "No gaps: every unit and equipment document is tied, and all equipment has documents")
    : lens === "team" ? (total ? `${n(total)} update${total === 1 ? "" : "s"} from your team` : "Nothing new from your team")
    : total ? `${n(total)} checked out or in draft` : "Nothing is checked out or in draft";
  if (!total) return `${head}.`;
  const off = total - onMap;
  if (!off) return total === 1 ? `${head}. It's on the map.` : `${head}. All ${n(total)} are on the map.`;
  if (!onMap) return `${head}. None ${total === 1 ? "is" : "are"} in this view.`;
  return `${head}. ${n(onMap)} ${onMap === 1 ? "is" : "are"} on the map in this view, ${n(off)} elsewhere.`;
}

/** What a point on the map is a group of (it gets a count badge and a
 *  sentence for what's lit under it). Records and leaves don't. */
export const STRUCTURAL: ReadonlySet<MapRole> = new Set<MapRole>(["area", "areaGroup", "type", "eqGroup", "project", "projects", "library", "status", "unplaced", "container"]);

export type SevTally = Record<LitSev, number> & { total: number };

/** Every lit item counted on the point it sits on and on each point
 *  above it, up to the top (the site itself is left out): an area says
 *  how much is lit anywhere inside it. */
export function rollUp(items: Array<Pick<LitItem, "at" | "sev">>, info: Map<string, { parentId: string | null }>): Map<string, SevTally> {
  const out = new Map<string, SevTally>();
  for (const it of items) {
    let id: string | null = it.at, guard = 0;
    while (id && guard++ < 64) {
      if (id !== "__estate__") {
        const t = out.get(id) ?? { late: 0, turn: 0, gap: 0, changed: 0, out: 0, draft: 0, total: 0 };
        t[it.sev]++; t.total++;
        out.set(id, t);
      }
      id = info.get(id)?.parentId ?? null;
    }
  }
  return out;
}

/** The worst thing in a tally. */
export function worstSev(t: Record<LitSev, number>): LitSev {
  return t.late ? "late" : t.turn ? "turn" : t.gap ? "gap" : t.changed ? "changed" : t.out ? "out" : "draft";
}

/** A tally in words, for the cards of a group: "Needs you here: 1 late ·
 *  2 your turn", "9 gaps", "12 changed this week", "5 in work". */
export function rollWords(t: Record<LitSev, number>): string {
  const n = (x: number) => x.toLocaleString("en-US");
  const parts: string[] = [];
  if (t.late || t.turn) parts.push(`Needs you here: ${[t.late ? `${n(t.late)} late` : "", t.turn ? `${n(t.turn)} your turn` : ""].filter(Boolean).join(" · ")}`);
  if (t.gap) parts.push(`${n(t.gap)} gap${t.gap === 1 ? "" : "s"}`);
  if (t.changed) parts.push(`${n(t.changed)} changed this week`);
  if (t.out + t.draft) parts.push(`${n(t.out + t.draft)} in work`);
  return parts.join(" · ");
}

/** What an Open button says: where it goes (design rule A7). */
export function openWord(href: string): string {
  if (href.startsWith("/admin/assets")) return "Open in Operating areas";
  if (href.startsWith("/documents/")) return "Open in the library";
  if (href.startsWith("/projects/")) return "Open the project";
  if (href.startsWith("/assets/")) return "Open the equipment page";
  if (href.startsWith("/plot-plans/")) return "Open the plot plan";
  return "Open";
}

/** Links that tie a record to others across the tree. */
const ALSO = new Set(["tag", "mention", "finding", "plot", "project"]);

/** A record's other ties (equipment on a document, a document's
 *  projects), leaving out what it hangs under on the map. Each once, in
 *  the graph's order. */
export function tiesOf(id: string, edges: GraphEdge[], skip: ReadonlySet<string> = new Set()): string[] {
  const out: string[] = [];
  const seen = new Set<string>([id, ...skip]);
  for (const e of edges) {
    if (!ALSO.has(e.type)) continue;
    const other = e.a === id ? e.b : e.b === id ? e.a : null;
    if (!other || seen.has(other)) continue;
    seen.add(other);
    out.push(other);
  }
  return out;
}

/** "today", "yesterday", "3 days ago". */
export function agoShort(at: number, now = Date.now()): string {
  const days = Math.round((startOfDay(now) - startOfDay(at)) / DAY);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/** A node's record facts as hover lines: "Issued · Rev 3", "Changed
 *  yesterday", "Checked out to Rosa K.". */
export function metaLines(n: GraphNode, now = Date.now()): string[] {
  const m = n.meta;
  if (!m) return [];
  const out: string[] = [];
  const head = [m.status, m.rev ? `Rev ${m.rev}` : ""].filter(Boolean).join(" · ");
  if (head) out.push(head);
  const at = m.updatedAt ? Date.parse(m.updatedAt) : NaN;
  if (Number.isFinite(at)) out.push(`Changed ${agoShort(at, now)}`);
  if (m.checkedOutBy) out.push(`Checked out to ${m.checkedOutBy}`);
  return out;
}

/** One thing Find found: how well it matched (3 the name starts with
 *  it, 2 the name holds it, 1 something about it does) and why, in a few
 *  words ("Equipment · type Exchangers"). */
export interface FindHit { id: string; label: string; type: GraphNodeType; score: number; why: string }

const FIND_TYPES = new Set<GraphNodeType>(["document", "asset", "unit", "project", "library"]);
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** "Heaters / Furnaces" holds "furn"; "P&IDs" holds "pid". */
const wordStarts = (s: string, k: string) => squash(s).startsWith(k) || s.split(/[\s/,&()-]+/).some((w) => w && squash(w).startsWith(k));
const KIND_WORD: Partial<Record<GraphNodeType, string>> = { document: "Document", asset: "Equipment", unit: "Operating area", project: "Project", library: "Library" };

/** Each document's library and each piece's area, by name (kept per
 *  edges list, so typing doesn't walk every link again). */
const memberCache = new WeakMap<GraphEdge[], { lib: Map<string, string>; area: Map<string, string> }>();
function memberships(nodes: GraphNode[], edges: GraphEdge[]) {
  const hit = memberCache.get(edges);
  if (hit) return hit;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const lib = new Map<string, string>(), area = new Map<string, string>();
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    if (e.type === "library") {
      const [d, l] = a.type === "document" ? [a, b] : [b, a];
      if (d.type === "document" && l.type === "library" && !lib.has(d.id)) lib.set(d.id, l.label);
    } else if (e.type === "unit") {
      const [q, u] = a.type === "asset" ? [a, b] : [b, a];
      if (q.type === "asset" && u.type === "unit" && !area.has(q.id)) area.set(q.id, u.label);
    }
  }
  const out = { lib, area };
  memberCache.set(edges, out);
  return out;
}

/** Find on the map: every document, piece of equipment, area, project and
 *  library whose name holds what was typed, and the ones something about
 *  them does: equipment by its type or area, documents by status ("draft"),
 *  who has them checked out, or their library. Best first. */
export function findOnMap(q: string, nodes: GraphNode[], edges: GraphEdge[] = []): FindHit[] {
  const k = squash(q);
  if (k.length < 2) return [];
  const { lib, area } = memberships(nodes, edges);
  const hits: FindHit[] = [];
  for (const n of nodes) {
    if (!FIND_TYPES.has(n.type)) continue;
    const kind = KIND_WORD[n.type]!;
    const label = squash(n.label);
    const type = n.type === "asset" ? categoryOf(n.label, n.sub, n.category) : "";
    // What the name match says about it: its type, status or state.
    const plain = n.type === "asset" ? `${kind} · ${type}` : n.type === "document" && n.meta?.status ? `${kind} · ${n.meta.status}`
      : n.type === "project" && n.sub ? `${kind} · ${n.sub.charAt(0).toUpperCase()}${n.sub.slice(1)}` : kind;
    let score = 0, why = plain;
    // A tag's leading zeros don't count: "v4" finds V-04 (lib/findCore).
    // Zeros come off only for a typed tag ("v04" is V-4): "05" alone is not "5".
    if (label.startsWith(k) || (/[a-z]\d/.test(k) && tagKey(label).startsWith(tagKey(k)))) score = 3;
    else if (nameHolds(label, k)) score = 2;
    else if (n.type === "asset" && wordStarts(type, k)) { score = 1; why = `${kind} · type ${type}`; }
    else if (n.type === "asset" && area.has(n.id) && wordStarts(area.get(n.id)!, k)) { score = 1; why = `${kind} · in ${area.get(n.id)}`; }
    else if (n.type === "document" && n.meta?.status && wordStarts(n.meta.status, k)) { score = 1; why = `${kind} · ${n.meta.status}`; }
    else if (n.type === "document" && n.meta?.checkedOutBy && wordStarts(n.meta.checkedOutBy, k)) { score = 1; why = `${kind} · checked out to ${n.meta.checkedOutBy}`; }
    else if (n.type === "document" && lib.has(n.id) && wordStarts(lib.get(n.id)!, k)) { score = 1; why = `${kind} · in ${lib.get(n.id)}`; }
    else if (n.sub && squash(n.sub).includes(k)) { score = 1; why = `${kind} · ${n.sub}`; }
    if (score) hits.push({ id: n.id, label: n.label, type: n.type, score, why });
  }
  hits.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label, undefined, { numeric: true }));
  return hits;
}

/** Hover lines for every record, by id: a document's status and the
 *  equipment it's on, a piece of equipment's area and last change, an
 *  area's week, a project's documents. Facts only, a few words each. */
/** What a document covers, as its card says it. */
const COVERS_WORDS: Record<Reach, string> = {
  site: "Covers the whole site",
  unit: "Covers one unit",
  equipment: "Covers equipment",
  compare: "For comparison only (another facility's)",
};

/** "A, B and 3 more". */
function some(names: string[], max = 2): string {
  const head = names.slice(0, max).join(", ");
  return names.length > max ? `${head} and ${names.length - max} more` : head;
}

/** The site's standards and pairs, for the cards: which sections govern
 *  which equipment types, which of our documents are compared with
 *  another facility's, and the folders' names. */
export interface ReachFacts {
  rules?: AppliesRule[];
  /** Graph ids ("doc:..."): another facility's document, and ours. */
  compares?: Array<{ theirs: string; ours: string }>;
  folders?: Array<{ id: string; name: string; libraryId?: string }>;
}

/** One standard that governs a piece of equipment: a document, a folder
 *  (a code's section) or a whole library, with where it opens. */
export interface Standard { subject: string; label: string; href: string; kind: "document" | "folder" | "library" }

/** The folders by id and the rules by equipment type, built once where
 *  many pieces of equipment are asked about (recordLines asks for every
 *  piece on the map). */
export interface StandardsIndex { folders: Map<string, { id: string; name: string; libraryId?: string }>; byType: Map<string, string[]> }
export function standardsIndex(reach: ReachFacts): StandardsIndex {
  return { folders: new Map((reach.folders ?? []).map((f) => [f.id, f])), byType: rulesByType(reach.rules ?? []) };
}

/** The standards that govern a piece of equipment, by its type, the most
 *  specific first (a document, then a section, then a library). A rule
 *  whose subject is gone is left out. */
export function standardsFor(asset: GraphNode, byId: Map<string, GraphNode>, reach: ReachFacts, index?: StandardsIndex): Standard[] {
  if (!reach.rules?.length) return [];
  // One card builds its own index; a caller with many pieces passes one.
  const { folders, byType } = index ?? standardsIndex(reach);
  const out: Standard[] = [];
  for (const subject of rulesFor(byType, categoryOf(asset.label, asset.sub, asset.category))) {
    if (subject.startsWith("folder:")) {
      const f = folders.get(subject.slice(7));
      if (!f) continue;
      const lib = f.libraryId ? byId.get(`lib:${f.libraryId}`) : undefined;
      out.push({ subject, label: lib ? `${f.name} (${lib.label})` : f.name, href: f.libraryId ? `/documents/${encodeURIComponent(f.libraryId)}?folderId=${encodeURIComponent(f.id)}` : "#", kind: "folder" });
    } else {
      const n = byId.get(subject);
      if (!n) continue;
      out.push({ subject, label: n.label, href: n.href, kind: subject.startsWith("doc:") ? "document" : "library" });
    }
  }
  return out;
}

/** What a document covers, the types it governs and what it is compared
 *  with, as its card says them. */
export function reachLines(n: GraphNode, byId: Map<string, GraphNode>, reach: ReachFacts): string[] {
  const out: string[] = [];
  const r = n.meta?.reach;
  if (r && COVERS_WORDS[r]) out.push(n.meta?.reachWhy ? `${COVERS_WORDS[r]}, ${n.meta.reachWhy}` : COVERS_WORDS[r]);
  if (n.meta?.governs?.length) out.push(`Applies to ${some(n.meta.governs, 3)}`);
  const with_: string[] = [];
  for (const c of reach.compares ?? []) {
    if (c.theirs === n.id) { const o = byId.get(c.ours)?.label; if (o) with_.push(o); }
    else if (c.ours === n.id) { const t = byId.get(c.theirs)?.label; if (t) with_.push(`${t} (another facility's)`); }
  }
  if (with_.length) out.push(`Compared with ${some(with_)}`);
  return out;
}

export function recordLines(nodes: GraphNode[], edges: GraphEdge[], facts: SiteFacts, now = Date.now(), reach: ReachFacts = {}): Map<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  // Built once: every piece of equipment on the map asks which standards apply.
  const stdIndex = standardsIndex(reach);

  const week = new Set(facts.week), drafts = new Set(facts.drafts), out = new Set(facts.out);
  const add = (m: Map<string, Set<string>>, k: string, v: string) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };
  const docsOfAsset = new Map<string, Set<string>>(), assetsOfDoc = new Map<string, Set<string>>();
  const assetsOfArea = new Map<string, Set<string>>(), docsOfArea = new Map<string, Set<string>>();
  const docsOfProject = new Map<string, Set<string>>();
  const areaOf = new Map<string, string>();
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const pick = (t: string) => (a.type === t ? a : b.type === t ? b : null);
    const doc = pick("document");
    if (TIES.has(e.type)) {
      const eq = pick("asset");
      if (doc && eq) { add(docsOfAsset, eq.id, doc.id); add(assetsOfDoc, doc.id, eq.id); }
    } else if (e.type === "unit") {
      const u = pick("unit"), eq = pick("asset");
      if (u && eq) { add(assetsOfArea, u.id, eq.id); if (!areaOf.has(eq.id)) areaOf.set(eq.id, u.label); }
      else if (u && doc) add(docsOfArea, u.id, doc.id);
    } else if (e.type === "project") {
      const p = pick("project");
      if (p && doc) add(docsOfProject, p.id, doc.id);
    }
  }
  /** Last change, drafts, checked out, changed this week, over documents. */
  const over = (ids: Iterable<string>, withWeek: boolean): string[] => {
    let last = NaN, nDraft = 0, nOut = 0, nWeek = 0;
    for (const id of ids) {
      const at = Date.parse(byId.get(id)?.meta?.updatedAt ?? "");
      if (Number.isFinite(at) && !(at <= last)) last = at;
      if (drafts.has(id)) nDraft++;
      if (out.has(id)) nOut++;
      if (week.has(id)) nWeek++;
    }
    return [
      withWeek && nWeek ? `${nWeek} changed this week` : Number.isFinite(last) ? `Last change ${agoShort(last, now)}` : "",
      nDraft ? `${nDraft} in draft` : "",
      nOut ? `${nOut} checked out` : "",
    ].filter(Boolean);
  };
  const lines = new Map<string, string[]>();
  for (const n of nodes) {
    let l: string[] = [];
    if (n.type === "document") {
      l = metaLines(n, now);
      const eq = [...(assetsOfDoc.get(n.id) ?? [])].map((id) => byId.get(id)!.label);
      if (eq.length) l.push(`On ${eq[0]}${eq.length > 1 ? ` and ${eq.length - 1} more` : ""}`);
      l.push(...reachLines(n, byId, reach));
    } else if (n.type === "asset") {
      const area = areaOf.get(n.id);
      if (area) l.push(`In ${area}`);
      l.push(...over(docsOfAsset.get(n.id) ?? [], false));
      const std = standardsFor(n, byId, reach, stdIndex);
      if (std.length) l.push(`${std.length.toLocaleString("en-US")} ${std.length === 1 ? "standard applies" : "standards apply"}`);
    } else if (n.type === "unit") {
      const eq = assetsOfArea.get(n.id) ?? new Set<string>();
      const docs = new Set(docsOfArea.get(n.id) ?? []);
      let bare = 0;
      for (const a of eq) { const d = docsOfAsset.get(a); if (!d?.size) bare++; for (const x of d ?? []) docs.add(x); }
      l.push(...over(docs, true));
      if (bare) l.push(`${bare} equipment with no documents`);
    } else if (n.type === "project") {
      l.push(...over(docsOfProject.get(n.id) ?? [], true));
    }
    if (l.length) lines.set(n.id, l);
  }
  return lines;
}

