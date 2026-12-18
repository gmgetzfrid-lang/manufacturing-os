"use client";

// The phone's Back as "one step back" on a page that keeps its steps in
// memory (a package's QR page: pick, scan, fill, check; a work package open
// over the plan). While a step is open, one extra entry is held in the
// browser's history on the same address. Back takes that entry, and the
// screen's own Back runs in place of the page being left. The entry carries
// the router's own state, so the router isn't told and nothing reloads
// (components/documents/DocInPlace does the same for one viewer). With
// nothing open no entry is held: Back leaves, as it should.
//
// Several pieces can hold a step at once (a drawing opened in place over an
// open package). They form a stack: a Back belongs to the newest holder
// only, and a holder taking its own entry off (closed by its own button)
// says so first, so nobody under it reads that as a Back.
import { useEffect, useRef } from "react";

const holds: number[] = [];
let seq = 0;
let skipPops = 0;
const skipped = new WeakSet<Event>();

/** Take a place in the stack as you push your history entry. */
export function backStepHold(): number { const t = ++seq; holds.push(t); return t; }
/** Give the place up (your entry is gone, or about to be). */
export function backStepRelease(t: number): void { const i = holds.indexOf(t); if (i >= 0) holds.splice(i, 1); }
/** True when the Back just pressed is yours: you are the newest holder. */
export function backStepOnTop(t: number): boolean { return holds[holds.length - 1] === t; }
/** Say it right before history.back() takes your own entry off: that pop is nobody's Back. */
export function backStepSkipNext(): void { skipPops += 1; }
/** True for a pop that a holder made itself (every listener sees the same answer). */
export function backStepSkipped(e: Event): boolean {
  if (skipped.has(e)) return true;
  if (skipPops > 0) { skipPops -= 1; skipped.add(e); return true; }
  return false;
}
// Counted off even when no holder is listening any more (it closed with its page).
if (typeof window !== "undefined") window.addEventListener("popstate", (e) => { backStepSkipped(e); });

/** How many steps deep the entry on screen is: 0 for the page's own entry.
 *  Each held entry carries its depth in its history state, so a page that
 *  comes back onto one (a reload, or Back from a page a link led to) knows
 *  it is a step, and how far under it the page's own entry is. */
export function backStepDepth(): number {
  try {
    const n = (window.history.state as { backStep?: unknown } | null)?.backStep;
    return typeof n === "number" && n > 0 ? Math.floor(n) : 0;
  } catch { return 0; }
}
/** The state for a step going in over the entry on screen: the router's own, plus the depth. */
export function backStepState(): Record<string, unknown> {
  return { ...((window.history.state as Record<string, unknown> | null) ?? {}), backStep: backStepDepth() + 1 };
}

export function useBackStep(open: boolean, back: () => void) {
  const run = useRef(back);
  useEffect(() => { run.current = back; });
  // depth: how many entries come off when it closes by its own button. One,
  // unless it took over a step that was already there (`all`): then every
  // step down to the page's own entry, so none is left to press Back through.
  const st = useRef({ held: false, tok: 0, depth: 1, all: false });

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const s = st.current;
      // A holder's own step back (it went home by its own button): not a Back to act on.
      if (backStepSkipped(e)) return;
      // Nothing held here, or something opened over this holds the newer step: the Back is its.
      if (!s.held || !backStepOnTop(s.tok)) return;
      // Back took the entry. It goes back in first (the step may stay open,
      // or ask before it goes), then the screen's own Back runs.
      const next = backStepState();
      window.history.pushState(next, "", window.location.href);
      if (s.all) s.depth = next.backStep as number;
      run.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const s = st.current;
    if (open && !s.held) {
      const at = backStepDepth();
      if (at > 0 && holds.length === 0) {
        // The page came back onto a step that is already in the history (a
        // reload with this open, or Back from a page a link here led to):
        // taken over, not doubled.
        s.all = true; s.depth = at;
      } else {
        s.all = false; s.depth = 1;
        window.history.pushState(backStepState(), "", window.location.href);
      }
      s.held = true;
      s.tok = backStepHold();
    } else if (!open && s.held) {
      // Everything was closed by the screen's own buttons: the entry comes off again.
      s.held = false;
      backStepRelease(s.tok);
      backStepSkipNext();
      window.history.go(-s.depth);
    }
  }, [open]);
  // Gone with its page (a link followed with a step open): the place in the stack is given up.
  useEffect(() => () => { const s = st.current; if (s.held) { s.held = false; backStepRelease(s.tok); } }, []);
}

/** One step back out of whatever is open on top (a menu, a sheet, a viewer,
 *  then the dialog under them), the same as Escape: each layer answers it
 *  as its own Close does, asks included (hooks/useEscapeClose). */
export function stepBackOneLayer(): void {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
}
