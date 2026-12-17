"use client";

// /graph — the org as one living map, in 2D or 3D.
//
// Everything the org knows — documents, equipment, units, libraries,
// projects — clustered by the relationships it actually stores. Beyond a
// note-graph, because a controlled document system knows things a vault
// doesn't:
//
//   * ORPHANS / HUBS / BRIDGES — analysis of the web's shape, not just a
//     picture of it
//   * PATH — pick two things and see the actual chain that connects them
//   * FOCUS — collapse to one node's neighbourhood at a depth you choose
//   * PROPOSALS — connections the system found, drawn as ghosts until a
//     human confirms them

import React, { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Loader2, Search, X, ArrowUpRight, Info, Lightbulb,
  CircleDashed, Flame, Spline, Sparkles, Route, Maximize2, CornerDownLeft, Quote, Link2,
} from "lucide-react";
import { useRole } from "@/components/providers/RoleContext";
import { useTheme } from "@/components/providers/ThemeProvider";
import { sharedLoad } from "@/lib/warmLoads";
import ViewTabs, { INTELLIGENCE_VIEWS } from "@/components/navigation/ViewTabs";
import { PageHero } from "@/components/ui/PageHero";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { friendlyError } from "@/lib/friendlyError";
import { bandInput, bandInputIcon, bandSeg, bandSegItem } from "@/components/admin/band";
import {
  loadSiteGraph, siteGraphKey, type OrgGraph, type GraphNode, type GraphNodeType, type GraphEdge,
} from "@/lib/orgGraph";
import { computeInsights } from "@/lib/graphInsights";
import NodePeek from "@/components/graph/NodePeek";
import { listPendingPairs } from "@/lib/linkProposals";
import {
  GraphSim, buildAdjacency, neighborhood, shortestPath,
} from "@/lib/graphSim";
import {
  loadSettings, saveSettings, DEFAULT_GRAPH_SETTINGS, type GraphSettings,
} from "@/lib/graphSettings";
import { EDGE_LABELS } from "@/components/graph/graphTheme";
import { graphNodeColor } from "@/components/graph/equipColor";
import { GraphKey } from "@/components/graph/MapKey";
import { KindMark } from "@/components/graph/KindMark";
import GraphControls, { TypeMark } from "@/components/graph/GraphControls";
import OrgGraph2D from "@/components/graph/OrgGraph2D";
import EstateMap from "@/components/graph/EstateMap";
import { foldLeaves } from "@/lib/graphFold";
import { estateGlobe } from "@/lib/estate3d";
import { gather, islandFor } from "@/lib/mapGather";
import { motionPaused, reachLines, standardsFor, type ReachFacts } from "@/lib/siteShowcase";
import { badgeText } from "@/lib/badge";
import { nameHolds } from "@/lib/findCore";

// three.js only downloads when 3D is switched on.
const OrgGraph3D = React.lazy(() => import("@/components/graph/OrgGraph3D"));
const SiteMap3D = React.lazy(() => import("@/components/graph/SiteMap3D"));

const TYPE_LABELS: Record<GraphNodeType, string> = {
  document: "Documents", asset: "Equipment", unit: "Units",
  library: "Libraries", project: "Projects", plant: "Plants", plot: "Plot plans", finding: "Findings",
};
const TYPE_ORDER: GraphNodeType[] = ["unit", "asset", "document", "library", "project", "plant", "plot", "finding"];

interface GraphAsk {
  question: string;
  hits: Array<{ knowledgeDocumentId: string; documentName: string; libraryId: string; page: number; snippet: string }>;
  nodeIds: string[];
  assets: Array<{ assetId: string; tag: string; snippet: string; count: number }>;
  note?: string;
}

