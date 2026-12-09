// lib/estate3d.ts — the estate tree as a 3D site map.
//
// The same tree as the Map (operating area → equipment type → equipment →
// documents), drawn as FLOORS: the site on top, each level one floor
// lower (areas, then types, then equipment), every floor a ring. Each
// root owns a wedge of the ring all the way down (its territory on the
// ground), and its children split that wedge by how much they hold. So a
// level is literally a level you can see, and an area's things stay in
// its slice. Every position is fixed — no physics — so the view is a
// place you can learn.
//
// Documents are FOLDED by default: a piece of equipment says "V-14 · 12
// docs" instead of growing a starburst of twelve labels. Opening it (a
// click) shows them; a library shows its own folders, each opened the same
// way, as the library files them; more than a handful of documents in one
// place are split into named groups by how they are numbered ("EP-10
// (24)", "EP-11 (31)") or into ranges. Opening one never moves anything else:
// the space a thing's documents will need is reserved whether they are
// shown or not. Every link carries why it exists. Pure.

import { buildEstateTree, categoryOf, type TreeFolder, type TreeNode } from "@/lib/estateTree";
import { ROLE, type MapRole, type MapFamily, type MapShape } from "@/components/graph/graphTheme";
import { ROLE_ICON, iconForCategory, type MapIcon } from "@/components/graph/mapSymbols";

/** A tree point, with an optional word for what it is and why it sits
 *  where it does (lib/estateFocus builds these). */
type GlobeTreeNode = TreeNode & { kindLabel?: string; why?: string };
import type { GraphNode, GraphEdge, GraphNodeType } from "@/lib/orgGraph";

const GOLDEN = Math.PI * (3 - Math.sqrt(5));
export const HUB = "__estate__";
/** More documents than this under one parent are split into groups. */
const GROUP_AT = 14;
type V3 = [number, number, number];
const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** k directions spread evenly over a cap of half-angle `angle` around `u`
 *  (the whole sphere when angle is π). */
export function capDirections(u: V3, k: number, angle: number): V3[] {
  if (k <= 0) return [];
  if (k === 1) return [norm(u)];
  const z = norm(u);
  const helper: V3 = Math.abs(z[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  const x = norm(cross(helper, z)), y = cross(z, x);
  const out: V3[] = [];
  const span = 1 - Math.cos(angle);
  for (let i = 0; i < k; i++) {
    const cz = 1 - span * ((i + 0.5) / k);
    const r = Math.sqrt(Math.max(0, 1 - cz * cz));
    const phi = i * GOLDEN;
    const lx = r * Math.cos(phi), ly = r * Math.sin(phi);
    out.push(norm([x[0] * lx + y[0] * ly + z[0] * cz, x[1] * lx + y[1] * ly + z[1] * cz, x[2] * lx + y[2] * ly + z[2] * cz]));
  }
  return out;
}

/** Equipment stands in at most this many rows, from its ring's edge
 *  inward (see the band in estateGlobe). */
export const BAND_ROWS = 4;

/** Ring radius per floor, as a share of R0: the rings grow slowly, so a
 *  lower floor's back edge stays below the floor above it. */
export const RK = (l: number) => (l <= 0 ? 0 : l === 1 ? 1 : l === 2 ? 1.25 : l === 3 ? 1.45 : l === 4 ? 1.6 : 1.6 + 0.12 * (l - 4));

/** Points on a ring (angles, in any order) stepped apart so no two are
 *  closer than `gap` round the ring, each moving as little as it can and
 *  none passing another. A gap too big for the ring is cut to fit. */
export function spreadRing(angles: number[], gap: number): number[] {
  const n = angles.length;
  if (n < 2) return angles.slice();
  const TAU = Math.PI * 2;
  const g = Math.min(gap, (0.98 * TAU) / n);
  const order = angles.map((a, i) => [((a % TAU) + TAU) % TAU, i] as const).sort((p, q) => p[0] - q[0] || p[1] - q[1]);
  const t = order.map((o) => o[0]);
  for (let sweep = 0; sweep < 600; sweep++) {
    let worst = 0;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      const b = k2 === 0 ? t[0] + TAU : t[k2];
      const short = g - (b - t[k]);
      if (short <= 1e-9) continue;
      worst = Math.max(worst, short);
      t[k] -= short / 2;
      t[k2] += short / 2;
    }
    if (worst < 1e-6) break;
  }
  const out = new Array<number>(n);
  order.forEach((o, k) => {
    // Back near where it started (the same turn of the circle).
    let d = t[k] - o[0];
    d -= TAU * Math.round(d / TAU);
    out[o[1]] = angles[o[1]] + d;
  });
  return out;
}

/** A wedge round a point from its things' spread either side of it (lo
 *  at most 0, hi at least 0), with a little margin and never too thin. */
export function wedgeAround(lo: number, hi: number): [number, number] {
  let w0 = lo - 0.04, w1 = hi + 0.04;
  const short = 0.24 - (w1 - w0);
  if (short > 0) { w0 -= short / 2; w1 += short / 2; }
  return [w0, w1];
}

/** Each point's room: the distance to its nearest neighbour, at least 12
 *  (on a grid of cells, so a big site stays quick). The map never draws a
 *  point wider than its room allows. */
export function roomOf(pos: Record<string, V3>, ids: Iterable<string>): Map<string, number> {
  const CELL = 80, ROOM_MAX = 240;
  const grid = new Map<string, string[]>();
  const cellOf = (p: V3) => [Math.floor(p[0] / CELL), Math.floor(p[1] / CELL), Math.floor(p[2] / CELL)];
  for (const id of Object.keys(pos)) { const k = cellOf(pos[id]).join(","); const l = grid.get(k); if (l) l.push(id); else grid.set(k, [id]); }
  const out = new Map<string, number>();
  for (const id of ids) {
    const p = pos[id];
    if (!p) continue;
    const [cx, cy, cz] = cellOf(p);
    let best = ROOM_MAX * ROOM_MAX;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      for (const o of grid.get(`${cx + dx},${cy + dy},${cz + dz}`) ?? []) {
        if (o === id) continue;
        const q = pos[o];
        const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
        if (d < best) best = d;
      }
    }
    // Two points in one spot (a lone document under its owner's ring) don't
    // squash each other to nothing.
    out.set(id, Math.max(12, Math.sqrt(best)));
  }
  return out;
}

