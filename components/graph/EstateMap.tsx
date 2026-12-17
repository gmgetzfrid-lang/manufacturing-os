"use client";

// components/graph/EstateMap.tsx — the org graph as the estate people carry
// in their head: operating area → equipment type → equipment → the
// documents about it; projects; what is not placed yet, by library. Same
// renderer as the Documents map: icons, readable labels, no overlap, click
// to go in, Esc to climb out. A document's other ties are drawn only when
// it is picked, never as a web over the whole view.

import { EQUIP, KIND, markHex, type MapRole } from "@/components/graph/graphTheme";
import { iconForCategory } from "@/components/graph/mapSymbols";
import { equipIconOf } from "@/components/graph/equipColor";
import { useTheme } from "@/components/providers/ThemeProvider";
import React, { useEffect, useMemo, useRef, useState } from "react";
import FileGraph, { fileGraphLayout, type FileGraphNode, type FileGraphHandle, type FileGraphLight } from "@/components/documents/FileGraph";
import { layoutBounds } from "@/lib/fileFinder/balloonLayout";
import { CONTAINER_TYPES, fileTypeOf, type FileTypeInfo } from "@/lib/fileFinder/fileTypes";
import { buildEstateTree, type TreeFolder, type TreeNode } from "@/lib/estateTree";
import type { GraphNode, GraphEdge } from "@/lib/orgGraph";
import { nameHolds } from "@/lib/findCore";

const AUTO_NODES = 60;
const MAX_DEPTH = 2;
/** A search may open the map to this many times its size before it (never
 *  smaller than FIND_SPAN across): past that the names can't be read. */
const FIND_ROOM = 1.6;
const FIND_SPAN = 1600;

