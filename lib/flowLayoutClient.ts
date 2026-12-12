"use client";

// A unit's flow laid out off the page's thread, and kept: in memory for the
// visit, in the browser for the next one. The same flow is laid out once.
import { layTrace, packTrace, unpackTrace, traceKey, type TraceInput, type TraceLayout } from "./flowLayout";

const kept = new Map<string, TraceLayout>();
const asked = new Map<string, Promise<TraceLayout>>();
const STORE = "mos.flowLayout.";
/** Layouts kept in the browser, newest last. */
const INDEX = "mos.flowLayout.index";
const KEEP = 12;
/** How long the worker gets before the wait is given up. */
const LIMIT_MS = 20_000;

let worker: Worker | null | undefined;
const waiting = new Map<string, Array<(r: { layout?: TraceLayout; error?: string }) => void>>();

function theWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./flowLayout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ key: string; layout?: TraceLayout; error?: string }>) => {
      const fs = waiting.get(e.data.key) ?? [];
      waiting.delete(e.data.key);
      for (const f of fs) f(e.data);
    };
    worker.onerror = () => {
      // A worker that can't start: lay out here instead, from now on.
      worker?.terminate();
      worker = null;
      for (const fs of waiting.values()) for (const f of fs) f({ error: "worker" });
      waiting.clear();
    };
  } catch { worker = null; }
  return worker;
}

function stored(key: string): TraceLayout | null {
  try { const t = localStorage.getItem(STORE + key); return t ? unpackTrace(t) : null; } catch { return null; }
}
function store(key: string, L: TraceLayout) {
  try {
    const idx = (JSON.parse(localStorage.getItem(INDEX) ?? "[]") as string[]).filter((k) => k !== key);
    idx.push(key);
    while (idx.length > KEEP) { const old = idx.shift()!; localStorage.removeItem(STORE + old); }
    localStorage.setItem(STORE + key, packTrace(L));
    localStorage.setItem(INDEX, JSON.stringify(idx));
  } catch { /* the browser keeps nothing: laid out again next visit */ }
}

/** The layout if it's ready (worked out before, this visit or the last). */
export function traceReady(key: string): TraceLayout | null {
  const hit = kept.get(key);
  if (hit) return hit;
  const s = stored(key);
  if (s) kept.set(key, s);
  return s;
}

/** Lay it out (in the worker where there is one) and keep it. */
export function layTraceAsync(input: TraceInput, key = traceKey(input)): Promise<TraceLayout> {
  const ready = traceReady(key);
  if (ready) return Promise.resolve(ready);
  const going = asked.get(key);
  if (going) return going;
  // On this thread, when there is no worker or it failed: a throw here is a
  // failure the caller hears (the wait used to never end).
  const here = () => new Promise<TraceLayout>((ok, no) => setTimeout(() => { try { ok(layTrace(input)); } catch (e) { no(e); } }, 0));
  const p = new Promise<TraceLayout>((ok, no) => {
    const w = theWorker();
    if (!w) { here().then(ok, no); return; }
    let done = false;
    const end = (r: { layout?: TraceLayout; error?: string }) => {
      if (done) {
        // An answer after the wait ran out is still kept: the next ask has it.
        if (r.layout) { kept.set(key, r.layout); store(key, r.layout); }
        return;
      }
      done = true;
      clearTimeout(limit);
      if (r.layout) ok(r.layout);
      else if (r.error === "slow") no(new Error("The layout took too long."));
      else here().then(ok, no);
    };
    // A worker that hasn't answered in a while: say so (the caller offers
    // Try again) rather than freeze the page doing the same work here.
    const limit = setTimeout(() => end({ error: "slow" }), LIMIT_MS);
    const fs = waiting.get(key) ?? [];
    fs.push(end);
    waiting.set(key, fs);
    if (fs.length === 1) w.postMessage({ key, input });
  }).then(
    (L) => { kept.set(key, L); store(key, L); asked.delete(key); return L; },
    // Not kept: the next ask tries again.
    (e) => { asked.delete(key); throw e; },
  );
  asked.set(key, p);
  return p;
}