export type GlobeKind = "site" | "area" | "category" | "asset" | "project" | "group" | "library" | "document" | "docgroup";

/** What the hover card and the side panel say about a node. */
export interface GlobeInfo {
  kind: GlobeKind;
  /** "Operating area", "Equipment type", … */
  kindLabel: string;
  /** Documents under it, shown or not. */
  docs: number;
  /** Equipment under it. */
  equipment: number;
  /** Has documents to open (or a group to open). */
  openable: boolean;
  open: boolean;
  parentId: string | null;
  /** What it is on the map: its color family and shape follow. */
  role: MapRole;
  family: MapFamily;
  shape: MapShape;
  /** Its floor: 0 the site (or a lone root), 1 the roots, … Documents
   *  hang below the floor of what they belong to. */
  level: number;
  /** Its symbol: a unit, a pump, a column, a document… (a group shows the
   *  symbol of what it holds inside its ring). */
  icon?: MapIcon | null;
  /** How far its nearest neighbour is, in map units: the map never draws
   *  it wider than this allows, so close up nothing piles into anything
   *  (owner, Dec 6: "we cant cramp it"). */
  room?: number;
}

/** One floor of the map: a ring at a height, with what's on it. */
export interface GlobeFloor {
  level: number; y: number; r: number; count: number; role: MapRole; label: string;
  /** Drawn as these arcs (radius r around cx, cz) instead of a whole ring: the exploded shape. */
  pieces?: Array<{ a0: number; a1: number; cx: number; cz: number }>;
  /** A shell of the Ball's orb (radius r round its middle at y), not a ring. */
  ball?: boolean;
}
/** A root's wedge on the ground: angles (radians) and radii. */
export interface GlobeSector { a0: number; a1: number; r0: number; r1: number; role: MapRole }
/** The sizes a globe was laid out with. */
export interface GlobeMetrics { R0: number; S: number; top: string | null; firstRing: string[] }

/** Where a tree point opens, when it isn't a record with its own page. */
export function hrefFor(t: { id: string; kind: string; label: string; parentId: string | null; graphId: string | null; kindLabel?: string; href?: string }, parent?: { id: string; kind: string; graphId: string | null; label: string } | null): string | null {
  if (t.href) return t.href;   // a folder: that folder in its library
  const clean = (l: string) => l.replace(/ \([\d,]+\)$/, "").replace(/ · .*$/, "");
  const unitCode = (id: string | null | undefined) => (id && /^cbunit:/.test(id) ? id.slice(7) : id && /^unit:/.test(id) ? null : null);
  if (t.graphId && t.kind !== "group" && t.kind !== "category") return null;   // a record: its own href
  if (t.kind === "category") {
    const cat = clean(t.label);
    // Under "Equipment with no operating area": that category, unplaced only.
    const code = t.parentId === "__loose_equipment__" ? "__unassigned" : unitCode(t.parentId);
    return `/admin/assets?${code ? `unit=${encodeURIComponent(code)}&` : ""}cat=${encodeURIComponent(cat)}`;
  }
  if (t.id === "__loose_equipment__") return "/admin/assets?unit=__unassigned";
  if (t.id === "__projects__") return "/projects";
  if (t.id.startsWith("peq:")) return `/projects/${encodeURIComponent(t.id.slice(4).replace(/^proj:/, ""))}`;
  if (t.kindLabel === "Operating area" && t.id.startsWith("etype:")) {
    // "Exchangers in Crude": that type in that area.
    const code = unitCode(t.id.slice(t.id.indexOf(":", 6) + 1));
    const cat = parent ? clean(parent.label) : "";
    return `/admin/assets?${code ? `unit=${encodeURIComponent(code)}&` : ""}${cat ? `cat=${encodeURIComponent(cat)}` : ""}`;
  }
  if (t.kindLabel === "Status" && parent?.graphId && /^lib:/.test(parent.graphId)) return `/documents/${encodeURIComponent(parent.graphId.slice(4))}`;
  if (t.kind === "library" && /^(orphan|site|cmp)lib:/.test(t.id)) return `/documents/${encodeURIComponent(t.id.slice(t.id.indexOf(":") + 1))}`;
  if (t.id.startsWith("plant:")) return null;
  return null;
}

const KIND_LABEL: Record<GlobeKind, string> = {
  site: "The site", area: "Operating area", category: "Equipment type", asset: "Equipment", project: "Project",
  group: "Group", library: "Library", document: "Document", docgroup: "Group of documents",
};

const tokens = (s: string) => s.toUpperCase().split(/[-_ ./]+/).filter(Boolean);

/** Split documents into at most GROUP_AT named groups: by the shared start
 *  of their numbers when that gives a sensible split, else by ranges. */
