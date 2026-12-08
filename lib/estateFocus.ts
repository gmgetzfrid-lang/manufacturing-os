// lib/estateFocus.ts: the site map built around what you're looking at.
//
// The globe (lib/estate3d) lays out any tree. This file builds that tree
// four ways, one per focus:
//
//   Areas       operating area → equipment type → equipment → documents
//               (the estate tree, lib/estateTree)
//   Equipment   equipment type → (operating area) → equipment → documents
//   Documents   library → its folders, as it files them → documents
//               (or library → status → folders → documents)
//   Projects    project → its documents, and the equipment they cover
//
// Each focus has a few aspects that switch on and off with one click
// (documents, equipment types, closed projects, ...). Turning one off
// takes that layer away; nothing is invented, every point is a record or
// a named group of records. Pure.

import { buildEstateTree, categoryOf, folderTree, type TreeFolder, type TreeNode } from "@/lib/estateTree";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";
import type { MapRole } from "@/components/graph/graphTheme";
import { gapWhy } from "@/lib/estate/reach";

export type Focus = "area" | "equipment" | "document" | "project";

export const FOCI: Array<{ key: Focus; label: string; noun: string }> = [
  { key: "area", label: "Areas", noun: "operating areas" },
  { key: "equipment", label: "Equipment", noun: "equipment" },
  { key: "document", label: "Documents", noun: "documents" },
  { key: "project", label: "Projects", noun: "projects" },
];

export type AspectKey =
  | "types" | "docs" | "projects" | "unplaced"          // areas
  | "byArea" | "bareOnly"                              // equipment
  | "byStatus" | "retired" | "untiedOnly"              // documents
  | "equipment" | "closed";                            // projects

/** A layer you can switch, and the kind of mark it puts on the map (its
 *  switch shows that mark when it's on, so the switches, the count line
 *  and the map speak one vocabulary). */
export interface Aspect {
  key: AspectKey; label: string; title: string; on: boolean;
  role: MapRole;
  /** The mark drawn as an outline only (equipment with no documents,
   *  documents no longer current). */
  hollow?: boolean;
  /** The mark at part strength (closed projects). */
  faded?: boolean;
}

/** What each focus lets you switch on and off, and how it starts. */
export const ASPECTS: Record<Focus, Aspect[]> = {
  area: [
    { key: "types", label: "Equipment types", title: "Group each area's equipment by type", on: true, role: "type" },
    { key: "docs", label: "Documents", title: "Documents on their equipment and areas", on: true, role: "document" },
    { key: "projects", label: "Projects", title: "Projects and their documents", on: true, role: "project" },
    { key: "unplaced", label: "Not placed", title: "Documents not tied to an area, equipment or project yet", on: true, role: "unplaced" },
  ],
  equipment: [
    { key: "byArea", label: "By area", title: "Split each type by operating area", on: false, role: "areaGroup" },
    { key: "docs", label: "Documents", title: "Each piece's documents", on: true, role: "document" },
    { key: "bareOnly", label: "Only with no documents", title: "Just the equipment nothing is tied to yet", on: false, role: "asset", hollow: true },
  ],
  document: [
    // Off to start: a library shows its own folders (owner, Dec 8: "its not
    // showing all and showing some children as roots").
    { key: "byStatus", label: "By status", title: "Split each library by status: Issued, Draft, ...", on: false, role: "status" },
    { key: "retired", label: "Superseded and void", title: "Documents no longer current", on: false, role: "document", hollow: true },
    { key: "untiedOnly", label: "Only the gaps", title: "Just the unit and equipment documents not tied yet (site-wide and comparison documents are never gaps)", on: false, role: "document" },
  ],
  project: [
    { key: "docs", label: "Documents", title: "Each project's documents", on: true, role: "document" },
    { key: "equipment", label: "Equipment", title: "The equipment on each project's documents", on: true, role: "asset" },
    { key: "closed", label: "Closed projects", title: "Projects that are complete, closed or cancelled", on: false, role: "project", faded: true },
  ],
};

export type AspectState = Partial<Record<AspectKey, boolean>>;

