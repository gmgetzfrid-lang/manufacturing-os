// components/graph/siteMapTypes.ts: what the 3D site map (SiteMap3D) takes.
//
// Home's "Your site" panel and /graph's estate view both draw through
// SiteMap3D. This file is the contract between them, kept apart so the
// panel can be built against it without loading three.js.

import type { GraphNode, GraphEdge } from "@/lib/orgGraph";
import type { GlobeInfo, GlobeFloor, GlobeSector } from "@/lib/estate3d";
import type { MapRole } from "@/components/graph/graphTheme";

/** How serious a lit thing is, worst first. */
export type LitSev = "late" | "turn" | "gap" | "changed" | "out" | "draft";

/** A move from the camera pad. */
export type CameraMove = "left" | "right" | "up" | "down" | "in" | "out" | "fit" | "top" | "side";

/** The laid-out site: estateGlobe()'s result. */
export interface SiteMapGlobe {
  nodes: GraphNode[];
  edges: GraphEdge[];
  pos: Record<string, [number, number, number]>;
  info: Map<string, GlobeInfo>;
  /** One floor per level: the site on top, each level below the last. */
  floors: GlobeFloor[];
  /** The ground under everything. */
  ground: { y: number; R: number };
  /** Each root's wedge on the ground (its territory). */
  sectors: Map<string, GlobeSector>;
  /** Where each record sits on the map (itself, or what it's folded
   *  into): ties across the tree land here. */
  place?: Map<string, string>;
  /** The ball itself (middle's height, radius), when the map is a ball. */
  shell?: { y: number; r: number };
  /** The Ball's orb: a shell per floor round the site, and each area's
   *  segment (slid out when pulled apart). */
  orb?: { y: number; zMax: number; shells: Array<{ level: number; r: number; role: MapRole }>; slices: Array<{ id: string; a0: number; a1: number; push: [number, number, number] }> };
}