export function groupDocuments(docs: Array<{ id: string; label: string }>): Array<{ key: string; label: string; ids: string[] }> {
  const sorted = [...docs].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
  const labelOf = new Map(docs.map((d) => [d.id, d.label]));
  /** Runs of documents as ranges: "EP-30 … EP-89 (60)". */
  const ranges = (ids: string[], n: number, tag: string) => {
    const out: Array<{ key: string; label: string; ids: string[] }> = [];
    const size = Math.ceil(ids.length / Math.max(1, n));
    for (let i = 0; i < ids.length; i += size) {
      const part = ids.slice(i, i + size);
      const first = labelOf.get(part[0])!, last = labelOf.get(part[part.length - 1])!;
      out.push({ key: `${tag}${i}`, label: part.length === 1 ? first : `${first.slice(0, 12)} … ${last.slice(0, 12)} (${part.length})`, ids: part });
    }
    return out;
  };
  for (let depth = 1; depth <= 3; depth++) {
    const by = new Map<string, string[]>();
    for (const d of sorted) {
      const t = tokens(d.label);
      const key = t.length > depth ? t.slice(0, depth).join("-") : t.join("-") || "Other";
      by.set(key, [...(by.get(key) ?? []), d.id]);
    }
    if (by.size < 2 || [...by.values()].some((l) => l.length >= docs.length * 0.8)) continue;
    if (by.size <= GROUP_AT) return [...by.entries()].map(([key, ids]) => ({ key, label: `${key} (${ids.length})`, ids }));
    // Too many keys: the series that hold several documents keep their
    // names, the one-offs become ranges.
    const big = [...by.entries()].filter(([, l]) => l.length >= 3).sort((a, b) => b[1].length - a[1].length).slice(0, GROUP_AT - 3);
    if (big.length >= 2) {
      const named = new Set(big.flatMap(([, l]) => l));
      const rest = sorted.map((d) => d.id).filter((id) => !named.has(id));
      return [
        ...big.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).map(([key, ids]) => ({ key, label: `${key} (${ids.length})`, ids })),
        ...(rest.length ? ranges(rest, Math.min(3, GROUP_AT - big.length), "rest") : []),
      ];
    }
  }
  return ranges(sorted.map((d) => d.id), GROUP_AT, "r");
}

