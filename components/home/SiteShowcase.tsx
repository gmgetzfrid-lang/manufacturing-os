"use client";

// Your site (Home): the 3D site map, up front, as a working tool.
//
// The map is drawn around one thing at a time (View by): operating areas,
// equipment, documents or projects, each with a few layers that switch on
// and off in one click (documents, equipment types, closed projects, ...).
// Switching glides every point to its new place; what's new grows out of
// what it sits in. Point at anything and its branch lights up to the site
// with a soft pulse, and a card says what it is and its latest facts. The
// view's subject is drawn larger and in darker ink: size and weight carry
// the structure, color is kept for what's picked and what's lit.
//
// It builds itself in when Home opens, turns slowly while nobody
// touches it, and lights what matters in four views:
//   Needs you   what's on your list, on the equipment and drawings it's about
//               (red late, amber your turn, soft blue news)
//   This week   documents changed in the last 7 days
//   Gaps        equipment with no documents, documents tied to no equipment
//   In work     checked out and drafts
// Find a tag or a drawing and it flies there and opens its documents.
// Tap a point for its record (status, revision, last change, who has it)
// and act on it from the card. Light page, light map: a soft wash, never a
// dark slab on white (lesson 77); the night scene only in dark mode.
// Motion from the reels the owner sent: the panel opens from a line
// (clip-path reveal), points fly in from a loose cloud (particle build),
// lit things pulse, numbers count up, the view marker slides, the copy
// button turns into "Copied". All of it stops with reduced motion.

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, X, Maximize2, Minimize2, ArrowUpRight, Copy, Check, Waypoints, MapPin, Cog, FileText, FolderKanban, Layers, ChevronDown, type LucideIcon } from "lucide-react";
import { useEscapeClose } from "@/hooks/useEscapeClose";
import { useRole } from "@/components/providers/RoleContext";
import { useTheme } from "@/components/providers/ThemeProvider";
import { CountUp } from "@/components/ui/CountUp";
import { Sparkline } from "@/components/ui/Sparkline";
import { heroQuiet } from "@/components/ui/PageHero";
import { buildOrgGraph, type GraphNode, type OrgGraph } from "@/lib/orgGraph";
import { estateGlobe } from "@/lib/estate3d";
import { GraphSim } from "@/lib/graphSim";
import { DEFAULT_GRAPH_SETTINGS, type GraphSettings } from "@/lib/graphSettings";
import { globalGraphHref } from "@/lib/estate/lenses";
import { themeColor } from "@/components/graph/graphTheme";
import { siteFacts, lensItems, recordLines, findOnMap, LENSES, type Lens, type LitItem } from "@/lib/siteShowcase";
import { FOCI, ASPECTS, SUBJECT, aspectsFor, focusTree, focusSummary, focusEmpty, type Focus, type AspectKey, type AspectState } from "@/lib/estateFocus";
import { useKept } from "./useKept";
import type { TodayNeeds } from "./useTodayNeeds";

// three.js only downloads when the map is on screen.
const OrgGraph3D = React.lazy(() => import("@/components/graph/OrgGraph3D"));

const SETTINGS: GraphSettings = { ...DEFAULT_GRAPH_SETTINGS, mode: "3d", layout3d: "estate" };
const EMPTY = new Set<string>();
// The points fly in once per app open (the first Home), not on every return.
let builtThisLoad = false;

const FOCUS_ICON: Record<Focus, LucideIcon> = { area: MapPin, equipment: Cog, document: FileText, project: FolderKanban };
/** The view you left it on (this browser only): focus, layers, names. */
const VIEW_KEY = "site-map-view";
type SavedView = { focus: Focus; aspects: Partial<Record<Focus, AspectState>>; names: boolean };
function readView(): SavedView {
  const none: SavedView = { focus: "area", aspects: {}, names: true };
  try {
    const v = JSON.parse(localStorage.getItem(VIEW_KEY) ?? "null") as Partial<SavedView> | null;
    if (!v || typeof v !== "object") return none;
    return {
      focus: FOCI.some((f) => f.key === v.focus) ? (v.focus as Focus) : "area",
      aspects: v.aspects && typeof v.aspects === "object" ? v.aspects : {},
      names: v.names !== false,
    };
  } catch { return none; }
}
/** The one-click way back when a layer filters everything out. */
const EMPTY_FIX: Partial<Record<Focus, { key: AspectKey; on: boolean; label: string }>> = {
  project: { key: "closed", on: true, label: "Show closed projects" },
  equipment: { key: "bareOnly", on: false, label: "Show all equipment" },
  document: { key: "untiedOnly", on: false, label: "Show all documents" },
};

