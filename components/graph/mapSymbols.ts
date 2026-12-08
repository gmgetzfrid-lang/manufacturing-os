// components/graph/mapSymbols.ts: the site map's symbols, one set for every
// place a kind is drawn (the 3D map's points, the names on the map, the
// layer switches, the legends, the cards).
//
// Owner, Dec 6: "a unit would just be kind of like a generic unit symbol,
// and then each piece of equipment, generic symbols for pumps, for columns,
// for exchangers". Plain shapes an engineer knows from a P&ID, drawn as a
// solid silhouette with its details cut out, so the outline still reads
// when the point is small (a column is tall, a drum is long, a pump has its
// spout) and the details show as you move in. Each symbol sits in a 24 by
// 24 box; `body` is filled (each part on its own, so parts join), `cut` is
// cut back out of it (a stroke when it has a width, else a fill).

import type { MapRole } from "@/components/graph/graphTheme";

export type MapIcon =
  | "site" | "unit"
  | "pump" | "compressor" | "exchanger" | "heater" | "column" | "tank" | "vessel" | "reactor" | "filter" | "mixer" | "valve" | "equipment"
  | "document" | "documents" | "library" | "project" | "folder";

export interface MapSymbol { body: string[]; cut?: Array<{ d: string; w?: number }>; label: string }

export const SYMBOLS: Record<MapIcon, MapSymbol> = {
  site: {
    label: "Site",
    body: ["M12 1.5a7.5 7.5 0 0 1 7.5 7.5c0 5.4-7.5 13.5-7.5 13.5S4.5 14.4 4.5 9A7.5 7.5 0 0 1 12 1.5z"],
    cut: [{ d: "M9 9a3 3 0 1 0 6 0a3 3 0 1 0-6 0z" }],
  },
  unit: {
    label: "Operating area",
    body: ["M2 22V10.5l5.5 3.5v-3.5l5.5 3.5v-3.5l4 2.6V2.5h4.5V22z"],
    cut: [{ d: "M5 16.5h2.5V19H5zM10.5 16.5H13V19h-2.5zM16 16.5h2.5V19H16z" }],
  },
  pump: {
    label: "Pump",
    body: ["M3.5 13.5a7.5 7.5 0 1 0 15 0a7.5 7.5 0 1 0-15 0z", "M11 6h10.5v4.5H11z", "M6 19h10l2.5 3.5h-15z"],
    cut: [{ d: "M8.6 13.5a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0-4.8 0z" }],
  },
  compressor: {
    label: "Compressor",
    body: ["M2.5 4.5 21.5 9v6l-19 4.5z"],
    cut: [{ d: "M5 12h12.5", w: 1.5 }],
  },
  exchanger: {
    label: "Exchanger",
    body: ["M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0z", "M0.5 10.8H4v2.4H0.5z", "M20 10.8h3.5v2.4H20z"],
    cut: [{ d: "M4.5 12h2l2.3-4.2 3.2 8.4 3.2-8.4 2.3 4.2h2", w: 1.8 }],
  },
  heater: {
    label: "Heater",
    body: ["M3.5 22V11L12 6.5l8.5 4.5V22z", "M10.25 1h3.5v7h-3.5z"],
    cut: [{ d: "M7.3 21c0-2.3 1.7-3.3 1.7-5.4 1.3 1.4 1.9 3 1.9 5.4z" }, { d: "M13.1 21c0-2.3 1.7-3.3 1.7-5.4 1.3 1.4 1.9 3 1.9 5.4z" }],
  },
  column: {
    label: "Column",
    body: ["M7.5 6a4.5 4.5 0 0 1 9 0v12a4.5 4.5 0 0 1-9 0z"],
    cut: [{ d: "M9.2 8.5h5.6M9.2 11.5h5.6M9.2 14.5h5.6M9.2 17.5h5.6", w: 1.2 }],
  },
  tank: {
    label: "Tank",
    body: ["M2.5 10 12 5.5l9.5 4.5V22h-19z"],
    cut: [{ d: "M2.5 14.5h19", w: 1.3 }],
  },
  vessel: {
    label: "Drum",
    body: ["M7 6.5h10a5.5 5.5 0 0 1 0 11H7a5.5 5.5 0 0 1 0-11z", "M6 17h3v4H6z", "M15 17h3v4h-3z"],
    cut: [{ d: "M6.8 8.6v6.8M17.2 8.6v6.8", w: 1.2 }],
  },
  reactor: {
    label: "Reactor",
    body: ["M6 6.5C6 3.7 8.7 2 12 2s6 1.7 6 4.5v11c0 2.8-2.7 4.5-6 4.5s-6-1.7-6-4.5z"],
    cut: [{ d: "M7.5 9h9M7.5 15h9M7.5 9l9 6M16.5 9l-9 6", w: 1.2 }],
  },
  filter: {
    label: "Filter",
    body: ["M2.5 4h19l-7 8.5V21l-5-2.5v-6z"],
  },
  mixer: {
    label: "Mixer",
    body: ["M4.5 8h15v8.5c0 3-3.4 5.5-7.5 5.5s-7.5-2.5-7.5-5.5z", "M10 1.5h4v5h-4z"],
    cut: [{ d: "M12 8v9M8 17h8", w: 1.5 }],
  },
  valve: {
    label: "Valve",
    body: ["M2 6l10 6-10 6z", "M22 6l-10 6 10 6z"],
  },
  equipment: {
    label: "Equipment",
    body: ["M12 2l8.66 5v10L12 22l-8.66-5V7z"],
    cut: [{ d: "M8.5 12a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0-7 0z" }],
  },
  document: {
    label: "Document",
    body: ["M5 1.5h9.5l5 5v16H5z"],
    cut: [{ d: "M14.5 1.5v5h5", w: 1.3 }, { d: "M8 11h8.5M8 14.5h8.5M8 18h5.5", w: 1.5 }],
  },
  documents: {
    label: "Documents",
    body: ["M8 1.5h8l4.5 4.5v12.5H8z", "M3.5 5.5h3V20h11v3h-14z"],
    cut: [{ d: "M11 9.5h6.5M11 12.5h6.5M11 15.5h4.5", w: 1.3 }],
  },
  library: {
    label: "Library",
    body: ["M2.5 3.5H7v18H2.5z", "M8 3.5h4.5v18H8z", "M13.4 4.6l4.3-1.2 4.6 17-4.3 1.2z"],
    cut: [{ d: "M2.5 7.5H7M8 7.5h4.5M2.5 17.5H7M8 17.5h4.5", w: 1.2 }],
  },
  project: {
    label: "Project",
    body: ["M12 1l11 11-11 11L1 12z"],
    cut: [{ d: "M7 9.8h6M9.5 12.2H17M7 14.6h4.5", w: 1.6 }],
  },
  folder: {
    label: "Folder",
    body: ["M1.5 5.5A1.5 1.5 0 0 1 3 4h6.2l2.3 2.5H21a1.5 1.5 0 0 1 1.5 1.5v11.5A1.5 1.5 0 0 1 21 21H3a1.5 1.5 0 0 1-1.5-1.5z"],
    cut: [{ d: "M1.5 9.5h21", w: 1.4 }],
  },
};

