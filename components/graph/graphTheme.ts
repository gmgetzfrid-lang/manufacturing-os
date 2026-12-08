// components/graph/graphTheme.ts: one palette, every map.
//
// The 2D canvas, the 3D site map, the legends and the layer switches must
// agree on what a colour MEANS. Every kind of thing on the map has its own
// color and symbol (owner, Dec 5: "everything is the same color so i cant
// tell whats going on"; Dec 6: "each layer gets its own color ... icons for
// like documents ... generic symbols for pumps, for columns, for
// exchangers"): operating areas blue, equipment types violet, equipment
// teal, documents sand like paper, projects indigo, the site dark ink, so
// every floor in every view is its own color. The table is
// fixed like the status colors (design rule C10), not made from the brand:
// the brand can't give five colors that stay apart. Checked by
// lib/__tests__/graphPalette.test.ts (every pair apart, color-blind eyes
// too, clear of red, amber and green, no pink). The thing you picked is in
// the signal color; the status colors appear only where something has a
// state.

import type { GraphNodeType, GraphEdgeType } from "@/lib/orgGraph";

// The state colors, as the canvas needs them (it can't read var()).
const HELD = "#b45309";

/** What a point on the site map is. */
export type MapRole =
  | "site" | "area" | "areaGroup" | "type" | "asset" | "eqGroup"
  | "project" | "projects" | "library" | "folder" | "status" | "docgroup" | "unplaced"
  | "document" | "container";
/** The color family a role belongs to. */
export type MapFamily = "site" | "area" | "equipment" | "project" | "document" | "neutral";
/** 0 ball, 1 ring, 2 sheet, 3 diamond, 4 dashed ring. */
export type MapShape = 0 | 1 | 2 | 3 | 4;

/** Each role: its family, its shape, its name, and its size on screen at
 *  the whole-site view (px across). */
export const ROLE: Record<MapRole, { family: MapFamily; shape: MapShape; label: string; plural: string; px: number }> = {
  site:      { family: "site",      shape: 0, label: "Site",               plural: "site",              px: 22 },
  area:      { family: "area",      shape: 0, label: "Operating area",     plural: "operating areas",   px: 21 },
  areaGroup: { family: "area",      shape: 1, label: "Operating area",     plural: "operating areas",   px: 16 },
  type:      { family: "equipment", shape: 1, label: "Equipment type",     plural: "equipment types",   px: 17 },
  asset:     { family: "equipment", shape: 0, label: "Equipment",          plural: "equipment",         px: 10.5 },
  eqGroup:   { family: "equipment", shape: 1, label: "Equipment group",    plural: "equipment groups",  px: 16 },
  project:   { family: "project",   shape: 3, label: "Project",            plural: "projects",          px: 17 },
  projects:  { family: "project",   shape: 1, label: "Projects",           plural: "project groups",    px: 16 },
  library:   { family: "document",  shape: 1, label: "Library",            plural: "libraries",         px: 16 },
  folder:    { family: "document",  shape: 1, label: "Folder",             plural: "folders",           px: 13 },
  status:    { family: "document",  shape: 1, label: "Status",             plural: "status groups",     px: 14 },
  docgroup:  { family: "document",  shape: 1, label: "Group of documents", plural: "document groups",   px: 12 },
  unplaced:  { family: "document",  shape: 4, label: "Not placed yet",     plural: "not placed",        px: 15 },
  document:  { family: "document",  shape: 2, label: "Document",           plural: "documents",         px: 8 },
  container: { family: "neutral",   shape: 1, label: "Group",              plural: "groups",            px: 12 },
};

/** The fixed map palette, light page and dark sky. Each floor has its own
 *  color in every view (owner, Dec 6: "each layer gets its own color,
 *  because right now it's like a large thing of green"): operating areas
 *  blue, equipment types violet, equipment teal, documents sand, projects
 *  indigo, libraries brown, status groups slate. A group of a kind's own
 *  things (a plant of areas, the projects) wears that kind's color; the
 *  symbol inside says what it holds (components/graph/mapSymbols). */
export const KIND: Record<"light" | "dark", Record<MapRole, string>> = {
  light: {
    site: "#1f2a38", area: "#0069a4", areaGroup: "#0069a4", type: "#926fd4", asset: "#04999b", eqGroup: "#926fd4",
    project: "#383492", projects: "#383492", library: "#66492c", folder: "#7d6243", status: "#5f7b90", docgroup: "#968368", unplaced: "#5f7b90",
    document: "#b2a28d", container: "#64748b",
  },
  dark: {
    site: "#edf2f9", area: "#5296df", areaGroup: "#5296df", type: "#d1befe", asset: "#4bc7be", eqGroup: "#d1befe",
    project: "#805ddf", projects: "#805ddf", library: "#cebaa2", folder: "#b9a384", status: "#7da1b6", docgroup: "#a59277", unplaced: "#7da1b6",
    document: "#887764", container: "#94a3b8",
  },
};
/** Each type of equipment its own color, the same on its type and on every
 *  piece of it (owner, Dec 8: "each different type of equipment should be a
 *  different color and the icons are very har to distinguish"). Twelve
 *  colors can only sit so far apart with no red, amber, green or pink, so
 *  each also has its own lightness, and its symbol carries the rest. Found
 *  by search and held by lib/__tests__/graphPalette.test.ts: at least 9
 *  apart (OKLab x 100), at least 6 for color-blind eyes, 3:1 on the map,
 *  clear of the status colors. The equipment floor keeps its kind's teal
 *  for its deck and name; "equipment" is the color for a type not known. */