export function aspectsFor(focus: Focus, state: AspectState = {}): Record<AspectKey, boolean> {
  const out = {} as Record<AspectKey, boolean>;
  for (const a of ASPECTS[focus]) out[a.key] = state[a.key] ?? a.on;
  return out;
}

/** The kinds each focus is about (drawn a little larger, named first). */
export const SUBJECT: Record<Focus, MapRole[]> = {
  area: ["area"], equipment: ["asset"], document: ["document"], project: ["project"],
};

/** A tree point: the estate tree's, with room for a copy of a record that
 *  sits in two places (equipment on two projects), a word for what it is,
 *  and why it hangs where it does. */
export type FocusNode = TreeNode & { kindLabel?: string; why?: string };

const CLOSED = new Set(["closed", "complete", "completed", "archived", "cancelled", "canceled", "done"]);
const RETIRED = new Set(["superseded", "void", "archived"]);
const STATUS_ORDER = ["Issued", "Draft", "Locked", "Superseded", "Void"];
const TIES = new Set(["tag", "mention", "finding", "plot"]);

const byLabel = <T extends { label: string }>(a: T, b: T) => a.label.localeCompare(b.label, undefined, { numeric: true });

/** Drop a node and everything under it. */
function prune(tree: FocusNode[], drop: (t: FocusNode) => boolean): FocusNode[] {
  const gone = new Set<string>();
  for (const t of tree) if (drop(t)) gone.add(t.id);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tree) if (!gone.has(t.id) && t.parentId && gone.has(t.parentId)) { gone.add(t.id); grew = true; }
  }
  return tree.filter((t) => !gone.has(t.id));
}