export default function SiteShowcase({ needs, className = "" }: { needs: TodayNeeds; className?: string }) {
  const { activeOrgId, activeRole } = useRole();
  const setsUp = activeRole === "Admin" || activeRole === "DocCtrl";
  const { mode } = useTheme();
  const router = useRouter();
  const deep = mode === "dark";

  // The graph is the biggest read on Home: kept for 10 minutes, so coming
  // back to Home doesn't read it again.
  const graphRead = useKept<OrgGraph>(activeOrgId ? `site-map:${activeOrgId}` : null, () => buildOrgGraph(activeOrgId as string), 10 * 60_000);
  const graph = graphRead.data;

  const [lens, setLens] = React.useState<Lens | null>(null);
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<GraphNode | null>(null);
  const [fly, setFly] = React.useState<{ ids: string[]; nonce: number } | null>(null);
  const [pending, setPending] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [full, setFull] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  // What the map is drawn around, and its layers. Read once, kept as you go.
  const [saved] = React.useState(() => (typeof window === "undefined" ? { focus: "area" as Focus, aspects: {}, names: true } : readView()));
  const [focus, setFocus] = React.useState<Focus>(saved.focus);
  const [aspects, setAspects] = React.useState<Partial<Record<Focus, AspectState>>>(saved.aspects);
  const [names, setNames] = React.useState(saved.names);
  React.useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ focus, aspects, names })); } catch { /* a remembered view is a nicety */ }
  }, [focus, aspects, names]);
  const sim = React.useMemo(() => new GraphSim(), []);
  const [assemble] = React.useState(() => !builtThisLoad);
  React.useEffect(() => { if (graph) builtThisLoad = true; }, [graph]);

  const byId = React.useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const asp = aspects[focus];
  const on = aspectsFor(focus, asp);
  const tree = React.useMemo(() => (graph ? focusTree(focus, graph.nodes, graph.edges, asp) : null), [graph, focus, asp]);
  // The Documents view is about documents: their numbered series show
  // straight away (each holder opens into its groups), not one dot each.
  const holders = React.useMemo(() => (tree && focus === "document" ? new Set(tree.filter((t) => t.kind === "document" && t.parentId).map((t) => t.parentId as string)) : null), [tree, focus]);
  const seeded = React.useRef<Set<string> | null>(null);
  React.useEffect(() => {
    if (!holders || seeded.current === holders) return;
    seeded.current = holders;
    setOpen(new Set(holders));
  }, [holders]);
  const globe = React.useMemo(() => (graph && tree ? estateGlobe(graph.nodes, graph.edges, { open, tree }) : null), [graph, tree, open]);
  // Framed once per view, not every time something opens.
  const frame = React.useMemo(() => (graph && tree ? estateGlobe(graph.nodes, graph.edges, { tree, open: holders ?? undefined }).nodes : null), [graph, tree, holders]);
  const facts = React.useMemo(() => (graph ? siteFacts(graph.nodes, graph.edges) : null), [graph]);
  const inView = React.useMemo(() => (tree ? focusSummary(focus, tree) : ""), [focus, tree]);
  const records = React.useMemo(() => (graph && facts ? recordLines(graph.nodes, graph.edges, facts) : new Map<string, string[]>()), [graph, facts]);

  const switchFocus = (f: Focus) => {
    if (f === focus) return;
    setFocus(f); setOpen(new Set()); setSelected(null); setPending(null); setShowAll(false);
  };
  const toggleAspect = (k: AspectKey, to?: boolean) => {
    setAspects((a) => ({ ...a, [focus]: { ...a[focus], [k]: to ?? !aspectsFor(focus, a[focus])[k] } }));
  };

  // Status colors as the canvas needs them (it can't read var()), per mode.
  const colors = React.useMemo(() => ({
    late: themeColor("--state-overdue", "#dc2626"),
    turn: themeColor("--state-held", "#d97706"),
    news: themeColor("--color-complement", "#8ca1cf"),
    changed: themeColor("--color-current", "#2262e6"),
    gap: themeColor("--state-held", "#d97706"),
    out: themeColor("--color-current", "#2262e6"),
    draft: themeColor("--color-complement", "#8ca1cf"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [mode]);

  const views = React.useMemo(() => {
    if (!globe || !facts) return null;
    const out = {} as Record<Lens, ReturnType<typeof lensItems>>;
    for (const l of LENSES) out[l.key] = lensItems(l.key, { nodes: byId, facts, place: globe.place, needs: needs.rows, colors });
    return out;
  }, [globe, facts, byId, needs.rows, colors]);
  // Open on what needs you when something does; else what changed.
  const lensNow: Lens = lens ?? (views && views.needs.items.length ? "needs" : "week");
  const view = views?.[lensNow] ?? null;

  // Hover cards, by record: why it's lit first, then its latest facts.
  const meta = React.useMemo(() => {
    const m = new Map(records);
    if (!globe) return m;
    const drawnById = new Map(globe.nodes.map((n) => [n.id, n]));
    const lit = new Map<string, string[]>();
    for (const it of view?.items ?? []) {
      const key = drawnById.get(it.at)?.ref ?? it.at;
      const l = lit.get(key) ?? [];
      if (l.length < 3) l.push(it.at === it.id ? it.detail : `${it.title}: ${it.detail}`);
      lit.set(key, l);
    }
    for (const [k, l] of lit) m.set(k, [...l, ...(records.get(k) ?? [])]);
    return m;
  }, [globe, records, view]);

  // A pick that isn't on the map any more (another view, a layer off) lets go.
  React.useEffect(() => {
    if (selected && globe && !globe.info.has(selected.id)) setSelected(null);
  }, [globe, selected]);

  // Feed the fixed layout to the scene.
  React.useEffect(() => {
    if (!globe) return;
    sim.configure({ dimensions: 3 });
    sim.setGraph(globe.nodes.map((n) => ({ id: n.id, mass: 1 })), globe.edges.map((e) => ({ a: e.a, b: e.b, strength: 0 })));
    for (const n of sim.nodes) {
      const p = globe.pos[n.id];
      if (p) { n.x = p[0]; n.y = p[1]; n.z = p[2]; }
      n.vx = 0; n.vy = 0; n.vz = 0; n.fixed = true;
    }
  }, [globe, sim]);

  // The camera goes to what was picked with what's around it: its tree when
  // it has one (an area, a type, equipment with its documents open), else
  // its siblings under what holds it. Worked out after the globe has drawn
  // what picking opened, so the documents are in the frame.
  const [flyFor, setFlyFor] = React.useState<{ id: string; nonce: number } | null>(null);
  React.useEffect(() => {
    if (!flyFor || !globe) return;
    const kids = new Map<string, string[]>(), up = new Map<string, string>();
    for (const e of globe.edges) { kids.set(e.a, [...(kids.get(e.a) ?? []), e.b]); up.set(e.b, e.a); }
    const root = kids.has(flyFor.id) ? flyFor.id : up.get(flyFor.id) ?? flyFor.id;
    const ids: string[] = [];
    const walk = (id: string) => { ids.push(id); for (const k of kids.get(id) ?? []) walk(k); };
    walk(root);
    setFly({ ids, nonce: flyFor.nonce });
  }, [flyFor, globe]);

  const select = React.useCallback((id: string) => {
    const n = globe?.nodes.find((x) => x.id === id) ?? null;
    if (!n) return;
    setSelected(n);
    setFlyFor({ id, nonce: Date.now() });
  }, [globe]);

  /** Go to anything in the graph: a folded document opens what it sits in
   *  first, then is picked when it appears. */
  const goTo = React.useCallback((id: string) => {
    if (!globe) return;
    const at = globe.place.get(id);
    if (!at) return;
    if (at === id) { select(id); return; }
    setOpen((s) => new Set(s).add(at));
    setPending(id);
  }, [globe, select]);
  React.useEffect(() => {
    if (!pending || !globe) return;
    const at = globe.place.get(pending);
    if (at === pending) { select(pending); setPending(null); return; }
    if (at && !open.has(at)) { setOpen((s) => new Set(s).add(at)); return; }
    if (at) select(at);
    setPending(null);
  }, [pending, globe, open, select]);

  const onSelect = React.useCallback((n: GraphNode | null) => {
    if (!n) { setSelected(null); return; }
    // Picking something with documents shows them around it; picking it
    // again folds them back.
    if (globe?.info.get(n.id)?.openable) {
      const again = selected?.id === n.id;
      setOpen((s) => { const x = new Set(s); if (again && x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; });
    }
    setSelected(n);
    setFlyFor({ id: n.id, nonce: Date.now() });
  }, [globe, selected]);
  const onOpen = React.useCallback((n: GraphNode) => { if (n.href && n.href !== "#") router.push(n.href); }, [router]);

  // Full screen: Escape steps back out, and the page under it holds still.
  React.useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setFull(false); };
    window.addEventListener("keydown", onKey);
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); root.style.overflow = before; };
  }, [full]);

  const found = React.useMemo(() => (graph && q.trim().length >= 2 ? findOnMap(q, graph.nodes) : []), [graph, q]);

  // ── States before the map ─────────────────────────────────────────────
  if (!activeOrgId) return null;
  const shell = `${className} @container/site relative rounded-panel border overflow-hidden ${deep ? "surface-side side-panel border-[var(--color-border)]" : "site-soft"}`;
  if (!graph) {
    if (graphRead.error) return null;   // Home goes on without it; the full map says why.
    return (
      <section aria-label="Your site" aria-busy="true" className={`${shell} h-[420px] max-sm:h-[360px]`}>
        <div className="p-4 sm:p-5">
          <h2 className="font-display text-section font-semibold text-[var(--color-text)]">Your site</h2>
          <p role="status" className="mt-1 text-body text-[var(--color-text-muted)]">Drawing your site map</p>
        </div>
        <span aria-hidden className="site-loading absolute inset-x-6 bottom-6 top-24 rounded-xl" />
      </section>
    );
  }
  if (!facts || !globe || (facts.documents === 0 && facts.equipment === 0)) {
    return (
      <section aria-label="Your site" className={`${shell} p-4 sm:p-5`}>
        <h2 className="font-display text-section font-semibold text-[var(--color-text)]">Your site</h2>
        <p className="mt-1 text-body text-[var(--color-text-muted)]">Your site map fills in as documents and equipment are added: each drawing on its equipment, each piece in its area.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Link href="/documents" className={heroQuiet}>{setsUp ? "Add documents" : "Go to documents"}</Link>
          {setsUp && <Link href="/admin/scope" className={heroQuiet}>Set up operating areas</Link>}
        </div>
      </section>
    );
  }

  const items = view?.items ?? [];
  const shown = showAll ? items : items.slice(0, 6);
  const layers = [
    ...ASPECTS[focus].map((a) => ({ key: `${focus}:${a.key}`, on: on[a.key], usual: a.on, label: a.label, title: a.title, onClick: () => toggleAspect(a.key) })),
    { key: "names", on: names, usual: true, label: "Names", title: "Names on the map. Off, only what you pick or point at is named", onClick: () => setNames((v) => !v) },
  ];
  const selItems = selected ? items.filter((it) => it.at === selected.id || it.id === (selected.ref ?? selected.id)) : [];

  return (
    <section aria-label="Your site"
      className={full
        ? `@container/site fixed inset-0 z-[60] flex flex-col ${deep ? "surface-side side-panel" : "site-soft !rounded-none !border-0"} animate-[float-in_.18s_var(--ease-out-quick)_backwards] motion-reduce:animate-none`
        : `${shell} flex flex-col site-reveal`}>
      {/* Title, what's on the map, the way out to the full map. */}
      <header className="flex flex-wrap items-start gap-x-4 gap-y-2 px-4 sm:px-5 pt-4">
        <div className="min-w-0 mr-auto">
          <h2 className="font-display text-section font-semibold leading-tight text-[var(--color-text)] flex items-center gap-2">
            <Waypoints aria-hidden className="w-5 h-5 text-[var(--color-accent-text)]" /> Your site
          </h2>
          <p className="mt-0.5 text-body text-[var(--color-text-muted)] tabular-nums">
            {facts.areas > 0 && <><CountUp value={facts.areas} /> area{facts.areas === 1 ? "" : "s"} · </>}
            <CountUp value={facts.equipment} /> equipment · <CountUp value={facts.documents} /> documents
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link href="/graph" className={heroQuiet} title="The full map: every link, paths between things, insights">
            Full map <ArrowUpRight aria-hidden className="w-4 h-4" />
          </Link>
          <button type="button" onClick={() => setFull((f) => !f)} className={`${heroQuiet} !px-0 w-10 pointer-coarse:w-11`}
            aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen (Esc)" : "Full screen"}>
            {full ? <Minimize2 aria-hidden className="w-4 h-4" /> : <Maximize2 aria-hidden className="w-4 h-4" />}
          </button>
        </div>
        {/* What the map is drawn around, and its layers: one click each. */}
        <div className="w-full flex flex-wrap items-center gap-x-3 gap-y-2">
          <Segmented label="View the map by" value={focus} onPick={switchFocus} stack
            className="grid grid-cols-4 w-full @[30rem]/site:inline-flex @[30rem]/site:w-auto"
            options={FOCI.map((f) => ({ key: f.key, label: f.label, icon: FOCUS_ICON[f.key], short: f.key === "document" ? "Docs" : undefined }))} />
          <div role="group" aria-label="Show on the map" className="hidden @[30rem]/site:flex flex-wrap items-center gap-1.5">
            {layers.slice(0, -1).map((l) => <LayerToggle key={l.key} on={l.on} label={l.label} title={l.title} onClick={l.onClick} />)}
            <span aria-hidden className="w-px h-5 bg-[var(--color-border)] mx-0.5" />
            <LayerToggle on={names} label="Names" title={layers[layers.length - 1].title} onClick={() => setNames((v) => !v)} />
          </div>
        </div>
      </header>

      <div className={`mt-3 flex flex-col @[56rem]/site:flex-row min-h-0 ${full ? "flex-1" : ""}`}>
        {/* The map. */}
        <div className={`@container/map relative min-w-0 ${full ? "flex-1 min-h-[45dvh]" : "h-[340px] sm:h-[400px] @[56rem]/site:h-[460px] @[56rem]/site:flex-1"}`}>
          <Suspense fallback={<span aria-hidden className="site-loading absolute inset-4 rounded-xl" />}>
            <OrgGraph3D
              nodes={globe.nodes} edges={globe.edges} sim={sim} settings={SETTINGS}
              query="" selectedId={selected?.id ?? null} highlightIds={EMPTY} pathIds={EMPTY} regions={[]}
              flyTo={fly} frameAll={frame} pinned info={globe.info}
              onSelect={onSelect} onOpen={onOpen}
              tone={deep ? "dark" : "light"} showcase spin assemble={assemble} lights={view?.lights} meta={meta}
              subject={SUBJECT[focus]} labels={names}
            />
          </Suspense>
          {/* On a phone the layers are one picker on the map's corner, the
              way map apps do it, not rows of chips above it. */}
          <div className="absolute right-3 top-3 z-20"><LayersPicker items={layers} /></div>
          {/* What's in view, said in a few words; read out when it changes.
              Hidden while it would only repeat the counts under the title
              (by area, every usual layer on). */}
          <p aria-live="polite" className={`${focus === "area" && layers.every((l) => l.on === l.usual) ? "invisible" : ""} absolute left-3 top-3 z-10 max-w-[calc(100%-150px)] @[30rem]/site:max-w-[calc(100%-24px)] rounded-xl leading-snug @[30rem]/site:truncate @[30rem]/site:rounded-full px-2.5 py-1 text-caption font-medium tabular-nums text-[var(--color-text-muted)] bg-[color-mix(in_srgb,var(--color-surface)_78%,transparent)] backdrop-blur-sm pointer-events-none`}>
            {inView}
          </p>
          {globe.nodes.length === 0 && (
            <div className="absolute inset-0 z-10 grid place-items-center p-6 text-center">
              <div className="max-w-xs">
                <p className="text-body text-[var(--color-text-muted)]">{focusEmpty(focus, asp)}</p>
                {EMPTY_FIX[focus] && on[EMPTY_FIX[focus]!.key] !== EMPTY_FIX[focus]!.on && (
                  <button type="button" onClick={() => toggleAspect(EMPTY_FIX[focus]!.key, EMPTY_FIX[focus]!.on)} className={`${heroQuiet} mt-3`}>{EMPTY_FIX[focus]!.label}</button>
                )}
              </div>
            </div>
          )}
          {/* The two numbers worth watching; each opens its view. */}
          <div className="absolute left-3 bottom-3 z-10 flex flex-wrap gap-2 pointer-events-none">
            {facts.tiedPct !== null && (
              <button type="button" onClick={() => { setLens("gaps"); setSelected(null); }}
                className="site-chip pointer-events-auto" title="Documents tied to at least one piece of equipment. Show the gaps">
                <span className="hidden @[26rem]/site:inline-flex"><TiedRing pct={facts.tiedPct} /></span>
                <span className="text-left leading-tight"><span className="block text-caption text-[var(--color-text-muted)]">Tied to equipment</span>
                  <span className="block text-body font-semibold tabular-nums text-[var(--color-text)]"><CountUp value={facts.tiedPct} />%</span></span>
              </button>
            )}
            <button type="button" onClick={() => { setLens("week"); setSelected(null); }}
              className="site-chip pointer-events-auto" title="Documents changed in the last 7 days. Show them">
              <span className="text-left leading-tight"><span className="block text-caption text-[var(--color-text-muted)]">Changed this week</span>
                <span className="block text-body font-semibold tabular-nums text-[var(--color-text)]"><CountUp value={facts.week.length} /></span></span>
              <span className="hidden @[26rem]/site:inline-flex"><Sparkline values={facts.spark} width={64} height={24} color="var(--color-current)" fill ariaLabel={`Changes per day this week: ${facts.spark.join(", ")}`} /></span>
            </button>
          </div>
          <p aria-hidden className="absolute right-3 bottom-3 z-10 text-caption text-[var(--color-text-faint)] hidden @[46rem]/map:block pointer-events-none">Point at anything to trace it · drag to turn · scroll to zoom</p>
        </div>

        {/* Find, then the view's list or the picked thing's card. */}
        <aside className={`w-full @[56rem]/site:w-[340px] shrink-0 border-t @[56rem]/site:border-t-0 @[56rem]/site:border-l border-[var(--color-border)] flex flex-col min-h-0 ${full ? "max-h-[45dvh] @[56rem]/site:max-h-none" : "@[56rem]/site:h-[460px]"}`}>
          <div className="p-3 sm:p-4 pb-2 space-y-2.5">
            <Segmented label="What the map lights" value={lensNow}
              onPick={(l) => { setLens(l); setShowAll(false); setSelected(null); }}
              className="grid grid-cols-2 @[30rem]/site:grid-cols-4 @[56rem]/site:grid-cols-2 w-full"
              options={LENSES.map((l) => ({ key: l.key, label: l.label, count: views?.[l.key].items.length ?? 0 }))} />
            <label className="relative block">
              <span className="sr-only">Find a tag or drawing on the map</span>
              <Search aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-faint)] pointer-events-none" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a tag or drawing"
                onKeyDown={(e) => { if (e.key === "Enter" && found[0]) { goTo(found[0].id); setQ(""); } if (e.key === "Escape") setQ(""); }}
                className="w-full h-11 pl-10 pr-24 rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-reading text-[var(--color-text)] placeholder:text-[var(--color-text-faint)]" />
              {q.trim().length >= 2 && (
                <span aria-live="polite" className="absolute right-10 top-1/2 -translate-y-1/2 text-caption tabular-nums text-[var(--color-text-muted)]">
                  {found.length ? `${found.length}${found.length === 8 ? "+" : ""} found` : "None"}
                </span>
              )}
              {q && (
                <button type="button" onClick={() => setQ("")} aria-label="Clear the search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 grid place-items-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                  <X aria-hidden className="w-4 h-4" />
                </button>
              )}
            </label>
          </div>
          <div className="flex-1 min-h-0 overflow-y-auto px-3 sm:px-4 pb-3">
            {q.trim().length >= 2 ? (
              <ul className="space-y-0.5">
                {found.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => { goTo(n.id); setQ(""); }}
                      className="w-full text-left rounded-lg px-2.5 py-2 min-h-11 hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                      <span className="block text-body font-medium text-[var(--color-text)] truncate">{n.label}</span>
                      <span className="block text-caption text-[var(--color-text-muted)] truncate">{kindWord(n)}{n.sub ? ` · ${n.sub}` : ""}</span>
                    </button>
                  </li>
                ))}
                {!found.length && <li className="px-2.5 py-2 text-body text-[var(--color-text-muted)]">Nothing on the map by that name.</li>}
              </ul>
            ) : selected ? (
              <PickedCard key={selected.id} node={selected} full={byId.get(selected.ref ?? selected.id) ?? null} info={globe.info.get(selected.id) ?? null}
                lines={selected.type === "document" ? [] : records.get(selected.ref ?? selected.id) ?? []}
                items={selItems} onClose={() => setSelected(null)} onNeedOpened={(key) => { const r = needs.rows.find((x) => x.key === key); if (r) needs.opened(r); }}
                needLink={(key) => needs.rows.find((x) => x.key === key)?.link ?? null} />
            ) : (
              <>
                <p className="px-1 pb-1.5 text-body text-[var(--color-text-muted)]">{summary(lensNow, items.length, view?.offMap ?? 0)}</p>
                <ul className="space-y-0.5">
                  {shown.map((it) => (
                    <li key={`${it.id}:${it.needKey ?? ""}`}>
                      <button type="button" onClick={() => goTo(it.id)}
                        className="group w-full flex items-start gap-2.5 text-left rounded-lg px-2.5 py-2 min-h-11 hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                        <span aria-hidden className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />
                        <span className="min-w-0">
                          <span className="block text-body font-medium text-[var(--color-text)] truncate">{it.title}</span>
                          <span className="block text-caption text-[var(--color-text-muted)] truncate">{it.detail}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {items.length > 6 && (
                  <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 px-2.5 min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
                    {showAll ? "Show fewer" : `Show all ${items.length}`}
                  </button>
                )}
              </>
            )}
          </div>
        </aside>
      </div>
    </section>
  );
}

