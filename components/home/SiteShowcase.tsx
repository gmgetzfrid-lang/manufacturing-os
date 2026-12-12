"use client";

// Your site (Home): the 3D site map, up front, as a working tool.
//
// The map is drawn around one thing at a time (View by): operating areas,
// equipment, documents or projects, each with a few layers that switch on
// and off in one click (documents, equipment types, closed projects, ...).
// Every kind of thing has its own mark and color (components/graph/
// graphTheme), and the same mark is on its layer switch and in the count
// line under the title, so the map explains itself: "[mark] 7 operating
// areas · [mark] 240 equipment · [mark] 1,001 documents". Point at a part
// of that line and that kind steps forward on the map.
//
// It is also the way around the site: what you pick shows its chain on
// the map's corner (Site › Crude Unit › Exchangers (40) › X-33), each step
// one tap away, with Back and Esc to step up a level. Groups carry a count
// of what's lit inside them, and their cards say it in words. On a phone
// the picked thing's card is a sheet over the map's foot: peek, pull up
// for all of it, swipe down to let go.
//
// It lights what matters in four views:
//   Needs you   what's late or waiting on you (the Today card's number),
//               on the equipment and drawings it's about (red late, amber
//               your turn)
//   This week   documents changed in the last 7 days
//   Gaps        equipment with no documents, and unit or equipment
//               documents not tied yet (site-wide and comparison
//               documents never are; lib/estate/reach)
//   In work     checked out and drafts
// Find anything (a tag, a drawing, a type, "draft", a person, a library)
// or say it ("pumps in crude", "drafts changed this week"): what it
// understood shows as chips you can take off, one line answers, every
// match is ringed on the map, Enter flies to them all, a row flies to
// one; "flatten" or "tour" are commands, a question goes on to
// Intelligence. Tap a point for its record and act on it from the card
// (Center, Only this, Watch, Picture). The map takes five shapes (lib/
// mapShapes) and glides between them; a camera pad, Present (the tour,
// full screen with captions) and Explain this view sit around it. Light
// page, light map: never a dark slab on white (lesson 77) unless you
// turn on the night map yourself. Motion can be paused, and stops with
// reduced motion.

import React, { Suspense } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Search, X, Maximize2, Minimize2, ArrowUpRight, Copy, Check, Waypoints, MapPin, Cog, FileText, FolderKanban, Layers, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Pause, Play, Route, Square, CircleHelp, RotateCcw, RotateCw, ZoomIn, ZoomOut, Scan, ArrowDownToDot, ImageDown, LocateFixed, Focus as FocusIcon, Eye, EyeOff, MonitorPlay, MessageSquareText, Moon, Sparkles, ChevronsDownUp, ChevronsUpDown, type LucideIcon } from "lucide-react";
import { Modal, ModalHeader, ModalBody } from "@/components/ui/Modal";
import { escapeStackBusy } from "@/hooks/useEscapeClose";
import { useRole } from "@/components/providers/RoleContext";
import { useTheme } from "@/components/providers/ThemeProvider";
import { CountUp, useReducedMotion } from "@/components/ui/CountUp";
import { Sparkline } from "@/components/ui/Sparkline";
import { heroQuiet, heroQuietCompact } from "@/components/ui/PageHero";
import { loadSiteGraph, siteGraphKey, type GraphNode, type OrgGraph } from "@/lib/orgGraph";
import { estateGlobe, HUB, type GlobeInfo } from "@/lib/estate3d";
import { globalGraphHref } from "@/lib/estate/lenses";
import { themeColor, TYPE_ROLE, EQUIP, type MapRole, type EquipKind } from "@/components/graph/graphTheme";
import { KindMark } from "@/components/graph/KindMark";
import { StandardsList } from "@/components/graph/StandardsList";
import { MapKeyBody, KeySwatches, KeyDots, KEY_KINDS, RING_ROLES, type KeyData, type KeyLit } from "@/components/graph/MapKey";
import { mapMenuBox, useMapMenu } from "@/components/graph/useMapMenu";
import { SYMBOLS, iconForCategory, type MapIcon } from "@/components/graph/mapSymbols";
import { categoryOf } from "@/lib/estateTree";
import type { LitSev, CameraMove } from "@/components/graph/siteMapTypes";
import { reshape, SHAPES, type MapShapeName } from "@/lib/mapShapes";
import { readView, NO_VIEW, VIEW_V, type Nest } from "@/lib/siteView";
import { canGather, flowInput, gather, islandFor, type IslandFlows } from "@/lib/mapGather";
import { traceKey, type TraceLayout } from "@/lib/flowLayout";
import { layTraceAsync, traceReady } from "@/lib/flowLayoutClient";
import { queryVocab, parseMapQuery, runMapQuery, dropChip, queryExamples, queryFacets, type QueryChip, type MapCommand, type QueryFacet } from "@/lib/mapQuery";
import { siteFacts, lensItems, lensSummary, teamLens, recordLines, reachLines, standardsFor, findOnMap, rollUp, rollWords, worstSev, openWord, tiesOf, STRUCTURAL, LENSES, SITE_VIEW_KEY, type Lens, type LitItem, type FindHit, type LensColors, type SevTally, type ReachFacts, type Standard } from "@/lib/siteShowcase";
import { FOCI, ASPECTS, SUBJECT, aspectsFor, focusTree, focusSummary, focusParts, focusEmpty, type Focus, type AspectKey, type AspectState } from "@/lib/estateFocus";
import MapCrumbs, { type Crumb } from "./MapCrumbs";
import TeamActivity, { TeamRow, teamName, whenWords, useProfilesTick } from "./TeamActivity";
import type { TeamEntry } from "./homeData";
import UserAvatar from "@/components/ui/UserAvatar";
import { arrivalLands } from "@/lib/graphMotion";
import { useKept } from "./useKept";
import { canVerifyPfd, pfdsChecked } from "@/lib/pfdMaps";
import { cachedProfile } from "@/lib/userProfiles";
import { PfdFlowSection } from "./PfdFlow";
import { ErrorNote } from "@/components/ui/ErrorNote";
import { warm } from "@/lib/warm";
import { useUnitPfds } from "./useUnitPfds";
import { FlowTraceBar } from "./FlowTraceBar";
import type { FlowNow } from "@/components/graph/siteMapTypes";
import type { TodayNeeds } from "./useTodayNeeds";
import SiteLoading, { siteShell } from "./SiteLoading";
import { NotLoaded, orNotLoaded } from "@/components/ui/NotLoaded";

// three.js and the map's own code download when the map is near the screen
// (`mapNear` below), or a moment after the page settles, whichever is first.
const loadMap3D = () => import("@/components/graph/SiteMap3D");
// The map's code didn't come (no signal): said where the map would be, and
// the lists, Find and the cards around it stay up.
function MapNotLoaded() {
  return <div className="absolute inset-4 grid place-items-center"><NotLoaded /></div>;
}
const SiteMap3D = React.lazy(orNotLoaded(loadMap3D, MapNotLoaded));

// The points build in once per app open (the first Home), not on every return.
let builtThisLoad = false;

const FOCUS_ICON: Record<Focus, LucideIcon> = { area: MapPin, equipment: Cog, document: FileText, project: FolderKanban };
/** The view you left it on (this browser only): focus, layers, names,
 *  and whether motion is paused. */
const VIEW_KEY = SITE_VIEW_KEY;
const NEST_OPTIONS: Array<{ key: Nest; label: string; icon: LucideIcon }> = [
  { key: "collapsed", label: "Collapsed", icon: ChevronsDownUp },
  { key: "expanded", label: "Expanded", icon: ChevronsUpDown },
];
/** The one-click way back when a layer filters everything out. */
const EMPTY_FIX: Partial<Record<Focus, { key: AspectKey; on: boolean; label: string }>> = {
  project: { key: "closed", on: true, label: "Show closed projects" },
  equipment: { key: "bareOnly", on: false, label: "Show all equipment" },
  document: { key: "untiedOnly", on: false, label: "Show all documents" },
};
/** The pick's card on a desk floats over the map's right edge, the camera
 *  pad beside it: this much of the width, from the right. A flight keeps
 *  the pick clear of both. */
const CARD_ROOM = 410;
/** The flow's trace bar shows while this much of the map is left above
 *  the phone sheet (room for it under the map's own buttons); a sheet
 *  opened all the way covers the map, and the bar steps out of its way. */
const FLOW_ROOM = 200;
/** Find lists this many before "Show all". */
const FIND_ROWS = 8;
/** Enter opens folded matches to show them, up to this many. */
const OPEN_AT_MOST = 12;

type Rect = { x: number; y: number; w: number; h: number };
const tint = "bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]";
const hoverTint = "hover:bg-[color-mix(in_srgb,var(--color-text)_6%,transparent)]";
/** A label without the folded-documents count the map adds ("V-14 · 12 docs"). */
const clean = (label: string) => label.replace(/ · [\d,]+ docs?$/, "");
/** A mouse or pen, not a finger: pointing traces; a tap picks. */
const fine = (e: React.PointerEvent) => e.pointerType !== "touch" && typeof window !== "undefined" && !!window.matchMedia?.("(pointer: fine)").matches;

/** A tour stops this long at each one: the flight, then a look. */
const TOUR_STOP = 3600;
/** Presenting: long enough to say something at each stop. */
const PRESENT_STOP = 7000;
/** What you watch on the map (this browser): records by id. */
const WATCH_KEY = "site-map-watch";
function readWatch(): Set<string> {
  try { const v = JSON.parse(localStorage.getItem(WATCH_KEY) ?? "[]"); return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 200) : []); }
  catch { return new Set(); }
}
/** The tilt each shape is framed from (a flat map from higher up). */
const SHAPE_TILT: Record<MapShapeName, number> = { tower: 1.15, flat: 0.62, ball: 0.85, vase: 1.15 };

