// lib/packageUndo.ts - Undo and Redo for a package's contents.
//
// Two people can have the same package open, and scans come in from the
// field while it is being built, so an undo never puts a whole earlier copy
// of the package back (that would wipe what came in since). Each change to
// the list is kept as a small patch instead: what came out, what went in and
// where, the names and cover marks that changed, and the order when
// something moved. Undo applies the reverse patch to the package as it
// stands now; Redo applies the patch again. Only the list is touched: never
// a status, a signed copy or a waiting scan.

import type { PkgItem } from "@/lib/woPackagesCore";

export interface ItemsPatch {
  /** Items to take out, by id. */
  take: string[];
  /** Items to put in, each at the place it had. */
  put: Array<{ item: PkgItem; at: number }>;
  /** Names and cover marks to set, by id: only the ones this change moved
   *  (a name someone else gave the item since is not put back with its cover mark). */
  set: Array<{ id: string; title?: string; cover?: boolean; coverOnly?: boolean }>;
  /** Items that moved, each put next to the neighbour it had (only when
   *  something moved). Only the moved items are named, so a move someone
   *  else made meanwhile is never undone with this one. */
  moves?: Move[];
}

/** One item moved: it stands right after `after`, or (without that) right
 *  before `before`. With neither in the list, it stays where it is. */
export interface Move { id: string; after: string | null; before: string | null }

/** The fewest items that moved between two orders of the same ids: those
 *  outside the longest run that kept its order. */
function movedIds(before: string[], after: string[]): Set<string> {
  const at = new Map(before.map((id, k) => [id, k]));
  const pos = after.map((id) => at.get(id)!);
  // Longest increasing run (patience sort), kept by index into `after`.
  const tails: number[] = [], prev: number[] = new Array(pos.length).fill(-1);
  pos.forEach((p, i) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (pos[tails[mid]] < p) lo = mid + 1; else hi = mid; }
    if (lo > 0) prev[i] = tails[lo - 1];
    tails[lo] = i;
  });
  const stay = new Set<string>();
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) stay.add(after[i]);
  return new Set(after.filter((id) => !stay.has(id)));
}

/** One change to the list, both ways. */
export interface ListEdit {
  /** What was done, said back ("Checklist taken out"). */
  label: string;
  undo: ItemsPatch;
  redo: ItemsPatch;
  /** Made on a package already approved or printed: its "changed since"
   *  mark before the edit and the one the edit set, so taking the edit back
   *  takes its mark back too (a list back as printed isn't "changed"). */
  stamp?: { from: string | null; to: string };
}

const sameFace = (a: PkgItem, b: PkgItem) => a.title === b.title && !!a.cover === !!b.cover && !!a.coverOnly === !!b.coverOnly;

/** The patch that turns the list `from` into the list `to`. */
export function itemsPatch(from: PkgItem[], to: PkgItem[]): ItemsPatch {
  const was = new Map(from.map((i) => [i.id, i]));
  const now = new Set(to.map((i) => i.id));
  const take = from.filter((i) => !now.has(i.id)).map((i) => i.id);
  const put = to.map((item, at) => ({ item, at })).filter((x) => !was.has(x.item.id));
  const set = to.flatMap((i) => {
    const b = was.get(i.id);
    if (!b || sameFace(i, b)) return [];
    return [{
      id: i.id,
      ...(i.title !== b.title ? { title: i.title } : {}),
      ...(!!i.cover !== !!b.cover ? { cover: !!i.cover } : {}),
      ...(!!i.coverOnly !== !!b.coverOnly ? { coverOnly: !!i.coverOnly } : {}),
    }];
  });
  const before = from.filter((i) => now.has(i.id)).map((i) => i.id);
  const after = to.filter((i) => was.has(i.id)).map((i) => i.id);
  if (before.join("\n") === after.join("\n")) return { take, put, set };
  // Each moved item, in the new order: after the one before it there (put
  // first, so it is in place), else before the next one that didn't move.
  const moved = movedIds(before, after);
  const moves: Move[] = [];
  after.forEach((id, k) => {
    if (!moved.has(id)) return;
    const next = after.slice(k + 1).find((x) => !moved.has(x)) ?? null;
    moves.push({ id, after: k > 0 ? after[k - 1] : null, before: next });
  });
  return { take, put, set, moves };
}