function kindWord(n: GraphNode): string {
  return n.type === "document" ? "Document" : n.type === "asset" ? (n.category ?? "Equipment") : n.type === "unit" ? "Operating area" : n.type === "project" ? "Project" : "On the map";
}

function summary(lens: Lens, n: number, off: number): string {
  // A view shows what it draws; the rest is counted, not hidden.
  const more = off ? ` (${off} more not in this view)` : "";
  if (lens === "needs") return n ? `${n} thing${n === 1 ? "" : "s"} that need you, on the map${more}.` : off ? `Nothing that needs you is in this view (${off} elsewhere).` : "Nothing needs you right now.";
  if (lens === "week") return n ? `${n} document${n === 1 ? "" : "s"} changed in the last 7 days${more}.` : off ? `None in this view (${off} changed elsewhere).` : "No documents changed this week.";
  if (lens === "gaps") return n ? `${n} gap${n === 1 ? "" : "s"}: equipment with no documents, documents tied to no equipment${more}.` : off ? `No gaps in this view (${off} elsewhere).` : "No gaps: every document is tied to equipment.";
  return n ? `${n} checked out or in draft${more}.` : off ? `None in this view (${off} elsewhere).` : "Nothing is checked out or in draft.";
}

/** A row of choices with a marker that slides to the one you pick
 *  (sliding marker, from the side menu reel): what the map is drawn
 *  around, and what it lights. Wraps to two rows on a narrow phone. */