export function focusTree(focus: Focus, nodes: GraphNode[], edges: GraphEdge[], state: AspectState = {}, folders: TreeFolder[] = []): FocusNode[] {
  const on = aspectsFor(focus, state);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const docs = nodes.filter((n) => n.type === "document");
  const assets = nodes.filter((n) => n.type === "asset");

  // Documents ↔ equipment, each document's first piece of equipment.
  const docAsset = new Map<string, string>();
  const tiedDocs = new Set<string>(), usedAssets = new Set<string>(), onUnit = new Set<string>();
  for (const e of edges) {
    const a = byId.get(e.a), b = byId.get(e.b);
    if (e.type === "unit") {
      const d = a?.type === "document" ? a : b?.type === "document" ? b : null;
      if (d && (a?.type === "unit" || b?.type === "unit")) onUnit.add(d.id);
      continue;
    }
    if (!TIES.has(e.type)) continue;
    const d = a?.type === "document" ? a : b?.type === "document" ? b : null;
    const q = a?.type === "asset" ? a : b?.type === "asset" ? b : null;
    if (!d || !q) continue;
    tiedDocs.add(d.id); usedAssets.add(q.id);
    if (!docAsset.has(d.id)) docAsset.set(d.id, q.id);
  }

  if (focus === "area") {
    let tree: FocusNode[] = buildEstateTree(nodes, edges, folders);
    if (!on.types) {
      const cats = new Map(tree.filter((t) => t.kind === "category").map((t) => [t.id, t.parentId]));
      tree = tree.filter((t) => t.kind !== "category").map((t) => (t.parentId && cats.has(t.parentId) ? { ...t, parentId: cats.get(t.parentId) ?? null } : t));
    }
    if (!on.projects) tree = prune(tree, (t) => t.id === "__projects__");
    if (!on.unplaced) tree = prune(tree, (t) => t.id === "__unplaced__");
    if (!on.docs) tree = prune(tree, (t) => t.kind === "document" || t.kind === "folder" || t.id.startsWith("docs:") || t.id === "__unplaced__" || t.id === "__sitewide__" || t.id === "__compare__");
    return tree;
  }

  if (focus === "equipment") {
    // Each piece's operating area, for the optional split.
    const areaName = new Map<string, { id: string; label: string }>();
    for (const e of edges) {
      if (e.type !== "unit") continue;
      const a = byId.get(e.a), u = byId.get(e.b);
      if (a?.type === "asset" && u?.type === "unit" && !areaName.has(a.id)) areaName.set(a.id, { id: u.id, label: u.label });
    }
    const list = on.bareOnly ? assets.filter((a) => !usedAssets.has(a.id)) : assets;
    const byCat = new Map<string, GraphNode[]>();
    for (const a of list) { const c = categoryOf(a.label, a.sub, a.category); byCat.set(c, [...(byCat.get(c) ?? []), a]); }
    const out: FocusNode[] = [];
    const docsOf = new Map<string, string[]>();
    if (on.docs) for (const [d, a] of docAsset) docsOf.set(a, [...(docsOf.get(a) ?? []), d]);
    const putAsset = (a: GraphNode, parent: string) => {
      out.push({ id: a.id, label: a.label, parentId: parent, kind: "asset", graphId: a.id });
      for (const d of (docsOf.get(a.id) ?? []).sort((x, y) => (byId.get(x)!.label).localeCompare(byId.get(y)!.label, undefined, { numeric: true }))) {
        out.push({ id: d, label: byId.get(d)!.label, parentId: a.id, kind: "document", graphId: d, why: `${byId.get(d)!.label} is tied to ${a.label}` });
      }
    };
    for (const [c, l] of [...byCat.entries()].sort((x, y) => y[1].length - x[1].length || x[0].localeCompare(y[0]))) {
      const cid = `etype:${c}`;
      out.push({ id: cid, label: `${c} (${l.length})`, parentId: null, kind: "category", graphId: null, kindLabel: "Equipment type", why: `${c} across the site` });
      if (on.byArea) {
        const byArea = new Map<string, { label: string; list: GraphNode[] }>();
        for (const a of l) {
          const ar = areaName.get(a.id) ?? { id: "none", label: "No operating area" };
          const g = byArea.get(ar.id) ?? { label: ar.label, list: [] };
          g.list.push(a); byArea.set(ar.id, g);
        }
        for (const [aid, g] of [...byArea.entries()].sort((x, y) => x[1].label.localeCompare(y[1].label))) {
          const gid = `etype:${c}:${aid}`;
          out.push({ id: gid, label: `${g.label} (${g.list.length})`, parentId: cid, kind: "group", graphId: null, kindLabel: "Operating area", why: `${c} in ${g.label}` });
          for (const a of g.list.sort(byLabel)) putAsset(a, gid);
        }
      } else for (const a of l.sort(byLabel)) putAsset(a, cid);
    }
    return out;
  }

  if (focus === "document") {
    const libOf = new Map<string, string>();
    for (const e of edges) {
      if (e.type !== "library") continue;
      const [d, l] = byId.get(e.a)?.type === "document" ? [e.a, e.b] : [e.b, e.a];
      if (byId.get(l)?.type === "library" && !libOf.has(d)) libOf.set(d, l);
    }
    const list = docs.filter((d) => {
      const st = (d.meta?.status ?? "").toLowerCase();
      if (!on.retired && RETIRED.has(st)) return false;
      if (on.untiedOnly && !gapWhy(d.meta?.reach, onUnit.has(d.id), tiedDocs.has(d.id))) return false;
      return true;
    });
    const byLib = new Map<string, GraphNode[]>();
    for (const d of list) { const l = libOf.get(d.id) ?? "__nolib__"; byLib.set(l, [...(byLib.get(l) ?? []), d]); }
    const out: FocusNode[] = [];
    for (const [lib, l] of [...byLib.entries()].sort((x, y) => y[1].length - x[1].length)) {
      const libNode = byId.get(lib);
      const lid = libNode ? lib : "__nolib__";
      out.push({ id: lid, label: `${libNode?.label ?? "No library"} (${l.length})`, parentId: null, kind: "library", graphId: libNode ? lib : null, kindLabel: "Library", why: `${libNode?.label ?? "Documents in no library"}` });
      // In the library's own folders, the way the library shows them. Every
      // folder shows while nothing is filtered out (an empty one too).
      const putDocs = (parent: string, ds: GraphNode[], why: string, all: boolean) => {
        if (libNode && folders.length) {
          const list = ds.map((d) => ({ id: d.id, label: d.label, folderId: d.meta?.folderId }));
          for (const t of folderTree(parent, lib.replace(/^lib:/, ""), list, folders, { all, scopeLabel: libNode.label })) out.push(t);
          return;
        }
        for (const d of ds.sort(byLabel)) out.push({ id: d.id, label: d.label, parentId: parent, kind: "document", graphId: d.id, why });
      };
      if (on.byStatus) {
        const byStatus = new Map<string, GraphNode[]>();
        for (const d of l) { const s = d.meta?.status || "No status"; byStatus.set(s, [...(byStatus.get(s) ?? []), d]); }
        const rank = (s: string) => { const i = STATUS_ORDER.indexOf(s); return i < 0 ? 99 : i; };
        for (const [s, ds] of [...byStatus.entries()].sort((x, y) => rank(x[0]) - rank(y[0]) || x[0].localeCompare(y[0]))) {
          const sid = `dstat:${lid}:${s}`;
          out.push({ id: sid, label: `${s} (${ds.length})`, parentId: lid, kind: "group", graphId: null, kindLabel: "Status", why: `${s} documents in ${libNode?.label ?? "no library"}` });
          putDocs(sid, ds, `${s} in ${libNode?.label ?? "no library"}`, false);
        }
      } else putDocs(lid, l, `Filed in ${libNode?.label ?? "no library"}`, !on.untiedOnly);
    }
    return out;
  }

  // Projects.
  const projects = nodes.filter((n) => n.type === "project" && (on.closed || !CLOSED.has((n.sub ?? "").toLowerCase())));
  const docsOfProject = new Map<string, string[]>();
  const docPlaced = new Set<string>();
  for (const e of edges) {
    if (e.type !== "project") continue;
    const [p, d] = byId.get(e.a)?.type === "project" ? [e.a, e.b] : [e.b, e.a];
    if (byId.get(d)?.type !== "document") continue;
    docsOfProject.set(p, [...(docsOfProject.get(p) ?? []), d]);
  }
  const out: FocusNode[] = [];
  for (const p of [...projects].sort((a, b) => (docsOfProject.get(b.id)?.length ?? 0) - (docsOfProject.get(a.id)?.length ?? 0) || byLabel(a, b))) {
    out.push({ id: p.id, label: p.label, parentId: null, kind: "project", graphId: p.id, kindLabel: "Project" });
    const ds = docsOfProject.get(p.id) ?? [];
    if (on.equipment) {
      const eq = [...new Set(ds.map((d) => docAsset.get(d)).filter((a): a is string => !!a))];
      if (eq.length) {
        const gid = `peq:${p.id}`;
        out.push({ id: gid, label: `Equipment (${eq.length})`, parentId: p.id, kind: "group", graphId: null, kindLabel: "Equipment on this project", why: `Equipment on ${p.label}'s documents` });
        for (const a of eq.map((x) => byId.get(x)!).sort(byLabel)) {
          // The same piece can be on two projects: each gets its own point,
          // both standing for the one record.
          out.push({ id: `${p.id}>${a.id}`, label: a.label, parentId: gid, kind: "asset", graphId: a.id, why: `${a.label} is on a document of ${p.label}` });
        }
      }
    }
    if (on.docs) {
      for (const d of ds.map((x) => byId.get(x)!).sort(byLabel)) {
        // A document listed on two projects sits under the first.
        if (docPlaced.has(d.id)) continue;
        docPlaced.add(d.id);
        out.push({ id: d.id, label: d.label, parentId: p.id, kind: "document", graphId: d.id, why: `${d.label} is listed in ${p.label}` });
      }
    }
  }
  return out;
}