/** Nothing in it: the change didn't touch the list. */
export const patchEmpty = (p: ItemsPatch) => !p.take.length && !p.put.length && !p.set.length && !p.moves?.length;

/** A change to the list as an edit that can be undone and redone, or null when the list is the same. */
export function listEdit(label: string, before: PkgItem[], after: PkgItem[]): ListEdit | null {
  const redo = itemsPatch(before, after);
  return patchEmpty(redo) ? null : { label, redo, undo: itemsPatch(after, before) };
}

/** The patch on the list as it stands now. An item someone else already
 *  took out is left out; one already back isn't added twice; an item the
 *  patch doesn't name keeps its place. */
export function applyItems(items: PkgItem[], p: ItemsPatch): PkgItem[] {
  const take = new Set(p.take);
  let next = items.filter((i) => !take.has(i.id));
  const set = new Map(p.set.map((s) => [s.id, s]));
  next = next.map((i) => {
    const s = set.get(i.id);
    if (!s) return i;
    const out: PkgItem = { ...i };
    if (s.title !== undefined) out.title = s.title;
    if (s.cover === true) out.cover = true; else if (s.cover === false) delete out.cover;
    if (s.coverOnly === true) out.coverOnly = true; else if (s.coverOnly === false) delete out.coverOnly;
    return out;
  });
  for (const m of p.moves ?? []) {
    // Each moved item next to its neighbour as it stands now; the rest stay put.
    const from = next.findIndex((i) => i.id === m.id);
    if (from < 0) continue;
    const rest = next.filter((_, k) => k !== from);
    const a = m.after ? rest.findIndex((i) => i.id === m.after) : -1;
    const b = a < 0 && m.before ? rest.findIndex((i) => i.id === m.before) : -1;
    const to = a >= 0 ? a + 1 : b;
    if (to < 0) continue;
    rest.splice(to, 0, next[from]);
    next = rest;
  }
  for (const { item, at } of [...p.put].sort((x, y) => x.at - y.at)) {
    if (next.some((i) => i.id === item.id)) continue;
    next.splice(Math.min(Math.max(0, at), next.length), 0, item);
  }
  return next;
}

/** The edit after one of its steps ran on the list `before`: what that step
 *  took out is kept as it stood then (a signed copy or a new name that came
 *  in since goes with it), so the opposite step puts the real thing back
 *  where it was, never an older copy of it. */
export function keepTaken(e: ListEdit, dir: "undo" | "redo", before: PkgItem[]): ListEdit {
  const ran = dir === "undo" ? e.undo : e.redo;
  if (!ran.take.length) return e;
  const taken = new Set(ran.take);
  const live = new Map<string, { item: PkgItem; at: number }>();
  before.forEach((item, at) => { if (taken.has(item.id)) live.set(item.id, { item, at }); });
  if (!live.size) return e;
  const other = dir === "undo" ? e.redo : e.undo;
  // (Only what the opposite step already puts back: nothing new is added to it.)
  const fresh: ItemsPatch = { ...other, put: other.put.map((p) => live.get(p.item.id) ?? p) };
  return dir === "undo" ? { ...e, redo: fresh } : { ...e, undo: fresh };
}

/** Undo and Redo, newest last. */
export interface ListHistory { past: ListEdit[]; future: ListEdit[] }
export const NO_HISTORY: ListHistory = { past: [], future: [] };
/** How many changes Undo goes back. */
export const HISTORY_MAX = 50;

