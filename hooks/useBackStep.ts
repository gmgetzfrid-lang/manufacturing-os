"use client";

// The phone's Back as "one step back" on a page that keeps its steps in
// memory (a package's QR page: pick, scan, fill, check). While a step is
// open, one extra entry is held in the browser's history on the same
// address. Back takes that entry, and the screen's own Back runs in place of
// the page being left. The entry carries the router's own state, so the
// router isn't told and nothing reloads (components/documents/DocInPlace
// does the same for one viewer). With nothing open no entry is held: Back
// leaves, as it should.
import { useEffect, useRef } from "react";

export function useBackStep(open: boolean, back: () => void) {
  const run = useRef(back);
  useEffect(() => { run.current = back; });
  const st = useRef({ held: false, skip: false });

  useEffect(() => {
    const onPop = () => {
      const s = st.current;
      // Our own step back (the screen went home by its own button): not a Back to act on.
      if (s.skip) { s.skip = false; return; }
      if (!s.held) return;
      // Back took the entry. It goes back in first (the step may stay open,
      // or ask before it goes), then the screen's own Back runs.
      window.history.pushState(window.history.state, "", window.location.href);
      run.current();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    const s = st.current;
    if (open && !s.held) {
      window.history.pushState(window.history.state, "", window.location.href);
      s.held = true;
    } else if (!open && s.held) {
      // Everything was closed by the screen's own buttons: the entry comes off again.
      s.held = false;
      s.skip = true;
      window.history.back();
    }
  }, [open]);
}