export default function SiteShowcase({ needs, team = null, starred = null, holdHeight, className = "" }: {
  needs: TodayNeeds;
  /** The height the drawn map took last time on this device: its outline
   *  takes the same while it loads, so the page under it doesn't drop. */
  holdHeight?: number;
  /** Documents you starred (graph ids): ringed on the map as watched. */
  starred?: string[] | null;
  /** What the team did lately: the map's Team view (faces where the work
   *  happened). Viewers and contractors have none. */
  team?: TeamEntry[] | null;
  className?: string;
}) {
  const { activeOrgId, activeRole, roles, uid, userEmail } = useRole();
  const setsUp = activeRole === "Admin" || activeRole === "DocCtrl";
  const { mode } = useTheme();
  const router = useRouter();
  const deep = mode === "dark";
  const reduced = useReducedMotion();
  useProfilesTick();

  // The graph is the biggest read on Home: kept for 10 minutes, so coming
  // back to Home doesn't read it again.
  const graphRead = useKept<OrgGraph>(activeOrgId ? siteGraphKey(activeOrgId) : null, () => loadSiteGraph(activeOrgId as string), 10 * 60_000);
  const graph = graphRead.data;
  // A unit's process flow, read off its PFD (Beta): the drawings that read
  // as PFDs (by name or the codebook's drawing type), the maps, the arcs.
  // The codebook comes with the graph, which reads it anyway: no second
  // read here. Without one (that read failed), PFDs are told by name alone.
  const pfd = useUnitPfds(activeOrgId, graph, graph?.codebook ?? undefined);

  const [lens, setLens] = React.useState<Lens | null>(null);
  const [open, setOpen] = React.useState<Set<string>>(new Set());
  const [selected, setSelected] = React.useState<GraphNode | null>(null);
  const [fly, setFly] = React.useState<{ ids: string[]; nonce: number; island?: boolean } | null>(null);
  const [pending, setPending] = React.useState<{ id: string; back: boolean } | null>(null);
  const [full, setFull] = React.useState(false);
  const [guide, setGuide] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  // What the map is drawn around, and its layers. Read once, kept as you go.
  const [saved] = React.useState(() => (typeof window === "undefined" ? NO_VIEW : readView()));
  const [focus, setFocus] = React.useState<Focus>(saved.focus);
  const [aspects, setAspects] = React.useState<Partial<Record<Focus, AspectState>>>(saved.aspects);
  const [names, setNames] = React.useState(saved.names);
  // Play is a switch: on when the map opens, off only by Pause. Using the
  // map holds the turn for a moment, never turns Play off, and the button
  // shows the switch, not whether the map moves this instant (owner,
  // Dec 8: "any time i click play it just turns off on its own").
  const [play, setPlay] = React.useState(saved.play);
  /** Bumped by Play so the turn starts at once. */
  const [spin, setSpin] = React.useState(0);
  /** The map's shape (Tower, Flat, Ball, Vase), pulled apart or not (any
   *  shape, for more room), and the night map (a dark sky on a light page,
   *  only when asked for). */
  const [shape, setShape] = React.useState<MapShapeName>(saved.shape);
  const [apart, setApart] = React.useState(saved.apart);
  const [night, setNight] = React.useState(saved.night);
  /** The color key on the map's edge: open until you fold it (owner, Dec 8:
   *  "i dont see a legend for color site unit equipment etc etc"). */
  const [keyOn, setKeyOn] = React.useState(saved.key);
  // A unit's flow takes all the room it can: the key folds away while it
  // shows, until you open it again.
  const [keyOverFlow, setKeyOverFlow] = React.useState(false);
  /** Collapsed: only the top groups, each saying what it holds, opened
   *  one at a time; Expanded: every piece on the map. Never a few of a
   *  group shown as if that were all (owner, Dec 9: "what you have here
   *  is deception"). */
  const [nest, setNest] = React.useState<Nest>(saved.nest);
  React.useEffect(() => {
    try { localStorage.setItem(VIEW_KEY, JSON.stringify({ v: VIEW_V, focus, aspects, names, play, shape, apart, night, key: keyOn, nest })); } catch { /* a remembered view is a nicety */ }
  }, [focus, aspects, names, play, shape, apart, night, keyOn, nest]);
  // What you watch (this browser), with your starred documents.
  const [watch, setWatch] = React.useState<Set<string>>(() => (typeof window === "undefined" ? new Set() : readWatch()));
  const toggleWatch = React.useCallback((id: string) => {
    setWatch((w) => {
      const x = new Set(w);
      if (x.has(id)) x.delete(id); else x.add(id);
      try { localStorage.setItem(WATCH_KEY, JSON.stringify([...x])); } catch { /* kept for this visit */ }
      return x;
    });
  }, []);
  // "Only this", the camera pad, a picture, Present, Explain.
  const [isolate, setIsolate] = React.useState<string | null>(null);
  const [cam, setCam] = React.useState<{ move: CameraMove; nonce: number } | null>(null);
  const move = React.useCallback((m: CameraMove) => setCam({ move: m, nonce: Date.now() + Math.random() }), []);
  const [shot, setShot] = React.useState<{ nonce: number; done: (png: Blob | null) => void } | null>(null);
  const [shotSaid, setShotSaid] = React.useState<string | null>(null);
  const [present, setPresent] = React.useState(false);
  const [explain, setExplain] = React.useState(false);
  const [assemble] = React.useState(() => !builtThisLoad);
  React.useEffect(() => { if (graph) builtThisLoad = true; }, [graph]);

  // Getting around: Site frames the whole site again; the trail is where
  // you've been (Back); the view says when it has moved off the site.
  const [refit, setRefit] = React.useState(0);
  const [away, setAway] = React.useState(false);
  const [trail, setTrail] = React.useState<string[]>([]);
  // Pointing: a kind in the count line, a row in the list, a point on the map.
  const [preview, setPreview] = React.useState<MapRole | null>(null);
  const [traceId, setTraceId] = React.useState<string | null>(null);
  const [hoverAt, setHoverAt] = React.useState<string | null>(null);

  // Find: what's typed, what's searched (a beat behind), the row the
  // arrows are on, and whether every row shows.
  const [q, setQ] = React.useState("");
  const [qd, setQd] = React.useState("");
  const [active, setActive] = React.useState(-1);
  const [findAll, setFindAll] = React.useState(false);
  const [flyAll, setFlyAll] = React.useState<{ ids: string[]; nonce: number } | null>(null);
  /** The results close once you pick one; the search stays on the map
   *  (its count in the box takes you back). */
  const [findShut, setFindShut] = React.useState(false);
  /** Find's framing: a new number frames the matches; null, no search. */
  const [findFrame, setFindFrame] = React.useState<number | null>(null);
  /** Where the open results sit over the map (they frame clear of it). */
  const [findRect, setFindRect] = React.useState<Rect | null>(null);
  const findInputRef = React.useRef<HTMLInputElement | null>(null);
  React.useEffect(() => { const t = window.setTimeout(() => setQd(q), 120); return () => window.clearTimeout(t); }, [q]);
  const findId = React.useId();
  const optId = (i: number) => `${findId}-opt-${i}`;

  // The panel's width (a phone gets the sheet) and the map box's size and
  // what lies over it (names keep clear of those).
  const [sectionEl, setSectionEl] = React.useState<HTMLElement | null>(null);
  const [mapEl, setMapEl] = React.useState<HTMLDivElement | null>(null);
  // The map is built the first time its box comes near the screen, and then
  // stays: on a phone it starts under the need-you card, so the first screen
  // doesn't wait on the 3D engine. The code is fetched ahead while idle, so
  // the scroll down to it doesn't wait either.
  const [mapNear, setMapNear] = React.useState(false);
  React.useEffect(() => {
    if (mapNear || !mapEl) return;
    if (typeof IntersectionObserver === "undefined") { const t = window.setTimeout(() => setMapNear(true), 0); return () => window.clearTimeout(t); }
    const io = new IntersectionObserver((hits) => { if (hits.some((h) => h.isIntersecting)) { setMapNear(true); io.disconnect(); } }, { rootMargin: "200px 0px" });
    io.observe(mapEl);
    return () => io.disconnect();
  }, [mapEl, mapNear]);
  React.useEffect(() => { warm("site-map-3d", () => Promise.all([loadMap3D(), import("three")])); }, []);
  const [narrow, setNarrow] = React.useState(false);
  /** A desk: the map takes the panel's whole width; what it lights and Find
   *  sit in a row above it, the list under it (owner, Dec 6: "youre still
   *  consuming horizontal space wit that stuff to the right of the graph"). */
  const [wide, setWide] = React.useState(false);
  /** Full screen on a desk is for the map: its list folds to one line until
   *  asked for. */
  const [fullList, setFullList] = React.useState(false);
  const [mapBox, setMapBox] = React.useState({ w: 0, h: 0 });
  const [overlays, setOverlays] = React.useState<Rect[]>([]);
  const [sheetH, setSheetH] = React.useState(0);
  // A unit's flow trace on its island: where it is, held or running.
  const [flowNow, setFlowNow] = React.useState<FlowNow | null>(null);
  const [flowPlay, setFlowPlay] = React.useState(true);
  const [flowReplay, setFlowReplay] = React.useState(0);
  /** The phone sheet's head (its least height): the map grows by it while
   *  something is picked, so the sheet sits under the map instead of
   *  taking its foot (owner, Dec 9: a picked area had a 120 px sliver). */
  const [sheetPeek, setSheetPeek] = React.useState(0);
  /** The map's height with no sheet under it (what the island is shaped
   *  for on a phone, so it doesn't reshape as the map grows). */
  const [mapBaseH, setMapBaseH] = React.useState(0);
  // A tapped bubble asks for its group's list: the phone sheet opens all
  // the way for that pick (each tap a new number).
  const [sheetAll, setSheetAll] = React.useState<{ id: string; n: number } | null>(null);
  const listRef = React.useRef<HTMLDivElement | null>(null);
  const findRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (!sectionEl) return;
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const ro = new ResizeObserver(([e]) => { setNarrow(e.contentRect.width < 30 * rem); setWide(e.contentRect.width >= 56 * rem); });
    ro.observe(sectionEl);
    return () => ro.disconnect();
  }, [sectionEl]);

  const byId = React.useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const asp = aspects[focus];
  const on = aspectsFor(focus, asp);
  const tree = React.useMemo(() => (graph ? focusTree(focus, graph.nodes, graph.edges, asp, graph.folders) : null), [graph, focus, asp]);
  // The Documents view is about documents: Expanded, each library (or
  // status) opens straight away into its top folders and loose documents,
  // the way the library shows them; a folder opens with a click. Collapsed,
  // each library stays shut, its name saying how many it holds, and opens
  // with a click.
  const holders = React.useMemo(() => (tree && focus === "document" && nest === "expanded" ? new Set(tree.filter((t) => t.kind === "library" || (t.kind === "group" && t.kindLabel === "Status")).map((t) => t.id)) : null), [tree, focus, nest]);
  const seeded = React.useRef<Set<string> | null>(null);
  React.useEffect(() => {
    if (seeded.current === holders) return;
    const was = seeded.current;
    seeded.current = holders;
    if (holders) setOpen(new Set(holders));
    else if (was) setOpen(new Set());
  }, [holders]);
  // The site as this view starts (nothing open, or the Documents view's
  // holders): the camera frames this one, and it is the map itself until
  // something else is opened or shut, so it is laid out once, not twice.
  const baseGlobe = React.useMemo(() => (graph && tree ? estateGlobe(graph.nodes, graph.edges, { tree, open: holders ?? undefined }) : null), [graph, tree, holders]);
  const towerGlobe = React.useMemo(() => {
    if (!graph || !tree) return null;
    const asStarted = open.size === (holders?.size ?? 0) && [...open].every((id) => !!holders?.has(id));
    return asStarted ? baseGlobe : estateGlobe(graph.nodes, graph.edges, { open, tree });
  }, [graph, tree, open, holders, baseGlobe]);
  // The same site in the shape you chose: the points glide there.
  const shaped = React.useMemo(() => (towerGlobe ? reshape(towerGlobe, shape, apart) : null), [towerGlobe, shape, apart]);
  // A picked group comes out as an island with all its equipment, room for
  // every piece (owner, Dec 9: "thats not even close to all the
  // equipment"). Picking something on the island keeps it; a piece picked
  // elsewhere brings its type's island; anything else, the ring as it was.
  // Find (more below): what it read and what it found.
  const searching = q.trim().length >= 2;
  const vocab = React.useMemo(() => (graph ? queryVocab(graph.nodes, graph.edges) : null), [graph]);
  const examples = React.useMemo(() => (vocab ? queryExamples(vocab) : []), [vocab]);
  const parsed = React.useMemo(() => (vocab && searching && qd.trim().length >= 2 ? parseMapQuery(qd, vocab) : null), [vocab, searching, qd]);
  const ran = React.useMemo(() => (graph && parsed && !parsed.command ? runMapQuery(parsed, graph.nodes, graph.edges) : null), [graph, parsed]);
  const hits = React.useMemo(() => ran?.hits ?? [], [ran]);
  const islandWas = React.useRef<string | null>(null);
  const islandId = React.useMemo(() => {
    const was = islandWas.current;
    let next: string | null = null;
    const id = selected?.id ?? null;
    if (shaped && id && shaped.info.has(id)) next = islandFor(shaped, id, was);
    // An end of the open unit's flow (storage, another unit) keeps it open.
    else if (id?.startsWith("end:") && was) next = was;
    else if (shaped && !id && hits.length >= 2) {
      // A Find whose matches all sit in one group (an area, a type) opens
      // that group, as a tap on it would: all of it, the matches lit, so
      // "pumps in crude" draws 29 pumps you can read, never 5 and a smear.
      let common: string[] | null = null;
      for (const h of hits) {
        const at = shaped.place.get(h.id) ?? h.id;
        if (!shaped.info.has(at)) continue;
        const chain: string[] = [];
        let up = shaped.info.get(at)?.parentId ?? null, guard = 0;
        while (up && guard++ < 64) { chain.push(up); up = shaped.info.get(up)?.parentId ?? null; }
        common = common ? common.filter((c) => chain.includes(c)) : chain;
        if (!common.length) break;
      }
      const ONE = new Set(["area", "type", "container", "project"]);
      next = common?.find((c) => ONE.has(shaped.info.get(c)?.role ?? "") && canGather(shaped, c)) ?? null;
    }
    islandWas.current = next;
    return next;
  }, [shaped, selected?.id, hits]);
  // As wide as the view it's seen in: a phone's map is a short wide band
  // between its buttons and the pick's sheet; seen from above, the depth
  // reads at about 0.8.
  const islandAspect = React.useMemo(() => {
    if (!mapBox.w || !mapBox.h) return 1;
    // A phone: under Shape and Layers (76 px), over the sheet's head (the
    // map grows by it). Wider: right of the Key on the map's left edge,
    // and on a desk left of the pick's card.
    const base = mapBaseH || mapBox.h, vh = typeof window === "undefined" ? 900 : window.innerHeight;
    const bandH = narrow ? Math.max(base, Math.min(base + 136, vh - 128)) - 228 : mapBox.h - 70;
    const bandW = mapBox.w - 28 - (wide ? CARD_ROOM : 0) - (narrow ? 0 : 140);
    return Math.round(Math.max(1, Math.min(2.6, (Math.max(120, bandW) * 0.8) / Math.max(60, bandH))) * 10) / 10;
  }, [mapBox.w, mapBox.h, narrow, wide, mapBaseH]);
  // The island's unit, when its process flow is switched on: its island is
  // laid out the way the flow runs, and the trace runs on it.
  const islandUnit = React.useMemo(() => {
    if (!shaped || !islandId) return null;
    const n = shaped.nodes.find((x) => x.id === islandId);
    const r = n ? (n as { ref?: string }).ref ?? n.id : null;
    return r?.startsWith("cbunit:") ? r.slice(7) : null;
  }, [shaped, islandId]);
  const { unitFlowFor } = pfd;
  // The unit's flow, whole: its lines between its own pieces, and out to
  // storage, other units and equipment not in the registry, each of those
  // a point of its own at the end of its line (lib/pfdMaps unitFlow).
  const islandWhole = React.useMemo(() => (islandUnit && pfd.shown.has(islandUnit) ? unitFlowFor(islandUnit) : null), [islandUnit, pfd.shown, unitFlowFor]);
  const islandFlows = React.useMemo<IslandFlows | undefined>(() => {
    if (!shaped || !islandWhole) return undefined;
    const { lines } = islandWhole;
    if (lines.length < 2) return undefined;
    const at = (x: string) => shaped.place.get(x) ?? x;
    const where = new Map<string, readonly [number, number, number]>();
    for (const l of lines) {
      if (l.at?.a && !where.has(at(l.a))) where.set(at(l.a), l.at.a);
      if (l.at?.b && !where.has(at(l.b))) where.set(at(l.b), l.at.b);
    }
    // A piece with no line read stands where the drawing has it; one tied
    // to another (a spare, one not on the drawing) by that one.
    for (const a of islandWhole.alone) if (a.at && !where.has(at(a.id))) where.set(at(a.id), a.at);
    const MIX = new Set(["column", "vessel", "tank", "reactor", "mixer"]);
    const ends = islandWhole.ends.map((e) => ({
      id: e.id, label: e.label,
      kindLabel: e.kind === "place" ? (e.storage ? "Storage" : e.goto ? "Another unit" : "Named on the drawing") : e.kind === "away" ? "Another unit's equipment" : "Not in the registry",
      role: e.kind === "place" ? "area" as const : "asset" as const,
      outside: e.kind !== "unknown" || !!e.href,
      href: e.href,
      icon: e.kind === "place" ? (e.storage ? "tank" as const : "unit" as const) : iconForCategory(categoryOf(e.tag ?? "", e.name ?? undefined, undefined)),
    }));
    const endIcon = new Map(ends.map((e) => [e.id, e.icon]));
    return {
      edges: lines.map((l) => ({ a: l.a, b: l.b, stream: l.stream, color: l.color, checked: l.checked, undirected: l.undirected, ...(l.shut ? { shut: true } : {}) })),
      alone: islandWhole.alone.map((a) => ({ id: a.id, by: a.by ?? null })),
      ends,
      hint: (x) => where.get(x),
      mixes: (x) => MIX.has(shaped.info.get(x)?.icon ?? endIcon.get(x) ?? ""),
      portrait: narrow,
    };
  }, [shaped, islandWhole, narrow]);
  /** Where a tap on one of the flow's outside ends goes: the unit or the
   *  piece of equipment it stands for. */
  const endGoto = React.useMemo(() => new Map((islandWhole?.ends ?? []).filter((e) => e.goto).map((e) => [e.id, e.goto!])), [islandWhole]);
  // Placing the flow's pieces so no two lines cross takes a moment: it is
  // worked out off the page's thread and kept, and the island stays as it
  // is until it's ready.
  const flowKey = React.useMemo(() => {
    const x = shaped && islandId && islandFlows ? flowInput(shaped, islandId, islandFlows) : null;
    return x ? { x, key: traceKey(x) } : null;
  }, [shaped, islandId, islandFlows]);
  const [laid, setLaid] = React.useState<{ key: string; L: TraceLayout } | null>(null);
  const [layFailed, setLayFailed] = React.useState<string | null>(null);
  const [layTry, setLayTry] = React.useState(0);
  React.useEffect(() => {
    if (!flowKey) return;
    const { key } = flowKey;
    // The layout for a key never changes: the one in hand is kept as it is,
    // so a verdict (which gives a new flowKey object, same key) doesn't
    // rebuild the map a second time or start the trace over.
    const keep = (L: TraceLayout) => setLaid((p) => (p && p.key === key ? p : { key, L }));
    const ready = traceReady(key);
    if (ready) { keep(ready); return; }
    let live = true;
    setLayFailed(null);
    void layTraceAsync(flowKey.x, key).then((L) => { if (live) keep(L); }, () => { if (live) setLayFailed(key); });
    return () => { live = false; };
  }, [flowKey, layTry]);
  const flowFailed = !!flowKey && layFailed === flowKey.key && laid?.key !== flowKey.key;
  const flowPending = !!flowKey && laid?.key !== flowKey.key && !flowFailed;
  // On a phone the card is a sheet over the map: when a flow turns on (the
  // switch, or a read that just finished) it steps down so the flow shows.
  const flowWanted = !!flowKey;
  const hadFlow = React.useRef({ on: flowWanted, island: islandId });
  const [sheetLower, setSheetLower] = React.useState(0);
  React.useEffect(() => {
    const was = hadFlow.current;
    // Only for the unit already in view: picking a unit whose flow is on
    // (a tapped bubble opens its list) is not the flow turning on.
    if (flowWanted && !was.on && was.island === islandId) setSheetLower((n) => n + 1);
    hadFlow.current = { on: flowWanted, island: islandId };
  }, [flowWanted, islandId]);
  const islandFlowsLaid = React.useMemo<IslandFlows | undefined>(() => {
    if (!islandFlows || !laid || !flowKey || laid.key !== flowKey.key) return undefined;
    const { key, L } = laid;
    return { ...islandFlows, layout: (x) => (traceKey(x) === key ? L : null) };
  }, [islandFlows, laid, flowKey]);
  const globe = React.useMemo(() => (shaped ? gather(shaped, islandId, shape, islandAspect, undefined, islandFlowsLaid) : null), [shaped, islandId, shape, islandAspect, islandFlowsLaid]);
  const flowShown = !!globe?.flowIsland;
  React.useEffect(() => { if (!flowShown) setKeyOverFlow(false); }, [flowShown]);
  const keyShown = keyOn && (!flowShown || keyOverFlow);
  // Letting go of a picked group sends its pieces home: the camera goes
  // back to the whole site with them, not left on the empty spot.
  const islandHad = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (islandHad.current && !islandId && !selected) setRefit((r) => r + 1);
    islandHad.current = islandId;
  }, [islandId, selected]);
  const shapeSeen = React.useRef(shape);
  React.useEffect(() => {
    if (shapeSeen.current === shape) return;
    shapeSeen.current = shape;
    setRefit((r) => r + 1);
  }, [shape]);
  // Framed once per view, not every time something opens.
  const frame = baseGlobe?.nodes ?? null;
  // Keyed on the part each reads: picking a group, or a flow landing, gives
  // a new map object that keeps the same points, places and facts.
  const globeNodes = globe?.nodes, globePlace = globe?.place, globeInfo = globe?.info;
  const drawn = React.useMemo(() => new Map((globeNodes ?? []).map((n) => [n.id, n])), [globeNodes]);
  const kids = React.useMemo(() => {
    const m = new Map<string, string[]>();
    for (const [id, i] of globe?.info ?? []) if (i.parentId) { const l = m.get(i.parentId); if (l) l.push(id); else m.set(i.parentId, [id]); }
    return m;
  }, [globe]);
  const facts = React.useMemo(() => (graph ? siteFacts(graph.nodes, graph.edges) : null), [graph]);
  const inView = React.useMemo(() => (tree ? focusSummary(focus, tree) : ""), [focus, tree]);
  const parts = React.useMemo(() => (tree ? focusParts(focus, tree) : []), [focus, tree]);
  // The site's standards (which sections govern which equipment types)
  // and the comparison pairs, for the cards.
  const reachFacts = React.useMemo<ReachFacts>(() => ({ rules: graph?.rules, compares: graph?.compares, folders: graph?.folders }), [graph]);
  const records = React.useMemo(() => (graph && facts ? recordLines(graph.nodes, graph.edges, facts, Date.now(), reachFacts) : new Map<string, string[]>()), [graph, facts, reachFacts]);

  const switchFocus = (f: Focus) => {
    if (f === focus) return;
    setFocus(f); setOpen(new Set()); setSelected(null); setPending(null); setShowAll(false); setPreview(null); setTraceId(null);
  };
  const toggleAspect = (k: AspectKey, to?: boolean) => {
    setAspects((a) => ({ ...a, [focus]: { ...a[focus], [k]: to ?? !aspectsFor(focus, a[focus])[k] } }));
  };

  // Status colors as the canvas needs them (it can't read var()), per mode.
  const colors: LensColors = React.useMemo(() => ({
    late: themeColor("--state-overdue", "#dc2626"),
    turn: themeColor("--state-held", "#d97706"),
    gap: themeColor("--state-held", "#d97706"),
    changed: themeColor("--color-current", "#2262e6"),
    out: themeColor("--color-current", "#2262e6"),
    draft: themeColor("--color-complement", "#8ca1cf"),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [mode]);

  const views = React.useMemo(() => {
    if (!globePlace || !facts) return null;
    const out = {} as Record<Lens, ReturnType<typeof lensItems>>;
    // Folder names, so each document's row says where it's filed.
    const folders = new Map((graph?.folders ?? []).map((f) => [f.id, { name: f.name, parentId: f.parentId }]));
    for (const l of LENSES) out[l.key] = lensItems(l.key, { nodes: byId, facts, place: globePlace, needs: needs.rows, colors, folders });
    return out;
  }, [globePlace, facts, byId, needs.rows, colors, graph]);
  // Open on what needs you when something does; else what changed. The
  // totals are site-wide, so this never flips with the view.
  const teamView = React.useMemo(() => (globe && team?.length ? teamLens(team, { place: globe.place, color: colors.changed }) : null), [globe, team, colors]);
  // Each time the Team view is opened, its work arrives again.
  const [teamNonce, setTeamNonce] = React.useState(0);
  const lensNow: Lens = lens && (lens !== "team" || teamView) ? lens
    : views?.needs.total ? "needs" : views?.week.total || !teamView ? "week" : "team";
  const view = lensNow === "team" ? teamView : views?.[lensNow] ?? null;
  const items = React.useMemo(() => view?.items ?? [], [view]);
  /** The key: what this view draws, in the colors it draws them. */
  const keyData = React.useMemo<KeyData | null>(() => {
    if (!globe) return null;
    const roles = new Set<MapRole>();
    const kinds = new Map<EquipKind, number>();
    for (const inf of globe.info.values()) {
      roles.add(inf.role);
      const ic = inf.icon as EquipKind | null | undefined;
      if ((inf.role === "asset" || inf.role === "type") && ic && ic in EQUIP.light) kinds.set(ic, (kinds.get(ic) ?? 0) + (inf.role === "asset" ? 1 : 0));
    }
    const lit: KeyLit[] = lensNow === "needs" ? [{ color: colors.late, label: "Late", how: "fill" }, { color: colors.turn, label: "Waiting on you", how: "fill" }]
      : lensNow === "gaps" ? [{ color: colors.gap, label: "A gap: no documents, or a document not tied yet", how: "outline" }]
      : lensNow === "week" ? [{ color: colors.changed, label: "Changed this week", how: "dot" }]
      : lensNow === "work" ? [{ color: colors.out, label: "Checked out", how: "dot" }, { color: colors.draft, label: "Draft", how: "ring" }]
      : [];
    return {
      kinds: KEY_KINDS.filter((r) => roles.has(r)),
      equip: [...kinds].sort((a, b) => b[1] - a[1] || SYMBOLS[a[0]].label.localeCompare(SYMBOLS[b[0]].label)).map(([k]) => k),
      groups: [...roles].some((r) => RING_ROLES.has(r)),
      unplaced: roles.has("unplaced"),
      lit,
    };
  }, [globe, lensNow, colors]);
  /** What's lit, counted on every group above it. */
  const roll = React.useMemo(() => (globe ? rollUp(items, globe.info) : new Map<string, SevTally>()), [globe, items]);

  // The pick's chain up to the site, and everything under it.
  const chainIds = React.useMemo(() => {
    const out: string[] = [];
    let id: string | null = selected?.id ?? null, guard = 0;
    while (id && guard++ < 64) { out.unshift(id); id = globe?.info.get(id)?.parentId ?? null; }
    return out;
  }, [selected, globe]);
  const below = React.useMemo(() => {
    if (!selected) return null;
    const s = new Set<string>();
    const walk = (id: string, d: number) => { s.add(id); if (d < 64) for (const k of kids.get(id) ?? []) walk(k, d + 1); };
    walk(selected.id, 0);
    return s;
  }, [selected, kids]);

  // Counts on the groups: the lit things inside each, for this view; with
  // something picked, only on its chain and what's under it.
  const badges = React.useMemo(() => {
    const m = new Map<string, { n: number; sev: LitSev }>();
    if (!globe) return m;
    const chain = new Set(chainIds);
    for (const [id, t] of roll) {
      const role = globe.info.get(id)?.role;
      if (!role || !STRUCTURAL.has(role)) continue;
      if (selected && !chain.has(id) && !below?.has(id)) continue;
      m.set(id, { n: t.total, sev: worstSev(t) });
    }
    return m;
  }, [globe, roll, selected, chainIds, below]);

  // The pick's other ties across the tree (a document's other equipment
  // and its projects), not what it hangs under and not what's under it.
  const ties = React.useMemo(() => {
    if (!selected || !globe || !graph) return [];
    const recId = selected.ref ?? selected.id;
    if (!byId.has(recId)) return [];
    const parent = globe.info.get(selected.id)?.parentId ?? null;
    const parentRec = parent ? drawn.get(parent)?.ref ?? parent : null;
    return tiesOf(recId, graph.edges, parentRec ? new Set([parentRec]) : undefined)
      .filter((id) => { const at = globe.place.get(id); return !!at && !below?.has(at); })
      .map((id) => ({ id, label: clean(byId.get(id)?.label ?? id), role: TYPE_ROLE[byId.get(id)?.type ?? "finding"], at: globe.place.get(id)! }));
  }, [selected, globe, graph, byId, drawn, below]);

  // Hover cards, by record: why it's lit first (a group says what's lit
  // inside it, in words), then its latest facts. Only what is lit or has a
  // PFD is written here, in front of `records`: every other record is read
  // straight from there, not copied each time the map changes.
  const meta = React.useMemo(() => {
    const over = new Map<string, string[]>();
    if (globeInfo) {
      const lit = new Map<string, string[]>();
      for (const it of items) {
        const key = drawn.get(it.at)?.ref ?? it.at;
        const l = lit.get(key) ?? [];
        if (l.length < 3) l.push(it.at === it.id ? it.detail : `${it.title}: ${it.detail}`);
        lit.set(key, l);
      }
      for (const [id, t] of roll) {
        const i = globeInfo.get(id);
        if (!i || !STRUCTURAL.has(i.role)) continue;
        const key = drawn.get(id)?.ref ?? id;
        lit.set(key, [rollWords(t), ...(lit.get(key) ?? []).slice(0, 2)]);
      }
      for (const [k, l] of lit) over.set(k, [...l, ...(records.get(k) ?? [])]);
      // A unit with a PFD says so first: mapped and how far it's checked, or
      // that there's one to map.
      for (const [k, lines] of pfd.hoverLines) over.set(k, [...lines, ...(over.get(k) ?? records.get(k) ?? [])]);
    }
    return { get: (k: string): string[] | undefined => over.get(k) ?? records.get(k) };
  }, [globeInfo, records, items, roll, drawn, pfd.hoverLines]);

  // A pick that isn't on the map any more (another view, a layer off) lets go.
  React.useEffect(() => {
    if (selected && globe && !globe.info.has(selected.id)) setSelected(null);
  }, [globe, selected]);

  // The camera goes to what was picked with what's around it: its tree when
  // it has one (an area, a type, equipment with its documents open), else
  // its siblings under what holds it. Worked out after the globe has drawn
  // what picking opened, so the documents are in the frame.
  const [flyFor, setFlyFor] = React.useState<{ id: string; nonce: number } | null>(null);
  React.useEffect(() => {
    if (!flyFor || !globe) return;
    const down = new Map<string, string[]>(), up = new Map<string, string>();
    for (const e of globe.edges) { down.set(e.a, [...(down.get(e.a) ?? []), e.b]); up.set(e.b, e.a); }
    // A unit laid out by its flow: the flow fills the view, whichever of
    // it you pick (the trace then runs from that piece); its other
    // equipment may sit past the edge.
    const fi = globe.flowIsland;
    if (fi && globe.island?.has(flyFor.id)) {
      const unit = [...globe.island].find((id) => globe.info.get(id)?.role === "area");
      // (Its own flight: the flow's layout can arrive after the pick, once
      // it's worked out, and the camera then goes to it from above.)
      setFly({ ids: [...fi.layout.at.keys(), ...(unit ? [unit] : [])], nonce: flyFor.nonce + 0.5, island: true });
      return;
    }
    let root = down.has(flyFor.id) ? flyFor.id : up.get(flyFor.id) ?? flyFor.id;
    // A piece on a picked group's island: its slice (its type's pieces and
    // what it opened), so you keep your place among them.
    const holder = up.get(flyFor.id);
    if (globe.island?.has(flyFor.id) && holder && globe.island.has(holder) && globe.info.get(flyFor.id)?.role === "asset") root = holder;
    const ids: string[] = [];
    const walk = (id: string) => { ids.push(id); for (const k of down.get(id) ?? []) walk(k); };
    walk(root);
    // On a picked group's island: looked at from above.
    setFly({ ids, nonce: flyFor.nonce, island: !!globe.island?.has(root) });
  }, [flyFor, globe]);
  // Find's Enter opened what holds a few folded matches: fly to them once
  // they're drawn.
  React.useEffect(() => {
    if (!flyAll || !globe) return;
    setFly({ ids: [...new Set(flyAll.ids.map((id) => globe.place.get(id)).filter((x): x is string => !!x))], nonce: flyAll.nonce });
    setFlyAll(null);
  }, [flyAll, globe]);

  /** The pick you're leaving goes on the trail (the last 20). */
  const remember = React.useCallback((from: string | null | undefined, to: string | null) => {
    if (!from || from === to) return;
    setTrail((t) => (t[t.length - 1] === from ? t : [...t, from].slice(-20)));
  }, []);

  const select = React.useCallback((id: string, how: { back?: boolean } = {}) => {
    const n = drawn.get(id);
    if (!n) return;
    if (!how.back) remember(selected?.id, id);
    setSelected(n);
    setFlyFor({ id, nonce: Date.now() });
  }, [drawn, selected, remember]);

  const clearPick = React.useCallback(() => { remember(selected?.id, null); setSelected(null); setSheetAll(null); }, [selected, remember]);
  /** "Site": let go and frame the whole site again. */
  const goSite = React.useCallback(() => { clearPick(); setIsolate(null); setRefit((r) => r + 1); }, [clearPick]);

  /** Go to anything in the graph: a folded document opens what it sits in
   *  first, then is picked when it appears. */
  const goTo = React.useCallback((id: string, how: { back?: boolean } = {}) => {
    if (!globe) return;
    if (globe.info.has(id)) { select(id, how); return; }
    const at = globe.place.get(id);
    if (!at) return;
    if (at === id || drawn.get(at)?.ref === id) { select(at, how); return; }
    setOpen((s) => new Set(s).add(at));
    setPending({ id, back: !!how.back });
  }, [globe, drawn, select]);
  React.useEffect(() => {
    if (!pending || !globe) return;
    const at = globe.place.get(pending.id);
    if (at === pending.id) { select(pending.id, pending); setPending(null); return; }
    if (at && !open.has(at)) { setOpen((s) => new Set(s).add(at)); return; }
    if (at) select(at, pending);
    setPending(null);
  }, [pending, globe, open, select]);

  const onSelect = React.useCallback((n: GraphNode | null) => {
    if (!n) { clearPick(); return; }
    // An end of a unit's flow (storage, another unit, another unit's
    // equipment) is a way there: a tap goes to it, and Back comes back.
    const to = endGoto.get(n.id);
    if (to) { goTo(to); return; }
    // Picking something with documents shows them around it; picking it
    // again folds them back.
    if (globe?.info.get(n.id)?.openable) {
      const again = selected?.id === n.id;
      setOpen((s) => { const x = new Set(s); if (again && x.has(n.id)) x.delete(n.id); else x.add(n.id); return x; });
    }
    remember(selected?.id, n.id);
    setSelected(drawn.get(n.id) ?? n);
    setFlyFor({ id: n.id, nonce: Date.now() });
  }, [globe, selected, drawn, clearPick, remember, endGoto, goTo]);
  const onOpen = React.useCallback((n: GraphNode) => { if (n.href && n.href !== "#") router.push(n.href); }, [router]);

  // Back: the last place on the trail that's still on the map.
  const backTo = React.useMemo(() => {
    if (!globe) return null;
    for (let i = trail.length - 1; i >= 0; i--) {
      const id = trail[i];
      if (id === selected?.id) continue;
      if (globe.info.has(id) || globe.place.has(id)) return { id, i, label: clean(drawn.get(id)?.label ?? byId.get(id)?.label ?? "where you were") };
    }
    return null;
  }, [trail, globe, selected, drawn, byId]);
  const goBack = React.useCallback(() => {
    if (!backTo) return;
    setTrail((t) => t.slice(0, backTo.i));
    goTo(backTo.id, { back: true });
  }, [backTo, goTo]);

  /** Back to Find's results, while a search is held after a pick. */
  const heldFind = React.useRef<(() => void) | null>(null);
  // Esc steps up a level (folding what the pick had open), then lets go,
  // then leaves full screen; Alt+← goes back. Never while typing or while
  // a dialog or menu is open.
  React.useEffect(() => {
    if (!selected && !full) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const esc = e.key === "Escape";
      const back = e.key === "ArrowLeft" && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
      if (!esc && !back) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      if (escapeStackBusy() || document.querySelector("dialog[open], [role='dialog'][aria-modal='true']")) return;
      if (back) {
        if (!backTo) return;
        // Only while the map is on screen: otherwise it's the browser's Back.
        const r = sectionEl?.getBoundingClientRect();
        if (!full && (!r || r.bottom <= 0 || r.top >= window.innerHeight)) return;
        e.preventDefault();
        goBack();
        return;
      }
      if (selected && heldFind.current) {
        // Picked from Find's results: Esc goes back to them.
        e.preventDefault();
        heldFind.current();
        return;
      }
      if (selected) {
        e.preventDefault();
        const parent = globe?.info.get(selected.id)?.parentId ?? null;
        setOpen((s) => { if (!s.has(selected.id)) return s; const x = new Set(s); x.delete(selected.id); return x; });
        if (parent && parent !== HUB) select(parent); else goSite();
        return;
      }
      e.preventDefault();
      setFull(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected, full, backTo, goBack, globe, select, goSite, sectionEl]);

  // Full screen: the page under it holds still.
  React.useEffect(() => {
    if (!full) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = "hidden";
    return () => { root.style.overflow = before; };
  }, [full]);

  // ── Find ────────────────────────────────────────────────────────────
  // It reads a sentence ("pumps in crude", "drafts changed this week"):
  // what it understood shows as chips you can take off, then one line
  // that answers, then the matches. A few words alone are a command
  // ("flatten", "tour"); a question goes on to Intelligence.
  // (What Find reads and finds is worked out above, with the island.)
  const [findFocus, setFindFocus] = React.useState(false);
  /** Matches by where they are now: drawn, folded into something, or not
   *  in this view at all. */
  const placed = React.useMemo(() => {
    const list: FindHit[] = [];
    const ring = new Set<string>();
    let drawnN = 0;
    if (globe) for (const h of hits) {
      const at = globe.place.get(h.id);
      if (!at) continue;
      list.push(h);
      ring.add(at);
      if (at === h.id || drawn.get(at)?.ref === h.id) drawnN++;
    }
    return { list, ring, drawnN, folded: list.length - drawnN, away: hits.length - list.length };
  }, [hits, globe, drawn]);
  const findRows = findAll ? placed.list : placed.list.slice(0, FIND_ROWS);
  const clearFind = () => { setQ(""); setQd(""); setActive(-1); setFindAll(false); setTraceId(null); setFindShut(false); };
  /** Type it in for them (an example, a chip taken off, a way to narrow). */
  const setFind = (text: string) => { setQ(text); setQd(text); setActive(-1); setFindAll(false); setFindShut(false); };
  const findOpen = searching && !findShut;
  // Once the matches settle, the camera frames them (not on every letter).
  // Not once one is picked (the list shut): picking opens and gathers
  // things, which moves the matches, and the camera stays on the pick
  // (owner, Dec 9: a tap on a pump threw the view out to the whole site).
  // With something picked, only new words frame the matches again.
  const ringKey = React.useMemo(() => [...placed.ring].sort().join("|"), [placed.ring]);
  const framedFor = React.useRef("");
  const pickedNow = !!selected;
  React.useEffect(() => {
    if (!searching) { setFindFrame(null); framedFor.current = ""; return; }
    if (!ringKey || findShut || (pickedNow && framedFor.current === qd)) return;
    const t = window.setTimeout(() => { framedFor.current = qd; setFindFrame(Date.now()); }, 450);
    return () => window.clearTimeout(t);
  }, [searching, ringKey, findShut, pickedNow, qd]);
  /** Ways to narrow the matches (area, type, kind, status), with counts. */
  const facets = React.useMemo<QueryFacet[]>(() => (graph && parsed && !parsed.command && placed.list.length >= 4 ? queryFacets(placed.list, parsed, graph.nodes, graph.edges, wide ? 4 : 3) : []), [graph, parsed, placed.list, wide]);
  // A phone stacks the list under the map: picking from the list brings the
  // map back on screen, or the pick and its flight happen out of sight.
  const showMap = () => {
    if (!mapEl) return;
    const r = mapEl.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) mapEl.scrollIntoView({ block: "start", behavior: reduced ? "auto" : "smooth" });
  };
  // Picking a match keeps the search: the list closes, the matches keep
  // their rings, and the count in the box (or Esc) goes back to them.
  const pickHit = (h: FindHit) => { goTo(h.id); setFindShut(true); setActive(-1); setTraceId(null); findInputRef.current?.blur(); showMap(); };
  const backToResults = () => { clearPick(); setFindShut(false); setFindFrame(Date.now()); };
  const holding = searching && findShut && placed.list.length > 0;
  React.useEffect(() => { heldFind.current = holding ? backToResults : null; });

  // Tour: fly to each one in the view's list in turn, a look at each, then
  // back to the whole site. A touch on the map, Esc or Stop ends it.
  const [tour, setTour] = React.useState<{ ids: string[]; i: number; held?: boolean } | null>(null);
  const tourIds = React.useMemo(() => {
    const seen = new Set<string>(), out: string[] = [];
    if (lensNow === "team") {
      for (const e of team ?? []) { const at = teamView?.at.get(e.id); if (at && e.node && !seen.has(at)) { seen.add(at); out.push(e.node); } }
    } else for (const it of items) if (!seen.has(it.at)) { seen.add(it.at); out.push(it.id); }
    return out.slice(0, 12);
  }, [lensNow, team, teamView, items]);
  const goToRef = React.useRef(goTo), goSiteRef = React.useRef(goSite);
  React.useEffect(() => { goToRef.current = goTo; goSiteRef.current = goSite; });
  // Each stop flies once; holding (Present) doesn't fly again.
  const tourAt = tour ? `${tour.i}|${tour.ids.join(",")}` : "";
  React.useEffect(() => {
    if (!tour) return;
    goToRef.current(tour.ids[tour.i]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tourAt]);
  React.useEffect(() => {
    if (!tour || tour.held) return;
    const t = window.setTimeout(() => {
      // Presenting holds on the last one; a tour goes back to the site.
      if (tour.i + 1 >= tour.ids.length) { if (present) setTour({ ...tour, held: true }); else { setTour(null); goSiteRef.current(); } }
      else setTour({ ...tour, i: tour.i + 1 });
    }, present ? PRESENT_STOP : TOUR_STOP);
    return () => window.clearTimeout(t);
  }, [tour, present]);
  // Present: full screen, the tour with a caption at each stop. The
  // arrows step (and hold), Space plays or holds, Esc ends it.
  const presentIds = React.useMemo(() => (tourIds.length ? tourIds : globe ? [...globe.info].filter(([, i]) => i.parentId === HUB || (i.parentId === null && i.level === 0 && i.kind !== "site")).map(([id]) => id).slice(0, 12) : []), [tourIds, globe]);
  const wasFull = React.useRef(false);
  const startPresent = () => {
    if (!presentIds.length) return;
    wasFull.current = full;
    setFull(true); setPresent(true); setExplain(false);
    setTour({ ids: presentIds, i: 0 });
  };
  const endPresent = React.useCallback(() => {
    setPresent(false); setTour(null);
    if (!wasFull.current) setFull(false);
    goSiteRef.current();
  }, []);
  const step = React.useCallback((d: number) => setTour((t) => (t ? { ...t, i: Math.max(0, Math.min(t.ids.length - 1, t.i + d)), held: true } : t)), []);
  React.useEffect(() => {
    if (!tour || !mapEl) return;
    // A touch on the map: a tour stops; Present holds where it is.
    const stop = () => { if (present) setTour((t) => (t && !t.held ? { ...t, held: true } : t)); else setTour(null); };
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (present) endPresent(); else setTour(null); return; }
      if (!present) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); e.stopPropagation(); step(1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); e.stopPropagation(); step(-1); }
      else if (e.key === " ") { e.preventDefault(); setTour((x) => (x ? { ...x, held: !x.held } : x)); }
    };
    mapEl.addEventListener("pointerdown", stop, true);
    window.addEventListener("keydown", onKey, true);
    return () => { mapEl.removeEventListener("pointerdown", stop, true); window.removeEventListener("keydown", onKey, true); };
  }, [tour, mapEl, present, endPresent, step]);
  /** A command typed in Find. */
  const runCommand = (c: MapCommand) => {
    clearFind();
    if (c.verb === "shape") setShape(c.shape);
    else if (c.verb === "apart") setApart(c.on);
    else if (c.verb === "tour") { if (tourIds.length > 1) setTour({ ids: tourIds, i: 0 }); }
    else if (c.verb === "present") startPresent();
    else if (c.verb === "reset") goSite();
    else move(c.verb);
  };
  const pickLens = (l: Lens) => { setLens(l); setShowAll(false); clearPick(); setTour(null); if (l === "team") setTeamNonce((n) => n + 1); };
  /** Enter with no row picked: fly to every match. A few folded ones are
   *  opened first so they show as themselves. */
  const flyToAll = () => {
    if (!globe || !graph) return;
    // Enter can beat the search's short wait: search what's typed now.
    const now = qd === q || !vocab ? null : parseMapQuery(q, vocab);
    const list = !now ? placed.list : (now.chips.length ? runMapQuery(now, graph.nodes, graph.edges).hits : findOnMap(q, graph.nodes, graph.edges)).filter((h) => globe.place.has(h.id));
    if (!list.length) return;
    const ids = list.map((h) => h.id);
    const folded = ids.filter((id) => { const at = globe.place.get(id)!; return at !== id && drawn.get(at)?.ref !== id; });
    if (folded.length && folded.length <= OPEN_AT_MOST) {
      setOpen((s) => { const x = new Set(s); for (const id of folded) x.add(globe.place.get(id)!); return x; });
      setFlyAll({ ids, nonce: Date.now() });
    } else setFly({ ids: [...new Set(ids.map((id) => globe.place.get(id)!))], nonce: Date.now() });
  };
  const moveActive = (to: number) => {
    setActive(to);
    const h = findRows[to];
    setTraceId(h && globe ? globe.place.get(h.id) ?? null : null);
    const box = findRef.current, row = to >= 0 ? document.getElementById(optId(to)) : null;
    if (box && row) scrollNearest(box, row, reduced);
  };

  // The point under the pointer on the map: its row in the list is marked
  // and scrolled into the list's view (never the page's).
  React.useEffect(() => {
    if (!hoverAt) return;
    for (const box of [findRef.current, listRef.current]) {
      const row = box?.querySelector<HTMLElement>(`[data-at="${CSS.escape(hoverAt)}"]`);
      if (box && row) { scrollNearest(box, row, reduced); return; }
    }
  }, [hoverAt, reduced]);

  // Watched: what you watch here and the documents you starred, ringed
  // where they sit on the map.
  const watched = React.useMemo(() => {
    if (!globe) return null;
    const out = new Set<string>();
    for (const id of [...watch, ...(starred ?? [])]) {
      const at = globe.info.has(id) ? id : globe.place.get(id);
      if (at) out.add(at);
    }
    return out.size ? out : null;
  }, [globe, watch, starred]);

  // A picture of the map: copied to paste into an email or a report (or
  // saved, where copying a picture isn't allowed). The clipboard is asked
  // while the click is still fresh, with the picture to follow.
  const takePicture = React.useCallback(() => {
    let give: (b: Blob) => void = () => {}, fail: () => void = () => {};
    const png = new Promise<Blob>((res, rej) => { give = res; fail = () => rej(new Error("No picture")); });
    let clip: Promise<void> | null = null;
    try {
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) clip = navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    } catch { clip = null; }
    clip?.catch(() => { /* saved instead, below */ });
    const save = (b: Blob) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b);
      a.download = `site-map-${new Date().toISOString().slice(0, 10)}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      setShotSaid("Picture saved to your downloads.");
    };
    setShot({ nonce: Date.now(), done: (b) => {
      if (!b) { fail(); setShotSaid("The picture didn't take. Try again."); return; }
      give(b);
      if (!clip) { save(b); return; }
      clip.then(() => setShotSaid("Picture copied. Paste it into an email or a report."), () => save(b));
    } });
  }, []);
  React.useEffect(() => {
    if (!shotSaid) return;
    const t = window.setTimeout(() => setShotSaid(null), 3200);
    return () => window.clearTimeout(t);
  }, [shotSaid]);

  // ── The phone sheet, and what lies over the map ──────────────────────
  const sheetOn = narrow && !full && !!selected && !!globe;
  const mapRoom = mapBox.h - (sheetOn ? sheetH : 0);
  const flowBar = !!flowNow && !!globe?.flowIsland && !present && mapRoom > FLOW_ROOM;
  React.useEffect(() => { if (!sheetOn && mapBox.h) setMapBaseH(mapBox.h); }, [sheetOn, mapBox.h]);
  /** On a desk the pick's card floats on the map's edge (the map keeps its
   *  width); in between it sits under the map; a phone has the sheet. */
  const floatCard = wide && !!selected && !!globe;
  const layoutKey = `${selected?.id ?? ""}|${narrow}|${wide}|${full}|${away}|${focus}|${sheetOn}|${!!backTo}|${!!keyData}|${keyShown}|${present}|${explain}|${findOpen}`;
  React.useEffect(() => {
    if (!mapEl) return;
    const measure = () => {
      setMapBox((b) => (b.w === mapEl.clientWidth && b.h === mapEl.clientHeight ? b : { w: mapEl.clientWidth, h: mapEl.clientHeight }));
      // Where each one is drawn, shifts included: the Key and the camera
      // pad sit centered on the map's height by a CSS shift, which the
      // layout offsets leave out (they put the Key 225 px low on a desk,
      // so names went under it).
      const rects: Rect[] = [];
      const m = mapEl.getBoundingClientRect();
      for (const el of mapEl.querySelectorAll<HTMLElement>("[data-avoid]")) {
        if (!el.offsetWidth || !el.offsetHeight) continue;
        const r = el.getBoundingClientRect();
        rects.push({ x: Math.round(r.left - m.left), y: Math.round(r.top - m.top), w: Math.round(r.width), h: Math.round(r.height) });
      }
      setOverlays((was) => (was.length === rects.length && was.every((r, i) => r.x === rects[i].x && r.y === rects[i].y && r.w === rects[i].w && r.h === rects[i].h) ? was : rects));
    };
    const ro = new ResizeObserver(measure);
    ro.observe(mapEl);
    mapEl.querySelectorAll("[data-avoid]").forEach((el) => ro.observe(el));
    // A card that floats in is measured again once it has landed.
    mapEl.addEventListener("animationend", measure);
    return () => { ro.disconnect(); mapEl.removeEventListener("animationend", measure); };
  }, [mapEl, layoutKey]);
  // Where Find's open results lie over the map (a desk): names and the
  // framing keep clear of them.
  React.useLayoutEffect(() => {
    const el = findRef.current;
    if (!findOpen || !wide || !el || !mapEl) { setFindRect((r) => (r ? null : r)); return; }
    const measure = () => {
      const a = el.getBoundingClientRect(), m = mapEl.getBoundingClientRect();
      const top = Math.max(0, a.top - m.top), bottom = Math.min(m.height, a.bottom - m.top);
      const next = bottom > top ? { x: Math.round(a.left - m.left), y: Math.round(top), w: Math.round(a.width), h: Math.round(bottom - top) } : null;
      setFindRect((r) => (r && next && r.x === next.x && r.y === next.y && r.w === next.w && r.h === next.h ? r : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el); ro.observe(mapEl);
    return () => ro.disconnect();
  }, [findOpen, wide, mapEl]);
  const avoid = React.useMemo(() => {
    const out = sheetOn && sheetH ? [...overlays, { x: 0, y: mapBox.h - sheetH, w: mapBox.w, h: sheetH }] : overlays;
    return findRect ? [...out, findRect] : out;
  }, [overlays, sheetOn, sheetH, mapBox, findRect]);

  // Where the crumbs go: the top-left corner, up to 8 px short of what
  // sits on the top-right (the phone's Shape, Layers and Key). Where that
  // leaves no room for Back and a name (a 320 px phone), a row under it,
  // not behind it.
  const crumbAt = React.useMemo(() => {
    let left = Infinity, below = 0;
    for (const r of overlays) if (r.y < 56 && r.x > 24) { left = Math.min(left, r.x); below = Math.max(below, r.y + r.h); }
    if (left === Infinity) return { clear: 24, top: 12 };
    return left - 20 >= 150 ? { clear: mapBox.w - left + 20, top: 12 } : { clear: 24, top: below + 8 };
  }, [overlays, mapBox.w]);

  // ── States before the map ─────────────────────────────────────────────
  if (!activeOrgId) return null;
  const shell = siteShell(deep, className);
  if (!graph) {
    // Home goes on without it (the full map says why); the team's work
    // still shows, as its own card. Marked, so Home never keeps this
    // card's height as the map's room for the next visit.
    if (graphRead.error) return team?.length ? <div data-not-loaded><TeamActivity entries={team} /></div> : null;
    return <SiteLoading holdHeight={holdHeight} className={className} />;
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

  const shown = showAll ? items : items.slice(0, 6);
  // The list under the map runs in columns on a desk (lesson 21: never a
  // tall list in a side column).
  const listCols = "space-y-0.5 @[56rem]/site:space-y-0 @[56rem]/site:grid @[56rem]/site:grid-cols-2 @[72rem]/site:grid-cols-3 @[56rem]/site:gap-x-3 @[56rem]/site:gap-y-0.5";
  const fold = full && wide && !fullList;
  /** The night map: a dark sky behind the map on a light page, only when
   *  asked for (dark mode has it anyway). */
  const nightMap = night && !deep;
  const explainLines = !explain ? [] : explainView({
    shape, apart, floors: globe.floors, lens: lensSummary(lensNow, view?.total ?? 0, items.length), glows: deep || nightMap,
    biggest: (() => {
      let best: [string, number] | undefined;
      for (const [id, i] of globe.info) if (i.parentId === HUB && i.equipment > (best?.[1] ?? 0)) best = [clean(drawn.get(id)?.label ?? ""), i.equipment];
      return best;
    })(),
    picked: selected ? clean(selected.label) : null, only: isolate ? clean(drawn.get(isolate)?.label ?? "") : null,
    watched: watched?.size ?? 0, answer: ran?.answer ?? null,
  });
  const foldButton = full && wide ? (
    <button type="button" onClick={() => setFullList((v) => !v)} aria-expanded={!fold}
      className="ml-2 inline-flex items-center gap-0.5 min-h-8 pointer-coarse:min-h-11 font-medium text-[var(--color-link)] hover:underline">
      {fold ? "Show the list" : "Hide the list"}<ChevronDown aria-hidden className={`w-4 h-4 transition-transform duration-200 motion-reduce:transition-none ${fold ? "" : "rotate-180"}`} />
    </button>
  ) : null;
  const layers = [
    ...ASPECTS[focus].map((a) => ({ id: `${focus}:${a.key}`, on: on[a.key], usual: a.on, label: a.label, title: a.title, onClick: () => toggleAspect(a.key), role: a.role as MapRole | null, hollow: a.hollow, faded: a.faded, count: on[a.key] && !a.hollow && !a.faded ? parts.find((p) => p.role === a.role)?.count : undefined })),
    { id: "names", on: names, usual: true, label: "Names", title: "Names on the map. Off, only what you pick or point at is named", onClick: () => setNames((v) => !v), role: null as MapRole | null, hollow: false, faded: false },
  ];

  // What's picked: its record, its place, what's lit under it, its ties.
  const selInfo = selected ? globe.info.get(selected.id) ?? null : null;
  const selRec = selected ? byId.get(selected.ref ?? selected.id) ?? null : null;
  const recId = selected ? selected.ref ?? selected.id : null;
  const selItems = selected ? items.filter((it) => it.id === recId || below?.has(it.at)) : [];
  const selRoll = selected && selInfo && STRUCTURAL.has(selInfo.role) ? roll.get(selected.id) ?? null : null;
  // Gaps say which kind: "it just tells me there's gaps, I can't click and
  // find out what it's talking about".
  const selGaps = gapWords(selItems);
  const selWords = selGaps && selRoll && worstSev(selRoll) === "gap" ? { text: selGaps, color: colors.gap }
    : selRoll ? { text: rollWords(selRoll), color: colors[worstSev(selRoll)] } : null;
  // A document's card says what it covers and what it governs (its status
  // and changes are in its facts); equipment lists the standards for its type.
  // An outside end of a flow isn't a record: its card says what the note
  // names and where Open goes, then what flows in and out of it.
  const isEnd = !!recId?.startsWith("end:");
  const selLines = !selected ? [] : isEnd ? pfd.hoverLines.get(recId!) ?? [] : selected.type !== "document" ? records.get(recId!) ?? [] : selRec ? reachLines(selRec, byId, reachFacts) : [];
  const selStandards = selected && selRec?.type === "asset" ? standardsFor(selRec, byId, reachFacts) : [];
  const selFlow = selected && !isEnd && selRec?.type === "asset" ? pfd.hoverLines.get(recId!) ?? [] : [];
  const chain: Crumb[] | null = selected ? chainIds.filter((id) => id !== HUB).map((id) => ({ id, label: clean(drawn.get(id)?.label ?? id) })) : null;
  const parentId = selInfo?.parentId ?? null;
  const up = parentId && parentId !== HUB ? { id: parentId, label: clean(drawn.get(parentId)?.label ?? "Up") } : { id: null, label: "Site" };
  const kindLine = selected ? [
    `${selInfo?.kindLabel ?? kindWord(selected)}${selRec?.category ? ` · ${selRec.category}` : ""}`,
    selWords?.text ?? ([selRec?.meta?.status, selRec?.meta?.rev ? `Rev ${selRec.meta.rev}` : ""].filter(Boolean).join(" · ") || (isEnd ? "" : selLines[0]) || (selInfo?.docs ? `${selInfo.docs.toLocaleString("en-US")} document${selInfo.docs === 1 ? "" : "s"}` : "")),
  ].filter(Boolean).join(" · ") : "";
  const unitCode = recId?.startsWith("cbunit:") ? recId.slice(7) : null;
  const unitDocs = unitCode ? pfd.docsFor(unitCode) : null;
  const card = (inSheet: boolean) => selected && (
    <PickedCard key={selected.id} node={selected} full={selRec} info={selInfo} lines={selLines} words={selWords} items={selItems} ties={ties} standards={selStandards}
      inSheet={inSheet} onClose={clearPick} onGo={goTo} onTrace={setTraceId}
      tools={{
        center: () => setFlyFor({ id: selected.id, nonce: Date.now() }),
        only: isolate === selected.id,
        onOnly: () => { setIsolate((x) => (x === selected.id ? null : selected.id)); setFlyFor({ id: selected.id, nonce: Date.now() }); },
        watching: watch.has(selected.ref ?? selected.id),
        onWatch: () => toggleWatch(selected.ref ?? selected.id),
        picture: takePicture,
      }}
      onNeedOpened={(key) => { const r = needs.rows.find((x) => x.key === key); if (r) needs.opened(r); }}
      needLink={(key) => needs.rows.find((x) => x.key === key)?.link ?? null}
      flow={unitCode && activeOrgId && pfd.ready ? (
        <PfdFlowSection orgId={activeOrgId} unitCode={unitCode} docs={unitDocs?.pfd ?? []} otherDocs={unitDocs?.other ?? []}
          pfds={pfd.pfdsFor(unitCode)} shown={pfd.shown.has(unitCode)} onShown={(on) => pfd.setShown(unitCode, on)}
          canVerify={canVerifyPfd(roles)} uid={uid} userName={(uid && cachedProfile(uid)?.displayName) || userEmail}
          assetOf={pfd.assetOf} flowCtx={pfd.flowCtx}
          onSaved={pfd.onSaved} onRemoved={pfd.onRemoved} />
      ) : unitCode && pfd.failed ? (
        <ErrorNote compact className="mt-3 pt-3 border-t border-[var(--color-border)]" title="Couldn't load this unit's process flow." onRetry={pfd.retry} />
      ) : selFlow.length ? (
        // A piece on a shown flow: what flows in and out of it, or why it
        // stands where it does (no hover on a phone, so the card says it).
        <p className="mt-2 text-body text-[var(--color-text-muted)] break-words">{selFlow.join(" ")}</p>
      ) : null} />
  );

  return (
    <section ref={setSectionEl} aria-label="Your site"
      className={full
        ? `@container/site fixed inset-0 z-[60] flex flex-col ${deep ? "surface-side side-panel" : "site-soft !rounded-none !border-0"} animate-[float-in_.18s_var(--ease-out-quick)_backwards] motion-reduce:animate-none`
        : `${shell} flex flex-col site-reveal`}>
      {/* Title, what's on the map (a legend you can point at), the way out
          to the full map, pause, full screen. */}
      <header className="flex flex-wrap @[36rem]/site:flex-nowrap items-start gap-x-4 gap-y-2 px-4 sm:px-5 pt-4">
        <div className="min-w-0 mr-auto @[36rem]/site:flex-1">
          <div className="flex items-center gap-1">
            <h2 className="font-display text-section font-semibold leading-tight text-[var(--color-text)] flex items-center gap-2">
              <Waypoints aria-hidden className="w-5 h-5 text-[var(--color-accent-text)]" /> Your site
            </h2>
            {/* What each part is for and how to move: one tap away, never in the way. */}
            <button type="button" onClick={() => setGuide(true)} aria-haspopup="dialog" title="How to move around and what each part is for"
              className="inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 min-w-8 pointer-coarse:min-w-11 justify-center px-1.5 @[36rem]/site:px-2 rounded-md text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              <CircleHelp aria-hidden className="w-4 h-4" />
              <span className="sr-only @[36rem]/site:not-sr-only">How it works</span>
            </button>
            {/* What you're looking at right now, in plain words. */}
            <button type="button" onClick={() => setExplain((v) => !v)} aria-pressed={explain} title="What this view shows, in a few lines"
              className={`inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 min-w-8 pointer-coarse:min-w-11 justify-center px-1.5 @[36rem]/site:px-2 rounded-md text-body font-medium hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] ${explain ? "text-[var(--color-text)] bg-[var(--color-surface-2)]" : "text-[var(--color-text-muted)]"}`}>
              <MessageSquareText aria-hidden className="w-4 h-4" />
              <span className="sr-only @[36rem]/site:not-sr-only">Explain this view</span>
            </button>
          </div>
          <p className="mt-0.5 text-body text-[var(--color-text-muted)] tabular-nums" aria-hidden>
            {parts.map((p, i) => (
              <React.Fragment key={p.role}>
                {i > 0 && <span className={i >= 3 ? "hidden @[30rem]/site:inline" : ""}> · </span>}
                <span className={`whitespace-nowrap ${i >= 3 ? "hidden @[30rem]/site:inline" : ""} ${preview === p.role ? "text-[var(--color-text)]" : ""}`}
                  onPointerEnter={(e) => { if (fine(e)) setPreview(p.role); }} onPointerLeave={() => setPreview(null)}>
                  <KindMark role={p.role} size={12} className="inline-block align-middle relative -top-px mr-1.5" />
                  <CountUp value={p.count} /> {p.noun}
                </span>
              </React.Fragment>
            ))}
          </p>
          {/* Anything the map left out or could not read, said here too
              (the full map lists every note). */}
          {graph.truncations.length > 0 && (
            <p role="status" className="mt-0.5 text-caption text-[var(--state-held-text)] break-words">
              {graph.truncations[0]}{graph.truncations.length > 1 ? ` ${(graph.truncations.length - 1).toLocaleString("en-US")} more ${graph.truncations.length === 2 ? "note" : "notes"} on the full map.` : ""}
            </p>
          )}
          {/* What's in view, read out when it changes. */}
          <p className="sr-only" aria-live="polite">{inView}</p>
        </div>
        {/* On a 320 px phone the row has to fit 254 px: tighter gaps, a
            narrower Full map, and Tour steps aside (Present does the same
            walk, full screen, with captions). */}
        <div className="flex items-center gap-1.5 @[30rem]/site:gap-2 shrink-0">
          <Link href="/graph" className={`${heroQuiet} @max-[30rem]/site:px-2.5`} title="The full map: every link, paths between things, insights">
            Full map <ArrowUpRight aria-hidden className="w-4 h-4" />
          </Link>
          {tourIds.length > 1 && (
            <button type="button" onClick={() => setTour((t) => (t ? null : { ids: tourIds, i: 0 }))} aria-pressed={!!tour}
              aria-label={tour ? `Stop the tour (${tour.i + 1} of ${tour.ids.length})` : "Tour: fly to each one in the list"}
              title={tour ? "Stop the tour" : "Fly to each one in the list, one after another"}
              className={`${heroQuiet} @max-[30rem]/site:!px-0 @max-[30rem]/site:w-10 @max-[30rem]/site:pointer-coarse:w-11 ${tour || !presentIds.length ? "" : "@max-[20rem]/site:hidden"}`}>
              {tour ? <Square aria-hidden className="w-4 h-4" /> : <Route aria-hidden className="w-4 h-4" />}
              <span className="hidden @[30rem]/site:inline tabular-nums">{tour ? `${tour.i + 1} of ${tour.ids.length}` : "Tour"}</span>
            </button>
          )}
          {presentIds.length > 0 && !present && (
            <button type="button" onClick={startPresent} aria-label="Present: full screen, each one in turn with a caption"
              title="Full screen, each one in turn with a caption. Arrows step, Space holds, Esc ends"
              className={`${heroQuiet} @max-[36rem]/site:!px-0 @max-[36rem]/site:w-10 @max-[36rem]/site:pointer-coarse:w-11`}>
              <MonitorPlay aria-hidden className="w-4 h-4" />
              <span className="hidden @[36rem]/site:inline">Present</span>
            </button>
          )}
          {!reduced && (
            <button type="button" onClick={() => { if (play) setPlay(false); else { setPlay(true); setSpin((n) => n + 1); } }}
              aria-label={play ? "Pause: stop the map turning" : "Play: turn the map slowly"}
              title={play ? "Pause: stop the map turning" : "Play: turn the map slowly"} className={`${heroQuiet} !px-0 w-10 pointer-coarse:w-11`}>
              {play ? <Pause aria-hidden className="w-4 h-4" /> : <Play aria-hidden className="w-4 h-4" />}
            </button>
          )}
          <button type="button" onClick={() => setFull((f) => !f)} className={`${heroQuiet} !px-0 w-10 pointer-coarse:w-11`}
            aria-label={full ? "Leave full screen" : "Full screen"} title={full ? "Leave full screen (Esc)" : "Full screen"}>
            {full ? <Minimize2 aria-hidden className="w-4 h-4" /> : <Maximize2 aria-hidden className="w-4 h-4" />}
          </button>
        </div>
      </header>
      {/* What the map is drawn around, and its layers: one click each. */}
      <div className={`px-4 sm:px-5 pt-2 w-full ${present ? "hidden" : "flex"} flex-wrap items-center gap-x-3 gap-y-2`}>
        {/* Named, so the view's Documents and Projects aren't taken for the
            layer switches of the same name. */}
        <span aria-hidden className="hidden @[30rem]/site:inline -mr-1 text-caption font-medium text-[var(--color-text-faint)]">View by</span>
        <Segmented label="View the map by" value={focus} onPick={switchFocus} stack
          className="grid grid-cols-4 w-full @[30rem]/site:inline-flex @[30rem]/site:w-auto"
          options={FOCI.map((f) => ({ key: f.key, label: f.label, icon: FOCUS_ICON[f.key], short: f.key === "document" ? "Docs" : undefined }))} />
        <div role="group" aria-label="Show on the map" className="hidden @[30rem]/site:flex flex-wrap items-center gap-1.5">
          <span aria-hidden className="mr-0.5 text-caption font-medium text-[var(--color-text-faint)]">Layers</span>
          {layers.slice(0, -1).map((l) => <LayerToggle key={l.id} {...l} />)}
          <span aria-hidden className="w-px h-5 bg-[var(--color-border)] mx-0.5" />
          <LayerToggle {...layers[layers.length - 1]} />
        </div>
        {/* Collapsed or Expanded: every group closed (its name says what it
            holds; tap to open it), or every piece on the map. */}
        <Segmented label="What the map shows inside each group" value={nest} onPick={setNest} className="grid grid-cols-2 w-full @[30rem]/site:inline-flex @[30rem]/site:w-auto"
          options={NEST_OPTIONS} />
        <div className="hidden @[30rem]/site:flex items-center gap-1.5 @[56rem]/site:ml-auto">
          {/* Pull apart: any shape, the areas slid out for more room. */}
          <button type="button" aria-pressed={apart} onClick={() => setApart((a) => !a)} title={apart ? "Put the areas back together" : "Pull the areas apart, for more room between things"}
            className={`inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 px-2.5 rounded-full border text-body font-medium shadow-[var(--shadow-xs)] ${apart ? "border-[var(--color-text)] bg-[var(--color-surface-2)] text-[var(--color-text)]" : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"}`}>
            <ApartGlyph className="w-4 h-4" /> Pull apart
          </button>
          <ShapeMenu shape={shape} onShape={setShape} apart={apart} onApart={setApart} night={night} onNight={deep ? null : setNight} />
        </div>
      </div>

      <div className={`mt-3 flex flex-col min-h-0 ${full ? "flex-1" : ""}`}>
        {/* The map: the panel's whole width. On a desk what it lights and
            Find sit in a row above it and its list runs under it in columns;
            on a phone they follow it, as before. */}
        <div ref={setMapEl} style={{ "--sheet-peek": sheetOn ? `${sheetPeek || 136}px` : "0px" } as React.CSSProperties}
          className={`@container/map relative min-w-0 scroll-mt-2 order-1 @[56rem]/site:order-2 ${full ? "flex-1 min-h-[45dvh]" : "h-[max(360px,min(calc(360px+var(--sheet-peek)),calc(100dvh-128px)))] sm:h-[max(440px,min(calc(440px+var(--sheet-peek)),calc(100dvh-128px)))] @[56rem]/site:h-[600px]"} ${nightMap ? "dark text-[var(--color-text)]" : ""}`}>

          {!(mapNear || full) ? <span aria-hidden className="site-loading absolute inset-4 rounded-xl" /> : (
          <Suspense fallback={<span aria-hidden className="site-loading absolute inset-4 rounded-xl" />}>
            <SiteMap3D
              globe={globe} frame={frame} refit={refit} flyTo={fly} tone={deep || nightMap ? "dark" : "light"}
              isolate={isolate} watched={watched} camera={cam} capture={shot} tilt={SHAPE_TILT[shape]}
              selectedId={selected?.id ?? null}
              lights={view?.lights} lightSev={view?.lightSev} rippleOrder={lensNow === "team" ? undefined : view?.ripple}
              arrivals={lensNow === "team" && teamView ? { key: `team:${teamNonce}:${teamView.ripple.join(",")}`, ids: teamView.ripple } : null}
              pins={lensNow === "team"}
              found={searching && placed.ring.size ? placed.ring : null} traceId={traceId}
              frameFound={findFrame} sideRoom={findOpen && wide && findRect ? { right: mapBox.w - findRect.x, bottom: findRect.y + findRect.h } : floatCard ? { right: CARD_ROOM, bottom: mapBox.h } : null}
              meta={meta} labels={names} motion={play} play={play} spin={spin} entrance={assemble}
              subject={SUBJECT[focus]} ties={graph.edges} badges={badges} avoid={avoid} nest={nest}
              preview={preview} viewInset={(sheetOn ? sheetH : 0) + (flowBar ? 72 : 0)} showcase
              onSelect={onSelect} onBadge={(n) => { if (selected?.id !== n.id) onSelect(n); setSheetAll((x) => ({ id: n.id, n: (x?.n ?? 0) + 1 })); }} onOpen={onOpen} onHoverChange={setHoverAt} onAway={setAway}
              flowPlay={flowPlay} flowReplay={flowReplay} onFlow={setFlowNow}
            />
          </Suspense>
          )}
          {/* Where you are: the pick's chain, Back; or the way back to the
              whole site once the view has moved off it. */}
          <MapCrumbs chain={chain} back={backTo ? { id: backTo.id, label: backTo.label } : null} onBack={goBack}
            onCrumb={(id) => select(id)} onSite={goSite} whole={!selected && away} onWhole={() => setRefit((r) => r + 1)} narrow={narrow} clear={crumbAt.clear} top={crumbAt.top} />
          {/* A unit's process flow on its island: where the trace runs from
              now, Pause, Run again; Beta and Unverified beside it. */}
          {flowBar && flowNow && (
            <div className="absolute left-0 z-20 flex justify-center pointer-events-none" style={{ right: floatCard ? CARD_ROOM : 0, bottom: (sheetOn ? sheetH : 0) + 12 }}>
              <FlowTraceBar now={flowNow} label={(id) => clean(drawn.get(id)?.label ?? id)} checked={!!islandUnit && pfdsChecked(pfd.pfdsFor(islandUnit))}
                playing={flowPlay} reduced={reduced} onPlay={setFlowPlay} onReplay={() => { setFlowPlay(true); setFlowReplay((n) => n + 1); }} />
            </div>
          )}
          {/* The flow's layout being worked out (a moment, once per unit). */}
          {flowPending && !present && mapRoom > FLOW_ROOM && (
            <div className="absolute left-0 z-20 flex justify-center pointer-events-none" style={{ right: floatCard ? CARD_ROOM : 0, bottom: (sheetOn ? sheetH : 0) + 12 }}>
              <p role="status" className="inline-flex items-center gap-2 max-w-[calc(100%-24px)] h-10 px-3 rounded-xl border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-surface)_92%,transparent)] backdrop-blur-sm shadow-[var(--shadow-xs)] text-body text-[var(--color-text-muted)]">
                <Loader2 aria-hidden className="w-4 h-4 shrink-0 animate-spin motion-reduce:animate-none" />
                <span className="truncate">Laying out the flow so no lines cross</span>
              </p>
            </div>
          )}
          {flowFailed && !present && (
            <div className="absolute left-0 z-20 flex justify-center" style={{ right: floatCard ? CARD_ROOM : 0, bottom: (sheetOn ? sheetH : 0) + 12 }}>
              <p role="alert" className="inline-flex flex-wrap items-center gap-x-2 max-w-[calc(100%-24px)] min-h-10 px-3 py-1 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-xs)] text-body text-[var(--color-text)]">
                Couldn&apos;t lay out this flow.
                <button type="button" onClick={() => { setLayFailed(null); setLayTry((n) => n + 1); }} className="inline-flex items-center min-h-8 pointer-coarse:min-h-11 font-medium text-[var(--color-link)] hover:underline">Try again</button>
              </p>
            </div>
          )}
          {/* On a phone the layers are one picker on the map's corner, the
              way map apps do it, not rows of chips above it. */}
          <div data-avoid className="absolute right-3 top-3 z-20 flex items-start gap-2 @[30rem]/site:hidden">
            <ShapeMenu shape={shape} onShape={setShape} apart={apart} onApart={setApart} night={night} onNight={deep ? null : setNight} compact />
            <LayersPicker items={layers} />
            {keyData && <KeyPicker data={keyData} />}
          </div>
          {/* The color key, on the edge across from the camera pad: what
              each color and symbol is, for what this view draws. */}
          {keyData && !present && !explain && (
            <div data-avoid className="absolute left-3 top-1/2 -translate-y-1/2 z-20 hidden @[30rem]/site:block">
              {keyShown ? (
                <div role="region" aria-label="Color key"
                  className="w-48 overflow-y-auto overscroll-contain rounded-xl border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-surface)_92%,transparent)] backdrop-blur-sm shadow-[var(--shadow-xs)] p-2.5"
                  style={{ maxHeight: Math.max(160, Math.min(460, (mapBox.h || 600) - 150)) }}>
                  <div className="flex items-center gap-1 -mt-1 -mr-1.5">
                    <p className="flex-1 text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">Key</p>
                    <button type="button" onClick={() => { setKeyOn(false); setKeyOverFlow(false); }} aria-label="Fold the key away" title="Fold the key away"
                      className={`w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
                      <ChevronLeft aria-hidden className="w-4 h-4" />
                    </button>
                  </div>
                  <MapKeyBody data={keyData} />
                </div>
              ) : (
                <button type="button" onClick={() => { setKeyOn(true); setKeyOverFlow(true); }} aria-label="Show the color key" title="What each color and symbol is"
                  className="site-chip pointer-events-auto">
                  <KeySwatches data={keyData} />
                  <span className="text-body font-medium text-[var(--color-text)]">Key</span>
                </button>
              )}
            </div>
          )}
          {/* The camera pad: turn, tilt, zoom, straight down, the whole site,
              a picture. A desk only (fingers have the gestures). */}
          {!present && !(findOpen && wide) && (
            <div data-avoid role="group" aria-label="Move the camera"
              className={`absolute top-1/2 -translate-y-1/2 z-20 hidden @[30rem]/site:flex flex-col gap-1 p-1 rounded-xl border border-[var(--color-border)] bg-[color-mix(in_srgb,var(--color-surface)_88%,transparent)] backdrop-blur-sm shadow-[var(--shadow-xs)] ${floatCard ? "right-[364px]" : "right-3"}`}>
              {([
                ["in", ZoomIn, "Zoom in"], ["out", ZoomOut, "Zoom out"], null,
                ["left", RotateCcw, "Turn left"], ["right", RotateCw, "Turn right"],
                ["up", ChevronUp, "Look from higher"], ["down", ChevronDown, "Look from lower"], null,
                ["top", ArrowDownToDot, "Look straight down"], ["fit", Scan, "The whole site in view"],
              ] as Array<[CameraMove, LucideIcon, string] | null>).map((b, k) => b ? (
                <button key={b[0]} type="button" onClick={() => move(b[0])} aria-label={b[2]} title={b[2]}
                  className={`w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
                  {React.createElement(b[1], { "aria-hidden": true, className: "w-4 h-4" })}
                </button>
              ) : <span key={`s${k}`} aria-hidden className="mx-1.5 h-px bg-[var(--color-border)]" />)}
              <span aria-hidden className="mx-1.5 h-px bg-[var(--color-border)]" />
              <button type="button" onClick={takePicture} aria-label="Copy a picture of the map" title="Copy a picture of the map, to paste into an email or a report"
                className={`w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
                <ImageDown aria-hidden className="w-4 h-4" />
              </button>
            </div>
          )}
          {/* What this view shows, in a few lines. */}
          {explain && !present && (
            <div data-avoid role="note" aria-label="This view"
              className={`absolute left-3 top-14 z-20 w-[min(380px,calc(100%-24px))] rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 shadow-[var(--shadow-card)] animate-[float-in_.16s_var(--ease-out-quick)_backwards] motion-reduce:animate-none`}>
              <div className="flex items-start gap-2">
                <p className="flex-1 text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">This view</p>
                <button type="button" onClick={() => setExplain(false)} aria-label="Close" className={`-mt-1.5 -mr-1.5 w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
                  <X aria-hidden className="w-4 h-4" />
                </button>
              </div>
              <ul className="mt-1 space-y-1.5">
                {explainLines.map((l) => <li key={l} className="text-body text-[var(--color-text)]">{l}</li>)}
              </ul>
            </div>
          )}
          {/* Only this: say so, and the way back. */}
          {isolate && !present && (
            <div data-avoid className="absolute left-1/2 -translate-x-1/2 bottom-16 z-20 flex items-center gap-1 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] pl-3 pr-1 py-1 shadow-[var(--shadow-card)]">
              <FocusIcon aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
              <span className="text-body font-medium text-[var(--color-text)] whitespace-nowrap max-w-[50vw] truncate">Only {clean(drawn.get(isolate)?.label ?? "this")}</span>
              <button type="button" onClick={() => setIsolate(null)} className="ml-1 h-8 pointer-coarse:h-11 px-3 rounded-full text-body font-medium text-[var(--color-link)] hover:underline">Show everything</button>
            </div>
          )}
          {/* Present: a caption for each stop, and the controls. */}
          {present && tour && (() => {
            const id = tour.ids[tour.i];
            const it = items.find((x) => x.id === id);
            const n = byId.get(id) ?? drawn.get(id);
            const at = globe.place.get(id) ?? id;
            const inf = globe.info.get(at);
            const title = clean(it?.title ?? n?.label ?? "");
            const line = it?.detail ?? (meta.get(id) ?? records.get(id) ?? []).slice(0, 2).join(" · ");
            return (
              <div data-avoid className="absolute inset-x-3 bottom-3 z-30 flex justify-center pointer-events-none">
                <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] px-4 py-3 shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))] animate-[settle_.2s_var(--ease-fluid)_backwards] motion-reduce:animate-none" key={id}>
                  <p className="flex items-center gap-1.5 text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">
                    {inf && <KindMark role={inf.role} icon={inf.icon} size={14} />}
                    <span className="truncate">{inf?.kindLabel ?? (n ? kindWord(n) : "")}</span>
                    <span className="ml-auto tabular-nums normal-case tracking-normal">{tour.i + 1} of {tour.ids.length}</span>
                  </p>
                  <h3 className="mt-0.5 font-display text-title font-semibold leading-tight text-[var(--color-text)] break-words">{title}</h3>
                  {line && <p className="mt-1 flex items-start gap-2 text-reading text-[var(--color-text-muted)]">{it && <span aria-hidden className="mt-2 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />}<span className="min-w-0 break-words">{line}</span></p>}
                  <div className="mt-2.5 flex items-center gap-2">
                    <button type="button" onClick={() => step(-1)} disabled={tour.i === 0} className={`${heroQuiet} disabled:opacity-50`}><ChevronLeft aria-hidden className="w-4 h-4" /> Back</button>
                    <button type="button" onClick={() => setTour((t) => (t ? { ...t, held: !t.held } : t))} className={heroQuiet} aria-label={tour.held ? "Play" : "Hold here"}>
                      {tour.held ? <Play aria-hidden className="w-4 h-4" /> : <Pause aria-hidden className="w-4 h-4" />}<span className="hidden @[30rem]/site:inline">{tour.held ? "Play" : "Hold"}</span>
                    </button>
                    <button type="button" onClick={() => step(1)} disabled={tour.i >= tour.ids.length - 1} className={`${heroQuiet} disabled:opacity-50`}>Next <ChevronRight aria-hidden className="w-4 h-4" /></button>
                    <button type="button" onClick={endPresent} className={`${heroQuiet} ml-auto`}><X aria-hidden className="w-4 h-4" /> End</button>
                  </div>
                  <p className="mt-1.5 hidden @[36rem]/site:block text-caption text-[var(--color-text-faint)]">Arrows step · Space holds · Esc ends</p>
                </div>
              </div>
            );
          })()}
          {/* A picture was copied (or saved). */}
          <p role="status" aria-live="polite" className={`absolute left-1/2 -translate-x-1/2 top-3 z-30 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] px-3.5 py-1.5 text-body font-medium text-[var(--color-text)] shadow-[var(--shadow-card)] transition-opacity duration-150 ${shotSaid ? "opacity-100" : "opacity-0 pointer-events-none"}`}>{shotSaid ?? ""}</p>
          {/* The Team view: who worked where, a face on each place (the
              newest there), landing as its light arrives. */}
          {lensNow === "team" && teamView && team && (() => {
            const seen = new Set<string>();
            const pins: Array<{ at: string; e: TeamEntry }> = [];
            for (const e of team) { const at = teamView.at.get(e.id); if (at && !seen.has(at) && pins.length < 8) { seen.add(at); pins.push({ at, e }); } }
            return pins.map(({ at, e }, k) => (
              <button key={`${teamNonce}:${at}`} type="button" data-map-pin data-at={at} onClick={() => goTo(e.node!)}
                aria-label={`${teamName(e)} ${e.verb} ${e.label ?? ""}`.trim()} title={`${teamName(e)} ${e.verb} ${e.label ?? ""}, ${whenWords(e.at)}`}
                style={{ opacity: 0 }} className="absolute left-0 top-0 z-[15] pointer-coarse:p-2 transition-opacity duration-150">
                <span style={{ animationDelay: `${reduced ? 0 : Math.max(0, arrivalLands(k) - 140)}ms` }}
                  className="flex items-center gap-1.5 rounded-full pl-0.5 pr-2.5 py-0.5 bg-[var(--color-surface)] ring-1 ring-[var(--color-border-strong)] shadow-[var(--shadow-card)] animate-[pin-land_.36s_var(--ease-fluid)_backwards] motion-reduce:animate-none">
                  <UserAvatar uid={e.who.uid} name={e.who.name} email={e.who.email} size={24} />
                  <span className="text-caption font-semibold text-[var(--color-text)] whitespace-nowrap">{teamName(e).split(" ")[0]}</span>
                  {e.bad && <span aria-hidden className="w-2 h-2 rounded-full bg-[var(--state-overdue)]" />}
                </span>
              </button>
            ));
          })()}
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
          {/* The two numbers worth watching; each opens its view. They are
              about the whole site, so they step aside while a thing is picked. */}
          <div className={`absolute left-3 bottom-3 z-10 flex flex-wrap gap-2 pointer-events-none transition-opacity duration-200 ${selected ? "opacity-0 invisible" : ""}`}>
            {facts.tiedPct !== null && (
              <button type="button" data-avoid onClick={() => { setLens("gaps"); setShowAll(false); clearPick(); }}
                className="site-chip pointer-events-auto" title="Unit and equipment documents tied to their unit or equipment (site-wide and comparison documents are left out). Show the gaps">
                <span className="hidden @[26rem]/site:inline-flex"><TiedRing pct={facts.tiedPct} /></span>
                <span className="text-left leading-tight"><span className="block text-caption text-[var(--color-text-muted)]">Documents tied</span>
                  <span className="block text-body font-semibold tabular-nums text-[var(--color-text)]"><CountUp value={facts.tiedPct} />%</span></span>
              </button>
            )}
            <button type="button" data-avoid onClick={() => { setLens("week"); setShowAll(false); clearPick(); }}
              className="site-chip pointer-events-auto" title="Documents changed in the last 7 days. Show them">
              <span className="text-left leading-tight"><span className="block text-caption text-[var(--color-text-muted)]">Changed this week</span>
                <span className="block text-body font-semibold tabular-nums text-[var(--color-text)]"><CountUp value={facts.week.length} /></span></span>
              <span className="hidden @[26rem]/site:inline-flex"><Sparkline values={facts.spark} width={64} height={24} color="var(--color-current)" fill ariaLabel={`Changes per day this week: ${facts.spark.join(", ")}`} /></span>
            </button>
          </div>
          <p aria-hidden data-avoid className={`absolute bottom-3 z-10 text-caption text-[var(--color-text-faint)] hidden ${present ? "" : "@[46rem]/map:block"} pointer-events-none ${floatCard && !present ? "right-[364px]" : "right-3"}`}>
            {selected ? "Esc steps up a level · drag to turn it any way · scroll to dive in" : "Point at anything to trace it · drag to turn it any way · scroll to dive in"}
          </p>
          {/* A phone: the pick's card is a sheet over the map's foot. */}
          {sheetOn && selected && !present && (
            <PhoneSheet title={clean(selected.label)} kindLine={kindLine} up={up.label} openAll={sheetAll?.id === selected.id ? sheetAll.n : 0} lower={sheetLower}
              onUp={() => (up.id ? select(up.id) : goSite())}
              href={(selRec ?? selected).href} onClose={clearPick} mapH={mapBox.h} deep={deep} reduced={reduced} onHeight={setSheetH} onPeek={setSheetPeek}>
              {card(true)}
            </PhoneSheet>
          )}
          {/* A desk: the pick's card floats on the map's right edge, so the
              map keeps its width; names and bubbles keep clear of it. */}
          {floatCard && !present && (
            <div data-avoid className={`absolute right-3 top-3 z-20 w-[340px] max-h-[calc(100%-24px)] overflow-y-auto overscroll-contain rounded-xl border p-3 shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))] animate-[float-in_.16s_var(--ease-out-quick)_backwards] motion-reduce:animate-none border-[var(--color-border)] bg-[var(--color-surface)]`}>
              {card(false)}
            </div>
          )}
        </div>

        {/* What the map lights, and Find. */}
        <div className={`order-2 @[56rem]/site:order-1 relative z-30 border-t @[56rem]/site:border-t-0 border-[var(--color-border)] p-3 sm:p-4 pb-2 @[56rem]/site:px-5 @[56rem]/site:pt-0 @[56rem]/site:pb-3 ${present ? "hidden" : "flex"} flex-col @[56rem]/site:flex-row @[56rem]/site:items-center gap-2.5 @[56rem]/site:gap-4`}>
          <span aria-hidden className="hidden @[56rem]/site:inline -mr-2.5 text-caption font-medium text-[var(--color-text-faint)]">Light up</span>
          <Segmented label="What the map lights" value={lensNow} onPick={pickLens}
            className="grid grid-cols-2 @[30rem]/site:grid-cols-4 w-full @[56rem]/site:flex @[56rem]/site:w-auto"
            options={[
              ...LENSES.map((l) => ({ key: l.key as Lens, label: l.label, count: views?.[l.key].total ?? 0, dot: LENS_DOT[l.key](colors) })),
              ...(teamView && team ? [{
                key: "team" as Lens, label: "Team", count: teamView.total, wide: true, dot: colors.changed,
                extra: <span aria-hidden className="flex -space-x-2 mr-0.5">{[...new Map(team.map((e) => [e.who.uid ?? e.who.email ?? e.id, e])).values()].slice(0, 3).map((e) => (
                  <UserAvatar key={e.id} uid={e.who.uid} name={e.who.name} email={e.who.email} size={24} className="ring-2 ring-[var(--color-surface-2)]" />
                ))}</span>,
              }] : []),
            ]} />
          <div className="relative @[56rem]/site:ml-auto @[56rem]/site:w-[min(360px,36%)]">
            <label className="relative block">
              <span className="sr-only">Find on the map: a tag, a drawing, or a sentence like pumps in crude</span>
              <Search aria-hidden className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-faint)] pointer-events-none" />
              <input ref={findInputRef} value={q} onChange={(e) => { setQ(e.target.value); setActive(-1); setFindAll(false); setFindShut(false); }}
                onFocus={() => { setFindFocus(true); setFindShut(false); }} onBlur={() => setFindFocus(false)}
                placeholder="Find, or say it: pumps in crude" type="search" enterKeyHint="search" autoComplete="off"
                role="combobox" aria-expanded={findOpen} aria-controls={`${findId}-list`} aria-autocomplete="list"
                aria-activedescendant={findOpen && active >= 0 ? optId(active) : undefined}
                onKeyDown={(e) => {
                  if (e.key === "ArrowDown" && searching) { e.preventDefault(); moveActive(Math.min(active + 1, findRows.length - 1)); }
                  else if (e.key === "ArrowUp" && searching) { e.preventDefault(); moveActive(Math.max(active - 1, -1)); }
                  else if (e.key === "Enter" && searching) {
                    e.preventDefault();
                    const c = (qd === q ? parsed : vocab ? parseMapQuery(q, vocab) : null)?.command;
                    if (c) runCommand(c);
                    else if (active >= 0 && findRows[active]) pickHit(findRows[active]);
                    // One match: straight to it.
                    else if (qd === q && placed.list.length === 1) pickHit(placed.list[0]);
                    else flyToAll();
                  }
                  else if (e.key === "Escape" && q) { e.preventDefault(); clearFind(); }
                }}
                className={`w-full h-11 pl-10 ${holding ? (placed.list.length > 999 ? "pr-[9rem] pointer-coarse:pr-[9.5rem]" : "pr-[8rem] pointer-coarse:pr-[8.5rem]") : "pr-11"} rounded-lg border border-[var(--color-border-control)] bg-[var(--color-surface)] text-reading text-[var(--color-text)] placeholder:text-[var(--color-text-faint)] [&::-webkit-search-cancel-button]:hidden`} />
              {/* Picked one: the search stays, its count takes you back. */}
              {holding && (
                <button type="button" onClick={backToResults} aria-label={`Back to the ${placed.list.length.toLocaleString("en-US")} found`} title="Back to the results (Esc)"
                  className="group absolute right-10 pointer-coarse:right-12 top-1/2 -translate-y-1/2 h-9 pointer-coarse:h-11 px-0.5 grid place-items-center rounded-full">
                  {/* The pill is small; the tap area is the field's full height. */}
                  <span className="h-7 pointer-coarse:h-8 px-2.5 inline-flex items-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface-2)] text-caption font-semibold text-[var(--color-text)] tabular-nums whitespace-nowrap group-hover:border-[var(--color-border-strong)]">
                    {placed.list.length.toLocaleString("en-US")} found
                  </span>
                </button>
              )}
              {q && (
                <button type="button" onClick={clearFind} aria-label="Clear the search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-md text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
                  <X aria-hidden className="w-4 h-4" />
                </button>
              )}
            </label>
            {/* Focused and empty: what it understands, from your own site. */}
            {findFocus && !q && examples.length > 0 && (
              <div className="pt-2 @[56rem]/site:pt-0 @[56rem]/site:absolute @[56rem]/site:right-0 @[56rem]/site:top-full @[56rem]/site:mt-1.5 @[56rem]/site:w-[420px] @[56rem]/site:max-w-[70vw] @[56rem]/site:rounded-xl @[56rem]/site:border @[56rem]/site:border-[var(--color-border)] @[56rem]/site:bg-[var(--color-surface)] @[56rem]/site:p-2 @[56rem]/site:shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))]">
                <p className="px-1 pb-1 text-caption font-medium text-[var(--color-text-muted)]">Type a tag, or say what you want. Try:</p>
                <div className="flex flex-wrap gap-1.5">
                  {examples.map((ex) => (
                    <button key={ex} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setFind(ex)}
                      className="inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 px-3 rounded-full border border-[var(--color-border)] text-body font-medium text-[var(--color-text)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-surface-2)]">
                      <Sparkles aria-hidden className="w-3.5 h-3.5 text-[var(--color-text-faint)]" />{ex}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {/* Found: right under the box (over the map on a desk). */}
            {findOpen && (
              <div ref={findRef} className="pt-2 @[56rem]/site:pt-1.5 @[56rem]/site:absolute @[56rem]/site:right-0 @[56rem]/site:top-full @[56rem]/site:mt-1.5 @[56rem]/site:w-[360px] @[56rem]/site:max-w-[70vw] @[56rem]/site:max-h-[400px] @[56rem]/site:overflow-y-auto @[56rem]/site:overscroll-contain @[56rem]/site:rounded-xl @[56rem]/site:border @[56rem]/site:border-[var(--color-border)] @[56rem]/site:bg-[var(--color-surface)] @[56rem]/site:p-2 @[56rem]/site:shadow-[var(--shadow-md,0_8px_24px_rgba(15,23,42,.12))]">
                {/* What it understood: each part a chip you can take off. */}
                {parsed && parsed.chips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 px-1 pb-2" aria-label="Understood as">
                    {parsed.chips.map((c) => (
                      <span key={c.key} className="inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 pl-2.5 pr-0.5 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)]">
                        {CHIP_ROLE[c.kind] && <KindMark role={CHIP_ROLE[c.kind]!} size={12} />}
                        {c.label}
                        <button type="button" onClick={() => setFind(dropChip(qd, c))} aria-label={`Take off ${c.label}`}
                          className="w-7 h-7 pointer-coarse:w-10 pointer-coarse:h-10 grid place-items-center rounded-full text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
                          <X aria-hidden className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {/* A command: Enter does it. */}
                {parsed?.command && (
                  <button type="button" onClick={() => runCommand(parsed.command!)}
                    className={`w-full flex items-center gap-2.5 rounded-lg px-2.5 py-2 min-h-11 text-left text-body font-medium text-[var(--color-text)] ${tint}`}>
                    <Sparkles aria-hidden className="w-4 h-4 text-[var(--color-accent-text)]" />
                    <span className="flex-1">{commandWords(parsed.command)}</span>
                    <kbd className="text-caption text-[var(--color-text-faint)]">Enter</kbd>
                  </button>
                )}
                {!parsed?.command && <p aria-live="polite" className="px-1 pb-1.5 text-body text-[var(--color-text-muted)] tabular-nums">
                  {ran?.answer ? <span className="text-[var(--color-text)] font-medium">{ran.answer}{placed.away ? ` ${placed.away.toLocaleString("en-US")} not in this view.` : ""}</span> : placed.list.length ? [
                    placed.drawnN ? `${placed.drawnN.toLocaleString("en-US")} on the map` : "",
                    placed.folded ? `${placed.folded.toLocaleString("en-US")} folded` : "",
                    placed.away ? `${placed.away.toLocaleString("en-US")} not in this view` : "",
                  ].filter(Boolean).join(" · ") : placed.away ? `None in this view (${placed.away.toLocaleString("en-US")} in other views).` : qd.trim().length >= 2 ? "Nothing on the map by that name." : " "}
                </p>}
                {/* Ways to narrow it, with how many each keeps: a tap adds
                    the words to the sentence. */}
                {facets.length > 0 && (
                  <div role="group" aria-label="Narrow it down" className="flex items-center gap-1.5 px-1 pb-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,#000_calc(100%-28px),transparent)] pr-6">
                    <span aria-hidden className="shrink-0 text-caption font-medium text-[var(--color-text-faint)] mr-0.5">Narrow</span>
                    {facets.slice(0, wide ? 10 : 6).map((f) => (
                      <button key={`${f.kind}:${f.label}`} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setFind(`${qd.trim()} ${f.words}`)}
                        aria-label={`Narrow to ${f.label}: ${f.n.toLocaleString("en-US")}`}
                        className="shrink-0 inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 px-2.5 rounded-full border border-dashed border-[var(--color-border-strong)] text-body font-medium text-[var(--color-text)] hover:border-solid hover:bg-[var(--color-surface-2)]">
                        {FACET_ROLE[f.kind] && <KindMark role={FACET_ROLE[f.kind]!} size={12} />}
                        <span className="max-w-[11rem] truncate">{f.label}</span>
                        <span className="text-caption text-[var(--color-text-muted)] tabular-nums">{f.n.toLocaleString("en-US")}</span>
                      </button>
                    ))}
                  </div>
                )}
                <ul id={`${findId}-list`} role="listbox" aria-label="Found on the map" className="space-y-0.5">
                  {findRows.map((h, i, all) => {
                    // The answer line says what they all are: no need to
                    // say it again on every row.
                    const sameWhy = all.length > 1 && all.every((x) => x.why === all[0].why);
                    const at = globe.place.get(h.id)!;
                    const role = TYPE_ROLE[h.type];
                    const icon = h.type === "asset" ? equipmentIcon(byId.get(h.id)) : null;
                    return (
                      <li key={h.id} id={optId(i)} role="option" aria-selected={i === active} data-at={at}
                        onClick={() => pickHit(h)}
                        onPointerEnter={(e) => { if (fine(e)) setTraceId(at); }} onPointerLeave={() => setTraceId(null)}
                        className={`flex items-start gap-2.5 cursor-pointer rounded-lg px-2.5 py-2 min-h-11 ${i === active || hoverAt === at ? tint : hoverTint}`}>
                        {role && <KindMark role={role} icon={icon} size={14} className="mt-1" />}
                        <span className="min-w-0">
                          <span className="block text-body font-medium text-[var(--color-text)] truncate">{h.label}</span>
                          {(!sameWhy || (at !== h.id && drawn.get(at)?.ref !== h.id)) && (
                            <span className="block text-caption text-[var(--color-text-muted)] truncate">{sameWhy ? "" : h.why}{at !== h.id && drawn.get(at)?.ref !== h.id ? `${sameWhy ? "" : " · "}in ${clean(drawn.get(at)?.label ?? "")}` : ""}</span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {placed.list.length > FIND_ROWS && (
                  <button type="button" onClick={() => setFindAll((v) => !v)} className="mt-1 px-2.5 min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
                    {findAll ? "Show fewer" : `Show all ${placed.list.length.toLocaleString("en-US")}`}
                  </button>
                )}
                {/* A question, or a sentence the map can't answer: Intelligence
                    reads the documents themselves. */}
                {!parsed?.command && qd.trim().length >= 2 && (parsed?.question || (!placed.list.length && qd.trim().split(/\s+/).length >= 2)) && (
                  <Link href={`/assistant?q=${encodeURIComponent(qd.trim())}`}
                    className={`mt-1 flex items-center gap-2.5 rounded-lg px-2.5 py-2 min-h-11 text-body font-medium text-[var(--color-link)] ${hoverTint}`}>
                    <MessageSquareText aria-hidden className="w-4 h-4 shrink-0" />
                    <span className="min-w-0 truncate">Ask Intelligence: &ldquo;{qd.trim()}&rdquo;</span>
                    <ArrowUpRight aria-hidden className="w-4 h-4 shrink-0 ml-auto" />
                  </Link>
                )}
              </div>
            )}
          </div>
        </div>

        {/* The view's list (or the pick's card between a phone and a desk). */}
        {!(findOpen && !wide) && !present && (
          <div ref={listRef} className={`order-3 border-t border-[var(--color-border)] px-3 sm:px-4 @[56rem]/site:px-5 pt-3 ${fold ? "pb-2" : "pb-3"} ${full ? "max-h-[32dvh] overflow-y-auto" : ""}`}>
            {selected && !sheetOn && !floatCard ? (
              card(false)
            ) : lensNow === "team" && teamView && team ? (
              <>
                <p className="px-1 pb-1.5 text-body text-[var(--color-text-muted)]">{lensSummary("team", teamView.total, teamView.total - teamView.offMap)}{foldButton}</p>
                {!fold && <><ul className={listCols}>
                  {team.map((e) => {
                    const at = teamView.at.get(e.id);
                    return (
                      <li key={e.id}>
                        {at ? (
                          <button type="button" onClick={() => { goTo(e.node!); showMap(); }} data-at={at}
                            onPointerEnter={(ev) => { if (fine(ev)) setTraceId(at); }} onPointerLeave={() => setTraceId(null)}
                            onFocus={() => setTraceId(at)} onBlur={() => setTraceId(null)}
                            className={`w-full text-left rounded-lg px-2.5 py-2 min-h-11 ${hoverAt === at ? tint : hoverTint}`}>
                            <TeamRow e={e} size={28} onLabel={() => {}} />
                          </button>
                        ) : <div className="px-2.5 py-2"><TeamRow e={e} size={28} /></div>}
                      </li>
                    );
                  })}
                </ul>
                <Link href="/activity" className="mt-1 inline-flex items-center gap-0.5 px-2.5 min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
                  All activity<ChevronRight aria-hidden className="w-4 h-4" />
                </Link></>}
              </>
            ) : (
              <>
                <p className="px-1 pb-1.5 text-body text-[var(--color-text-muted)]">{lensSummary(lensNow, view?.total ?? 0, items.length)}{foldButton}</p>
                {!fold && <><ul className={listCols}>
                  {shown.map((it) => (
                    <li key={`${it.id}:${it.needKey ?? ""}`}>
                      <button type="button" onClick={() => { goTo(it.id); showMap(); }} data-at={it.at}
                        onPointerEnter={(e) => { if (fine(e)) setTraceId(it.at); }} onPointerLeave={() => setTraceId(null)}
                        onFocus={() => setTraceId(it.at)} onBlur={() => setTraceId(null)}
                        className={`group w-full flex items-start gap-2.5 text-left rounded-lg px-2.5 py-2 min-h-11 ${hoverAt === it.at ? tint : hoverTint}`}>
                        <span aria-hidden className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />
                        <span className="min-w-0">
                          <span className="block text-body font-medium text-[var(--color-text)] truncate">{it.title}</span>
                          <span className="block text-caption text-[var(--color-text-muted)] truncate">{it.detail}</span>
                          {it.where && <span className="block text-caption text-[var(--color-text-muted)] line-clamp-2 break-words" title={`Filed in ${it.where}`}>Filed in {it.where}</span>}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
                {items.length > 6 && (
                  <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 px-2.5 min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
                    {showAll ? "Show fewer" : `Show all ${items.length.toLocaleString("en-US")}`}
                  </button>
                )}</>}
              </>
            )}
          </div>
        )}
      </div>
      {guide && <MapGuide onClose={() => setGuide(false)} team={!!(teamView && team)} pfd={pfd.ready} />}
    </section>
  );
}

/** Each view's color on its switch: the color it lights things in. */
const LENS_DOT: Record<Exclude<Lens, "team">, (c: LensColors) => string> = {
  needs: (c) => c.late, week: (c) => c.changed, gaps: (c) => c.gap, work: (c) => c.out,
};
/** The mark on a Find chip: the kind of thing it narrows to. */
const CHIP_ROLE: Partial<Record<QueryChip["kind"], MapRole>> = { area: "area", type: "asset", project: "project", library: "library", status: "status" };
const FACET_ROLE: Partial<Record<QueryFacet["kind"], MapRole>> = { area: "area", type: "asset", status: "status" };

/** What a typed command does, in words (Enter does it). */
function commandWords(c: MapCommand): string {
  switch (c.verb) {
    case "shape": return `Change the shape to ${SHAPES.find((s) => s.key === c.shape)?.label ?? c.shape}`;
    case "apart": return c.on ? "Pull the areas apart" : "Put the areas back together";
    case "tour": return "Start the tour";
    case "present": return "Present the map";
    case "reset": return "Show the whole site again";
    case "fit": return "Fit the whole site in view";
    case "top": return "Look straight down";
    case "side": return "Look from the side";
    default: return "Do it";
  }
}

/** Explain this view: what the map shows right now, in a few lines. */
function explainView(v: { shape: MapShapeName; apart?: boolean; glows: boolean; floors: Array<{ label: string }>; lens: string; biggest?: [string, number]; picked: string | null; only: string | null; watched: number; answer: string | null }): string[] {
  const sh = SHAPES.find((s) => s.key === v.shape)!;
  const floors = v.floors.map((f) => { const [w, n] = f.label.split(" · "); return n ? `${n} ${w.toLowerCase()}` : w.toLowerCase(); });
  const out = [`${sh.label} shape${v.apart ? ", pulled apart" : ""}. ${sh.hint.replace(/: /, ", ")}.`];
  if (floors.length) out.push(`From the top: ${floors.length > 1 ? `${floors.slice(0, -1).join(", ")} and ${floors[floors.length - 1]}` : floors[0]}.`);
  if (v.biggest && v.biggest[1] > 0) out.push(`Most equipment: ${v.biggest[0]} (${v.biggest[1].toLocaleString("en-US")}).`);
  out.push(v.lens);
  out.push(`Red is late, amber is your turn or a gap, blue is news. What's lit ${v.glows ? "glows" : "is ringed"} in its color.`);
  if (v.answer) out.push(`Find: ${v.answer}`);
  if (v.only) out.push(`Only ${v.only} is shown. Show everything brings the rest back.`);
  else if (v.picked) out.push(`Picked: ${v.picked}. Esc steps up a level.`);
  if (v.watched) out.push(`${v.watched.toLocaleString("en-US")} watched (dashed ring).`);
  return out;
}

/** Each shape's silhouette, small, for its menu. */
function ShapeGlyph({ shape, className = "w-4 h-4" }: { shape: MapShapeName; className?: string }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const };
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={className}>
      {shape === "tower" && <><ellipse cx="8" cy="3.5" rx="3" ry="1.2" {...p} /><ellipse cx="8" cy="8" rx="4.8" ry="1.6" {...p} /><ellipse cx="8" cy="12.8" rx="6.3" ry="1.9" {...p} /></>}
      {shape === "flat" && <><ellipse cx="8" cy="8.5" rx="6.8" ry="3.6" {...p} /><ellipse cx="8" cy="8.5" rx="4.2" ry="2.2" {...p} /><circle cx="8" cy="8.5" r="0.9" fill="currentColor" /></>}
      {shape === "ball" && <><circle cx="8" cy="8" r="6.3" {...p} /><ellipse cx="8" cy="8" rx="6.3" ry="2.2" {...p} /><path d="M8 1.7v12.6" {...p} /></>}
      {shape === "vase" && <path d="M5.5 1.8h5M6.2 1.8c0 2.2-3.7 3.6-3.7 7.2 0 3 2.4 5.2 5.5 5.2s5.5-2.2 5.5-5.2c0-3.6-3.7-5-3.7-7.2" {...p} />}
    </svg>
  );
}

/** Pull apart's mark: four slices pulled away from the middle. */
function ApartGlyph({ className = "w-4 h-4" }: { className?: string }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={className}>
      <path d="M7 1.5A5.5 5.5 0 0 0 1.5 7H7Z" {...p} /><path d="M9 1.5A5.5 5.5 0 0 1 14.5 7H9Z" {...p} />
      <path d="M7 14.5A5.5 5.5 0 0 1 1.5 9H7Z" {...p} /><path d="M9 14.5A5.5 5.5 0 0 0 14.5 9H9Z" {...p} />
    </svg>
  );
}

/** A switch row in the shape menu (Pull apart, Night map). */
function MenuSwitch({ on, onToggle, icon, label, hint, compact }: { on: boolean; onToggle: () => void; icon: React.ReactNode; label: string; hint: string; compact: boolean }) {
  return (
    <button type="button" aria-pressed={on} onClick={onToggle}
      className={`w-full flex items-start gap-2.5 px-2.5 py-2 min-h-11 rounded-lg text-left ${hoverTint}`}>
      {icon}
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-[var(--color-text)]">{label}</span>
        {!compact && <span className="block text-caption text-[var(--color-text-muted)]">{hint}</span>}
      </span>
      <span aria-hidden className={`mt-0.5 shrink-0 w-9 h-5 rounded-full p-0.5 transition-colors motion-reduce:transition-none ${on ? "bg-[var(--color-main)]" : "bg-[var(--color-border-strong)]"}`}>
        <span className={`block w-4 h-4 rounded-full bg-[#fff] shadow-sm transition-transform motion-reduce:transition-none ${on ? "translate-x-4" : ""}`} />
      </span>
    </button>
  );
}

/** The map's shape, pulled apart or not, and the night map: one small
 *  menu. The points glide to the new shape; the choice is remembered. */
/** The map's phone corner: Shape, Layers and Key side by side on a 320 px
 *  phone. Narrower sides than a page button, no chevron; still 44 px tall
 *  on touch. */
const mapChip = heroQuietCompact;

function ShapeMenu({ shape, onShape, apart, onApart, night, onNight, compact = false }: {
  shape: MapShapeName; onShape: (s: MapShapeName) => void; apart: boolean; onApart: (on: boolean) => void; night: boolean; onNight: ((on: boolean) => void) | null; compact?: boolean;
}) {
  const { open, box, toggle, close, maxHeight } = useMapMenu();
  const now = SHAPES.find((s) => s.key === shape)!;
  return (
    // On a phone the menu hangs from the map's corner (both buttons), not
    // from this button, so it stays on screen; its rows are one line.
    <div ref={box} className={compact ? "" : "relative"}>
      <button type="button" aria-expanded={open} aria-haspopup="true" onClick={toggle} title="The map's shape: tower, flat, ball or vase, and pull apart"
        className={compact ? mapChip : "inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 pl-2 pr-2 rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] shadow-[var(--shadow-xs)] hover:bg-[var(--color-surface-2)]"}
        aria-label={`Shape: ${now.label}`}>
        <ShapeGlyph shape={shape} />
        {compact ? "Shape" : <><span className="text-[var(--color-text-muted)]">Shape</span> {now.label}{apart ? ", apart" : ""}</>}
        {!compact && <ChevronDown aria-hidden className={`w-4 h-4 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />}
      </button>
      {open && (
        <div style={compact ? { maxHeight } : undefined}
          className={`${mapMenuBox} z-40 ${compact ? "w-60 overflow-y-auto overscroll-contain" : "w-72"} max-w-[calc(100vw-3rem)] p-1`}>
          <div role="radiogroup" aria-label="The map's shape">
            {SHAPES.map((s) => (
              <button key={s.key} type="button" role="radio" aria-checked={s.key === shape} onClick={() => { onShape(s.key); close(); }}
                className={`w-full flex items-start gap-2.5 px-2.5 py-2 min-h-11 rounded-lg text-left ${s.key === shape ? tint : hoverTint}`}>
                <ShapeGlyph shape={s.key} className="w-5 h-5 mt-0.5 shrink-0 text-[var(--color-text)]" />
                <span className="min-w-0">
                  <span className="block text-body font-medium text-[var(--color-text)]">{s.label}</span>
                  {!compact && <span className="block text-caption text-[var(--color-text-muted)]">{s.hint}</span>}
                </span>
                {s.key === shape && <Check aria-hidden className="w-4 h-4 ml-auto mt-0.5 shrink-0 text-[var(--color-text)]" />}
              </button>
            ))}
          </div>
          <div aria-hidden className="my-1 h-px bg-[var(--color-border)]" />
          <MenuSwitch on={apart} onToggle={() => onApart(!apart)} compact={compact} label="Pull apart"
            hint="Any shape, each area slid out from the middle, for more room"
            icon={<ApartGlyph className="w-5 h-5 mt-0.5 shrink-0 text-[var(--color-text)]" />} />
          {onNight && (
            <MenuSwitch on={night} onToggle={() => onNight(!night)} compact={compact} label="Night map"
              hint="A dark sky behind the map, so what's lit glows"
              icon={<Moon aria-hidden className="w-5 h-5 mt-0.5 shrink-0 text-[var(--color-text)]" />} />
          )}
        </div>
      )}
    </div>
  );
}

/** The guide's rows: a word, and what it does. */
function GuideRows({ rows }: { rows: Array<[string, string]> }) {
  return (
    <dl className="grid grid-cols-[5.5rem_1fr] sm:grid-cols-[7.5rem_1fr] gap-x-3 gap-y-2">
      {rows.map(([k, v]) => (
        <React.Fragment key={k}>
          <dt className="text-body font-medium text-[var(--color-text)]">{k}</dt>
          <dd className="text-body text-[var(--color-text-muted)]">{v}</dd>
        </React.Fragment>
      ))}
    </dl>
  );
}

/** How to move around the map and what each part is for, in a line each.
 *  Opened from "How it works" beside the title. */
function MapGuide({ onClose, team, pfd = false }: { onClose: () => void; team: boolean; pfd?: boolean }) {
  const coarse = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const move: Array<[string, string]> = coarse ? [
    ["Drag", "Turn it any way, even upside down"],
    ["Pinch", "Dive in toward that spot"],
    ["Two fingers", "Slide it"],
    ["Tap", "What it is and what needs you there"],
    ["Double-tap", "On empty space: the whole site again"],
  ] : [
    ["Drag", "Turn it any way, even upside down"],
    ["Scroll", "Dive in toward the pointer"],
    ["Right-drag", "Slide it (or Shift and drag)"],
    ["Click", "What it is and what needs you there"],
    ["Double-click", "Opens its page. On empty space: the whole site"],
  ];
  const parts: Array<[string, string]> = [
    ["Light up", "Which list the map lights. The list runs under the map."],
    ["Needs you", "What's late or waiting on you, and where. Start here."],
    ["This week", "What changed in the last 7 days."],
    ["Gaps", "Equipment with no documents, and unit or equipment documents not tied yet. Site-wide documents (codes, standards, safety) and other facilities' documents are never gaps. Fix these so search and packages find the right drawings."],
    ["Bubbles", "\u201c3 need you\u201d, \u201c26 gaps\u201d: tap one to see each thing it counts. A gap's Tie it opens it on the Full map to link it."],
    ["In work", "Drafts and checked-out files, and who has them."],
    ...(team ? [["Team", "Where your team worked lately, and who did what."] as [string, string]] : []),
    ["Tour", "Flies to each one in the list and opens its card. Touch the map or Esc to stop."],
    ["Present", "Full screen, each one in turn with a big caption. Arrows step, Space holds, Esc ends."],
    ["Find", "A tag or drawing number, or say it: \u201cpumps in crude\u201d, \u201cdrafts changed this week\u201d, \u201cchecked out\u201d. What it understood shows as chips; take one off to widen it. Words like \u201cflatten\u201d or \u201ctour\u201d are commands. A question goes on to Intelligence."],
    ["Shape", "Tower, Flat, Ball or Vase: the same site moved into another shape. Ball is an orb: the site in the middle, each floor a shell round it. The menu also has the night map."],
    ["Pull apart", "On when the map opens: each area moved out like a slice, in any shape, for more room between things. Press it to put the areas back together."],
    ["Collapsed", "Only the top of each group, each saying what it holds (\u201cCrude Unit \u00b7 88 equipment\u201d). Tap one to open all of it. A search opens the group its matches are in."],
    ["Expanded", "Everything, every piece in every group. From far it is small marks; come closer or tap a group to read it."],
    ["Sizes", "Everything on one floor is drawn the same size, small enough for all of it to fit, and near the size of what it sits under: equipment stands in rows under its type. A group is never shown in part: it is closed or all there. Turning the map changes nothing."],
    ["Pause", "The map turns slowly from the start. It holds while you point at, pick or move something, and picks up again by itself. Pause stops it; Play starts it again."],
    ...(coarse ? [] : [["Camera", "The buttons on the map's right edge: zoom, turn, tilt, straight down, the whole site, and a picture to paste into an email."] as [string, string]]),
    ["Explain", "Beside the title: what this view shows, in a few lines."],
    ["Only this", "On a picked thing's card: only its branch, the rest set aside. Show everything brings it back."],
    ["Watch", "On the card: a dashed ring marks it on the map. Your starred documents are ringed too."],
    ...(pfd ? ([
      ["Process flow", "Beta. On an operating area's card when its PFD is in the library. The app reads the drawing's lines, arrows and tags. The flow shows on a switch, labelled Unverified until it is checked."],
      ["Its layout", "With the switch on, the area's equipment is laid out the way the process runs, as one picture. Equipment with no line read stands where the drawing has it, a spare by its pump. A piece not on the drawing stands by the nearest tag of its kind: a guess, and its card says so."],
      ["Its lines", "Straight, in the drawing's stream colors, no two crossing. A line that could only cross another is drawn as two short ends that say where it goes and comes from (to E-101, from P-101). Lines to storage, other units and equipment not in the registry end in points of their own: tap one to go there. A closed or out-of-service line is dotted and never traced."],
      ["Its trace", "Runs from where the flow comes in and splits where the flow splits. On a phone the camera follows it. Pick a piece to trace what it feeds, or a line's end to trace what feeds it. Pause stops it; Run again starts it over."],
      ["Who checks", "Engineers, managers, admins and document control check each flow against the drawing, one at a time."],
    ] as Array<[string, string]>) : []),
    ["View by", "Areas, Equipment, Documents or Projects: what the floors are built around."],
    ["Layers", "Turn equipment types, documents, projects and names on or off."],
    ["Key", "What each color and symbol is, for this view. Each equipment type has its own color."],
  ];
  const kinds: MapRole[] = ["area", "type", "asset", "document", "library", "folder", "status", "project"];
  const names: Record<string, string> = { area: "Operating areas", type: "Equipment types", asset: "Equipment", document: "Documents", library: "Libraries", folder: "Folders, as the library files them", status: "Document status", project: "Projects" };
  const equipment: MapIcon[] = ["pump", "compressor", "exchanger", "heater", "column", "tank", "vessel", "reactor", "filter", "valve"];
  return (
    <Modal onClose={onClose} size="md" labelledBy="map-guide-title">
      <ModalHeader icon={CircleHelp} title={<span id="map-guide-title">How the map works</span>} onClose={onClose} />
      <ModalBody className="space-y-5">
        <section>
          <h3 className="text-caption font-semibold uppercase tracking-wide text-[var(--color-text-faint)] mb-2">Move around</h3>
          <GuideRows rows={move} />
        </section>
        <section>
          <h3 className="text-caption font-semibold uppercase tracking-wide text-[var(--color-text-faint)] mb-2">What each part is for</h3>
          <GuideRows rows={parts} />
        </section>
        <section>
          <h3 className="text-caption font-semibold uppercase tracking-wide text-[var(--color-text-faint)] mb-2">What you&apos;re looking at</h3>
          <p className="text-body text-[var(--color-text-muted)]">Each floor has its own color, and each thing its own symbol. The same color and symbol mean the same kind of thing everywhere:</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
            {kinds.map((k) => (
              <li key={k} className="inline-flex items-center gap-1.5 text-body text-[var(--color-text)]">
                <KindMark role={k} size={16} /> {names[k]}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-body text-[var(--color-text-muted)]">Equipment shows what it is:</p>
          <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5">
            {equipment.map((ic) => (
              <li key={ic} className="inline-flex items-center gap-1.5 text-body text-[var(--color-text)]">
                <KindMark role="asset" icon={ic} size={16} /> {SYMBOLS[ic].label}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-body text-[var(--color-text-muted)]">A ring is a group: it holds what&apos;s on the floor below it, with their symbol inside.</p>
        </section>
        <section>
          <h3 className="text-caption font-semibold uppercase tracking-wide text-[var(--color-text-faint)] mb-2">Bubbles</h3>
          <p className="text-body text-[var(--color-text-muted)]">A bubble beside a point counts what&apos;s inside it. &ldquo;3 need you&rdquo; means three things under it are late or waiting on you. The other views say &ldquo;changed&rdquo;, &ldquo;gaps&rdquo; or &ldquo;in work&rdquo;.</p>
          <p className="mt-2 text-body text-[var(--color-text-muted)]">Red and amber are only ever status: red is late, amber is your turn or a gap, blue is news. What&apos;s lit gets a ring in its color (a soft glow on the night map).</p>
        </section>
      </ModalBody>
    </Modal>
  );
}

/** Scroll a list box (never the page) so a row is in view. */
function scrollNearest(box: HTMLElement, row: HTMLElement, reduced: boolean) {
  const rb = row.getBoundingClientRect(), bb = box.getBoundingClientRect();
  const to = rb.top < bb.top ? box.scrollTop + rb.top - bb.top - 4 : rb.bottom > bb.bottom ? box.scrollTop + rb.bottom - bb.bottom + 4 : null;
  if (to !== null) box.scrollTo({ top: to, behavior: reduced ? "auto" : "smooth" });
}

/** A piece of equipment's symbol (a pump, a column), as the map draws it. */
function equipmentIcon(n: GraphNode | undefined): MapIcon | null {
  return n ? iconForCategory(categoryOf(n.label, n.sub, n.category)) : null;
}

function kindWord(n: GraphNode): string {
  return n.type === "document" ? "Document" : n.type === "asset" ? (n.category ?? "Equipment") : n.type === "unit" ? "Operating area" : n.type === "project" ? "Project" : "On the map";
}

/** A row of choices with a marker that slides to the one you pick
 *  (sliding marker, from the side menu reel): what the map is drawn
 *  around, and what it lights. Wraps to two rows on a narrow phone. */
function Segmented<K extends string>({ label, value, options, onPick, className, stack = false }: {
  label: string; value: K; onPick: (k: K) => void; className: string;
  options: Array<{ key: K; label: string; icon?: LucideIcon; count?: number; short?: string; wide?: boolean; extra?: React.ReactNode; dot?: string }>;
  /** On a phone: icon over a short word, four across in one row. */
  stack?: boolean;
}) {
  const wrap = React.useRef<HTMLDivElement | null>(null);
  const [mark, setMark] = React.useState<{ x: number; y: number; w: number; h: number } | null>(null);
  React.useLayoutEffect(() => {
    const place = () => {
      const el = wrap.current?.querySelector<HTMLButtonElement>(`[data-key="${value}"]`);
      setMark(el ? { x: el.offsetLeft, y: el.offsetTop, w: el.offsetWidth, h: el.offsetHeight } : null);
    };
    place();
    const ro = new ResizeObserver(place);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [value, options.length]);
  // A radio group has one tab stop, the chosen one (the first when none
  // is), and the left and right arrows move along and pick.
  const stop = options.some((o) => o.key === value) ? value : options[0]?.key;
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const next = options[(i + d + options.length) % options.length].key;
    onPick(next);
    wrap.current?.querySelector<HTMLButtonElement>(`[data-key="${next}"]`)?.focus();
  };
  return (
    <div ref={wrap} role="radiogroup" aria-label={label}
      className={`relative items-center gap-0.5 p-0.5 rounded-lg border border-[var(--color-border-strong)] bg-[color-mix(in_srgb,var(--color-surface-2)_80%,transparent)] ${className}`}>
      {mark && <span aria-hidden className="absolute top-0 left-0 rounded-md bg-[var(--color-surface)] ring-1 ring-[var(--color-border-strong)] shadow-[var(--shadow-xs)] transition-[transform,width,height] duration-200 ease-out motion-reduce:transition-none"
        style={{ transform: `translate(${mark.x}px, ${mark.y}px)`, width: mark.w, height: mark.h }} />}
      {options.map((o, i) => {
        const Icon = o.icon;
        const now = value === o.key;
        return (
          <button key={o.key} type="button" role="radio" aria-checked={now} data-key={o.key} tabIndex={o.key === stop ? 0 : -1} onClick={() => onPick(o.key)} onKeyDown={(e) => onKey(e, i)}
            className={`relative min-w-0 whitespace-nowrap inline-flex items-center justify-center rounded-md font-semibold transition-colors ${o.wide ? "col-span-full" : ""} ${stack
              ? "flex-col gap-0.5 h-12 pointer-coarse:h-12 px-1 text-caption @[30rem]/site:flex-row @[30rem]/site:gap-1.5 @[30rem]/site:h-8 @[30rem]/site:pointer-coarse:h-11 @[30rem]/site:px-3 @[30rem]/site:text-body"
              : "shrink-0 gap-1.5 h-8 pointer-coarse:h-11 px-3 text-body"} ${now ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
            {Icon && <Icon aria-hidden className={`w-4 h-4 transition-transform duration-200 motion-reduce:transition-none ${now ? "scale-110" : ""}`} />}
            {o.extra}
            {o.short ? <><span className="@[30rem]/site:hidden">{o.short}</span><span className="hidden @[30rem]/site:inline">{o.label}</span></> : o.label}
            {/* Color shows what's on: the chosen one's count sits in its
                color; the others carry a small dot of theirs. */}
            {!!o.count && (o.dot ? (
              <span className={`inline-flex items-center gap-1 tabular-nums text-caption font-semibold rounded-full transition-[background-color,box-shadow,padding] duration-200 motion-reduce:transition-none ${now ? "px-1.5 py-px text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}
                style={now ? { background: `color-mix(in srgb, ${o.dot} 22%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${o.dot} 55%, transparent)` } : undefined}>
                {!now && <span aria-hidden className="w-2 h-2 rounded-full" style={{ background: o.dot }} />}
                {o.count.toLocaleString("en-US")}
              </span>
            ) : <span className="tabular-nums text-caption font-medium text-[var(--color-text-muted)]">{o.count.toLocaleString("en-US")}</span>)}
          </button>
        );
      })}
    </div>
  );
}

/** A switch's knob. On, a layer shows the mark of the kind it puts on the
 *  map (the same mark as on the map and in the count line); Names keeps
 *  the ink knob with its check. Off, an empty ring. */
function Knob({ on, role, hollow, faded }: { on: boolean; role: MapRole | null; hollow?: boolean; faded?: boolean }) {
  if (on && role) {
    return (
      <span aria-hidden className="grid place-items-center shrink-0 w-[18px] h-[18px] animate-pop motion-reduce:animate-none">
        <KindMark role={role} size={14} hollow={hollow} faded={faded} />
      </span>
    );
  }
  return (
    <span aria-hidden className={`grid place-items-center shrink-0 w-[18px] h-[18px] rounded-full transition-colors duration-150 motion-reduce:transition-none ${on ? "bg-[var(--color-main)] text-[#fff]" : "ring-1 ring-inset ring-[var(--color-border-strong)]"}`}>
      {on && <Check className="w-3 h-3 ui-check-draw" strokeWidth={3} />}
    </span>
  );
}

type LayerItem = { id: string; on: boolean; usual: boolean; label: string; title: string; onClick: () => void; role: MapRole | null; hollow?: boolean; faded?: boolean; count?: number };

/** A layer that switches on and off in one click: a quiet pill whose knob
 *  shows what it draws when it's on. */
function LayerToggle({ on, label, title, onClick, role, hollow, faded, count }: LayerItem) {
  return (
    <button type="button" aria-pressed={on} title={title} onClick={onClick}
      className={`inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 pl-1.5 pr-2.5 rounded-full border text-body font-medium transition-[background-color,border-color,color,box-shadow] duration-150 active:scale-[0.98] ${on
        ? "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] shadow-[var(--shadow-xs)]"
        : "border-[var(--color-border)] bg-transparent text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:border-[var(--color-border-strong)]"}`}>
      <Knob on={on} role={role} hollow={hollow} faded={faded} />
      {label}
      {on && !!count && <span className="tabular-nums text-caption font-medium text-[var(--color-text-muted)]">{count.toLocaleString("en-US")}</span>}
    </button>
  );
}

/** The layers as one picker (a phone): "Layers", then the same one-click
 *  switches in a small panel that stays open while you flip them. */
/** The color key's rows (owner, Dec 8: "i dont see a legend for color site
 *  unit equipment etc etc"): the kinds this view draws, each equipment type
 *  in its own color, a ring for a group, and what the lit colors mean. */
/** A phone: the key behind a button on the map's corner, beside Layers. */
function KeyPicker({ data }: { data: KeyData }) {
  const { open, box, toggle, maxHeight } = useMapMenu();
  return (
    <div ref={box} className="relative @[30rem]/site:hidden">
      <button type="button" aria-expanded={open} onClick={toggle} className={mapChip} aria-label="Color key" title="What each color and symbol is">
        <KeyDots data={data} />
        Key
      </button>
      {open && (
        <div role="region" aria-label="Color key"
          style={{ maxHeight }}
          className={`${mapMenuBox} z-30 w-60 max-w-[calc(100vw-3rem)] overflow-y-auto overscroll-contain p-3`}>
          <MapKeyBody data={data} />
        </div>
      )}
    </div>
  );
}

function LayersPicker({ items }: { items: LayerItem[] }) {
  const { open, box, toggle, maxHeight } = useMapMenu();
  // Changed from how the view starts: the dot says the map isn't showing
  // its usual layers.
  const off = items.filter((i) => i.on !== i.usual).length;
  return (
    // Hangs from the map's corner like Shape, not from this button: from
    // the button it would run off the left edge of a 320 px phone.
    <div ref={box} className="@[30rem]/site:hidden">
      <button type="button" aria-expanded={open} onClick={toggle} className={mapChip}
        aria-label={off ? `Layers, ${off} changed` : "Layers"} title={off ? `${off} layer${off === 1 ? "" : "s"} changed` : "What the map shows"}>
        {/* A changed layer shows as a small dot on the icon: the button
            keeps its width on a 320 px phone. */}
        <span aria-hidden className="relative inline-flex">
          <Layers className="w-4 h-4" />
          {off > 0 && <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-[var(--color-main)] ring-2 ring-[var(--color-surface)]" />}
        </span>
        Layers
      </button>
      {open && (
        <div role="group" aria-label="Show on the map" style={{ maxHeight }}
          className={`${mapMenuBox} z-30 w-64 max-w-[calc(100vw-3rem)] overflow-y-auto overscroll-contain p-1`}>
          {items.map((i, n) => (
            <React.Fragment key={i.id}>
              {n === items.length - 1 && <div aria-hidden className="my-1 h-px bg-[var(--color-border)]" />}
              <button type="button" aria-pressed={i.on} title={i.title} onClick={i.onClick}
                className={`w-full flex items-center gap-2.5 px-2.5 min-h-11 rounded-lg text-left text-body font-medium text-[var(--color-text)] ${hoverTint}`}>
                <Knob on={i.on} role={i.role} hollow={i.hollow} faded={i.faded} />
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

/** The picked thing's card as a phone sheet over the map's foot. Peek: up
 *  a level, Open, close; the name; its kind and first fact. Tap the grab
 *  bar or the name for all of it (85% of the map); swipe down to go back
 *  to the peek, and again to let go. */
function PhoneSheet({ title, kindLine, up, onUp, href, onClose, mapH, deep, reduced, onHeight, onPeek, openAll = 0, lower = 0, children }: {
  title: string; kindLine: string; up: string; onUp: () => void; href: string; onClose: () => void;
  mapH: number; deep: boolean; reduced: boolean; onHeight: (px: number) => void;
  /** Its head's height (what it takes when not opened all the way). */
  onPeek?: (px: number) => void;
  /** Each new number opens the sheet all the way (a tapped bubble asked
   *  for the list). */
  openAll?: number;
  /** Each new number steps the sheet down to its head (the map behind it
   *  just changed: a process flow turned on). */
  lower?: number; children: React.ReactNode;
}) {
  const [all, setAll] = React.useState(openAll > 0);
  const [seenOpen, setSeenOpen] = React.useState(openAll);
  if (openAll !== seenOpen) { setSeenOpen(openAll); if (openAll > 0) setAll(true); }
  const [seenLower, setSeenLower] = React.useState(lower);
  if (lower !== seenLower) { setSeenLower(lower); setAll(false); }
  const [closing, setClosing] = React.useState(false);
  const [drag, setDrag] = React.useState(0);
  const head = React.useRef<HTMLDivElement | null>(null);
  const [peekH, setPeekH] = React.useState(136);
  React.useEffect(() => {
    const el = head.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPeekH(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const h = all ? Math.max(peekH, Math.round(mapH * 0.85)) : peekH;
  React.useEffect(() => { onHeight(h); }, [h, onHeight]);
  React.useEffect(() => { onPeek?.(peekH); }, [peekH, onPeek]);
  React.useEffect(() => () => onHeight(0), [onHeight]);
  // Out over 180 ms, then let go (at once with reduced motion; a timer in
  // case the transition never reports its end).
  const close = () => { if (reduced) onClose(); else setClosing(true); };
  React.useEffect(() => {
    if (!closing) return;
    const t = window.setTimeout(onClose, 240);
    return () => window.clearTimeout(t);
  }, [closing, onClose]);

  // Swipe on the grab bar or the name: down past 48 px (or fast) closes,
  // up opens it all; a tap toggles.
  const g = React.useRef<{ y0: number; t0: number; moved: boolean } | null>(null);
  const dragged = React.useRef(false);
  const swipe = {
    onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      g.current = { y0: e.clientY, t0: e.timeStamp, moved: false };
      e.currentTarget.setPointerCapture?.(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
      const s = g.current;
      if (!s) return;
      const dy = e.clientY - s.y0;
      if (Math.abs(dy) > 6) s.moved = true;
      if (s.moved) setDrag(Math.max(0, dy));
    },
    onPointerUp: (e: React.PointerEvent<HTMLElement>) => {
      const s = g.current;
      g.current = null;
      setDrag(0);
      if (!s || !s.moved) return;
      dragged.current = true;
      const dy = e.clientY - s.y0, v = dy / Math.max(1, e.timeStamp - s.t0);
      if (dy > 48 || v > 0.5) { if (all) setAll(false); else close(); }
      else if (dy < -48 || v < -0.5) setAll(true);
    },
    onPointerCancel: () => { g.current = null; setDrag(0); },
  };
  const toggle = () => { if (dragged.current) { dragged.current = false; return; } setAll((a) => !a); };
  const word = openWord(href);

  return (
    <section aria-label={`${title}: details`}
      onTransitionEnd={(e) => { if (closing && e.target === e.currentTarget && e.propertyName === "translate") onClose(); }}
      className={`absolute inset-x-0 bottom-0 z-30 flex flex-col bg-[var(--color-surface)] border-t border-[var(--color-border)] rounded-t-xl ${deep ? "shadow-none" : "shadow-[0_-8px_24px_rgba(15,23,42,.08)]"} transition-[height,translate] ease-[cubic-bezier(0.2,0,0,1)] starting:translate-y-full motion-reduce:transition-none`}
      style={{ height: h, translate: closing ? "0 100%" : drag ? `0 ${drag}px` : undefined, transitionDuration: closing ? "180ms" : drag ? "0ms" : "220ms" }}>
      <div ref={head} className="shrink-0">
        <button type="button" onClick={toggle} {...swipe} aria-expanded={all} aria-label={all ? "Show less" : "Show all of it"}
          className="w-full h-11 grid place-items-center touch-none cursor-grab active:cursor-grabbing">
          <span aria-hidden className="block w-9 h-1 rounded-full bg-[var(--color-border-strong)]" />
        </button>
        <div className="flex items-center gap-2 px-2">
          <button type="button" onClick={onUp} aria-label={`Up to ${up}`} title={`Up to ${up}`}
            className={`ui-press inline-flex items-center gap-1 h-11 max-w-[45%] min-w-0 pl-1.5 pr-2.5 rounded-lg text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
            <ChevronLeft aria-hidden className="w-4 h-4 shrink-0" /><span className="truncate">{up}</span>
          </button>
          <span className="flex-1" />
          {href && href !== "#" && (
            <Link href={href} className={`${heroQuiet} !h-11`} aria-label={word} title={word}>Open <ArrowUpRight aria-hidden className="w-4 h-4" /></Link>
          )}
          <button type="button" onClick={close} aria-label="Close"
            className={`shrink-0 w-11 h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
            <X aria-hidden className="w-4 h-4" />
          </button>
        </div>
        {/* The name and kind line swipe and tap like the grab bar (one
            area over 44 px tall; the grab bar is the button for keys). */}
        <div onClick={toggle} {...swipe} className="min-h-11 px-4 pt-1 pb-2 touch-none cursor-grab active:cursor-grabbing">
          <p className={`font-display text-reading font-semibold leading-snug text-[var(--color-text)] ${all ? "break-words" : "truncate"}`}>{title}</p>
          <p className="text-caption text-[var(--color-text-muted)] truncate">{kindLine}</p>
        </div>
      </div>
      {all && <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-4 pt-1">{children}</div>}
    </section>
  );
}

/** What you picked: its record, what's lit in or under it, what else it's
 *  tied to, and what to do with it. In the phone sheet its head and Open
 *  are the sheet's own. */
/** What a group's gaps are, in words: "5 gaps here: 3 equipment with no
 *  documents, 2 documents not tied yet". Null when none are gaps. */
function gapWords(items: LitItem[]): string | null {
  let bare = 0, untied = 0;
  for (const it of items) { if (it.gap === "bare") bare++; else if (it.gap === "untied") untied++; }
  const n = bare + untied;
  if (!n) return null;
  const parts = [
    bare ? `${bare.toLocaleString("en-US")} equipment with no documents` : "",
    untied ? `${untied.toLocaleString("en-US")} document${untied === 1 ? "" : "s"} not tied yet` : "",
  ].filter(Boolean);
  return `${n.toLocaleString("en-US")} gap${n === 1 ? "" : "s"} here: ${parts.join(", ")}`;
}

function PickedCard({ node, full, info, lines, words, items, ties, standards, inSheet, onClose, onGo, onTrace, onNeedOpened, needLink, tools, flow }: {
  /** A unit's process flow (Beta), under its facts. */
  flow?: React.ReactNode;
  tools: { center: () => void; only: boolean; onOnly: () => void; watching: boolean; onWatch: () => void; picture: () => void };
  node: GraphNode; full: GraphNode | null; info: GlobeInfo | null;
  lines: string[]; words: { text: string; color: string } | null; items: LitItem[];
  ties: Array<{ id: string; label: string; role: MapRole | null; at: string }>;
  standards: Standard[];
  inSheet: boolean; onClose: () => void; onGo: (id: string) => void; onTrace: (at: string | null) => void;
  onNeedOpened: (key: string) => void; needLink: (key: string) => string | null;
}) {
  const recId = node.ref ?? node.id;
  const [copied, setCopied] = React.useState(false);
  const [allItems, setAllItems] = React.useState(false);
  const [allTies, setAllTies] = React.useState(false);
  const title = clean(node.label);
  const rec = full ?? node;
  const facts: Array<[string, string]> = [];
  if (rec.meta?.status) facts.push(["Status", rec.meta.status]);
  if (rec.meta?.rev) facts.push(["Revision", rec.meta.rev]);
  if (rec.meta?.updatedAt) facts.push(["Changed", new Date(rec.meta.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" })]);
  if (rec.meta?.checkedOutBy) facts.push(["Checked out to", rec.meta.checkedOutBy]);
  if (info && info.equipment && node.type !== "asset") facts.push(["Equipment", info.equipment.toLocaleString("en-US")]);
  if (info && info.docs) facts.push(["Documents", info.docs.toLocaleString("en-US")]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(title); setCopied(true); window.setTimeout(() => setCopied(false), 1600); } catch { /* the label is on screen to copy by hand */ }
  };
  const trace = (at: string) => ({
    onPointerEnter: (e: React.PointerEvent) => { if (fine(e)) onTrace(at); },
    onPointerLeave: () => onTrace(null),
    onFocus: () => onTrace(at),
    onBlur: () => onTrace(null),
  });
  const shownItems = allItems ? items : items.slice(0, 5);
  const shownTies = allTies ? ties : ties.slice(0, 6);
  const href = rec.href && rec.href !== "#" ? rec.href : null;
  return (
    <div className="animate-[settle_.2s_var(--ease-fluid)_backwards] motion-reduce:animate-none">
      {!inSheet && (
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-1.5 text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">
              {info && <KindMark role={info.role} icon={info.icon} size={14} />}
              <span className="min-w-0 truncate">{info?.kindLabel ?? kindWord(node)}{rec.category ? ` · ${rec.category}` : ""}</span>
            </p>
            <h3 className="mt-0.5 font-display text-reading font-semibold leading-snug text-[var(--color-text)] break-words">{title}</h3>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`shrink-0 w-10 h-10 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] ${hoverTint}`}>
            <X aria-hidden className="w-4 h-4" />
          </button>
        </div>
      )}
      {rec.sub && rec.sub !== info?.kindLabel && <p className="text-body text-[var(--color-text-muted)] break-words">{rec.type === "project" ? rec.sub.charAt(0).toUpperCase() + rec.sub.slice(1) : rec.sub}</p>}
      {lines.length > 0 && (recId.startsWith("end:")
        ? lines.map((l) => <p key={l} className="mt-1 text-body text-[var(--color-text-muted)] break-words">{l}</p>)
        : <p className="mt-1 text-body text-[var(--color-text-muted)] break-words">{lines.join(" · ")}</p>)}
      {/* A group says what's lit inside it, in words. */}
      {words && (
        <p className="mt-2 flex items-start gap-2 text-body font-medium text-[var(--color-text)]">
          <span aria-hidden className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: words.color }} />
          <span className="min-w-0 break-words">{words.text}</span>
        </p>
      )}
      {facts.length > 0 && (
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
          {facts.map(([k, v]) => (<React.Fragment key={k}><dt className="text-[var(--color-text-muted)]">{k}</dt><dd className="text-[var(--color-text)] tabular-nums text-right break-words">{v}</dd></React.Fragment>))}
        </dl>
      )}
      {flow}
      {/* Its other ties across the tree: each one tap away. */}
      {ties.length > 0 && (
        <div className="mt-3">
          <p className="text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">{rec.type === "document" ? "Also on" : "Also tied to"}</p>
          <div className="mt-0.5 -mx-2 flex flex-wrap items-center">
            {shownTies.map((t) => (
              <button key={t.id} type="button" onClick={() => onGo(t.id)} {...trace(t.at)} title={t.label}
                className="inline-flex items-center gap-1.5 max-w-full h-8 pointer-coarse:min-h-11 px-2 rounded-md text-body font-medium text-[var(--color-link)] hover:underline">
                {t.role && <KindMark role={t.role} size={12} />}
                <span className="truncate">{t.label}</span>
              </button>
            ))}
            {ties.length > 6 && (
              <button type="button" onClick={() => setAllTies((v) => !v)} className="inline-flex items-center h-8 pointer-coarse:min-h-11 px-2 rounded-md text-body font-medium text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:underline">
                {allTies ? "Fewer" : `+${(ties.length - 6).toLocaleString("en-US")} more`}
              </button>
            )}
          </div>
        </div>
      )}
      {/* Site-wide standards that govern its type: tied to the site, not
          drawn as a line to every piece, but each one a tap away here. */}
      {standards.length > 0 && (
        <div className="mt-3">
          <p className="text-caption font-semibold tracking-[0.06em] uppercase text-[var(--color-text-muted)]">Standards that apply</p>
          <StandardsList standards={standards} className="mt-0.5 -mx-2 max-w-full" />
        </div>
      )}
      {/* How a gap closes, once, above the list. */}
      {items.some((it) => it.gap) && (
        <p className="mt-2 text-caption text-[var(--color-text-muted)]">Tie it opens the Full map with it picked. Press Link there, then pick the other end.</p>
      )}
      {items.length > 0 && (
        <ul className="mt-3 space-y-0.5">
          {shownItems.map((it) => {
            const link = it.needKey ? needLink(it.needKey) : it.gap ? globalGraphHref(it.id) : it.href;
            return (
              <li key={`${it.id}:${it.needKey ?? ""}`} className="flex items-start gap-1" {...trace(it.at)}>
                <button type="button" onClick={() => onGo(it.id)} className={`min-w-0 flex-1 flex items-start gap-2.5 text-left rounded-lg px-2 py-1.5 -ml-2 min-h-11 ${hoverTint}`}>
                  <span aria-hidden className="mt-1.5 w-2.5 h-2.5 rounded-full shrink-0" style={{ background: it.color }} />
                  <span className="min-w-0">
                    <span className="block text-body font-medium text-[var(--color-text)] break-words">{it.title}</span>
                    <span className="block text-caption text-[var(--color-text-muted)]">{it.detail}</span>
                    {it.where && <span className="block text-caption text-[var(--color-text-muted)] break-words">Filed in {it.where}</span>}
                  </span>
                </button>
                {link && link !== "#" && <Link href={link} onClick={() => { if (it.needKey) onNeedOpened(it.needKey); }}
                  title={it.gap ? (it.gap === "bare" ? "Opens it on the Full map: press Link, then pick a document" : "Opens it on the Full map: press Link, then pick its equipment") : undefined}
                  className="shrink-0 text-body font-medium text-[var(--color-link)] hover:underline min-h-11 inline-flex items-start pt-2 px-1">{it.gap ? "Tie it" : "Open"}</Link>}
              </li>
            );
          })}
        </ul>
      )}
      {items.length > 5 && (
        <button type="button" onClick={() => setAllItems((v) => !v)} className="mt-1 min-h-11 text-body font-medium text-[var(--color-link)] hover:underline">
          {allItems ? "Show fewer" : `Show all ${items.length.toLocaleString("en-US")}`}
        </button>
      )}
      {/* On the map: fly back to it, show only its branch, watch it (a
          dashed ring), take a picture. */}
      <div role="group" aria-label="On the map" className="mt-3 flex flex-wrap gap-1.5">
        {([
          [LocateFixed, "Center", "Fly back to it", tools.center, undefined],
          [FocusIcon, tools.only ? "Show all" : "Only this", tools.only ? "Bring the rest of the site back" : "Show only this and what's under it", tools.onOnly, tools.only],
          [tools.watching ? EyeOff : Eye, tools.watching ? "Unwatch" : "Watch", tools.watching ? "Stop watching it" : "Watch it: a dashed ring marks it on the map", tools.onWatch, tools.watching],
          [ImageDown, "Picture", "Copy a picture of the map", tools.picture, undefined],
        ] as Array<[LucideIcon, string, string, () => void, boolean | undefined]>).map(([Icon, label, title, run, pressed]) => (
          <button key={title} type="button" onClick={run} title={title} aria-pressed={pressed}
            className={`inline-flex items-center gap-1.5 h-8 pointer-coarse:h-11 px-2.5 rounded-lg border text-body font-medium transition-colors ${pressed
              ? "border-[var(--color-border-strong)] bg-[var(--color-surface-2)] text-[var(--color-text)]"
              : "border-[var(--color-border)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:border-[var(--color-border-strong)]"}`}>
            <Icon aria-hidden className="w-4 h-4" />{label}
          </button>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {!inSheet && href && <Link href={href} className={heroQuiet}>{openWord(href)} <ArrowUpRight aria-hidden className="w-4 h-4" /></Link>}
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
