// lib/siteShowcase.ts: what Home's site map says and lights. Pure.
//
// The map is the estate globe (lib/estate3d). This file reads the facts
// off the same graph (how much there is, how much is tied together, what
// changed this week, what's in work) and decides what to light for each
// view: what needs you, what changed, the gaps, what's in work. Nothing
// is invented: every count is a list of real ids you can open.

import type { GraphNode, GraphEdge } from "@/lib/orgGraph";

export type Lens = "needs" | "week" | "gaps" | "work";

export const LENSES: Array<{ key: Lens; label: string }> = [
  { key: "needs", label: "Needs you" },
  { key: "week", label: "This week" },
  { key: "gaps", label: "Gaps" },
  { key: "work", label: "In work" },
];

export interface SiteFacts {
  areas: number;
  equipment: number;
  documents: number;
  /** Share of documents tied to at least one piece of equipment (0 to 100),
   *  null with no documents. */
  tiedPct: number | null;
  /** Documents tied to no equipment. */
  untied: string[];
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
  const tiedDocs = new Set<string>(), usedAssets = new Set<string>();
  for (const e of edges) {
    if (!TIES.has(e.type)) continue;
    const a = byId.get(e.a), b = byId.get(e.b);
    if (!a || !b) continue;
    const doc = a.type === "document" ? a : b.type === "document" ? b : null;
    const eq = a.type === "asset" ? a : b.type === "asset" ? b : null;
    if (doc && eq) { tiedDocs.add(doc.id); usedAssets.add(eq.id); }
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
    tiedPct: docs.length ? Math.round((tiedDocs.size / docs.length) * 100) : null,
    untied: docs.filter((d) => !tiedDocs.has(d.id)).map((d) => d.id),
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
  href: string;
  /** The Today item behind it, for "Needs you". */
  needKey?: string;
}

export interface NeedLike {
  key: string; name: string; todo: string; link: string; overdue: boolean; yourTurn: boolean;
}

export interface LensColors { late: string; turn: string; news: string; changed: string; gap: string; out: string; draft: string }

/** What a view lights, in its order: the lights by globe point (the
 *  strongest color wins where two share one), the list, and how many
 *  items aren't on the map. */
export function lensItems(lens: Lens, args: {
  nodes: Map<string, GraphNode>; facts: SiteFacts; place: Map<string, string>;
  needs: NeedLike[]; colors: LensColors; now?: number;
}): { lights: Map<string, string>; items: LitItem[]; offMap: number } {
  const { nodes, facts, place, needs, colors } = args;
  const items: LitItem[] = [];
  let offMap = 0;
  const add = (id: string, color: string, detail: string, needKey?: string, title?: string) => {
    const n = nodes.get(id);
    const at = place.get(id);
    if (!n || !at) { offMap++; return; }
    items.push({ id, at, title: title ?? n.label, detail, color, href: n.href, needKey });
  };
  if (lens === "needs") {
    for (const r of needs) {
      const id = nodeForLink(r.link, nodes);
      if (!id) { offMap++; continue; }
      add(id, r.overdue ? colors.late : r.yourTurn ? colors.turn : colors.news, r.todo, r.key, r.name);
    }
  } else if (lens === "week") {
    const now = args.now ?? Date.now();
    for (const id of facts.week) {
      const at = nodes.get(id)?.meta?.updatedAt;
      add(id, colors.changed, at ? `Changed ${agoShort(Date.parse(at), now)}` : "Changed this week");
    }
  } else if (lens === "gaps") {
    for (const id of facts.bare) add(id, colors.gap, "No documents tied to it");
    for (const id of facts.untied) add(id, colors.gap, "Not tied to any equipment");
  } else {
    for (const id of facts.out) add(id, colors.out, `Checked out to ${nodes.get(id)?.meta?.checkedOutBy ?? "someone"}`);
    for (const id of facts.drafts) if (!facts.out.includes(id)) add(id, colors.draft, "Draft");
  }
  // One light per globe point: the first (most urgent) item's color.
  const lights = new Map<string, string>();
  for (const it of items) if (!lights.has(it.at)) lights.set(it.at, it.color);
  return { lights, items, offMap };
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

/** Find on the map: documents and equipment whose number, tag or title
 *  holds what was typed, best first (starts-with before contains). */
export function findOnMap(q: string, nodes: GraphNode[], limit = 8): GraphNode[] {
  const k = q.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (k.length < 2) return [];
  const scored: Array<{ n: GraphNode; s: number }> = [];
  for (const n of nodes) {
    if (n.type !== "document" && n.type !== "asset" && n.type !== "unit" && n.type !== "project") continue;
    const label = n.label.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const sub = (n.sub ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const s = label.startsWith(k) ? 3 : label.includes(k) ? 2 : sub.includes(k) ? 1 : 0;
    if (s) scored.push({ n, s });
  }
  scored.sort((a, b) => b.s - a.s || a.n.label.localeCompare(b.n.label, undefined, { numeric: true }));
  return scored.slice(0, limit).map((x) => x.n);
}

/** Hover lines for every record, by id: a document's status and the
 *  equipment it's on, a piece of equipment's area and last change, an
 *  area's week, a project's documents. Facts only, a few words each. */
export function recordLines(nodes: GraphNode[], edges: GraphEdge[], facts: SiteFacts, now = Date.now()): Map<string, string[]> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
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
    } else if (n.type === "asset") {
      const area = areaOf.get(n.id);
      if (area) l.push(`In ${area}`);
      l.push(...over(docsOfAsset.get(n.id) ?? [], false));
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