interface Props {
  nodes: GraphNode[];
  edges: GraphEdge[];
  query: string;
  selectedId: string | null;
  highlightIds: Set<string>;
  flyTo: { ids: string[]; nonce: number } | null;
  onSelect: (n: GraphNode | null) => void;
  onOpen: (n: GraphNode) => void;
  /** Go into this node (a unit, say) without picking anything. */
  enter?: { id: string; nonce: number } | null;
  /** Small boxes: no how-to line, short crumbs. */
  compact?: boolean;
  /** Pixels at the bottom of the map that the page's own lines cover: no
   *  name is framed under them. */
  bottomCover?: number;
  /** A tree already built (the folder you are in: lib/folderMap), drawn as
   *  it is in place of the estate's. The map stays inside its one root. */
  tree?: TreeNode[];
  /** Documents' file names by graph id, for their icons. */
  fileNames?: Record<string, string>;
  /** The libraries' folders: documents not placed yet show in them. */
  folders?: TreeFolder[];
  /** What is above the given tree's root (the folder above), and going there. */
  rootUp?: { label: string; onUp: () => void } | null;
  /** Levels a small box opens under its root at once (default 1). */
  depth?: number;
  /** Extra classes for the crumbs row (a box with a switch at its top
   *  right moves its crumbs down a row when narrow). */
  crumbsClassName?: string;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
// Every kind in its own color, the same fixed table as the site map and
// its legends (graphTheme KIND, design rule C10): operating areas petrol,
// equipment in its type's color (EQUIP), projects violet, documents stone, a group in the color
// of what it holds. The main color stays for what you pick (rule C1), and
// red, amber and green for state, so a PDF is not drawn red.
const GROUP: FileTypeInfo = { ...CONTAINER_TYPES.folder, label: "Group" };
const CATEGORY: FileTypeInfo = { key: "equipment", label: "Equipment type", color: "", ext: "" };

/** The map role of a group in the estate tree, by what it holds. */
function groupRole(t: TreeNode): MapRole {
  if (t.id.startsWith("plant:")) return "site";
  if (t.id === "__loose_equipment__") return "eqGroup";
  if (t.id === "__projects__") return "projects";
  if (t.id === "__unplaced__") return "unplaced";
  if (t.id.startsWith("docs:")) return "docgroup";
  return "container";
}

/** The canvas symbol for a kind of equipment ("eq:pump"), when there is one. */
const symbolOf = (icon: string | null | undefined) => (icon && icon in EQUIP.light ? `eq:${icon}` : undefined);

function typeOf(t: TreeNode, dark: boolean, rec?: GraphNode): { kind: FileGraphNode["kind"]; type: FileTypeInfo } {
  const k = KIND[dark ? "dark" : "light"];
  switch (t.kind) {
    case "area": return { kind: "library", type: { ...CONTAINER_TYPES.unit, color: k.area } };
    case "group": return { kind: "library", type: { ...GROUP, color: k[groupRole(t)] } };
    // Each equipment type in its own color, its pieces alike (graphTheme
    // EQUIP), as on Home's site map.
    // and drawn with the same symbol (a pump, a column), so the Key reads.
    case "category": { const ic = iconForCategory(t.label.replace(/ \([\d,]+\)$/, "")); return { kind: "folder", type: { ...CATEGORY, color: markHex("type", ic, dark), symbol: symbolOf(ic) } }; }
    case "asset": { const ic = equipIconOf(rec ?? { label: t.label }); return { kind: "folder", type: { ...CONTAINER_TYPES.equipment, color: markHex("asset", ic, dark), symbol: symbolOf(ic) } }; }
    case "project": return { kind: "folder", type: { ...CONTAINER_TYPES.project, color: k.project } };
    case "library": return { kind: "folder", type: { ...CONTAINER_TYPES.library, color: k.library } };
    case "folder": return { kind: "folder", type: { ...CONTAINER_TYPES.folder, color: k.folder } };
    // A document keeps its file type's icon and name, in the document color.
    default: return { kind: "file", type: { ...fileTypeOf(t.label), color: k.document } };
  }
}

export default function EstateMap({ nodes, edges, query, selectedId, highlightIds, flyTo, onSelect, onOpen, enter, compact, bottomCover = 0, tree: given, fileNames, folders, rootUp, depth: openDepth = 1, crumbsClassName = "" }: Props) {
  const ref = useRef<FileGraphHandle | null>(null);
  const dark = useTheme().mode === "dark";
  const [focusRaw, setFocusId] = useState<string | null>(null);
  const [pickedTree, setPickedTree] = useState<string | null>(null);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  const { tree, treeById, children, graphIdOf, soleRoot } = useMemo(() => {
    const t = given ?? buildEstateTree(nodes, edges, folders);
    const children = new Map<string, TreeNode[]>();
    for (const n of t) if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n]);
    const tree: FileGraphNode[] = t.map((n) => {
      const { kind, type } = typeOf(n, dark, n.kind === "asset" ? byId.get(n.graphId ?? n.id) : undefined);
      const kids = children.get(n.id)?.length ?? 0;
      // A file with equipment under it is gone into like a folder, and
      // keeps its own icon; the count of its equipment rides on its shoulder.
      const isDoc = n.kind === "document";
      return {
        id: n.id, kind: !kids && n.kind === "asset" ? "file" : isDoc && kids ? "folder" : kind, label: n.label, parentId: n.parentId, childCount: kids,
        type: isDoc ? { ...fileTypeOf(fileNames?.[n.graphId ?? n.id] ?? n.label), color: type.color } : type,
        ...(given && isDoc && kids ? { equipment: kids } : {}),
        // In a folder's map a click acts: say what it does.
        ...(given ? { hint: isDoc ? (kids ? `Click to open · ${kids} piece${kids === 1 ? "" : "s"} of equipment on it` : "Click to open")
          : n.kind === "asset" ? "Click for every document it is on"
          : n.kind === "folder" ? (n.parentId ? "Click to open this folder" : "The folder you are in")
          : n.kind === "library" ? "Click to open this library"
          : n.kind === "group" && !kids ? "Open the folder for the rest"
          : undefined } : {}),
      };
    });
    // A thing can sit in the tree under an id of its own (equipment under
    // each sheet it is on): what it IS is its graph id.
    const graphIdOf = new Map(t.map((n) => [n.id, n.graphId ?? n.id]));
    return { tree, treeById: new Map(tree.map((n) => [n.id, n])), children, graphIdOf, soleRoot: given ? (t.find((n) => !n.parentId)?.id ?? null) : null };
  }, [nodes, edges, given, fileNames, folders, dark, byId]);
  const graphOf = (treeId: string) => byId.get(graphIdOf.get(treeId) ?? treeId);
  // Inside a given tree the map never leaves its root.
  const focusId = focusRaw && treeById.has(focusRaw) ? focusRaw : soleRoot;

  const ancestors = (id: string): string[] => { const out: string[] = []; let p = treeById.get(id)?.parentId ?? null; const seen = new Set<string>(); while (p && !seen.has(p)) { seen.add(p); out.push(p); p = treeById.get(p)?.parentId ?? null; } return out; };

  // ── Search light ──────────────────────────────────────────────────────
  const lit = useMemo(() => {
    const m = new Map<string, FileGraphLight>();
    const q = norm(query);
    if (q.length >= 2) for (const t of tree) { const l = norm(t.label); if (l === q) m.set(t.id, { verdict: "strong", score: 100 }); else if (nameHolds(l, q)) m.set(t.id, { verdict: "possible", score: 50 }); }
    for (const id of highlightIds) if (treeById.has(id)) m.set(id, { verdict: "strong", score: 100 });
    return m;
  }, [tree, treeById, query, highlightIds]);

  // ── What is in view ───────────────────────────────────────────────────
  const { visible, collapsed, upNode, inside } = useMemo(() => {
    const vis = new Map<string, FileGraphNode>();
    const roots = focusId && treeById.has(focusId) ? [treeById.get(focusId)!] : tree.filter((t) => !t.parentId);
    for (const r of roots) vis.set(r.id, r);
    let frontier = roots, count = roots.length, first = true, depth = 0;
    // A small box opens one level at a time so every label can be read.
    // At the top only the units; inside one, one level: every label readable.
    // The given tree's root opens as many levels as asked (libraries and
    // their top folders); anywhere below it, one.
    const levels = compact ? (focusId ? (focusId === soleRoot ? openDepth : 1) : 0) : MAX_DEPTH;
    while (frontier.length && depth < levels) {
      depth++;
      // At the top, open each operating area one level (its equipment types)
      // but keep big groups ("Not placed yet", Projects) closed with a
      // count; inside one, open a level or two while it stays readable.
      const opening = !focusId ? frontier.filter((n) => (children.get(n.id)?.length ?? 0) <= 12) : frontier;
      const kids = opening.flatMap((n) => (children.get(n.id) ?? []).map((c) => treeById.get(c.id)!));
      if (!kids.length) break;
      if (!focusId && !first) break;
      if (!first && count + kids.length > AUTO_NODES) break;
      if (first && count + kids.length > AUTO_NODES * 2) break;
      for (const k of kids) vis.set(k.id, k);
      count += kids.length; first = false;
      frontier = kids.filter((k) => k.kind !== "file");
    }
    // What a search adds: each match, with what is above it. A match deep in
    // the tree (a document under a piece of equipment) doubles every ring
    // above it, and a few of those made a map too big to draw (typing "10"
    // left it blank). So the map opens only as deep as still reads; a match
    // further down keeps the nearest thing shown bright, to click into.
    const chains: string[][] = [];
    let shown = 0;
    for (const id of lit.keys()) {
      if (shown++ > 40) break;
      const chain = [id, ...ancestors(id)].reverse();
      if (focusId && !chain.includes(focusId)) continue;
      // In the full map, from the place you are in, down: what is above it is
      // the way up, not part of this view (it was drawn a second time, and
      // took the room).
      chains.push(focusId && !compact ? chain.slice(chain.indexOf(focusId)) : chain);
    }
    const opened = (levels: number) => {
      const v = new Map(vis);
      for (const chain of chains) {
        let last = -1;
        chain.forEach((c, i) => { if (vis.has(c)) last = i; });
        for (const c of chain.slice(0, last + 1 + levels)) { const t = treeById.get(c); if (t) v.set(c, t); }
      }
      return v;
    };
    const span = (v: Map<string, FileGraphNode>) => { const b = layoutBounds(fileGraphLayout([...v.values()]), 0); return Math.max(b.maxX - b.minX, b.maxY - b.minY); };
    let open = vis;
    // A small box lands on the pick at full size and is never given a typed
    // Find term: what it was asked to show (a pick's documents) stays shown.
    if (chains.length && compact) open = opened(Infinity);
    else if (chains.length) {
      const room = Math.max(span(vis), FIND_SPAN) * FIND_ROOM;
      for (const levels of [Infinity, 4, 3, 2, 1, 0]) { open = opened(levels); if (span(open) <= room) break; }
    }
    // Matches the view doesn't show: the nearest thing above each that it does.
    const inside = new Set<string>();
    for (const id of lit.keys()) {
      if (open.has(id)) continue;
      const above = ancestors(id);
      if (focusId && !above.includes(focusId)) continue;
      const at = above.find((a) => open.has(a));
      if (at) inside.add(at);
    }
    const collapsed = new Set<string>();
    for (const n of open.values()) if (n.kind !== "file" && (children.get(n.id) ?? []).some((k) => !open.has(k.id))) collapsed.add(n.id);
    const focusNode = focusId ? treeById.get(focusId) : null;
    const upNode = !focusNode ? null
      : focusNode.parentId ? treeById.get(focusNode.parentId) ?? null
      : soleRoot ? (rootUp ? { id: "__all__", kind: "folder" as const, label: rootUp.label, parentId: null, childCount: 0, type: { ...CONTAINER_TYPES.folderOpen, color: KIND[dark ? "dark" : "light"].docgroup } } : null)
      : { id: "__all__", kind: "library" as const, label: "Whole estate", parentId: null, childCount: 0, type: { ...CONTAINER_TYPES.estate, color: KIND[dark ? "dark" : "light"].site } };
    return { visible: [...open.values()], collapsed, upNode, inside };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tree, treeById, children, focusId, lit, compact, soleRoot, rootUp?.label, openDepth, dark]);

  // Other ties of the picked thing only: a document's second piece of
  // equipment, its project. Never a web over the whole view.
  const filedLinks = useMemo<Array<[string, string]>>(() => {
    if (!selectedId) return [];
    const vis = new Set(visible.map((v) => v.id));
    const parent = treeById.get(selectedId)?.parentId;
    const out: Array<[string, string]> = [];
    for (const e of edges) {
      const other: string | null = e.a === selectedId ? e.b : e.b === selectedId ? e.a : null;
      // Only ties that leave what you are looking at: never to its own
      // contents, never to where it sits.
      if (!other || other === parent || !vis.has(other) || ancestors(other).includes(selectedId)) continue;
      out.push([selectedId, other]);
    }
    return out.slice(0, 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, edges, visible, treeById]);

  useEffect(() => {
    if (!flyTo?.ids.length) return;
    const id = flyTo.ids.find((x) => treeById.has(x));
    if (!id) return;
    const t = treeById.get(id)!;
    if (t.parentId && t.parentId !== focusId) setFocusId(t.parentId);
    // A small box shows the picked thing with its neighbours and documents, not a close-up.
    window.setTimeout(() => ref.current?.focus(id, compact ? 1 : undefined), 140);
    // The view refits when what's in it changes (documents hung under the
    // pick, the level opening); land on the pick again once that settles.
    if (compact) window.setTimeout(() => ref.current?.focus(id, 1), 700);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyTo?.nonce]);

  // The tree can land after the request to go in: try again when it does.
  const enterReady = !!enter?.id && (enter.id === "__all__" || treeById.has(enter.id));
  useEffect(() => {
    if (!enter?.id || !enterReady) return;
    setFocusId(enter.id === "__all__" ? null : enter.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enter?.nonce, enterReady]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
      // Esc that closes a document or a dialog laid over the page is not for the map.
      if (e.key === "Escape" && document.querySelector("[data-fullscreen-viewer], [data-doc-in-place], [role='dialog'][aria-modal='true']")) return;
      if (e.key === "Escape" && focusId && focusId !== soleRoot) setFocusId(treeById.get(focusId)?.parentId ?? null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusId, treeById, soleRoot]);

  const up = () => {
    if (!focusId) return;
    if (focusId === soleRoot) { rootUp?.onUp(); return; }
    setFocusId(treeById.get(focusId)?.parentId ?? null);
  };
  const crumbs = focusId ? [...ancestors(focusId).reverse(), focusId].map((id) => treeById.get(id)).filter((x): x is FileGraphNode => !!x) : [];

  // The path sits over the top of the map and wraps to a second line when
  // it is long: how far it reaches down, so no name is drawn under it.
  const boxRef = useRef<HTMLDivElement | null>(null);
  const pathRef = useRef<HTMLDivElement | null>(null);
  const [pathOver, setPathOver] = useState(0);
  useEffect(() => {
    const box = boxRef.current, path = pathRef.current;
    if (!box || !path || typeof ResizeObserver === "undefined") return;
    const read = () => setPathOver(Math.max(0, Math.round(path.getBoundingClientRect().bottom - box.getBoundingClientRect().top)));
    read();
    const ro = new ResizeObserver(read);
    ro.observe(box); ro.observe(path);
    return () => ro.disconnect();
    // (The row can move without changing size: a page that places it lower.)
  }, [compact, crumbsClassName]);

  return (
    <div className="absolute inset-0">
      <div ref={boxRef} className="absolute inset-x-0 bottom-0 top-10">
      <FileGraph ref={ref} visible={visible} collapsed={collapsed} upNode={upNode} sameBytes={new Map()} lit={lit} litInside={inside} topInset={pathOver} bottomInset={bottomCover}
        selectedId={pickedTree && treeById.has(pickedTree) && (graphIdOf.get(pickedTree) ?? pickedTree) === selectedId ? pickedTree : selectedId}
        onSelect={(id) => { setPickedTree(id); onSelect(id ? graphOf(id) ?? null : null); }}
        onDrill={(id) => { const n = graphOf(id); if (n) { setPickedTree(id); onSelect(n); } if ((children.get(id) ?? []).length) setFocusId(id); }}
        onUp={up}
        onOpen={(id) => { const n = graphOf(id); if (n) onOpen(n); }} filedLinks={filedLinks} labelAll={!!given} />
      </div>
      <div ref={pathRef} className={compact
        ? `absolute top-2 left-2 right-2 flex items-center gap-1 text-body pointer-events-auto overflow-x-auto no-scrollbar whitespace-nowrap ${crumbsClassName}`
        // On a phone the top row holds the page's own buttons, so the path
        // sits under them, from the left. On a wide screen a path (inside
        // something) keeps to the middle, clear of the page's buttons on
        // either side, and wraps.
        : `absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-1 text-body pointer-events-auto ${focusId ? "max-w-[max(18rem,min(70%,calc(100%-47rem)))]" : "max-w-[70%]"} flex-wrap justify-center max-sm:top-14 max-sm:left-3 max-sm:right-3 max-sm:translate-x-0 max-sm:max-w-none max-sm:justify-start`}>
        {soleRoot
          ? (rootUp ? <button onClick={rootUp.onUp} title="Up a folder" className="shrink-0 rounded-md border px-2 py-1 pointer-coarse:min-h-11 font-medium bg-[var(--color-surface)]/90 border-[var(--color-border)]">↑ {rootUp.label}</button> : null)
          : <button onClick={() => setFocusId(null)} className={`shrink-0 rounded-md border px-2 py-1 pointer-coarse:min-h-11 font-medium ${focusId ? "bg-[var(--color-surface)]/90 border-[var(--color-border)]" : "bg-[var(--color-surface)] border-[var(--color-text-muted)] ring-1 ring-[var(--color-text-muted)]"}`}>Whole estate</button>}
        {crumbs.map((c, i) => (
          <React.Fragment key={c.id}>
            {(!soleRoot || rootUp || i > 0) && <span className="text-[var(--color-text-faint)]">›</span>}
            <button onClick={() => setFocusId(c.id)} className={`shrink-0 rounded-md border px-2 py-1 pointer-coarse:min-h-11 font-medium ${c.id === focusId ? "bg-[var(--color-surface)] border-[var(--color-text-muted)] ring-1 ring-[var(--color-text-muted)]" : "bg-[var(--color-surface)]/90 border-[var(--color-border)]"}`}>{c.label}</button>
          </React.Fragment>
        ))}
        {compact ? null : !focusId
          ? <span className="ml-2 text-[var(--color-text-muted)] max-md:hidden">Operating area › equipment type › equipment › documents. Click to go in, Esc to climb out.</span>
          : <span className="ml-2 text-[var(--color-text-muted)] max-md:hidden">Esc or ↑ to climb out</span>}
      </div>
    </div>
  );
}
