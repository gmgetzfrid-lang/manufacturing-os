// lib/warmLoads.ts - a load started early and picked up later, and the last
// answer each load gave.
//
// The sign-in page knows the account and its workspace before the dashboard
// opens; it starts the dashboard's loads (the layout, what needs you) while
// the sign-in check runs, and the dashboard picks up the same load instead
// of starting again. A load is shared for a short while (20 s by default);
// a refresh asks with `fresh` and gets a new one.
//
// The while is counted from the load's answer, not from its start: it is
// how old an answer may be. Counted from the start, a slow connection (or
// the sign-in check holding the first requests back) used the time up
// before the answer was in, and every later ask went out again: a project
// page read its whole schedule twice on a slow phone. A load still on its
// way is shared in the meantime: for 15 s, or for the asker's own while
// when that is longer, a minute at most. A big read that takes over 15 s
// is not started again beside itself, and one that never answers doesn't
// keep every later ask waiting on it.
//
// The same sharing serves one page's many views: a project page mounts a
// dozen pieces that each ask for the project's shift times, one after
// another, so the sharing of reads in flight (lib/requestLog) misses most
// of them. With a few seconds' maxAgeMs the first answer serves the rest;
// a save forgets it (forgetLoad).
//
// The last answer of each load is kept too (lastLoaded), so a screen opened
// again shows what it showed last time at once while it loads afresh. Every
// key names the account and the workspace it was loaded for, so one never
// shows another's; signing out forgets them all (forgetLoads).

// `at`: when the load answered; while it is on its way (`open`), when it started.
// `began`: when it started, kept after the answer too (a catch-up asks by it).
type Kept = { at: number; began: number; p: Promise<unknown>; open: boolean };
const store = new Map<string, Kept>();
const ON_ITS_WAY_MS = 15_000;
// `n` orders the answers: the load started last wins, whichever answers first.
const last = new Map<string, { n: number; v: unknown }>();
let started = 0;
// Bumped by forgetLoads: a load still on its way when the account signs
// out never lands in `last`.
let generation = 0;

// `startedWithinMs`: share only a load STARTED this recently, on its way or
// answered (the feed's catch-up: "read it now", once for every reader).
export function sharedLoad<T>(key: string, load: () => Promise<T>, opts: { maxAgeMs?: number; fresh?: boolean; startedWithinMs?: number } = {}): Promise<T> {
  const hit = store.get(key);
  if (!opts.fresh && hit) {
    const now = Date.now();
    const maxAge = opts.maxAgeMs ?? 20_000;
    const young = opts.startedWithinMs != null
      ? now - hit.began < opts.startedWithinMs
      : now - hit.at < (hit.open ? Math.max(ON_ITS_WAY_MS, Math.min(maxAge, 60_000)) : maxAge);
    if (young) return hit.p as Promise<T>;
  }
  const n = ++started;
  const gen = generation;
  const p = load();
  const began = Date.now();
  const kept: Kept = { at: began, began, p, open: true };
  store.set(key, kept);
  p.then((v) => {
    kept.open = false;
    kept.at = Date.now();
    // The newest answer wins, whichever arrives first.
    if (gen !== generation) return;
    const had = last.get(key);
    if (!had || had.n <= n) last.set(key, { n, v });
  }, () => {
    // A failed load is not kept: the next ask tries again.
    if (store.get(key) === kept) store.delete(key);
  });
  return p;
}

/** The last answer a load with this key gave (any age), or undefined. */
export function lastLoaded<T>(key: string | null | undefined): T | undefined {
  return key ? (last.get(key)?.v as T | undefined) : undefined;
}

/** Keep an answer a screen read on its own (not through sharedLoad). */
export function keepLoaded<T>(key: string, v: T): void {
  last.set(key, { n: ++started, v });
}

/** Forget one shared load (after a save changed what it read): whoever
 *  asks next reads again. */
export function forgetLoad(key: string): void { store.delete(key); }

/** Forget every shared load and every kept answer (signing out). */
export function forgetLoads(): void { generation++; store.clear(); last.clear(); }

export const dashKey = (uid: string) => `dash:${uid}`;
export const inboxKey = (orgId: string, uid: string) => `inbox:${orgId}|${uid}`;