function Segmented<K extends string>({ label, value, options, onPick, className, stack = false }: {
  label: string; value: K; onPick: (k: K) => void; className: string;
  options: Array<{ key: K; label: string; icon?: LucideIcon; count?: number; short?: string }>;
  /** On a phone: icon over a short word, four across in one row. */
  stack?: boolean;
}) {
  const wrap = React.useRef<HTMLDivElement | null>(null);
  const [mark, setMark] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);
  React.useLayoutEffect(() => {
    const place = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-key="${value}"]`);
      if (el) setMark({ x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight });
    };
    place();
    const ro = new ResizeObserver(place);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div ref={wrap} role="radiogroup" aria-label={label}
      className={`relative items-center gap-0.5 p-0.5 rounded-lg border border-[var(--color-border-strong)] bg-[color-mix(in_srgb,var(--color-surface-2)_80%,transparent)] ${className}`}>
      {mark && <span aria-hidden className="absolute top-0 left-0 rounded-md bg-[var(--color-surface)] ring-1 ring-[var(--color-border-strong)] shadow-[var(--shadow-xs)] transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none"
        style={{ transform: `translate(${mark.x}px, ${mark.y}px)`, width: mark.w, height: mark.h }} />}
      {options.map((o) => {
        const Icon = o.icon;
        const now = value === o.key;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={now} data-key={o.key} onClick={() => onPick(o.key)}
            className={`relative min-w-0 whitespace-nowrap inline-flex items-center justify-center rounded-md font-semibold transition-colors ${stack
              ? "flex-col gap-0.5 h-12 pointer-coarse:h-12 px-1 text-caption @[30rem]/site:flex-row @[30rem]/site:gap-1.5 @[30rem]/site:h-8 @[30rem]/site:pointer-coarse:h-11 @[30rem]/site:px-3 @[30rem]/site:text-body"
              : "shrink-0 gap-1.5 h-8 pointer-coarse:h-11 px-3 text-body"} ${now ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
            {Icon && <Icon aria-hidden className={`w-4 h-4 transition-transform duration-200 motion-reduce:transition-none ${now ? "scale-110" : ""}`} />}
            {o.short ? <><span className="@[30rem]/site:hidden">{o.short}</span><span className="hidden @[30rem]/site:inline">{o.label}</span></> : o.label}
            {!!o.count && <span className="tabular-nums text-caption font-medium text-[var(--color-text-muted)]">{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/** A layer that switches on and off in one click: a quiet pill with a
 *  check that draws in when it's on. Ink only, no hue. */
function LayerToggle({ on, label, title, onClick }: { on: boolean; label: string; title: string; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick}
      className={`inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 pl-1.5 pr-2.5 rounded-full border text-body font-medium transition-[background-color,border-color,color,box-shadow] duration-150 active:scale-[0.98] ${on
        ? "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-xs)]"
        : "border-[var(--color-border)] bg-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:border-[var(--color-border-strong)]"}`}>
      <span aria-hidden className={`grid place-items-center w-[18px] h-[18px] rounded-full transition-colors duration-150 ${on ? "bg-[var(--color-text)] text-[var(--color-surface)]" : "ring-1 ring-inset ring-[var(--color-border-strong)]"}`}>
        {on && <Check className="w-3 h-3 ui-check-draw" strokeWidth={3} />}
      </span>
      {label}
    </button>
  );
}

/** The layers as one picker (a phone): "Layers", then the same one-click
 *  switches in a small panel that stays open while you flip them. */
function LayersPicker({ items }: { items: Array<{ key: string; on: boolean; usual: boolean; label: string; title: string; onClick: () => void }> }) {
  const [open, setOpen] = React.useState(false);
  const box = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | TouchEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); };
  }, [open]);
  useEscapeClose(() => setOpen(false), open);
  // Changed from how the view starts: the dot says the map isn't showing
  // its usual layers.
  const off = items.filter((i) => i.on !== i.usual).length;
  return (
    <div ref={box} className="relative @[30rem]/site:hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={heroQuiet}
        aria-label={off ? `Layers, ${off} changed` : "Layers"} title={off ? `${off} layer${off === 1 ? "" : "s"} changed` : "What the map shows"}>
        {/* A changed layer shows as a small dot on the icon: the button
            keeps its width on a 320 px phone. */}
        <span aria-hidden className="relative inline-flex">
          <Layers className="w-4 h-4" />
          {off > 0 && <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--color-text)] ring-2 ring-[var(--color-surface)]" />}
        </span>
        Layers
        <ChevronDown aria-hidden className={`w-4 h-4 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="group" aria-label="Show on the map"
          className="ui-float ui-float-in absolute right-0 top-full mt-1.5 z-30 w-64 max-w-[calc(100vw-3rem)] origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1">
          {items.map((i, n) => (
            <React.Fragment key={i.key}>
              {n === items.length - 1 && <div aria-hidden className="my-1 h-px bg-[var(--color-border)]" />}
              <button type="button" aria-pressed={i.on} title={i.title} onClick={i.onClick}
                className="w-full flex items-center gap-2.5 px-2.5 min-h-11 rounded-lg text-left text-body font-medium text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
                <span aria-hidden className={`grid place-items-center shrink-0 w-[18px] h-[18px] rounded-full transition-colors duration-150 ${i.on ? "bg-[var(--color-text)] text-[var(--color-surface)]" : "ring-1 ring-inset ring-[var(--color-border-strong)]"}`}>
                  {i.on && <Check className="w-3 h-3 ui-check-draw" strokeWidth={3} />}
                </span>
                {i.label}
              </button>
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}

/** A small ring: the share of documents tied to equipment. */
function TiedRing({ pct }: { pct: number }) {
  const r = 11, c = 2 * Math.PI * r;
  return (
    <svg aria-hidden width="28" height="28" viewBox="0 0 28 28" className="shrink-0 -rotate-90">
      <circle cx="14" cy="14" r={r} fill="none" stroke="var(--color-border)" strokeWidth="4" />
      <circle cx="14" cy="14" r={r} fill="none" stroke="var(--color-current)" strokeWidth="4" strokeLinecap="round"
        strokeDasharray={`${(c * pct) / 100} ${c}`} className="transition-[stroke-dasharray] duration-700 ease-out motion-reduce:transition-none" />
    </svg>
  );
}

/** What you picked: its record, why it's lit, and what to do with it. */
function PickedCard({ node, full, info, lines, items, onClose, onNeedOpened, needLink }: {
  node: GraphNode; full: GraphNode | null; info: { kindLabel: string; docs: number; equipment: number } | null;
  lines: string[]; items: LitItem[]; onClose: () => void; onNeedOpened: (key: string) => void; needLink: (key: string) => string | null;
}) {
  const recId = node.ref ?? node.id;
  const [copied, setCopied] = React.useState(false);
  const title = node.label.replace(/ · \d+ docs?$/, "");
  const rec = full ?? node;
  const facts: Array<[string, string]> = [];
  if (rec.meta?.status) facts.push(["Status", rec.meta.status]);
  if (rec.meta?.rev) facts.push(["Revision", rec.meta.rev]);
  if (rec.meta?.updatedAt) facts.push(["Changed", new Date(rec.meta.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })]);
  if (rec.meta?.checkedOutBy) facts.push(["Checked out to", rec.meta.checkedOutBy]);
  if (info && info.equipment && node.type !== "asset") facts.push(["Equipment", String(info.equipment)]);
  if (info && info.docs) facts.push(["Documents", String(info.docs)]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(title); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* the label is on screen to copy by hand */ }
  };
  return (
    <div className="animate-[settle_.2s_var(--ease-fluid)_backwards] motion-reduce:animate-none">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">{info?.kindLabel ?? kindWord(node)}{rec.category ? ` · ${rec.category}` : ""}</p>
          <h3 className="mt-0.5 font-display text-reading font-semibold leading-snug text-[var(--color-text)] break-words">{title}</h3>
          {rec.sub && rec.sub !== info?.kindLabel && <p className="text-body text-[var(--color-text-muted)] break-words">{rec.type === "project" ? rec.sub.charAt(0).toUpperCase() + rec.sub.slice(1) : rec.sub}</p>}
          {lines.length > 0 && <p className="mt-1 text-body text-[var(--color-text-muted)] break-words">{lines.join(" · ")}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close" className="shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]">
          <X aria-hidden className="w-4 h-4" />
        </button>
      </div>
      {facts.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
          {facts.map(([k, v]) => (<React.Fragment key={k}><dt className="text-[var(--color-text-muted)]">{k}</dt><dd className="text-[var(--color-text)] tabular-nums text-right break-words">{v}</dd></React.Fragment>))}
        </dl>
      )}
      {items.length > 0 && (
        <ul className="mt-3 space-y-1">
          {items.slice(0, 5).map((it) => {
            const link = it.needKey ? needLink(it.needKey) : it.href;
            return (
              <li key={`${it.id}:${it.needKey ?? ""}`} className="flex items-start gap-2.5">
                <span aria-hidden className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />
                <span className="min-w-0 flex-1">
                  <span className="block text-body font-medium text-[var(--color-text)] break-words">{it.title}</span>
                  <span className="block text-caption text-[var(--color-text-muted)]">{it.detail}</span>
                </span>
                {link && <Link href={link} onClick={() => { if (it.needKey) onNeedOpened(it.needKey); }} className="shrink-0 text-body font-medium text-[var(--color-link)] hover:underline min-h-11 inline-flex items-start pt-0.5">Open</Link>}
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {rec.href && rec.href !== "#" && <Link href={rec.href} className={heroQuiet}>Open <ArrowUpRight aria-hidden className="w-4 h-4" /></Link>}
        {(rec.type === "document" || rec.type === "asset") && (
          <button type="button" onClick={copy} className={`${heroQuiet} min-w-[7.5rem]`} aria-live="polite">
            {copied ? <><Check aria-hidden className="w-4 h-4 text-[var(--state-released)]" /> Copied</> : <><Copy aria-hidden className="w-4 h-4" /> Copy {rec.type === "asset" ? "tag" : "number"}</>}
          </button>
        )}
        {!recId.startsWith("__") && byGraphId(recId) && <Link href={globalGraphHref(recId)} className={heroQuiet}>On the full map</Link>}
      </div>
    </div>
  );
}

/** Ids the full map knows (real records, not the globe's groups). */
const byGraphId = (id: string) => /^(doc|asset|unit|cbunit|proj|lib|plant|plot):/.test(id);
