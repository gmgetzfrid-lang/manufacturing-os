// lib/mapNames.ts: where a point's name sits on the site map. Pure.
//
// A name is the words alone and sits by its own symbol, clear of every
// other one. On or against another thing's symbol it reads as that thing's
// name (owner, Dec 15: "there are multiple icons and its weird equipment
// icons wheres its talking about document s ... things reads strange": a
// heater's symbol in front of the filters' name, a filter's tag right
// under a heater). So a name takes the first spot round its own symbol
// that is clear, and where none is it waits until you come closer.

/** The gap between a name and its own symbol, in px (a name to the side of
 *  its symbol stands 1 px further). */
export const NAME_GAP = 3;
/** The clear space a name keeps from every other thing's symbol, in px:
 *  twice its own gap, so a name always reads as its own point's. */
export const NAME_CLEAR = 6;
/** A spot a name does not have yet needs this much more clear space, in px:
 *  wider to come in than to stay, so a name at the line never flips in and
 *  out as the map drifts. */
export const NAME_ENTER = 2;
/** A name that has to take a spot that is not clear keeps the one it has
 *  unless another has this much more room, in px. */
export const NAME_STAY = 4;
/** A name that runs to one side starts or ends this far past its point's
 *  middle, in px. */
export const NAME_RUN = 12;

/** The spots a point's name can take, first choice first: 0 over it, 1 to
 *  its right, 2 to its left, 3 under it, then over it running right (4) or
 *  left (5) and under it running right (6) or left (7).
 *
 *  These give where the name's middle sits from its point's (x to the
 *  right, y up) for a symbol of radius `r0` (its gap included) and a name
 *  `hw` by `hh` in half sizes. `mid` is x for the two centred spots, which
 *  the map's edges can push. */
export const nameOffX = (k: number, r0: number, hw: number, mid: number): number =>
  k === 1 ? r0 + 1 + hw : k === 2 ? -(r0 + 1 + hw) : k === 4 || k === 6 ? hw - NAME_RUN : k === 5 || k === 7 ? NAME_RUN - hw : mid;
export const nameOffY = (k: number, r0: number, hh: number): number =>
  k === 1 || k === 2 ? 0 : k === 3 || k === 6 || k === 7 ? -(r0 + hh) : r0 + hh;

/** How many spots a name `w` px wide has: a short one has nowhere to run
 *  to, so the four sides only. */
export const nameSpots = (w: number): number => (w / 2 - NAME_RUN >= 8 ? 8 : 4);

/** The spot to try on turn `t` (0 first) for a name whose spot was `prev`:
 *  the one it has first, then the rest in order, each once. */
export const spotAt = (t: number, prev: number): number => (t === 0 ? prev : t <= prev ? t - 1 : t);

/** How well a spot serves a name, from the clear space it leaves to other
 *  things' symbols (`gapOther`) and to the name's own pieces (`gapOwn`), in
 *  px (under 0: the name would lie on one). `has`: the spot the name is on.
 *
 *  3: clear. The first such spot is taken.
 *  2: the name of a group of like pieces (`overOwn`) lying on its own
 *     pieces, clear of everything else: "Exchangers (40)" over its
 *     exchangers reads as the name of the lot.
 *  1: a name that must show whatever stands round it (`must`: what you
 *     picked, a piece on the running flow), or one you found (`near`) that
 *     comes close to a symbol but lies on none.
 *  0: no: the name waits until you come closer.
 *
 *  Of the spots that are not clear, the highest wins, then the most room. */
export function spotTier(gapOther: number, gapOwn: number, has: boolean, overOwn: boolean, must: boolean, near: boolean): 0 | 1 | 2 | 3 {
  const need = has ? NAME_CLEAR : NAME_CLEAR + NAME_ENTER;
  const room = Math.min(gapOther, gapOwn);
  if (room >= need) return 3;
  if (overOwn && gapOther >= need) return 2;
  return must || (near && room >= 0) ? 1 : 0;
}

/** The gap between a name's box and a symbol at (cx, cy) of radius `r`, in
 *  px; under 0 the box lies on it. A solid symbol is measured as its whole
 *  square, corners and all (a little more than is drawn: the safe side); a
 *  ring or a ball as its circle. */
export function boxGap(x0: number, y0: number, x1: number, y1: number, cx: number, cy: number, r: number, solid: boolean): number {
  const dx = Math.max(x0 - cx, 0, cx - x1), dy = Math.max(y0 - cy, 0, cy - y1);
  return (solid ? Math.max(dx, dy) : Math.hypot(dx, dy)) - r;
}