export function estateGlobe(
  nodes: GraphNode[], edges: GraphEdge[],
  opts: { open?: Set<string>; hiddenTypes?: GraphNodeType[]; tree?: GlobeTreeNode[]; folders?: TreeFolder[] } = {},
): {
  nodes: GraphNode[]; edges: GraphEdge[]; pos: Record<string, [number, number, number]>; info: Map<string, GlobeInfo>;
  /** Where each thing sits on the globe: itself when it is drawn, else the
   *  point it is folded into (a document under its equipment). */
  place: Map<string, string>;
  /** One floor per level, top down. */
  floors: GlobeFloor[];
  /** The ground under everything. */
  ground: { y: number; R: number };
  /** Each first-ring point's wedge: its territory on the ground. */
  sectors: Map<string, GlobeSector>;
  /** The sizes it was laid out with: ring unit, floor height, and whether
   *  the site sits on top as a hub (lib/mapShapes reshapes from these). */
  metrics: GlobeMetrics;
} {
  const hidden = new Set(opts.hiddenTypes ?? []);
  const open = opts.open ?? new Set<string>();
  const shown = nodes.filter((n) => !hidden.has(n.type));
  const shownIds = new Set(shown.map((n) => n.id));
  // A focus brings its own tree; otherwise the estate tree (areas first).
  const tree: GlobeTreeNode[] = opts.tree ?? buildEstateTree(shown, edges.filter((e) => shownIds.has(e.a) && shownIds.has(e.b)), opts.folders);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const treeById = new Map(tree.map((t) => [t.id, t]));

  // Why a parent and child are linked: the source edge's own reason.
  const why = new Map<string, string>();
  for (const e of edges) if (e.why) { why.set(`${e.a}|${e.b}`, e.why); why.set(`${e.b}|${e.a}`, e.why); }

  // Nothing is dropped: documents not placed anywhere yet sit, folded,
  // under "Not placed yet" by library — open it to see which.
  const keep = tree;

  // The Map's "Documents (n)" group is just a container: its documents
  // belong to the area itself here.
  const container = new Map<string, string>();
  for (const t of keep) if (t.kind === "group" && t.id.startsWith("docs:") && t.parentId) container.set(t.id, t.parentId);
  const parentOf = (t: TreeNode) => (t.parentId && container.has(t.parentId) ? container.get(t.parentId)! : t.parentId);
  // What hangs below a point when it is opened: its documents, and a
  // library's folders (each with its own folders and documents).
  const hangs = (t: TreeNode) => t.kind === "document" || t.kind === "folder";
  const structural = keep.filter((t) => !hangs(t) && !container.has(t.id));
  const docsOf = new Map<string, TreeNode[]>();
  for (const t of keep) if (hangs(t)) { const p = parentOf(t); if (p) { const l = docsOf.get(p); if (l) l.push(t); else docsOf.set(p, [t]); } }
  const kidsOf = new Map<string | null, TreeNode[]>();
  for (const t of structural) kidsOf.set(t.parentId, [...(kidsOf.get(t.parentId) ?? []), t]);
  /** Documents hanging below a point, through its folders however deep. */
  const hungDocs = new Map<string, number>();
  const docsBelow = (id: string, guard = 0): number => {
    const known = hungDocs.get(id);
    if (known != null) return known;
    let n = 0;
    for (const h of docsOf.get(id) ?? []) n += h.kind === "document" ? 1 : guard < 64 ? docsBelow(h.id, guard + 1) : 0;
    hungDocs.set(id, n);
    return n;
  };

  // Totals under each node (for labels, cards and room on the map).
  const docTotal = new Map<string, number>(), eqTotal = new Map<string, number>(), weight = new Map<string, number>(), leaves = new Map<string, number>();
  const tally = (t: TreeNode): void => {
    let d = docsBelow(t.id), q = t.kind === "asset" ? 1 : 0, w = 1 + Math.sqrt(d) * 0.6, n = 0;
    for (const k of kidsOf.get(t.id) ?? []) { tally(k); d += docTotal.get(k.id)!; q += eqTotal.get(k.id)!; w += weight.get(k.id)!; n += leaves.get(k.id)!; }
    docTotal.set(t.id, d); eqTotal.set(t.id, q); weight.set(t.id, w); leaves.set(t.id, Math.max(1, n));
  };
  const roots = kidsOf.get(null) ?? [];
  for (const r of roots) tally(r);

  // ── What each point is: its role gives its color family and shape. A
  // group wears the family of what it holds.
  const roleOf = (t: GlobeTreeNode): MapRole => {
    switch (t.kind) {
      case "area": return "area";
      case "category": return "type";
      case "asset": return "asset";
      case "project": return "project";
      case "library": return "library";
      case "folder": return "folder";
      case "document": return "document";
      default: break;
    }
    if (t.id === "__projects__") return "projects";
    if (t.id === "__unplaced__") return "unplaced";
    if (t.id === "__loose_equipment__" || t.id.startsWith("peq:")) return "eqGroup";
    if (t.kindLabel === "Operating area" || t.id.startsWith("plant:")) return "areaGroup";
    if (t.kindLabel === "Status") return "status";
    const first = (kidsOf.get(t.id) ?? [])[0];
    if (first) {
      const fam = ROLE[roleOf(first)].family;
      return fam === "equipment" ? "eqGroup" : fam === "area" ? "areaGroup" : fam === "project" ? "projects" : fam === "document" ? "status" : "container";
    }
    return docsOf.get(t.id)?.length ? "status" : "container";
  };

  // ── Floors. The site is level 0; the roots level 1; each child one
  // level below its parent. Equipment always shares one floor, so the
  // equipment floor is the equipment, whatever it sits in.
  const hasHub = roots.length > 1;
  const level = new Map<string, number>();
  const setLevel = (t: TreeNode, l: number): void => { level.set(t.id, l); for (const k of kidsOf.get(t.id) ?? []) setLevel(k, l + 1); };
  for (const r of roots) setLevel(r, hasHub ? 1 : 0);
  let eqLevel = 0;
  for (const t of structural) if (t.kind === "asset") eqLevel = Math.max(eqLevel, level.get(t.id) ?? 0);
  for (const t of structural) if (t.kind === "asset") level.set(t.id, eqLevel);
  const perLevel = new Map<number, number>();
  for (const t of structural) { const l = level.get(t.id)!; perLevel.set(l, (perLevel.get(l) ?? 0) + 1); }
  // Room for the busiest floor: about 44 units of ring per point, so
  // neighbours keep a clear gap between them (owner, Dec 6: "lack of space
  // between things").
  let R0 = 160 + 40 * Math.sqrt(Math.max(1, roots.length));
  for (const [l, c] of perLevel) if (l > 0) R0 = Math.max(R0, (c * 44) / (2 * Math.PI * RK(l)));
  /** Height between floors: tall enough that one floor's names never
   *  sit on the next (owner, Dec 6: "we cant cramp it"). */
  const S = Math.max(190, Math.min(500, 0.68 * R0));

  const outNodes: GraphNode[] = [];
  const outEdges: GraphEdge[] = [];
  const info = new Map<string, GlobeInfo>();
  const pos: Record<string, V3> = {};
  const hrefOf = new Map<string, string>();
  const kindOf = (t: TreeNode): GlobeKind => (t.kind === "area" ? "area" : t.kind === "category" ? "category" : t.kind === "asset" ? "asset" : t.kind === "project" ? "project" : t.kind === "library" ? "library" : t.kind === "document" ? "document" : t.kind === "folder" ? "docgroup" : "group");
  const typeOf = (k: GlobeKind): GraphNodeType => (k === "area" ? "unit" : k === "category" ? "plant" : k === "asset" ? "asset" : k === "project" ? "project" : k === "document" ? "document" : "library");
  const docsLabel = (n: number) => (n ? ` · ${n} doc${n === 1 ? "" : "s"}` : "");
  let maxR = 0, minY = 0;

  const emit = (id: string, kind: GlobeKind, role: MapRole, lvl: number, label: string, parentId: string | null, at: V3, extra: Partial<GlobeInfo> = {}, sub?: string, t?: GlobeTreeNode) => {
    // The record this point stands for: itself, or the one it is a copy of
    // (the same equipment on two projects).
    const g = byId.get(t?.graphId ?? id);
    const own = docsBelow(id);
    // What it is, as a symbol: equipment by its type (its codebook type, its
    // service name, its tag's letters), a type by its name.
    const icon: MapIcon | null = kind === "asset" ? iconForCategory(categoryOf(g?.label ?? label, g?.sub, g?.category))
      : kind === "category" ? iconForCategory(label.replace(/ \([\d,]+\)$/, ""))
      : ROLE_ICON[role];
    const i: GlobeInfo = {
      kind, kindLabel: t?.kindLabel ?? KIND_LABEL[kind], docs: docTotal.get(id) ?? 0, equipment: eqTotal.get(id) ?? 0, openable: (docsOf.get(id)?.length ?? 0) > 0, open: open.has(id), parentId,
      role, family: ROLE[role].family, shape: ROLE[role].shape, level: lvl, icon, ...extra,
    };
    info.set(id, i);
    const shownLabel = kind === "asset" || kind === "area" || kind === "project" ? `${label}${!i.open ? docsLabel(own) : ""}` : label;
    // A group opens where its things are: an equipment type in Operating
    // areas, a status in its library, a project's equipment on the project.
    const parentTree = parentId ? treeById.get(parentId) : null;
    const href = g ? g.href
      : (id.startsWith("peq:") || id.startsWith("dg:") || role === "status") && parentId ? (hrefOf.get(parentId) ?? "#")
      : (t ? hrefFor(t, parentTree) : null) ?? "#";
    hrefOf.set(id, href);
    outNodes.push(g ? { ...g, id, label: shownLabel, ...(g.id !== id ? { ref: g.id } : {}) } : { id, type: typeOf(kind), label: shownLabel, href, degree: (kidsOf.get(id)?.length ?? 0) + own, sub: sub ?? i.kindLabel });
    pos[id] = at;
    maxR = Math.max(maxR, Math.hypot(at[0], at[2]));
    minY = Math.min(minY, at[1]);
    if (parentId) {
      const pa = byId.get(parentId)?.label ?? treeById.get(parentId)?.label ?? "";
      const reason = why.get(`${parentId}|${t?.graphId ?? id}`) ?? t?.why
        ?? (kind === "area" ? `${label} is an operating area of the site`
          : kind === "category" ? `Equipment in ${pa.replace(/ · .*$/, "")} grouped by type`
          : kind === "asset" && treeById.get(parentId)?.kind === "category" ? `${label} is ${pa.replace(/ \(\d+\)$/, "").toLowerCase()} equipment`
          : kind === "docgroup" ? `Documents numbered ${label.replace(/ \(\d+\)$/, "")}`
          : `${label} sits under ${pa}`);
      outEdges.push({ a: parentId, b: id, type: kind === "document" || kind === "docgroup" ? "tag" : kind === "library" || kind === "group" ? "library" : "unit", why: reason });
    }
  };

  // What a point holds hangs in a ring under it, a little outward, so
  // opening it moves nothing else: a library's folders first, in the
  // library's order, then its documents (more than GROUP_AT of them split
  // into numbered groups). The ring is wide enough that what you opened
  // stands clear of its neighbours when you come to it, and a long ring
  // steps in and out and up and down by turns, so seen from the side its
  // ends don't pile up.
  const HANG_PITCH = 80;
  // Each document drawn inside a closed group ("EP-8-1 (10)"): the
  // deepest one wins, so Find opens the group and lands on the document.
  const groupOf = new Map<string, string>();
  const placeDocs = (ownerId: string, items: TreeNode[], at: V3, lvl: number, groupId: string) => {
    const out = Math.hypot(at[0], at[2]) > 1 ? [at[0] / Math.hypot(at[0], at[2]), at[2] / Math.hypot(at[0], at[2])] : [1, 0];
    const a0 = Math.atan2(out[1], out[0]);
    const folders = items.filter((t) => t.kind === "folder");
    const docs = items.filter((t) => t.kind === "document");
    type Slot = { folder: TreeNode } | { group: { key: string; label: string; ids: string[] } } | { doc: TreeNode };
    const slots: Slot[] = [
      ...folders.map((f) => ({ folder: f })),
      ...(docs.length > GROUP_AT ? groupDocuments(docs.map((d) => ({ id: d.id, label: d.label }))).map((g) => ({ group: g })) : docs.map((d) => ({ doc: d }))),
    ];
    const n = slots.length;
    if (!n) return;
    const rr = Math.max(14 + 6 * Math.sqrt(n), (n * HANG_PITCH) / (2 * Math.PI));
    // What hangs off a group or a folder sits a little lower again.
    const lift = info.get(ownerId)?.kind === "docgroup" ? 0.4 : 0.55;
    const c: V3 = [at[0] + out[0] * (rr + 12), at[1] - lift * S, at[2] + out[1] * (rr + 12)];
    // A folder that is all its parent holds opens with it (E2G Engineering
    // Suite › E2G Practices › its folders, in one click).
    const alone = n === 1;
    const step = n > 8 ? 0.11 * S : 0, wob = n > 8 ? 0.14 : 0;
    slots.forEach((sl, i) => {
      const a = a0 + Math.PI + (i / n) * Math.PI * 2;
      const r = rr * (1 + (i % 2 ? -wob : wob));
      const p: V3 = n === 1 ? c : [c[0] + Math.cos(a) * r, c[1] + (i % 2 ? -step : step), c[2] + Math.sin(a) * r];
      if ("folder" in sl) {
        const f = sl.folder;
        const isOpen = open.has(f.id) || alone;
        emit(f.id, "docgroup", "folder", lvl + 1, f.label, ownerId, p, { docs: docsBelow(f.id), equipment: 0, openable: (docsOf.get(f.id)?.length ?? 0) > 0, open: isOpen }, undefined, f);
        if (isOpen) placeDocs(f.id, docsOf.get(f.id) ?? [], p, lvl + 1, `dg:${f.id}`);
      } else if ("group" in sl) {
        const g = sl.group;
        const gid = `${groupId}:${g.key}`;
        const isOpen = open.has(gid);
        for (const d of g.ids) groupOf.set(d, gid);
        emit(gid, "docgroup", "docgroup", lvl + 1, g.label, ownerId, p, { docs: g.ids.length, equipment: 0, openable: true, open: isOpen });
        if (isOpen) placeDocs(gid, g.ids.map((d) => treeById.get(d)!).filter(Boolean), p, lvl + 1, gid);
      } else emit(sl.doc.id, "document", "document", lvl + 1, sl.doc.label, ownerId, p, {}, undefined, sl.doc);
    });
  };

  const byWeight = (l: TreeNode[]) => [...l].sort((p, q) => weight.get(q.id)! - weight.get(p.id)! || p.label.localeCompare(q.label));
  /** Split a wedge between children by how many points each puts on the
   *  rings below, so every piece of equipment gets the same slice: a type
   *  with 40 exchangers is never squeezed into the room of 10. */
  const split = (list: TreeNode[], a0: number, a1: number, minA: number): Array<[number, number]> => {
    const span = a1 - a0;
    const w = list.map((k) => leaves.get(k.id)!);
    const sum = w.reduce((x, y) => x + y, 0) || 1;
    const raw = w.map((x) => Math.max(minA, (x / sum) * span));
    const tot = raw.reduce((x, y) => x + y, 0) || 1;
    let a = a0;
    return raw.map((x) => { const s0 = a; a += (x * span) / tot; return [s0, a]; });
  };
  const sectors = new Map<string, GlobeSector>();
  const reach = new Map<string, number>();
  const place = (t: GlobeTreeNode, parentId: string | null, a0: number, a1: number, dr = 0) => {
    const l = level.get(t.id)!;
    const mid = (a0 + a1) / 2;
    const r = RK(l) * R0 + dr;
    const at: V3 = l === 0 ? [0, 0, 0] : [r * Math.cos(mid), -S * l, r * Math.sin(mid)];
    const role = roleOf(t);
    emit(t.id, kindOf(t), role, l, t.label, parentId, at, {}, undefined, t);
    const kids = byWeight(kidsOf.get(t.id) ?? []);
    if (kids.length) {
      // A little gap between neighbouring groups, so where one area's
      // things end and the next begin shows.
      const pad = l === 0 ? 0 : 0.03 * (a1 - a0);
      const parts = split(kids, a0 + pad, a1 - pad, 0);
      // Leaves too close on their ring step in and out, so none overlap.
      const allLeaves = kids.every((k) => !(kidsOf.get(k.id) ?? []).length);
      const tight = allLeaves &&  kids.length > 1 && RK(level.get(kids[0].id)!) * R0 * ((a1 - a0) / kids.length) < 30;
      kids.forEach((k, i) => place(k, t.id, parts[i][0], parts[i][1], tight ? (i % 2 ? 0.07 : -0.07) * R0 : 0));
    }
    const docs = docsOf.get(t.id) ?? [];
    if (docs.length && open.has(t.id)) placeDocs(t.id, docs, at, l, `dg:${t.id}`);
  };

  // Real areas first, biggest first; the containers (Projects, equipment
  // with no area, Not placed yet) together at the end.
  const ordered = [...byWeight(roots.filter((r) => !r.id.startsWith("__"))), ...byWeight(roots.filter((r) => r.id.startsWith("__")))];
  if (hasHub) {
    const docs = roots.reduce((s2, r) => s2 + docTotal.get(r.id)!, 0);
    const eq = roots.reduce((s2, r) => s2 + eqTotal.get(r.id)!, 0);
    info.set(HUB, { kind: "site", kindLabel: KIND_LABEL.site, docs, equipment: eq, openable: false, open: false, parentId: null, role: "site", family: "site", shape: 0, level: 0, icon: "site" });
    outNodes.push({ id: HUB, type: "plant", label: "Site", href: "#", degree: roots.length, sub: `${roots.length} areas and groups · ${eq} equipment · ${docs} documents` });
    pos[HUB] = [0, 0, 0];
    hrefOf.set(HUB, "#");
    // The biggest root faces the camera's starting side.
    const parts = split(ordered, 0, Math.PI * 2, Math.min(0.3, Math.PI / ordered.length));
    const turn = Math.PI / 2 - 0.7 - (parts[0][0] + parts[0][1]) / 2;
    ordered.forEach((r, i) => place(r, HUB, parts[i][0] + turn, parts[i][1] + turn));
  } else if (ordered[0]) place(ordered[0], null, Math.PI / 2 - 0.7 - Math.PI, Math.PI / 2 - 0.7 + Math.PI);

  // Room on every ring: a group with little in it gets a thin slice, so
  // it can sit right beside the next small group while a big group has
  // room to spare. Each ring's points step apart along it until no two
  // are closer than most of an even share of the ring, so every point
  // on a floor has room to be drawn the same size (owner, Dec 8: "its
  // dumb that some are smaller than others"). The equipment ring is
  // spread evenly already, so this moves the groups; documents hanging
  // off a point move with it.
  {
    const rings = new Map<number, string[]>();
    for (const [id, i] of info) {
      if (i.kind === "document" || i.kind === "docgroup" || i.level < 1) continue;
      const l = rings.get(i.level); if (l) l.push(id); else rings.set(i.level, [id]);
    }
    const turn = new Map<string, number>();
    for (const [, list] of rings) {
      if (list.length < 2) continue;
      const before = list.map((id) => Math.atan2(pos[id][2], pos[id][0]));
      const after = spreadRing(before, (0.8 * 2 * Math.PI) / list.length);
      list.forEach((id, k) => { const d = after[k] - before[k]; if (Math.abs(d) > 1e-9) turn.set(id, d); });
    }
    if (turn.size) {
      const spin = (id: string, d: number) => {
        const p = pos[id], c = Math.cos(d), s2 = Math.sin(d);
        pos[id] = [p[0] * c - p[2] * s2, p[1], p[0] * s2 + p[2] * c];
      };
      for (const [id, i] of info) {
        let d = turn.get(id);
        if (d == null && (i.kind === "document" || i.kind === "docgroup")) {
          // A document turns with what it hangs off.
          let up: string | null | undefined = i.parentId, guard = 0;
          while (up && guard++ < 16) {
            const u = info.get(up);
            if (!u) break;
            if (u.kind !== "document" && u.kind !== "docgroup") { d = turn.get(up); break; }
            up = u.parentId;
          }
        }
        if (d) spin(id, d);
      }
    }
  }

  // Equipment in a band of rows, not one thin line. 240 pieces on a ring
  // sit 44 apart while their 29 types sit hundreds apart, so a floor
  // drawn at one size made the pieces a fraction of their types (owner,
  // Dec 9: "i have to zoom in a ton because the children are renedered a
  // fraction of the size of the parents"; the Ball, which spreads them
  // over a surface, "is much more readable and consistant"). So each type
  // gets a slice of its ring, under it, and its pieces fill the slice in
  // rows from the ring's edge inward, one fixed step apart along each row
  // and between rows (an outer row holds more than an inner one): the
  // step is as big as the whole floor allows, several times the old 44.
  // Their order round the ring is kept (the Ball and the shapes read it).
  {
    const TAU = Math.PI * 2;
    const holdsKids = new Set<string>();
    for (const [, i] of info) if (i.kind !== "document" && i.kind !== "docgroup" && i.parentId) holdsKids.add(i.parentId);
    const byLvl = new Map<number, string[]>();
    for (const [id, i] of info) {
      if (i.role !== "asset" || i.level < 2 || holdsKids.has(id) || !pos[id]) continue;
      const l = byLvl.get(i.level); if (l) l.push(id); else byLvl.set(i.level, [id]);
    }
    const moved = new Map<string, V3>();
    for (const [l, list] of byLvl) {
      const n = list.length, m = new Set(list.map((id) => info.get(id)!.parentId)).size;
      if (n < 24 || !m) continue;
      // Rows only where the line is much tighter than its parents' ring.
      const rows = Math.max(1, Math.min(BAND_ROWS, Math.round((0.6 * (RK(l - 1) / m)) / (RK(l) / n))));
      if (rows < 2) continue;
      const R = RK(l) * R0;
      const ang = (id: string) => Math.atan2(pos[id][2], pos[id][0]);
      const sorted = [...list].sort((a, b) => ang(a) - ang(b) || (a < b ? -1 : 1));
      // Round the ring from just after its widest gap, in runs by type.
      let cut = 0, widest = -1;
      for (let j = 0; j < n; j++) {
        const a = ang(sorted[j]), b = j + 1 < n ? ang(sorted[j + 1]) : ang(sorted[0]) + TAU;
        if (b - a > widest) { widest = b - a; cut = (j + 1) % n; }
      }
      const runs: string[][] = [];
      for (const id of [...sorted.slice(cut), ...sorted.slice(0, cut)]) {
        const last = runs[runs.length - 1];
        if (last && info.get(last[0])!.parentId === info.get(id)!.parentId) last.push(id); else runs.push([id]);
      }
      const areaOf = (id: string) => info.get(info.get(id)!.parentId ?? "")?.parentId ?? null;
      const breaks = runs.filter((r, k) => areaOf(r[0]) !== areaOf(runs[(k + 1) % runs.length][0])).length;
      // How many fit a slice s (radians) at step p, rows from the edge in.
      const fits = (s: number, p: number) => { let c = 0; for (let j = 0; j < rows; j++) c += Math.max(0, Math.floor((s * (R - j * p)) / p + 1e-9)); return c; };
      const spanFor = (k: number, p: number) => { let s = p / R; while (fits(s, p) < k) s += (0.25 * p) / R; return s; };
      const need = (p: number) => runs.reduce((t, r) => t + spanFor(r.length, p), 0) + (breaks * 0.6 * p) / R;
      let lo = 20, hi = Math.min(R / rows, 600);
      for (let it = 0; it < 30; it++) { const mid = (lo + hi) / 2; if (need(mid) <= 0.98 * TAU) lo = mid; else hi = mid; }
      const p = lo;
      if (p <= 44 * 1.2) continue;
      // Slices side by side, then turned so they sit under their types.
      const spans = runs.map((r) => spanFor(r.length, p));
      const starts: number[] = [];
      let a = 0;
      runs.forEach((r, k) => { starts.push(a); a += spans[k]; if (areaOf(r[0]) !== areaOf(runs[(k + 1) % runs.length][0])) a += (0.6 * p) / R; });
      let sx = 0, sz = 0;
      runs.forEach((r, k) => {
        const par = info.get(r[0])!.parentId;
        const want = par && pos[par] && Math.hypot(pos[par][0], pos[par][2]) > 1e-6 ? Math.atan2(pos[par][2], pos[par][0]) : ang(r[0]);
        const d = want - (starts[k] + spans[k] / 2);
        sx += r.length * Math.cos(d); sz += r.length * Math.sin(d);
      });
      const turn = Math.atan2(sz, sx);
      runs.forEach((r, k) => {
        const s = spans[k], a0 = starts[k] + turn;
        // Its slots, the outer rows first; a row it only partly fills is
        // used evenly across the slice.
        const slots: Array<[number, number]> = [];
        let left = r.length;
        for (let j = 0; j < rows && left > 0; j++) {
          const rj = R - j * p, cnt = Math.max(0, Math.floor((s * rj) / p + 1e-9));
          if (!cnt) continue;
          const take = Math.min(cnt, left);
          for (let t = 0; t < take; t++) {
            const at = take === cnt ? t : Math.round(((t + 0.5) * cnt) / take - 0.5);
            slots.push([a0 + ((at + 0.5) * s) / cnt, rj]);
          }
          left -= take;
        }
        slots.sort((x, y) => x[0] - y[0] || y[1] - x[1]);
        r.forEach((id, t) => {
          const [sa, rr] = slots[t], o = pos[id];
          const q: V3 = [rr * Math.cos(sa), o[1], rr * Math.sin(sa)];
          moved.set(id, [q[0] - o[0], 0, q[2] - o[2]]);
          pos[id] = q;
        });
      });
    }
    // Documents go with what they hang off.
    if (moved.size) for (const [id, i] of info) {
      if ((i.kind !== "document" && i.kind !== "docgroup") || !pos[id]) continue;
      let up: string | null | undefined = i.parentId, guard = 0;
      while (up && guard++ < 16 && (info.get(up)?.kind === "document" || info.get(up)?.kind === "docgroup")) up = info.get(up)?.parentId;
      const d = up ? moved.get(up) : undefined;
      if (d) pos[id] = [pos[id][0] + d[0], pos[id][1], pos[id][2] + d[2]];
    }
  }

  // Territories: each first-ring point's wedge, out to its farthest point.
  const firstRing = hasHub ? ordered : kidsOf.get(ordered[0]?.id ?? "") ?? [];
  const under = new Map<string, string>();
  for (const id of Object.keys(pos)) {
    let up: string | null | undefined = id;
    while (up && info.get(up) && info.get(up)!.parentId !== (hasHub ? HUB : ordered[0]?.id ?? null)) up = info.get(up)!.parentId;
    if (up) under.set(id, up);
  }
  for (const [id, top] of under) reach.set(top, Math.max(reach.get(top) ?? 0, Math.hypot(pos[id][0], pos[id][2])));
  for (const f of firstRing) {
    const p = pos[f.id];
    if (!p) continue;
    // Recover the wedge from the children's spread around the point.
    const a = Math.atan2(p[2], p[0]);
    let lo = 0, hi = 0;
    for (const [id, top] of under) {
      if (top !== f.id) continue;
      let d = Math.atan2(pos[id][2], pos[id][0]) - a;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      lo = Math.min(lo, d); hi = Math.max(hi, d);
    }
    const [w0, w1] = wedgeAround(lo, hi);
    sectors.set(f.id, { a0: a + w0, a1: a + w1, r0: R0 * 0.9, r1: (reach.get(f.id) ?? R0) + 40, role: roleOf(f) });
  }

  // The floors, top down: a ring per occupied level, named for what most
  // of it holds ("Operating areas · 7").
  const floors: GlobeFloor[] = [];
  const byLevel = new Map<number, Map<MapRole, number>>();
  for (const [id, i] of info) {
    if (i.kind === "document" || i.kind === "docgroup" || i.level < 1 || !treeById.has(id)) continue;
    const m = byLevel.get(i.level) ?? new Map<MapRole, number>();
    m.set(i.role, (m.get(i.role) ?? 0) + 1);
    byLevel.set(i.level, m);
  }
  for (const [l, m] of [...byLevel.entries()].sort((a, b) => a[0] - b[0])) {
    const [role, count] = [...m.entries()].sort((a, b) => b[1] - a[1])[0];
    const word = ROLE[role].plural;
    floors.push({ level: l, y: -S * l, r: RK(l) * R0, count, role, label: `${word.charAt(0).toUpperCase()}${word.slice(1)} · ${count.toLocaleString("en-US")}` });
  }

  const where = new Map<string, string>();
  // Keyed by the record: a point drawn as itself (or a drawn copy of it)
  // beats the point it is folded into.
  const self = new Set<string>();
  for (const t of keep) {
    const key = t.graphId ?? t.id;
    if (self.has(key)) continue;
    if (pos[t.id]) { where.set(key, t.id); self.add(key); continue; }
    if (where.has(key)) continue;
    const inGroup = groupOf.get(t.id);
    if (inGroup && pos[inGroup]) { where.set(key, inGroup); continue; }
    let up: string | null = parentOf(t);
    while (up && !pos[up]) up = treeById.get(up) ? parentOf(treeById.get(up)!) : null;
    if (up) where.set(key, up);
  }
  // Each point's room: the distance to its nearest neighbour.
  for (const [id, r] of roomOf(pos, info.keys())) info.get(id)!.room = r;
  return {
    nodes: outNodes, edges: outEdges, pos, info, place: where, floors, sectors,
    ground: { y: minY - 0.35 * S, R: Math.max(200, maxR * 1.12) },
    metrics: { R0, S, top: hasHub ? HUB : ordered[0]?.id ?? null, firstRing: firstRing.map((f) => f.id) },
  };
}