/** What's in view, in a few words: "14 equipment types · 210 equipment".
 *  Counts records, so a piece drawn on two projects counts once. */
export function focusSummary(focus: Focus, tree: FocusNode[]): string {
  const count = (kind: string) => new Set(tree.filter((t) => t.kind === kind).map((t) => t.graphId ?? t.id)).size;
  const n = (x: number, one: string, many = `${one}s`) => `${x.toLocaleString("en-US")} ${x === 1 ? one : many}`;
  const roots = tree.filter((t) => !t.parentId).length;
  if (focus === "area") return `${n(count("area"), "operating area")} · ${n(count("asset"), "equipment", "equipment")} · ${n(count("document"), "document")}`;
  if (focus === "equipment") return `${n(roots, "type")} · ${n(count("asset"), "equipment", "equipment")}`;
  if (focus === "document") return `${n(roots, "library", "libraries")} · ${n(count("document"), "document")}`;
  return `${n(count("project"), "project")} · ${n(count("document"), "document")} · ${n(count("asset"), "equipment", "equipment")}`;
}

/** One part of the count line: a kind on the map, how many, and its name. */
export interface FocusPart { role: MapRole; count: number; noun: string }

const NOUN: Partial<Record<MapRole, [string, string]>> = {
  area: ["operating area", "operating areas"], areaGroup: ["operating area", "operating areas"],
  type: ["equipment type", "equipment types"], asset: ["equipment", "equipment"],
  document: ["document", "documents"], project: ["project", "projects"],
  library: ["library", "libraries"], folder: ["folder", "folders"], status: ["status", "statuses"], unplaced: ["not placed", "not placed"],
};