/** The symbols in atlas order (the 3D map's texture). */
export const ICONS = Object.keys(SYMBOLS) as MapIcon[];
export const ICON_INDEX: Record<MapIcon, number> = Object.fromEntries(ICONS.map((k, i) => [k, i])) as Record<MapIcon, number>;

/** The symbol for an equipment type's name ("Pumps", "Towers / Columns",
 *  "Exchangers", a codebook's own type). Order matters: a "fin fan" is an
 *  exchanger, "Columns / Compressors" (the C tag) is a column. */
export function iconForCategory(cat: string | null | undefined): MapIcon {
  const c = (cat ?? "").toLowerCase();
  if (/\bpumps?\b/.test(c)) return "pump";
  if (/towers?|columns?|strippers?|fractionators?|absorbers?|scrubbers?|splitters?/.test(c)) return "column";
  if (/exchangers?|coolers?|condensers?|reboilers?|chillers?|air ?fin|fin ?fans?/.test(c)) return "exchanger";
  if (/heaters?|furnaces?|boilers?|fired/.test(c)) return "heater";
  if (/compressors?|blowers?|\bfans?\b/.test(c)) return "compressor";
  if (/tanks?/.test(c)) return "tank";
  if (/reactors?/.test(c)) return "reactor";
  if (/vessels?|drums?|accumulators?|separators?|knock|ko pot|desalters?|settlers?|receivers?/.test(c)) return "vessel";
  if (/filters?|strainers?|coalescers?/.test(c)) return "filter";
  if (/mixers?|agitators?/.test(c)) return "mixer";
  if (/valves?|\bpsv|\bprv|\brv\b/.test(c)) return "valve";
  return "equipment";
}

/** A kind's symbol when nothing more is known about the point. */
export const ROLE_ICON: Record<MapRole, MapIcon | null> = {
  site: "site", area: "unit", areaGroup: "unit", type: "equipment", asset: "equipment", eqGroup: "equipment",
  project: "project", projects: "project", library: "library", folder: "folder", status: "documents", docgroup: "documents",
  unplaced: "document", document: "document", container: null,
};

/** How a kind wears its symbol: as its whole shape ("solid": an area is a
 *  unit, equipment its pump or column, a document a sheet), small inside
 *  its ring ("ring": a group, showing what it holds), or not at all. */
export const ICON_MODE: Record<MapRole, "solid" | "ring" | "none"> = {
  site: "solid", area: "solid", asset: "solid", project: "solid", library: "solid", folder: "solid", document: "solid",
  // An equipment type wears its own symbol whole, in its own color, never
  // small inside a ring (owner, Dec 8: "the circles around the equipment
  // icons is what makes or atleast contributes to them being
  // indistinguishable"); its name says how many it holds.
  type: "solid",
  areaGroup: "ring", eqGroup: "ring", projects: "ring", status: "ring", docgroup: "ring", unplaced: "ring",
  container: "none",
};

/** Draw a symbol into a 2D canvas, `box` px square at (x, y): its body in
 *  `fill`, its cut parts in `cut` (a color, or "erase" to cut through, or
 *  null to leave them out). `only: "cut"` draws just the cut parts. */
export function drawSymbol(ctx: CanvasRenderingContext2D, icon: MapIcon, x: number, y: number, box: number, fill: string, cut: string | "erase" | null, only?: "cut") {
  const sym = SYMBOLS[icon];
  const k = box / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(k, k);
  ctx.fillStyle = fill;
  if (only !== "cut") for (const d of sym.body) ctx.fill(new Path2D(d));
  if (sym.cut && cut) {
    if (cut === "erase") ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = cut === "erase" ? "#000" : cut;
    ctx.strokeStyle = cut === "erase" ? "#000" : cut;
    ctx.lineCap = "round"; ctx.lineJoin = "round";
    for (const c of sym.cut) {
      const p = new Path2D(c.d);
      if (c.w) { ctx.lineWidth = c.w; ctx.stroke(p); } else ctx.fill(p);
    }
  }
  ctx.restore();
}
