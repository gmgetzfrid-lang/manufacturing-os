// lib/editHistory.ts - Undo and Redo for something being written on the
// screen before it's saved (the step-out). Each change keeps what there was
// before it; typing in one box is one change, not one per letter.

export interface Snaps<T> {
  /** What there was before each change, oldest first. */
  past: Array<{ v: T; key?: string; at: number }>;
  /** What Undo took away, to put back with Redo (the next one last). */
  future: T[];
}
export const NO_SNAPS: Snaps<never> = { past: [], future: [] };

/** How many changes Undo goes back. */
export const SNAPS_MAX = 100;
/** Changes to the same box this close together are one change (ms). */
export const SNAPS_JOIN = 1200;

/** Before a change: keep what there was. `key` names the box being typed
 *  in ("task:abc"); more typing there within a moment joins the change
 *  already kept. Anything undone can't be redone after a new change. */
export function snap<T>(h: Snaps<T>, before: T, key: string | undefined, now: number): Snaps<T> {
  const last = h.past[h.past.length - 1];
  if (key && last && last.key === key && now - last.at < SNAPS_JOIN) return { past: [...h.past.slice(0, -1), { ...last, at: now }], future: [] };
  return { past: [...h.past, { v: before, key, at: now }].slice(-SNAPS_MAX), future: [] };
}

/** Undo: what there was before the last change (`now` is kept for Redo). Null: nothing to undo. */
export function back<T>(h: Snaps<T>, now: T): { h: Snaps<T>; to: T } | null {
  const last = h.past[h.past.length - 1];
  if (!last) return null;
  return { h: { past: h.past.slice(0, -1), future: [...h.future, now] }, to: last.v };
}

/** Redo: what Undo last took away (`now` goes back on Undo's list). Null: nothing to redo. */
export function forward<T>(h: Snaps<T>, now: T, at: number): { h: Snaps<T>; to: T } | null {
  if (!h.future.length) return null;
  return { h: { past: [...h.past, { v: now, at }], future: h.future.slice(0, -1) }, to: h.future[h.future.length - 1] };
}