export interface SiteMapProps {
  globe: SiteMapGlobe;
  /** The view's folded layout: a new array frames the whole site again
   *  (once per view, not every time something opens). */
  frame: GraphNode[] | null;
  /** Bump to frame the whole site again ("Site" crumb, Whole site chip). */
  refit?: number;
  /** Fly to these points (a pick and what's around it, Find's matches).
   *  `island`: a picked group's island, looked at from straight above (on
   *  the ball, face on), so its rows don't squash together. */
  flyTo: { ids: string[]; nonce: number; island?: boolean } | null;
  tone: "light" | "dark";
  selectedId: string | null;
  /** Lit things: id on the map → status color, and how serious. */
  lights?: Map<string, string>;
  lightSev?: Map<string, LitSev>;
  /** Lit ids in the side list's order: they ripple once in this order. */
  rippleOrder?: string[];
  /** Find's matches on the map (ringed in ink, the path from the site to
   *  each drawn firm, the rest steps back). */
  found?: Set<string> | null;
  /** Find's framing: a new number frames its matches (the search
   *  settled, or Back to results); null when there's no search, and then
   *  the camera goes back to where it was before, unless you moved it. */
  frameFound?: number | null;
  /** A panel open over the map's right side (Find's results, a pick's
   *  card): px from the right edge, and how far down. Framing a pick or
   *  Find's matches keeps them clear of it. */
  sideRoom?: { right: number; bottom: number } | null;
  /** Trace this point's branch (a list row pointed at), no camera move. */
  traceId?: string | null;
  /** Extra hover-card lines by record id. Only ever read with get: a Map,
   *  or a small overlay looked up in front of one. */
  meta?: { get(id: string): string[] | undefined };
  /** Names on the map. Off, only what you pick or point at is named. */
  labels?: boolean;
  /** false = Pause motion: no idle turn, no ripples that start by
   *  themselves, no entrance. What you start yourself still moves. */
  motion?: boolean;
  /** Play is on: the map keeps turning slowly until Pause. Using it holds
   *  the turn (a drag, a scroll, a pick, a Find trace, the pointer on a
   *  thing or a line) and it picks up again by itself a moment after you
   *  let go; nothing but Pause turns it off (owner, Dec 8: "the default
   *  should be play. any time i click play it just turns off on its
   *  own"). Off or unset: one slow turn after 6 s untouched. */
  play?: boolean;
  /** Bumped by Play: the turn starts now, with no wait. */
  spin?: number;
  /** Build the site in, level by level (once per app open). */
  entrance?: boolean;
  /** The kind the view is about: a little larger, named first. */
  subject?: MapRole[];
  /** Every link in the graph: on a pick, the record's other ties
   *  (equipment on a document, a document on a project) are drawn as
   *  lifted arcs across the tree. */
  ties?: GraphEdge[];
  /** Counts on structural points (areas, types, projects, libraries). */
  badges?: Map<string, { n: number; sev: LitSev }>;
  /** Collapsed: only the roots stand, each saying what it holds; what
   *  sits inside shows when you open it (its island) or ask for it (Find,
   *  Only this). Expanded (the default): everything stands, each floor
   *  one size, as small as it must be to fit. Never a few of a group. */
  nest?: "collapsed" | "expanded";
  /** Rectangles over the map (px, map box) that names must stay clear of. */
  avoid?: Array<{ x: number; y: number; w: number; h: number }>;
  /** Pointing at a part of the count line: that kind at full strength. */
  preview?: MapRole | null;
  /** A phone sheet covers this many px at the bottom: flights keep their
   *  target above it. */
  viewInset?: number;
  /** Home's panel: its own legend and hints. */
  showcase?: boolean;
  /** Something happened at these points (the team's work): a light runs
   *  from the site down each one's branch, one after another, and rings
   *  where it lands. A new key sends them again. */
  arrivals?: { key: string; ids: string[] } | null;
  /** HTML pinned to points: any element inside the map's box with
   *  data-map-pin and data-at="<point id>" is kept over that point (above
   *  the ball), and hidden while the point is off screen or not drawn. */
  pins?: boolean;
  /** "Only this": everything outside this point's branch steps far back,
   *  goes unnamed and can't be picked. */
  isolate?: string | null;
  /** Points ringed as watched (a dashed ring in the star's color). */
  watched?: Set<string> | null;
  /** What's lit glows (night map) or gets a crisp ring in its color (light
   *  page). On unless false. */
  glow?: boolean;
  /** Bundle each parent's links into one header line that branches to its
   *  things, like a pipe header. On unless false. */
  bundle?: boolean;
  /** The tilt a fit looks from (radians from straight down; 1.15 when
   *  not given). A flat map reads best from higher up. */
  tilt?: number;
  /** The camera pad: each new nonce makes the move once. */
  camera?: { move: CameraMove; nonce: number } | null;
  /** A new nonce takes a picture of the map (the page's color behind it)
   *  and hands it to done. */
  capture?: { nonce: number; done: (png: Blob | null) => void } | null;
  onSelect: (n: GraphNode | null) => void;
  /** A tap on a count bubble ("26 gaps"): pick its group and show the
   *  list in full. Falls back to onSelect. */
  onBadge?: (n: GraphNode) => void;
  /** Double-click: open the record's page. */
  onOpen: (n: GraphNode) => void;
  /** The point under the pointer (for the side list to mark its row). */
  onHoverChange?: (id: string | null) => void;
  /** True once the view has moved well off its frame (show Whole site). */
  onAway?: (away: boolean) => void;
  /** A unit's process flow on its island (Beta): false holds the trace
   *  where it is. */
  flowPlay?: boolean;
  /** Changes to run the trace again from the start. */
  flowReplay?: number;
  /** Where the trace on the island is: the pieces it runs from, which of
   *  the traces this is, and whether it runs from a piece you picked. Null
   *  when no flow is on the map. */
  onFlow?: (s: FlowNow | null) => void;
}

/** The trace on a unit's island, now. */
export interface FlowNow {
  /** The drawn points it sets off from. */
  from: string[];
  /** Which trace this is (0 first) of how many. */
  i: number;
  n: number;
  /** It runs from a piece you picked, not the unit's whole tour. */
  picked: boolean;
  /** A pick with nothing downstream (an end out to storage): the trace
   *  runs what feeds these, from where that comes in. */
  to?: string[];
  /** Every line it runs has been run (holding before it starts again). */
  done: boolean;
  /** A picked piece no open line runs (only closed or out of service
   *  lines, or none read): nothing to trace from it. */
  none?: boolean;
}

/** One flow drawn on the map (lib/pfdMaps flowArcs). */
export interface MapFlow {
  key: string;
  a: string;
  b: string;
  /** The stream's line color on the drawing. */
  color: string;
  /** A person checked it right against the drawing: a solid line. */
  checked: boolean;
  /** No arrow on the drawing: joined, which way unknown (no light runs it). */
  undirected?: boolean;
  /** The stream's name on the drawing, when it has one ("CRUDE FEED"). */
  stream?: string | null;
  /** Where each end sits on the drawing (sheet, across, down), so the flow
   *  is laid out in the drawing's order where the flow allows. */
  at?: { a?: readonly [number, number, number]; b?: readonly [number, number, number] };
}