export type EquipKind = "pump" | "compressor" | "exchanger" | "heater" | "column" | "tank" | "vessel" | "reactor" | "filter" | "mixer" | "valve" | "equipment";
export const EQUIP: Record<"light" | "dark", Record<EquipKind, string>> = {
  light: {
    pump: "#3581e5", compressor: "#165e7e", exchanger: "#00878b", heater: "#512e1c", column: "#7164a9", tank: "#737735",
    vessel: "#193c4d", reactor: "#3a2770", filter: "#6f968a", mixer: "#8386b5", valve: "#666666", equipment: "#4c4c4c",
  },
  dark: {
    pump: "#327feb", compressor: "#54c9fa", exchanger: "#96fbe8", heater: "#eacbb8", column: "#ac8bfe", tank: "#aeb765",
    vessel: "#b9d8f3", reactor: "#8573bf", filter: "#70a996", mixer: "#8f9bc8", valve: "#76848c", equipment: "#b4b7b7",
  },
};
const isEquipKind = (icon: string | null | undefined): icon is EquipKind => !!icon && icon in EQUIP.light;
/** A point's color: its equipment type's color when it is a piece of
 *  equipment or an equipment type and its symbol is known, else its kind's. */
export function markHex(role: MapRole, icon: string | null | undefined, dark: boolean): string {
  if ((role === "asset" || role === "type") && isEquipKind(icon)) return EQUIP[dark ? "dark" : "light"][icon];
  return KIND[dark ? "dark" : "light"][role];
}
/** A sheet's 1 px edge on the light page (the fill alone is pale paper). */
export const SHEET_EDGE_LIGHT = "#806e58";

/** The map's backgrounds: what far things fade into. */
export const MAP_BG = { light: "#ffffff", dark: "#0e1430" } as const;
/** Ink for what you point at, a find match and a traced branch. */
export const MAP_INK = { light: "#1f2a38", dark: "#ffffff", trace: { light: "#2b3644", dark: "#e6ebf2" } } as const;

/** A role's fill. */
export function kindHex(role: MapRole, dark: boolean): string {
  return KIND[dark ? "dark" : "light"][role];
}

/** The kind marks for the DOM (layer switches, count line, legends). */
export const KIND_SWATCH: Record<MapRole, { shape: MapShape; light: string; dark: string }> = Object.fromEntries(
  (Object.keys(ROLE) as MapRole[]).map((r) => [r, { shape: ROLE[r].shape, light: KIND.light[r], dark: KIND.dark[r] }]),
) as Record<MapRole, { shape: MapShape; light: string; dark: string }>;

/** A record kind (the 2D map, /graph) as a map role. */
export const TYPE_ROLE: Record<GraphNodeType, MapRole | null> = {
  plant: "site", unit: "area", asset: "asset", document: "document", project: "project", library: "library", plot: "status", finding: null,
};

/** Node fill by record kind, for the page's mode. */
export function nodeColorFor(type: GraphNodeType, dark: boolean): string {
  const r = TYPE_ROLE[type];
  return r ? kindHex(r, dark) : dark ? "#f0b45a" : HELD;
}

/** Node fill by kind, on a light background. */
export const NODE_COLORS: Record<GraphNodeType, string> = {
  plant: KIND.light.site, unit: KIND.light.area, asset: KIND.light.asset, library: KIND.light.library,
  project: KIND.light.project, document: KIND.light.document, plot: KIND.light.status, finding: HELD,
};

/** The same kinds on a dark background. */
export const NODE_COLORS_ON_DARK: Record<GraphNodeType, string> = {
  plant: KIND.dark.site, unit: KIND.dark.area, asset: KIND.dark.asset, library: KIND.dark.library,
  project: KIND.dark.project, document: KIND.dark.document, plot: KIND.dark.status, finding: "#f0b45a",
};