/** A change was made: it can be undone, and what was undone before can't be redone any more. */
export const didEdit = (h: ListHistory, e: ListEdit): ListHistory => ({ past: [...h.past, e].slice(-HISTORY_MAX), future: [] });
/** The last change, taken back: it moves to Redo. */
export const didUndo = (h: ListHistory): ListHistory => (h.past.length ? { past: h.past.slice(0, -1), future: [...h.future, h.past[h.past.length - 1]] } : h);
/** The last undone change, done again: it moves back to Undo. */
export const didRedo = (h: ListHistory): ListHistory => (h.future.length ? { past: [...h.past, h.future[h.future.length - 1]], future: h.future.slice(0, -1) } : h);

/** The step `dir` on the edit `e` went through: it moves across as `as`
 *  (the same edit, with what it took out kept as it stood). When `e` is no
 *  longer the one on top the history moved on meanwhile, and nothing moves. */
export function didStep(h: ListHistory, dir: "undo" | "redo", e: ListEdit, as: ListEdit = e): ListHistory {
  if (dir === "undo") return h.past[h.past.length - 1] === e ? { past: h.past.slice(0, -1), future: [...h.future, as] } : h;
  return h.future[h.future.length - 1] === e ? { past: [...h.past, as], future: h.future.slice(0, -1) } : h;
}

/** Items that became something else under the same id (a file filed to its
 *  equipment is a controlled drawing now, and its stored copy is gone):
 *  every kept edit that could put the old one back puts the new one back. */
export function swapHeld(h: ListHistory, now: PkgItem[]): ListHistory {
  const by = new Map(now.map((i) => [i.id, i]));
  if (!by.size) return h;
  const patch = (p: ItemsPatch): ItemsPatch => (p.put.some((x) => by.has(x.item.id)) ? { ...p, put: p.put.map((x) => (by.has(x.item.id) ? { ...x, item: by.get(x.item.id)! } : x)) } : p);
  const edit = (e: ListEdit): ListEdit => {
    const undo = patch(e.undo), redo = patch(e.redo);
    return undo === e.undo && redo === e.redo ? e : { ...e, undo, redo };
  };
  return { past: h.past.map(edit), future: h.future.map(edit) };
}

/** Every item any kept edit could still put back (its files stay until the window closes). */
export function heldItems(h: ListHistory): PkgItem[] {
  const seen = new Map<string, PkgItem>();
  for (const e of [...h.past, ...h.future]) for (const p of [...e.undo.put, ...e.redo.put]) seen.set(p.item.id, p.item);
  return [...seen.values()];
}

/** Items this window itself took out and could put back: what its kept
 *  edits removed (Undo puts them in) and what its Undo removed (Redo puts
 *  them in). Only these are its to delete once they can't come back: an
 *  item it added that someone else took out is theirs to bring back. */
export function takenHere(h: ListHistory): PkgItem[] {
  const seen = new Map<string, PkgItem>();
  for (const e of h.past) for (const p of e.undo.put) seen.set(p.item.id, p.item);
  for (const e of h.future) for (const p of e.redo.put) seen.set(p.item.id, p.item);
  return [...seen.values()];
}

/** What this window took out (takenHere) under `was` that `now` can't put
 *  back any more: nothing left here waits for its files. */
export function droppedTaken(was: ListHistory, now: ListHistory): PkgItem[] {
  const kept = new Set(heldItems(now).map((i) => i.id));
  return takenHere(was).filter((i) => !kept.has(i.id));
}

/** Items the history `was` could put back and `now` no longer can (a new
 *  change ended what Redo held, or an edit fell past the limit). An item
 *  among them that isn't in the package has nothing left to wait for. */
export function droppedHeld(was: ListHistory, now: ListHistory): PkgItem[] {
  const kept = new Set(heldItems(now).map((i) => i.id));
  return heldItems(was).filter((i) => !kept.has(i.id));
}

/** Redo ended (a change that isn't a list edit was made): what was undone can't be done again. */
export const noRedo = (h: ListHistory): ListHistory => (h.future.length ? { past: h.past, future: [] } : h);