function GraphPageInner() {
  const { activeOrgId, uid, userEmail } = useRole();
  const { mode } = useTheme();
  const router = useRouter();
  const params = useSearchParams();
  const focusParam = params.get("focus");

  const [graph, setGraph] = React.useState<OrgGraph | null>(null);
  const [proposals, setProposals] = React.useState<GraphEdge[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [settings, setSettings] = React.useState<GraphSettings>(DEFAULT_GRAPH_SETTINGS);
  const [rawQuery, setRawQuery] = React.useState("");
  // Home's Pause motion holds here too (read once on open).
  const [still, setStill] = React.useState(false);
  React.useEffect(() => { setStill(motionPaused()); }, []);
  const [selected, setSelected] = React.useState<GraphNode | null>(null);
  const [insightsOpen, setInsightsOpen] = React.useState(false);
  const [insightTab, setInsightTab] = React.useState<"orphans" | "hubs" | "bridges">("orphans");
  const [highlight, setHighlight] = React.useState<{ ids: string[]; nonce: number } | null>(null);
  const [focusId, setFocusId] = React.useState<string | null>(null);
  const [pathEnds, setPathEnds] = React.useState<{ from: GraphNode | null; to: GraphNode | null }>({ from: null, to: null });
  const [pathMode, setPathMode] = React.useState(false);
  // Drawing a connection BY HAND, right on the map: pick the source in the
  // peek, click the target, the edge is written and drawn. Documents and
  // equipment only — every other tie is derived from the registry.
  const [connect, setConnect] = React.useState<{
    from: GraphNode; status: "picking" | "saving";
    done?: { a: string; b: string }; error?: string;
  } | null>(null);

  // Asking the graph a question. The label filter stays — it's the right tool
  // for "where is E-22" — but it can never answer "any standards about pipe
  // supports", because that answer is in the TEXT of a file named
  // PIP-STE-05121. Enter searches the indexed corpus and lights up the
  // documents and equipment that hold the answer.
  const [answer, setAnswer] = React.useState<GraphAsk | null>(null);
  const [asking, setAsking] = React.useState(false);

  // Stable instance held as state, not a ref: it's read during render to
  // hand to the renderers, and its identity never changes.
  const [sim] = React.useState(() => new GraphSim());

  // ── Load settings, then data ──────────────────────────────────────────
  React.useEffect(() => {
    if (activeOrgId) setSettings(loadSettings(activeOrgId));
  }, [activeOrgId]);

  React.useEffect(() => {
    if (!activeOrgId) return;
    let alive = true;
    // Stale-while-revalidate: the graph is a dozen parallel table pulls —
    // fast, but never instant. The LAST BUILT graph paints immediately from
    // sessionStorage (the layout starts settling right away), and the fresh
    // build swaps in when it lands. Oversized graphs skip the cache rather
    // than fight the storage quota.
    const snapKey = `org-graph-${activeOrgId}`;
    try {
      const cached = window.sessionStorage.getItem(snapKey);
      if (cached) setGraph(JSON.parse(cached) as OrgGraph);
    } catch { /* no snapshot */ }
    // Shared with Home's site map: opening the full map from Home within a
    // minute reuses that read instead of running it again.
    sharedLoad(siteGraphKey(activeOrgId), () => loadSiteGraph(activeOrgId), { maxAgeMs: 60_000 })
      .then((g) => {
        if (!alive) return;
        setGraph(g);
        try {
          const s = JSON.stringify(g);
          if (s.length < 2_000_000) window.sessionStorage.setItem(snapKey, s);
        } catch { /* quota — fresh build still rendered */ }
      })
      .catch((e) => { if (alive) setError(friendlyError(e)); });
    listPendingPairs(activeOrgId)
      .then((pairs) => {
        if (!alive) return;
        setProposals(pairs.map((p) => ({ a: `doc:${p.a}`, b: `doc:${p.b}`, type: "proposed" as const })));
      })
      .catch(() => { if (alive) setProposals([]); });
    return () => { alive = false; };
  }, [activeOrgId]);

  const patchSettings = React.useCallback((patch: Partial<GraphSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (activeOrgId) saveSettings(activeOrgId, next);
      return next;
    });
  }, [activeOrgId]);

  const resetSettings = React.useCallback(() => {
    setSettings(DEFAULT_GRAPH_SETTINGS);
    if (activeOrgId) saveSettings(activeOrgId, DEFAULT_GRAPH_SETTINGS);
  }, [activeOrgId]);

  const query = rawQuery.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const posKey = `orgGraph:pos${settings.mode === "3d" ? "3d" : ""}:${activeOrgId ?? ""}`;

  // ── Folding ───────────────────────────────────────────────────────────
  // Hubs a person opened, plus the hubs holding anything an answer or a
  // deep link points at. Kept as a string so the view (and the layout)
  // only changes when the set really changes — never on a keystroke.
  const [openHubs, setOpenHubs] = React.useState<Set<string>>(new Set());
  const leafHubOf = React.useMemo(() => {
    const m = new Map<string, string>();
    if (!graph) return m;
    const nb = new Map<string, Set<string>>();
    for (const e of graph.edges) {
      if (e.type === "proposed") continue;
      nb.set(e.a, new Set([...(nb.get(e.a) ?? []), e.b]));
      nb.set(e.b, new Set([...(nb.get(e.b) ?? []), e.a]));
    }
    for (const n of graph.nodes) if (n.type === "document") { const s = nb.get(n.id); if (s && s.size === 1) m.set(n.id, [...s][0]); }
    return m;
  }, [graph]);
  const openKey = React.useMemo(() => {
    const s = new Set(openHubs);
    for (const id of highlight?.ids ?? []) { const h = leafHubOf.get(id); if (h) s.add(h); }
    if (focusParam) { const id = focusParam.includes(":") ? focusParam : `doc:${focusParam}`; const h = leafHubOf.get(id); if (h) s.add(h); }
    return [...s].sort().join("|");
  }, [openHubs, highlight, leafHubOf, focusParam]);

  // ── The visible slice ─────────────────────────────────────────────────
  const view = React.useMemo(() => {
    if (!graph) return null;
    const typeOk = (t: GraphNodeType) =>
      !settings.hiddenTypes.includes(t) && (t !== "library" || settings.showLibraryEdges);
    let nodes = graph.nodes.filter((n) => typeOk(n.type));
    let ids = new Set(nodes.map((n) => n.id));
    let edges = graph.edges.filter((e) =>
      ids.has(e.a) && ids.has(e.b) && (settings.showLibraryEdges || e.type !== "library"));

    if (settings.hideUnlinked) {
      const linked = new Set<string>();
      for (const e of edges) { linked.add(e.a); linked.add(e.b); }
      nodes = nodes.filter((n) => linked.has(n.id));
      ids = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => ids.has(e.a) && ids.has(e.b));
    }

    // Focus mode: collapse to one node's neighbourhood at the chosen depth.
    if (focusId && ids.has(focusId)) {
      const near = neighborhood(focusId, buildAdjacency(edges), settings.localDepth);
      nodes = nodes.filter((n) => near.has(n.id));
      ids = new Set(nodes.map((n) => n.id));
      edges = edges.filter((e) => ids.has(e.a) && ids.has(e.b));
    }

    // Fold: documents whose only tie in this view is one hub go inside it.
    // Not in focus mode (a neighbourhood is already small) and not in Map
    // mode (it drills into hubs instead). Only hubs with five or more.
    let folded = new Map<string, number>();
    if (settings.foldLeaves && !focusId && settings.mode !== "map") {
      const f = foldLeaves(nodes, edges, { open: new Set(openKey ? openKey.split("|") : []) });
      nodes = f.nodes; edges = f.edges; folded = f.folded;
      ids = new Set(nodes.map((n) => n.id));
    }

    const ghosts = settings.showProposals
      ? proposals.filter((e) => ids.has(e.a) && ids.has(e.b))
      : [];
    const foldedTotal = [...folded.values()].reduce((a, b) => a + b, 0);
    return { nodes, edges, ghosts, folded, foldedTotal };
  }, [graph, settings, proposals, focusId, openKey]);

  // The site's standards and comparison pairs, for the peek card.
  const graphById = React.useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const reachFacts = React.useMemo<ReachFacts>(() => ({ rules: graph?.rules, compares: graph?.compares, folders: graph?.folders }), [graph]);

  // ── 3D estate: the Map's tree as a globe, every position fixed. What a
  // lens hides stays hidden; documents open on click.
  const [globeOpen, setGlobeOpen] = React.useState<Set<string>>(new Set());
  const globeOn = !!graph && settings.mode === "3d" && settings.layout3d !== "web";
  // The estate with nothing open: what the camera frames, and the map
  // itself until something is opened, so it is laid out once, not twice.
  const globeBase = React.useMemo(() => (globeOn && graph ? estateGlobe(graph.nodes, graph.edges, { hiddenTypes: settings.hiddenTypes, folders: graph.folders }) : null), [globeOn, graph, settings.hiddenTypes]);
  const layered = React.useMemo(() => (!globeOn || !graph ? null : globeOpen.size === 0 ? globeBase : estateGlobe(graph.nodes, graph.edges, { open: globeOpen, hiddenTypes: settings.hiddenTypes, folders: graph.folders })), [globeOn, graph, globeOpen, settings.hiddenTypes, globeBase]);
  // A picked group (an area, a type) comes out of the floor's ring as an
  // island with all its pieces, readable, as on Home: never a few specks.
  // As wide as the map is wide; letting go puts everything back.
  const mapWrap = React.useRef<HTMLDivElement>(null);
  // The how-to line lies over the bottom of the map: how far up it reaches,
  // so the Map view frames no name under it.
  const [hintsOver, setHintsOver] = React.useState(0);
  const hintsObs = React.useRef<ResizeObserver | null>(null);
  const hintsRef = React.useCallback((el: HTMLDivElement | null) => {
    hintsObs.current?.disconnect(); hintsObs.current = null;
    if (!el || typeof ResizeObserver === "undefined") { setHintsOver(0); return; }
    const read = () => setHintsOver(el.offsetHeight ? el.offsetHeight + 8 : 0);
    read();
    hintsObs.current = new ResizeObserver(read);
    hintsObs.current.observe(el);
  }, []);
  const [mapBox, setMapBox] = React.useState({ w: 0, h: 0 });
  React.useEffect(() => {
    const el = mapWrap.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setMapBox((b) => (b.w === el.clientWidth && b.h === el.clientHeight ? b : { w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view]);
  const islandWas = React.useRef<string | null>(null);
  const islandId = React.useMemo(() => {
    const next = layered ? islandFor(layered, selected?.id ?? null, islandWas.current) : null;
    islandWas.current = next;
    return next;
  }, [layered, selected?.id]);
  // On a phone the pick's card spans the map's width at the bottom: what
  // was picked is framed in the band above it.
  const [peekH, setPeekH] = React.useState(0);
  React.useEffect(() => {
    const el = selected ? mapWrap.current?.querySelector<HTMLElement>("[data-peek]") : null;
    if (!el || typeof ResizeObserver === "undefined") { setPeekH(0); return; }
    const ro = new ResizeObserver(() => setPeekH(el.offsetHeight + 56));
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected, view]);
  const peekInset = mapBox.w > 0 && mapBox.w < 640 ? peekH : 0;
  const islandAspect = !mapBox.w || !mapBox.h ? 1 : Math.round(Math.max(1, Math.min(2.6, (Math.max(120, mapBox.w - 28) * 0.8) / Math.max(60, mapBox.h - 70 - peekInset))) * 10) / 10;
  const globe = React.useMemo(() => (layered ? gather(layered, islandId, "tower", islandAspect) : null), [layered, islandId, islandAspect]);
  const globeFly = React.useMemo(() => (highlight ? { ...highlight, island: !!globe?.island?.has(highlight.ids[0]) } : null), [highlight, globe]);
  const [globeRefit, setGlobeRefit] = React.useState(0);
  const islandHad = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (islandHad.current && !islandId && !selected) setGlobeRefit((r) => r + 1);
    islandHad.current = islandId;
  }, [islandId, selected]);
  // Framed once per estate and lens, not every time something opens.
  const globeFrame = globeBase?.nodes ?? null;
  // Find on the estate: what matches the search box, ringed on the map.
  const globeFound = React.useMemo(() => {
    if (!layered || query.length < 2) return null;
    const hits = new Set<string>();
    for (const n of layered.nodes) if (nameHolds(n.label, query)) hits.add(n.id);
    return hits.size ? hits : null;
  }, [layered, query]);

  // ── Feed the simulation ───────────────────────────────────────────────
  React.useEffect(() => {
    if (!view || !activeOrgId) return;
    if (layered) {
      sim.configure({ dimensions: 3 });
      sim.setGraph(layered.nodes.map((n) => ({ id: n.id, mass: 1 })), layered.edges.map((e) => ({ a: e.a, b: e.b, strength: 0 })));
      for (const n of sim.nodes) {
        const p = layered.pos[n.id];
        if (p) { n.x = p[0]; n.y = p[1]; n.z = p[2]; }
        n.vx = 0; n.vy = 0; n.vz = 0; n.fixed = true;
      }
      return;
    }
    // 2D and 3D keep SEPARATE saved layouts. Restoring a flat disc into the
    // 3D view guarantees a pancake that looks exactly like the 2D map.
    let restore: Record<string, [number, number, number]> | undefined;
    try {
      const raw = localStorage.getItem(posKey);
      if (raw) restore = JSON.parse(raw);
    } catch { /* first visit */ }
    sim.setGraph(
      view.nodes.map((n) => ({ id: n.id, mass: 1 + Math.min(4, n.degree * 0.12) })),
      [...view.edges, ...view.ghosts].map((e) => ({
        a: e.a, b: e.b,
        // Proposals pull weakly: an unconfirmed guess shouldn't rearrange
        // a map you already know.
        strength: e.type === "proposed" ? 0.25 : e.type === "library" ? 0.4 : 1,
      })),
      { restore },
    );
  }, [view, activeOrgId, sim, posKey, layered]);

  // Live forces: dragging a slider is answered on the next frame, which is
  // the whole point of having sliders.
  React.useEffect(() => {
    sim.configure({
      centerForce: settings.centerForce,
      repelForce: settings.repelForce,
      linkForce: settings.linkForce,
      linkDistance: settings.linkDistance,
      dimensions: settings.mode === "3d" ? 3 : 2,
    });
  }, [
    sim, settings.centerForce, settings.repelForce, settings.linkForce,
    settings.linkDistance, settings.mode,
  ]);

  const persistPositions = React.useCallback(() => {
    if (!activeOrgId) return;
    try {
      localStorage.setItem(posKey, JSON.stringify(sim.positions()));
    } catch { /* quota — the map re-settles next visit */ }
  }, [activeOrgId, sim, posKey]);

  // ── Deep link ?focus=<docId> ──────────────────────────────────────────
  React.useEffect(() => {
    if (!focusParam || !view) return;
    // Namespaced ids ("asset:…", "cbunit:20") focus any node kind; a bare id
    // keeps the historical meaning of a document.
    const id = focusParam.includes(":") ? focusParam : `doc:${focusParam}`;
    const node = view.nodes.find((n) => n.id === id);
    if (node) {
      setSelected(node);
      setHighlight({ ids: [id], nonce: Date.now() });
    }
  }, [focusParam, view]);

  const insights = React.useMemo(
    () => (view ? computeInsights(view.nodes, view.edges) : null),
    [view],
  );

  const counts = React.useMemo(() => {
    const c = {} as Record<GraphNodeType, number>;
    for (const t of TYPE_ORDER) c[t] = 0;
    for (const n of graph?.nodes ?? []) c[n.type] += 1;
    return c;
  }, [graph]);

  // ── Path between two nodes ────────────────────────────────────────────
  const path = React.useMemo(() => {
    if (!view || !pathEnds.from || !pathEnds.to) return null;
    const adj = buildAdjacency([...view.edges, ...view.ghosts]);
    const ids = shortestPath(pathEnds.from.id, pathEnds.to.id, adj, 8);
    if (!ids) return { ids: [] as string[], hops: [] as Array<{ node: GraphNode; via: string }> };
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const edgeType = (a: string, b: string) =>
      [...view.edges, ...view.ghosts].find((e) =>
        (e.a === a && e.b === b) || (e.a === b && e.b === a))?.type;
    const hops = ids.map((id, i) => ({
      node: byId.get(id)!,
      via: i === 0 ? "start" : (EDGE_LABELS[edgeType(ids[i - 1], id) ?? "tag"] ?? "connected"),
    })).filter((h) => h.node);
    return { ids, hops };
  }, [view, pathEnds]);

  const pathIds = React.useMemo(() => new Set(path?.ids ?? []), [path]);
  const highlightIds = React.useMemo(() => new Set(highlight?.ids ?? []), [highlight]);

  const runAsk = React.useCallback(async () => {
    const question = rawQuery.trim();
    if (!activeOrgId || question.length < 3 || asking) return;
    setAsking(true);
    try {
      const { supabase } = await import("@/lib/supabase");
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch("/api/graph/ask", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${session?.access_token ?? ""}`,
        },
        body: JSON.stringify({ orgId: activeOrgId, question }),
        signal: AbortSignal.timeout(30_000),
      });
      const body = await res.json();
      if (!res.ok) { setAnswer({ question, hits: [], nodeIds: [], assets: [], note: body.error }); return; }
      setAnswer(body as GraphAsk);
      // The part a search box can't do: put the answer ON THE MAP.
      if (body.nodeIds?.length) setHighlight({ ids: body.nodeIds, nonce: Date.now() });
    } catch {
      setAnswer({ question, hits: [], nodeIds: [], assets: [], note: "That search timed out." });
    } finally {
      setAsking(false);
    }
  }, [activeOrgId, rawQuery, asking]);

  // `from=graph` lets the destination page offer a way back that restores
  // this exact map (layout and settings persist per-org already).
  const open = React.useCallback((n: GraphNode) => {
    // Groups drawn only on the globe have nowhere to go.
    if (!n.href || n.href === "#") return;
    router.push(`${n.href}${n.href.includes("?") ? "&" : "?"}from=graph`);
  }, [router]);

  // Walking the web needs a back stack. Following four links and having no
  // way back to where you started is how a graph becomes a maze.
  const [trail, setTrail] = React.useState<GraphNode[]>([]);

  const completeConnect = React.useCallback(async (from: GraphNode, target: GraphNode) => {
    if (from.id === target.id || !activeOrgId || !uid) return;
    const kindOf = (id: string) => id.slice(0, id.indexOf(":"));
    const rawId = (id: string) => id.slice(id.indexOf(":") + 1);
    const ka = kindOf(from.id), kb = kindOf(target.id);
    const docDoc = ka === "doc" && kb === "doc";
    const docAsset = (ka === "doc" && kb === "asset") || (ka === "asset" && kb === "doc");
    // Same-kind operational pairs are FLOWS — directional: from FEEDS target.
    // Unit endpoints resolve to the Site Codebook code (cbunit nodes carry it
    // in the id; legacy unit rows carry it in the sub line).
    const unitCode = (n: GraphNode): string | null =>
      n.id.startsWith("cbunit:") ? n.id.slice(7)
        : n.id.startsWith("unit:") ? (n.sub ?? null)
        : null;
    const assetAsset = ka === "asset" && kb === "asset";
    const unitUnit = unitCode(from) !== null && unitCode(target) !== null;
    if (!docDoc && !docAsset && !assetAsset && !unitUnit) {
      setConnect((c) => c && ({
        ...c, status: "picking",
        error: "Draw a link between two documents or a document and equipment - or a FLOW between two equipment items or two units (the first one feeds the second). Library and project ties are derived from filing.",
      }));
      return;
    }
    setConnect((c) => c && ({ ...c, status: "saving", error: undefined }));
    try {
      if (assetAsset || unitUnit) {
        const { createManualFlow } = await import("@/lib/processFlows");
        await createManualFlow({
          orgId: activeOrgId,
          fromKind: assetAsset ? "asset" : "unit",
          fromRef: assetAsset ? rawId(from.id) : unitCode(from)!,
          toKind: assetAsset ? "asset" : "unit",
          toRef: assetAsset ? rawId(target.id) : unitCode(target)!,
          userId: uid, userName: userEmail ?? undefined,
        });
        setGraph((g) => g ? { ...g, edges: [...g.edges, { a: from.id, b: target.id, type: "flow" }] } : g);
        setConnect({ from, status: "picking", done: { a: from.label, b: `${target.label} (flow)` } });
        return;
      }
      if (docDoc) {
        const { addRelatedResource } = await import("@/lib/relatedResources");
        await addRelatedResource({
          orgId: activeOrgId, documentId: rawId(from.id), kind: "document",
          targetDocumentId: rawId(target.id), label: "Linked on the graph",
          userId: uid, userName: userEmail ?? undefined,
        });
      } else {
        const doc = ka === "doc" ? from : target;
        const asset = ka === "asset" ? from : target;
        const { supabase } = await import("@/lib/supabase");
        const { error } = await supabase.from("document_assets").insert({
          org_id: activeOrgId, document_id: rawId(doc.id), asset_id: rawId(asset.id),
          tag_text: asset.label, source: "manual",
        });
        // 23505 = already linked — the edge the user wanted already exists.
        if (error && error.code !== "23505") throw new Error(error.message);
      }
      // Draw it now — the row is real, the rebuild would only rediscover it.
      const type: GraphEdge["type"] = docDoc ? "related" : "tag";
      setGraph((g) => g ? { ...g, edges: [...g.edges, { a: from.id, b: target.id, type }] } : g);
      setConnect({ from, status: "picking", done: { a: from.label, b: target.label } });
    } catch (e) {
      setConnect((c) => c && ({ ...c, status: "picking", error: friendlyError(e) }));
    }
  }, [activeOrgId, uid, userEmail]);

  const handleSelect = React.useCallback((n: GraphNode | null) => {
    if (connect?.status === "picking" && n) {
      void completeConnect(connect.from, n);
      return;
    }
    if (pathMode && n) {
      setPathEnds((prev) => (!prev.from || prev.to ? { from: n, to: null } : { ...prev, to: n }));
      return;
    }
    if (n && view?.folded.has(n.id)) setOpenHubs((s) => new Set([...s, n.id]));
    // 3D estate: picking something with documents opens them; picking it
    // again (already selected) folds them back. Either way the camera goes
    // to its whole tree.
    if (n && layered?.info.get(n.id)?.openable) {
      const again = selected?.id === n.id;
      setGlobeOpen((s) => { const x = new Set(s); if (again && x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; });
    }
    if (n && layered) {
      const kids = new Map<string, string[]>();
      for (const e of layered.edges) kids.set(e.a, [...(kids.get(e.a) ?? []), e.b]);
      const ids: string[] = [];
      const walk = (id: string) => { ids.push(id); for (const k of kids.get(id) ?? []) walk(k); };
      walk(n.id);
      setHighlight({ ids, nonce: Date.now() });
    }
    setSelected((prev) => {
      // Only a genuine hop is history — reselecting the same node isn't.
      if (n && prev && prev.id !== n.id) setTrail((t) => [...t.slice(-19), prev]);
      if (!n) setTrail([]);
      return n;
    });
    if (!n) setHighlight(null);
  }, [pathMode, connect, completeConnect, view, layered, selected]);

  const peekBack = React.useCallback(() => {
    setTrail((t) => {
      if (t.length === 0) return t;
      const prev = t[t.length - 1];
      setSelected(prev);
      setHighlight({ ids: [prev.id], nonce: Date.now() });
      return t.slice(0, -1);
    });
  }, []);

  const spotlight = React.useCallback((ids: string[], select?: GraphNode) => {
    setHighlight((prev) => ({ ids, nonce: (prev?.nonce ?? 0) + 1 }));
    if (select) setSelected(select);
  }, []);

  // One hop from the selection, each with WHY it is linked. On the globe,
  // the tree's links plus the cross-links the tree has no room for (a
  // drawing tagged to two pieces of equipment, a project's documents).
  const { connections, reasons } = React.useMemo(() => {
    const reasons = new Map<string, string>();
    if (!selected || !view) return { connections: [] as GraphNode[], reasons };
    const ids = new Set<string>();
    const srcEdges = layered ? [...layered.edges, ...(graph?.edges ?? [])] : [...view.edges, ...view.ghosts];
    for (const e of srcEdges) {
      const other = e.a === selected.id ? e.b : e.b === selected.id ? e.a : null;
      if (!other) continue;
      ids.add(other);
      if (e.why && !reasons.has(other)) reasons.set(other, e.why);
    }
    const byId = new Map([...(graph?.nodes ?? []), ...view.nodes, ...(layered?.nodes ?? [])].map((n) => [n.id, n]));
    const connections = [...ids].map((id) => byId.get(id)).filter((n): n is GraphNode => !!n)
      .sort((a, b) => b.degree - a.degree).slice(0, 40);
    return { connections, reasons };
  }, [selected, view, layered, graph]);

  if (!activeOrgId) {
    return <div className="flex items-center justify-center h-full"><Loader2 className="w-6 h-6 animate-spin text-[var(--color-text-faint)]" /></div>;
  }

  const focusNode = focusId ? view?.nodes.find((n) => n.id === focusId) ?? null : null;

  // ── Lenses: one map, several PIVOTS. Each lens is a saved way of seeing —
  // the plant as flow, the paper as a web, or everything at once.
  const LENSES: Array<{ key: string; label: string; hidden: GraphNodeType[]; libEdges: boolean; title: string }> = [
    { key: "all", label: "Everything", hidden: [], libEdges: false, title: "Every entity and relationship the org knows" },
    { key: "process", label: "Process", hidden: ["document", "library", "project", "plot", "finding"], libEdges: false, title: "Units and equipment only, the plant as flow. Draw flows with Connect; read them off a PFD in the unit hub." },
    { key: "equipment", label: "Equipment ↔ Docs", hidden: ["unit", "plant", "project", "library"], libEdges: false, title: "Equipment and the documents that govern it" },
    { key: "documents", label: "Documents", hidden: ["asset", "unit", "plant", "plot", "finding"], libEdges: true, title: "The paper web: documents, libraries, projects" },
  ];
  const activeLens = LENSES.find((l) =>
    l.hidden.length === settings.hiddenTypes.length &&
    l.hidden.every((t) => settings.hiddenTypes.includes(t)) &&
    l.libEdges === settings.showLibraryEdges)?.key ?? null;

  // The answer: how much the org's map holds right now.
  const graphAnswer = error ? "The graph didn't load."
    : !view ? "Org graph"
    : view.nodes.length === 0 ? "Nothing on the graph yet."
    : `${view.nodes.length.toLocaleString()} things on the graph.`;
  const graphSub = "Type to light up matches. Enter searches what the documents say.";
  const graphFacts = view && view.nodes.length > 0 ? [
    { label: "Links", value: view.edges.length.toLocaleString() },
    { label: "Proposed", value: view.ghosts.length.toLocaleString(), tone: view.ghosts.length > 0 ? "warn" as const : undefined },
  ] : undefined;
  const quietBtn = "inline-flex items-center gap-1.5 h-10 px-3 rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors";

  return (
    <div className="h-full min-h-0 flex flex-col">
      {/* The band: where you are, what the map holds, and the controls
          that steer it. The canvas below keeps its category colors. */}
      <div className="shrink-0 px-3 sm:px-4 pt-3 sm:pt-4">
      <PageHero size="md" overlap={false} compactOnPhone className="!mb-3 !pb-5 max-sm:!mb-2 max-sm:!pb-2"
        kicker="Intelligence"
        title={graphAnswer}
        sub={graphSub}
        facts={graphFacts}
        factsHero="none"
      >
        <ViewTabs tabs={INTELLIGENCE_VIEWS} />
      {/* On a phone: the search and the path button share one row. */}
      <div className="mt-4 max-sm:mt-2 flex items-center gap-2 flex-wrap">
        <div className="relative max-sm:basis-0 max-sm:grow max-sm:min-w-[12rem]">
          <Search className={bandInputIcon} />
          <input
            value={rawQuery}
            onChange={(e) => setRawQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void runAsk(); }}
            placeholder="Find E-22, or ask a question…"
            title="Type to light up matching nodes. Press Enter to search what your documents SAY."
            aria-label="Find on the graph, or ask a question"
            className={`${bandInput} ${rawQuery.trim().length > 2 ? "!pr-20" : rawQuery ? "!pr-10" : ""} sm:w-80 max-sm:text-reading`}
          />
          {/* Enter searches the TEXT, not the labels. A label filter can never
              answer "any standards about pipe supports" — the answer lives in
              a document whose name is PIP-STE-05121. */}
          {rawQuery.trim().length > 2 && (
            <button onClick={() => void runAsk()} disabled={asking}
              title="Search what your documents say"
              className="pointer-coarse:min-h-11 absolute right-9 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-body text-[var(--color-accent-text)] hover:underline underline-offset-2 disabled:opacity-50">
              {asking ? <Loader2 className="w-3 h-3 animate-spin" /> : <>Ask <CornerDownLeft className="w-3 h-3" /></>}
            </button>
          )}
          {rawQuery && (
            <button onClick={() => { setRawQuery(""); setAnswer(null); }} aria-label="Clear search"
              className="ui-hit absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 grid place-items-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <button onClick={() => { setPathMode((v) => !v); setPathEnds({ from: null, to: null }); }}
          title="Pick two things and see how they connect"
          aria-pressed={pathMode}
          className={`${quietBtn} max-sm:!h-11 shrink-0 ${pathMode ? "!bg-[var(--color-surface-2)] ring-1 ring-[var(--color-text-muted)]" : ""}`}>
          <Route className="w-3.5 h-3.5" /> <span className="max-sm:hidden">Connection path</span><span className="sm:hidden">Path</span>
        </button>

        {/* Pivot the whole map with one tap. */}
        <div className={`${bandSeg} max-sm:!hidden`} role="group" aria-label="Lens">
          {LENSES.map((l) => (
            <button key={l.key} title={l.title} aria-pressed={activeLens === l.key}
              onClick={() => patchSettings({ hiddenTypes: l.hidden, showLibraryEdges: l.libEdges })}
              className={bandSegItem(activeLens === l.key)}>
              {l.label}
            </button>
          ))}
        </div>

        {focusNode && (
          <button onClick={() => setFocusId(null)}
            aria-label={`Clear the focus on ${focusNode.label}`}
            className={quietBtn}>
            <Maximize2 className="w-3.5 h-3.5" />
            Focused: {focusNode.label.slice(0, 18)} · {settings.localDepth} hop{settings.localDepth === 1 ? "" : "s"}
            <X className="w-3 h-3" />
          </button>
        )}

        {view && !layered && (view.foldedTotal > 0 || openHubs.size > 0) && (
          <span className="inline-flex items-center gap-2 text-body text-[var(--color-text-muted)]">
            {view.foldedTotal > 0 && <span>{view.foldedTotal} documents folded into {view.folded.size} hub{view.folded.size === 1 ? "" : "s"}. Click a hub to open it.</span>}
            {openHubs.size > 0 && <button type="button" onClick={() => setOpenHubs(new Set())} className={`${quietBtn} !h-8`}>Fold again</button>}
            {view.foldedTotal > 0 && <button type="button" onClick={() => patchSettings({ foldLeaves: false })} className={`${quietBtn} !h-8`}>Unfold all</button>}
          </span>
        )}
        {view && (
          <span className="text-body text-[var(--color-text-muted)] ml-auto tabular-nums max-sm:hidden">
            {view.nodes.length} nodes, {view.edges.length} links
          </span>
        )}
      </div>
      </PageHero>
      </div>

      {/* Map. On a phone it never shrinks below most of the screen: if the
          band above grows, the page scrolls instead of squeezing the map. */}
      <div ref={mapWrap} className="relative flex-1 min-h-0 max-sm:min-h-[max(22rem,calc(100dvh-15rem))]">
        {error ? (
          <div className="px-3 sm:px-4 pt-2"><ErrorNote title="Couldn't load the graph." next={error} onRetry={() => window.location.reload()} /></div>
        ) : !view ? (
          // The map's shape while it assembles; the controls above stay usable.
          <div role="status" className="absolute inset-3 sm:inset-4">
            <span className="sr-only">Assembling the org graph</span>
            <span aria-hidden className="ui-skeleton block w-full h-full !rounded-xl" />
          </div>
        ) : (
          <>
            {settings.mode === "map" ? (
              <EstateMap nodes={graph?.nodes ?? view.nodes} edges={graph?.edges ?? view.edges} folders={graph?.folders} query={query} selectedId={selected?.id ?? null}
                highlightIds={highlightIds} flyTo={highlight} onSelect={handleSelect} onOpen={open} bottomCover={hintsOver} />
            ) : settings.mode === "3d" ? (
              <Suspense fallback={
                <div className={`absolute inset-0 flex items-center justify-center ${mode === "dark" ? "bg-[#0b1020]" : ""}`}>
                  <div className="text-body font-medium text-[var(--color-text-faint)]">Loading the 3D engine…</div>
                </div>
              }>
                {layered ? (
                  // The estate: the site map renderer (floors, color by kind).
                  <SiteMap3D
                    globe={globe ?? layered}
                    frame={globeFrame}
                    flyTo={globeFly}
                    refit={globeRefit}
                    sideRoom={selected ? { right: 344, bottom: mapBox.h } : null}
                    viewInset={peekInset}
                    tone={mode === "dark" ? "dark" : "light"}
                    selectedId={selected?.id ?? null}
                    found={globeFound}
                    ties={graph?.edges}
                    motion={!still}
                    entrance
                    onSelect={handleSelect}
                    onOpen={open}
                  />
                ) : (
                <OrgGraph3D
                  nodes={view.nodes}
                  edges={[...view.edges, ...view.ghosts]}
                  sim={sim}
                  settings={settings}
                  query={query}
                  selectedId={selected?.id ?? null}
                  highlightIds={highlightIds}
                  pathIds={pathIds}
                  regions={insights?.regions ?? []}
                  flyTo={highlight}
                  onSelect={handleSelect}
                  onOpen={open}
                  onSettled={persistPositions}
                  tone={mode === "dark" ? "dark" : "light"}
                />
                )}
              </Suspense>
            ) : (
              <OrgGraph2D
                nodes={view.nodes}
                edges={[...view.edges, ...view.ghosts]}
                sim={sim}
                settings={settings}
                query={query}
                selectedId={selected?.id ?? null}
                highlightIds={highlightIds}
                pathIds={pathIds}
                regions={insights?.regions ?? []}
                flyTo={highlight}
                onSelect={handleSelect}
                onOpen={open}
                onSettled={persistPositions}
              />
            )}

            <GraphControls
              settings={settings}
              onChange={patchSettings}
              counts={counts}
              onReset={resetSettings}
              extra={<GraphKey nodes={view.nodes} />}
            />

            {/* Insights */}
            <div data-map-overlay className="absolute top-2 left-3 flex flex-col items-start gap-2 max-h-[calc(100%-1rem)] z-10">
              <button onClick={() => setInsightsOpen((v) => !v)}
                aria-expanded={insightsOpen}
                className={`inline-flex items-center gap-1.5 h-9 pointer-coarse:h-11 px-3 rounded-lg border text-body font-semibold bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)] ${
                  insightsOpen ? "border-[var(--color-text-muted)]" : "border-[var(--color-border-strong)]"
                }`}>
                <Lightbulb aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" /> Insights
                {insights && insights.orphans.length > 0 && (
                  <span className="ui-count is-warn" title={`${insights.orphans.length} orphans`}>
                    {badgeText(insights.orphans.length)}
                  </span>
                )}
              </button>

              {insightsOpen && insights && (
                <div className="w-72 max-w-[calc(100vw-1.5rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] ui-float ui-float-in overflow-hidden flex flex-col min-h-0">
                  <div className="flex border-b border-[var(--color-border)]">
                    {([
                      { key: "orphans" as const, label: "Orphans", icon: CircleDashed, count: insights.orphans.length, tone: "text-[var(--state-overdue)]" },
                      { key: "hubs" as const, label: "Hubs", icon: Flame, count: insights.hubs.length, tone: "text-[var(--state-held)]" },
                      { key: "bridges" as const, label: "Bridges", icon: Spline, count: insights.bridges.length, tone: "text-[var(--color-text-muted)]" },
                    ]).map((t) => (
                      <button key={t.key}
                        onClick={() => { setInsightTab(t.key); if (t.key === "orphans") patchSettings({ hideUnlinked: false }); }}
                        aria-pressed={insightTab === t.key}
                        className={`flex-1 inline-flex items-center justify-center gap-1 px-2 py-2 text-body font-semibold ${
                          insightTab === t.key ? "text-[var(--color-text)] border-b-2 border-[var(--color-current)]" : "text-[var(--color-text-muted)] border-b-2 border-transparent hover:text-[var(--color-text)]"
                        }`}>
                        {t.label} <span className="ui-count">{t.count}</span>
                      </button>
                    ))}
                  </div>

                  <div className="overflow-y-auto max-h-72 p-1.5 space-y-0.5">
                    {insightTab === "orphans" && (
                      insights.orphans.length === 0 ? (
                        <div className="text-body text-[var(--color-text-muted)] p-2">
                          No orphans - everything shown is tied into the web.
                        </div>
                      ) : (
                        <>
                          <div className="text-body text-[var(--color-text-muted)] px-1.5 pb-1">
                            Floating with no equipment, unit, project or link - no context yet.
                          </div>
                          {insights.orphans.slice(0, 100).map((n) => (
                            <button key={n.id} onClick={() => spotlight([n.id], n)}
                              className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded-lg hover:bg-[var(--color-surface-2)] text-left">
                              <TypeMark type={n.type} node={n} />
                              <span className="flex-1 min-w-0 text-body font-medium text-[var(--color-text)] truncate">{n.label}</span>
                              <ArrowUpRight className="w-3 h-3 text-[var(--color-text-faint)] shrink-0" />
                            </button>
                          ))}
                          {insights.orphans.length > 100 && (
                            <div className="text-body text-[var(--color-text-faint)] px-1.5 py-1">…and {insights.orphans.length - 100} more</div>
                          )}
                        </>
                      )
                    )}

                    {insightTab === "hubs" && (
                      insights.hubs.length === 0 ? (
                        <div className="text-body text-[var(--color-text-muted)] p-2">Hubs appear once nodes collect 3+ connections.</div>
                      ) : (
                        <>
                          <div className="text-body text-[var(--color-text-muted)] px-1.5 pb-1">
                            The most-referenced nodes. Touch one and the blast radius is wide.
                          </div>
                          {insights.hubs.map((h) => (
                            <button key={h.node.id} onClick={() => spotlight([h.node.id], h.node)}
                              className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded-lg hover:bg-[var(--color-surface-2)] text-left">
                              <TypeMark type={h.node.type} node={h.node} />
                              <span className="flex-1 min-w-0 text-body font-medium text-[var(--color-text)] truncate">{h.node.label}</span>
                              <span className="shrink-0 ui-count !h-5 !text-caption">{h.degree}</span>
                            </button>
                          ))}
                        </>
                      )
                    )}

                    {insightTab === "bridges" && (
                      insights.bridges.length === 0 ? (
                        <div className="text-body text-[var(--color-text-muted)] p-2">
                          No single-thread bridges - every big neighbourhood has redundant connections.
                        </div>
                      ) : (
                        <>
                          <div className="text-body text-[var(--color-text-muted)] px-1.5 pb-1">
                            One thin line holding two clusters together. Click to light it up.
                          </div>
                          {insights.bridges.map((b) => (
                            <button key={`${b.a.id}|${b.b.id}`} onClick={() => { spotlight([b.a.id, b.b.id]); setSelected(null); }}
                              className="w-full px-1.5 py-1.5 rounded-lg hover:bg-[var(--color-surface-2)] text-left">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <TypeMark type={b.a.type} node={b.a} />
                                <span className="text-body font-medium text-[var(--color-text)] truncate">{b.a.label}</span>
                                <span className="text-body text-[var(--color-text-muted)] font-medium shrink-0">↔</span>
                                <TypeMark type={b.b.type} node={b.b} />
                                <span className="text-body font-medium text-[var(--color-text)] truncate">{b.b.label}</span>
                              </div>
                              <div className="text-body text-[var(--color-text-faint)] mt-0.5">
                                Only link between clusters of {b.sideA} and {b.sideB} nodes
                              </div>
                            </button>
                          ))}
                        </>
                      )
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Path panel */}
            {pathMode && (
              <div className="absolute bottom-3 right-3 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/97 backdrop-blur shadow-2xl p-3 space-y-2 z-10">
                <div className="flex items-center gap-1.5">
                  <Route className="w-3.5 h-3.5 text-[var(--color-text-muted)]" />
                  <span className="text-body font-medium text-[var(--color-text)] flex-1">Connection path</span>
                  <button onClick={() => { setPathMode(false); setPathEnds({ from: null, to: null }); }}
                    aria-label="Close" className="ui-hit text-[var(--color-text-faint)] hover:text-[var(--color-text)]">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {!pathEnds.from ? (
                  <div className="text-body text-[var(--color-text-muted)]">Click the first node on the map.</div>
                ) : !pathEnds.to ? (
                  <div className="text-body text-[var(--color-text-muted)]">
                    From <b className="text-[var(--color-text)]">{pathEnds.from.label}</b> - now click the second node.
                  </div>
                ) : path && path.ids.length === 0 ? (
                  <div className="text-body text-[var(--state-held)]">
                    Nothing connects <b>{pathEnds.from.label}</b> and <b>{pathEnds.to.label}</b> within 8 hops in this view.
                    Try turning filters back on.
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className="text-body text-[var(--color-text-muted)]">
                      {(path?.hops.length ?? 1) - 1} hop{(path?.hops.length ?? 2) - 1 === 1 ? "" : "s"} apart
                    </div>
                    {path?.hops.map((h, i) => (
                      <div key={h.node.id} className="flex items-center gap-1.5">
                        <TypeMark type={h.node.type} node={h.node} />
                        <span className="flex-1 min-w-0 text-body font-medium text-[var(--color-text)] truncate">{h.node.label}</span>
                        {i > 0 && <span className="shrink-0 text-body text-[var(--color-text-muted)]">{h.via}</span>}
                      </div>
                    ))}
                  </div>
                )}
                {pathEnds.from && (
                  <button onClick={() => setPathEnds({ from: null, to: null })}
                    className="text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                    Start over
                  </button>
                )}
              </div>
            )}

            {/* Hints + truncation */}
            <div ref={hintsRef} className="absolute bottom-2 inset-x-3 text-center space-y-1 pointer-events-none">
              <div className="text-body text-[var(--color-text-muted)] max-md:hidden">
                {settings.mode === "3d"
                  ? "Drag to turn it any way, even upside down. Shift-drag or right-drag to slide, scroll to dive in, double-click to open."
                  : settings.mode === "map"
                    ? "Click a unit or equipment to go in, Esc to climb out, scroll to zoom, double-click to open."
                    : "Scroll or pinch to zoom, drag to pan, drag a node to move it, double-click to open."}
              </div>
              {(graph?.truncations ?? []).map((t) => (
                <div key={t} className="inline-flex items-center gap-1 text-body text-[var(--state-held)]">
                  <Info className="w-3 h-3" /> {t}
                </div>
              ))}
            </div>

            {view.ghosts.length > 0 && (
              <Link href="/admin/proposed-links"
                className="absolute bottom-3 left-3 inline-flex items-center gap-1 text-body font-medium text-[var(--state-held)] bg-[var(--color-surface)]/95 border border-[var(--color-border)] rounded-full px-2 py-1 hover:bg-[var(--color-surface-2)] z-10">
                <Sparkles className="w-3 h-3" />
                {view.ghosts.length} dashed connection{view.ghosts.length === 1 ? "" : "s"} awaiting review
              </Link>
            )}

            {/* The answer, with its evidence, over the lit-up map. This is
                the thing a label filter can never be: you asked in English,
                and the map is now showing you WHERE that knowledge lives. */}
            {answer && !pathMode && (
              <div className="absolute top-3 left-3 w-96 max-w-[calc(100%-1.5rem)] max-h-[75%] flex flex-col rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/97 backdrop-blur shadow-2xl z-10">
                <div className="flex items-start gap-2 p-3 pb-2 shrink-0">
                  <Quote className="w-3.5 h-3.5 mt-0.5 text-[var(--color-text-muted)] shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="text-body font-medium text-[var(--color-text)] break-words">{answer.question}</div>
                    <div className="text-body text-[var(--color-text-faint)] mt-0.5">
                      {answer.hits.length > 0
                        ? `${answer.hits.length} passage${answer.hits.length === 1 ? "" : "s"} · ${answer.nodeIds.length} node${answer.nodeIds.length === 1 ? "" : "s"} lit up`
                        : "No matches"}
                    </div>
                  </div>
                  <button onClick={() => setAnswer(null)} aria-label="Close answer"
                    className="ui-hit p-1 rounded text-[var(--color-text-faint)] hover:text-[var(--color-text)]"><X className="w-3.5 h-3.5" /></button>
                </div>

                <div className="flex-1 overflow-y-auto px-3 pb-3 space-y-1.5 min-h-0">
                  {answer.note && (
                    <div className="text-body text-[var(--color-text-muted)] leading-snug bg-[var(--color-surface-2)] rounded-lg px-2 py-1.5">
                      {answer.note}
                    </div>
                  )}

                  {/* Equipment the answer is about — click to fly there. */}
                  {answer.assets.length > 0 && (
                    <div className="flex flex-wrap gap-1 pb-1">
                      {answer.assets.map((a) => (
                        <button key={a.assetId} title={a.snippet}
                          onClick={() => {
                            const n = view?.nodes.find((x) => x.id === `asset:${a.assetId}`);
                            if (n) { handleSelect(n); setHighlight({ ids: [n.id], nonce: Date.now() }); }
                          }}
                          className="pointer-coarse:min-h-11 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full border border-[var(--color-border-strong)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                          <KindMark role="asset" size={12} />
                          {a.tag}
                          <span className="text-[var(--color-text-faint)]">{a.count}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  {answer.hits.map((h, i) => (
                    <div key={`${h.knowledgeDocumentId}-${h.page}-${i}`}
                      className="rounded-lg bg-[var(--color-surface-2)] px-2 py-1.5">
                      <div className="flex items-center gap-1 text-body font-medium text-[var(--color-text)]">
                        <span className="truncate">{h.documentName}</span>
                        <span className="ml-auto shrink-0 text-[var(--color-text-faint)]">p.{h.page}</span>
                      </div>
                      {/* ts_headline marks the terms; render as text, never HTML. */}
                      <div className="text-body text-[var(--color-text-muted)] leading-snug mt-0.5">
                        {h.snippet.replace(/<\/?b>/g, "")}
                      </div>
                      <Link href={`/knowledge/${h.libraryId}?doc=${h.knowledgeDocumentId}&page=${h.page}`}
                        className="inline-flex items-center gap-1 text-body font-medium text-[var(--color-accent-text)] hover:text-[var(--color-accent-hover)] mt-1">
                        Open at page {h.page} <ArrowUpRight className="w-3 h-3" />
                      </Link>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Peek — see it, understand why it's linked, walk on. The old
                card here told you the node's type and then made you leave the
                map to learn anything else, which is why the graph felt like a
                picture instead of a tool. */}
            {/* Connect panel — the manual edge, drawn where the map is. */}
            {connect && (
              <div className="absolute bottom-3 right-3 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]/97 backdrop-blur shadow-2xl p-3 space-y-2 z-10">
                <div className="flex items-center gap-1.5">
                  <Link2 className="w-3.5 h-3.5 text-[var(--color-text-muted)]" />
                  <span className="text-body font-medium text-[var(--color-text)] flex-1">Draw a connection</span>
                  <button onClick={() => setConnect(null)} aria-label="Done connecting"
                    className="ui-hit text-[var(--color-text-faint)] hover:text-[var(--color-text)]">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {connect.done && (
                  <div className="text-body font-medium text-[var(--state-released)]">
                    Connected {connect.done.a} ↔ {connect.done.b} ✓
                  </div>
                )}
                {connect.error && (
                  <div className="text-body text-[var(--state-overdue)] leading-snug">{connect.error}</div>
                )}
                {connect.status === "saving" ? (
                  <div className="flex items-center gap-1.5 text-body text-[var(--color-text-muted)]">
                    <Loader2 className="w-3 h-3 animate-spin" /> Writing the link…
                  </div>
                ) : (
                  <div className="text-body text-[var(--color-text-muted)]">
                    From <b className="text-[var(--color-text)]">{connect.from.label}</b> - click the node to connect it to.
                  </div>
                )}
                <div className="text-body text-[var(--color-text-faint)]">
                  Document ↔ document or document ↔ equipment makes a LINK. Equipment ↔ equipment or
                  unit ↔ unit makes a FLOW - the first feeds the second, drawn on the Process lens.
                </div>
              </div>
            )}

            {selected && !pathMode && !connect && activeOrgId && (
              <NodePeek
                node={selected}
                orgId={activeOrgId}
                connections={connections}
                reasons={reasons}
                reachLines={selected.type === "document" ? reachLines(graphById.get(selected.id) ?? selected, graphById, reachFacts) : undefined}
                standards={selected.type === "asset" ? standardsFor(graphById.get(selected.id) ?? selected, graphById, reachFacts) : undefined}
                focused={!!focusId}
                historyDepth={trail.length}
                colorFor={(n) => graphNodeColor(n, mode === "dark")}
                labelFor={(t) => TYPE_LABELS[t].replace(/s$/, "")}
                onSelect={handleSelect}
                onBack={peekBack}
                onGoIn={() => { setFocusId(selected.id); setHighlight({ ids: [selected.id], nonce: Date.now() }); }}
                onGoOut={() => { setFocusId(null); setHighlight({ ids: [selected.id], nonce: Date.now() }); }}
                onOpen={() => open(selected)}
                onPath={() => { setPathMode(true); setPathEnds({ from: selected, to: null }); }}
                onConnect={["doc:", "asset:", "cbunit:", "unit:"].some((pre) => selected.id.startsWith(pre))
                  ? () => { setConnect({ from: selected, status: "picking" }); setSelected(null); setTrail([]); }
                  : undefined}
                onClose={() => { setSelected(null); setTrail([]); setHighlight(null); }}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

export default function GraphPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center h-full"><Loader2 className="w-6 h-6 animate-spin text-[var(--color-text-faint)]" /></div>}>
      <GraphPageInner />
    </Suspense>
  );
}
