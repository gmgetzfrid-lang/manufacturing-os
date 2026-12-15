// Today on a wide screen is two columns: what needs you on the left, Ask on
// the right, the site map across the full width under both. Ask is tall and
// "Nothing needs you" is short, so with no notifications the left column
// ended a long way above the map and the room beside Ask sat empty (he:
// "the wasted blank space with no notifications in place"). This says what
// comes up under the ring to use that room, and no more than that: the map
// stays near the top.
//
//   a row of cards, no setup steps   the cards fill it
//   no cards, setup steps            the setup steps come up under the ring
//   no cards, no setup steps         your projects; with none, the
//                                    documents to jump back into; with
//                                    neither, the ring's card stands as
//                                    tall as Ask
//   a row of cards and setup steps   the steps take a row of their own
//                                    across both columns, under the cards
//                                    and Ask (beside Ask they made that
//                                    column twice the height of the other)
//   First up under the ring          nothing comes up: in a narrow column
//                                    the ring's card is already about as
//                                    tall as Ask, so there is no room to
//                                    use, and the map stays right after
//                                    what needs you (setup steps take a
//                                    row of their own, as with the cards)
//
// Ask is the right column by itself and runs down to where the left one
// ends, so the two always end together.
//
// A piece is drawn once, in its place: nothing is placed until the reads
// that decide its place are in (a section drawn under the map and then
// moved up beside Ask is a page that jumps). And nothing moves on a phone
// or a narrow window: one column reads in the same order either way, so
// there the pieces stay where they always were.

export type Have = "some" | "none" | "loading";

/** Where a section that can come up goes: under the ring, below the map,
 *  or nowhere yet (its place isn't known until more is read). */
export type Place = "under" | "below" | "wait";

export interface BesideAsk {
  /** Where the setup steps go: under the ring; a row of their own across
   *  both columns; after Ask in its box (one column: a phone, a narrow
   *  window); or not shown. */
  setup: "under" | "row" | "side" | null;
  /** Your projects. */
  projects: Place;
  /** The documents to jump back into. */
  jump: Place;
  /** Nothing is under the ring's card: it stands as tall as Ask. */
  heroFills: boolean;
}

export function besideAsk(s: {
  /** There is a right column (Ask, or the setup steps). */
  side: boolean;
  /** The two columns are showing now (the page is wide enough). */
  wide: boolean;
  /** The row of cards is under the ring (or its outline, while it loads). */
  cards: boolean;
  /** The setup steps show (or their outline does). */
  setup: boolean;
  projects: Have;
  docs: Have;
  /** What needs you and the setup counts have both been read. */
  settled: boolean;
  /** The ring's card already stands about as tall as Ask by itself: First
   *  up sits under the ring (a narrow column), not beside it. */
  tallRing?: boolean;
}): BesideAsk {
  // One column at every width (a viewer or a contractor): nothing to even up.
  if (!s.side) return { setup: null, projects: "below", jump: "below", heroFills: false };
  // One column right now: nothing comes up, and the steps stay after Ask.
  if (!s.wide) return { setup: s.setup ? "side" : null, projects: "below", jump: "below", heroFills: false };
  const setup = !s.setup ? null : s.cards || s.tallRing ? "row" : "under";
  // Until what needs you and the setup counts are read, it isn't known
  // whether the room under the ring is free.
  if (!s.settled) return { setup, projects: "wait", jump: "wait", heroFills: false };
  // The cards or the setup steps take the room, or the ring's own card
  // already does: the rest stays below the map.
  if (s.cards || s.setup || s.tallRing) return { setup, projects: "below", jump: "below", heroFills: false };
  return {
    setup,
    projects: "under",
    // The documents take the room your projects leave, so they wait for
    // your projects to be read.
    jump: s.projects === "loading" ? "wait" : s.projects === "none" ? "under" : "below",
    // Only once every read is in, so the card never grows and then shrinks
    // again when something lands under it.
    heroFills: s.projects === "none" && s.docs === "none",
  };
}
