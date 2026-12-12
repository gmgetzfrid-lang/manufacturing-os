// lib/siteView.ts: the view Home's site map was left on (this browser
// only), read back whole. Whatever is saved (an older version, a value
// that is not a view, nothing at all) gives a full view: a bad part falls
// back to how the map starts, so a saved view never breaks the map.

import { FOCI, type Focus, type AspectState } from "@/lib/estateFocus";
import { shapeFromSaved, type MapShapeName } from "@/lib/mapShapes";
import { SITE_VIEW_KEY } from "@/lib/siteShowcase";

export type Nest = "collapsed" | "expanded";
export type SavedView = { focus: Focus; aspects: Partial<Record<Focus, AspectState>>; names: boolean; play: boolean; shape: MapShapeName; apart: boolean; night: boolean; key: boolean; nest: Nest };
/** Pulled apart is how the map starts (owner, Dec 8: "the pulled apart
 *  state should be default"), and playing (owner, Dec 8: "the default
 *  should be play"). */
export const NO_VIEW: SavedView = { focus: "area", aspects: {}, names: true, play: true, shape: "tower", apart: true, night: false, key: true, nest: "collapsed" };
/** The saved view's version: one saved before Pull apart became the
 *  start opens pulled apart once, then keeps whatever you choose. */
export const VIEW_V = 2;

/** A saved view (the text kept in the browser) as a whole view. */
export function viewFromSaved(raw: string | null): SavedView {
  try {
    const v = JSON.parse(raw ?? "null") as Partial<SavedView> | null;
    if (!v || typeof v !== "object") return NO_VIEW;
    return {
      focus: FOCI.some((f) => f.key === v.focus) ? (v.focus as Focus) : "area",
      aspects: v.aspects && typeof v.aspects === "object" ? v.aspects : {},
      names: v.names !== false,
      // Playing unless you pressed Pause (an old saved "still" opens playing).
      play: v.play !== false,
      shape: shapeFromSaved(v.shape)?.shape ?? "tower",
      apart: (v as { v?: unknown }).v === VIEW_V ? v.apart === true || shapeFromSaved(v.shape)?.apart === true : true,
      night: v.night === true,
      key: v.key !== false,
      // Collapsed until you choose Expanded (owner, Dec 9: a collapsed mode
      // with only the roots, and an expanded one with everything there).
      nest: v.nest === "expanded" ? "expanded" : "collapsed",
    };
  } catch { return NO_VIEW; }
}

/** The view this browser kept, or how the map starts. */
export function readView(): SavedView {
  try { return viewFromSaved(localStorage.getItem(SITE_VIEW_KEY)); } catch { return NO_VIEW; }
}