// ── Color math (OKLab), for the palette test and the brand guard ────────
const s2l = (c: number) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
/** #rrggbb as OKLab [L, a, b]. */
export function oklab(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const r = s2l(parseInt(h.slice(0, 2), 16)), g = s2l(parseInt(h.slice(2, 4), 16)), b = s2l(parseInt(h.slice(4, 6), 16));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** How far apart two colors look: OKLab distance × 100. */
export function deltaE(a: string, b: string): number {
  const x = oklab(a), y = oklab(b);
  return 100 * Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
}
/** The status colors per mode (late, your turn and gaps, done). */
export const STATUS_HEX = { light: ["#dc2626", "#d97706", "#16a34a"], dark: ["#ff6e52", "#fbbf24", "#4ade80"] } as const;
/** When the brand would read as a status color, or can't be told from the
 *  kind it rings, a brand mark wears ink outside with a brand line inside. */
export function brandNeedsGuard(brand: string, dark: boolean, family?: string): boolean {
  if (STATUS_HEX[dark ? "dark" : "light"].some((s) => deltaE(brand, s) < 14)) return true;
  // Any strong yellow-to-orange reads as "your turn" whatever its distance.
  const [, A, B] = oklab(brand);
  const hue = ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  if (Math.hypot(A, B) > 0.1 && hue >= 40 && hue <= 110) return true;
  return !!family && deltaE(brand, family) < 12;
}

/** Edge colours as "r,g,b" so the 2D renderer can compose rgba() strings and
 *  the 3D renderer can split them into float channels. Neutral, by weight;
 *  only a proposed link (waiting for a person) carries a state color. */
export const EDGE_RGB: Record<GraphEdgeType, string> = {
  tag:          "120,130,145", // shared equipment
  unit:         "70,80,95",    // belongs to a unit
  library:      "150,158,170", // filed in a library
  project:      "100,110,125", // travelled through a project
  related:      "45,55,70",    // a person drew this
  supersession: "130,140,152", // revision lineage
  proposed:     "180,83,9",    // found, not yet confirmed: waiting
  mention:      "110,120,135", // the text says so, with the sentence
  flow:         "60,70,85",    // process flow: one thing FEEDS another
  plot:         "140,148,160", // pinned on a plot plan
  finding:      "180,83,9",    // what a job taught, on its equipment
};

export const EDGE_LABELS: Record<GraphEdgeType, string> = {
  tag: "Shared equipment",
  unit: "Unit membership",
  library: "Library",
  project: "Project",
  related: "Linked by a person",
  supersession: "Supersession",
  proposed: "Proposed",
  mention: "Mentioned in the text",
  flow: "Feeds (process flow)",
  plot: "Marked on plot plan",
  finding: "Finding from a past job",
};

// ── Theme colors for canvas and WebGL ──────────────────────────────────
// A canvas can't read var(--color-accent), and the signal color is the
// workspace's own (it changes with the brand and with dark mode). Read it
// off the page as #rrggbb, at most once a second.

const cache = new Map<string, { at: number; hex: string }>();

let pixel: CanvasRenderingContext2D | null = null;

/** Any CSS color the browser understands (rgb(), color(srgb …), oklch…)
 *  as #rrggbb: paint one pixel with it and read the pixel back. */
function toHex(css: string): string | null {
  pixel ??= document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  if (!pixel || !css) return null;
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = "#000";
  pixel.fillStyle = css;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = pixel.getImageData(0, 0, 1, 1).data;
  if (a === 0) return null;
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/** A CSS color variable's current value as #rrggbb (fallback before the
 *  page exists or when it can't be read). */
export function themeColor(name: string, fallback: string): string {
  if (typeof document === "undefined" || !document.body) return fallback;
  const now = Date.now();
  const hit = cache.get(name);
  if (hit && now - hit.at < 1000) return hit.hex;
  const probe = document.createElement("span");
  probe.style.color = `var(${name}, ${fallback})`;
  probe.style.display = "none";
  document.body.appendChild(probe);
  const hex = toHex(getComputedStyle(probe).color) ?? fallback;
  probe.remove();
  cache.set(name, { at: now, hex });
  return hex;
}

/** "#rrggbb" → "r,g,b". */
export function rgbOf(hex: string): string {
  const h = hex.replace("#", "");
  const v = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h.slice(0, 6), 16);
  return `${(v >> 16) & 255},${(v >> 8) & 255},${v & 255}`;
}

/** Mix two #rrggbb colors: t=0 gives a, t=1 gives b. */
export function mixHex(a: string, b: string, t: number): string {
  const pa = rgbOf(a).split(",").map(Number), pb = rgbOf(b).split(",").map(Number);
  return `#${pa.map((v, i) => Math.round(v + (pb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Highlight colours used by both renderers for the same meanings: what
 *  you are looking at is in the signal color; a found insight (orphan,
 *  hub, bridge) is flagged in the waiting color. */
export const ACCENT = {
  /** The node you picked, and the connection chain between two nodes. */
  get focus() { return themeColor("--color-main", "#2262e6"); },
  get path() { return themeColor("--color-main", "#2262e6"); },
  /** The signal color lifted so it reads on the 3D scene's night sky. */
  get focusOnDark() { return mixHex(themeColor("--color-main", "#2262e6"), "#ffffff", 0.35); },
  /** Insight spotlight (orphan / hub / bridge): worth a look. */
  get found() { return themeColor("--state-held", HELD); },
  /** Search match ring. */
  get search() { return themeColor("--color-main", "#2262e6"); },
};