/** What's in view, kind by kind, for the count line under the title:
 *  "7 operating areas · 240 equipment · 1,001 documents". Records are
 *  counted once (a piece drawn on two projects is one piece); groups are
 *  counted by name (Exchangers in two areas is one equipment type). The
 *  view's own kinds come first, so a phone that shows three shows those.
 *  Kinds with none in view are left out. */
export function focusParts(focus: Focus, tree: FocusNode[]): FocusPart[] {
  const records = (kind: string) => new Set(tree.filter((t) => t.kind === kind).map((t) => t.graphId ?? t.id)).size;
  const names = (list: FocusNode[]) => new Set(list.map((t) => t.label.replace(/ \([\d,]+\)$/, ""))).size;
  const roots = tree.filter((t) => !t.parentId);
  const part = (role: MapRole, count: number): FocusPart => ({ role, count, noun: NOUN[role]![count === 1 ? 0 : 1] });
  let out: FocusPart[];
  if (focus === "area") {
    // Documents under "Not placed yet", however deep.
    const byId = new Map(tree.map((t) => [t.id, t]));
    const unplaced = (t: FocusNode) => { let up = t.parentId, n = 0; while (up && n++ < 64) { if (up === "__unplaced__") return true; up = byId.get(up)?.parentId ?? null; } return false; };
    out = [
      part("area", records("area")),
      part("asset", records("asset")),
      part("document", records("document")),
      part("type", names(tree.filter((t) => t.kind === "category"))),
      part("project", records("project")),
      part("unplaced", new Set(tree.filter((t) => t.kind === "document" && unplaced(t)).map((t) => t.graphId ?? t.id)).size),
    ];
  } else if (focus === "equipment") {
    // Each type split by area ("Crude (3)" under Pumps): counted by area.
    const areas = tree.filter((t) => t.kind === "group" && t.kindLabel === "Operating area");
    out = [part("type", roots.length), part("asset", records("asset")), part("document", records("document")), part("areaGroup", names(areas))];
  } else if (focus === "document") {
    const statuses = tree.filter((t) => t.kind === "group" && t.kindLabel === "Status");
    out = [part("library", roots.length), part("document", records("document")), part("folder", records("folder")), part("status", names(statuses))];
  } else {
    out = [part("project", records("project")), part("document", records("document")), part("asset", records("asset"))];
  }
  return out.filter((p) => p.count > 0);
}

/** When a focus shows nothing: why, in plain words. */
export function focusEmpty(focus: Focus, state: AspectState = {}): string {
  const on = aspectsFor(focus, state);
  if (focus === "project") return on.closed ? "No projects yet." : "No open projects. Switch on Closed projects to see past ones.";
  if (focus === "equipment") return on.bareOnly ? "Every piece of equipment has documents tied to it." : "No equipment yet.";
  if (focus === "document") return on.untiedOnly ? "No gaps: every unit and equipment document is tied." : "No documents yet.";
  return "No operating areas or equipment yet.";
}
