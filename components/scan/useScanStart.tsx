"use client";

// One tap from a Scan button to the phone's camera. The scanner used to
// open first, on a nearly empty screen that asked for a second tap ("Take a
// photo"). A screen with Scan buttons keeps this hidden camera input on the
// page; `start` clicks it inside the tap (a browser only opens the camera
// from a tap), and the photo that comes back goes to the scanner as its
// first page (DocScanner `firstFile`), which opens on "Reading the photo…".
//
// The scanner's own first screen (the tip, Take a photo, Choose a photo and
// the drop zone) still opens when:
//   - the screen is used with a mouse: there it is where a photo is dropped;
//   - the camera is closed with no photo (the input's `cancel` event);
//   - the last try brought nothing back at all (a browser with no `cancel`
//     event, or a camera that never opened): the next tap goes this way.
//
//   const camera = useScanStart<Ask>((what, first) => setScan({ ...what, first }));
//   <Button onClick={() => camera.start({ for: "add" })}>Scan pages</Button>
//   {camera.input}
//   {scan && <DocScanner open firstFile={scan.first} ... />}

import React from "react";

/** `open(what, first)` shows the scanner for `what`; `first` is the photo
 *  just taken, when there is one. */
export function useScanStart<T>(open: (what: T, first?: File) => void): {
  /** Call it straight from the tap on a Scan button or menu row. */
  start: (what: T) => void;
  /** The hidden camera input: put it once on the screen that has the buttons. */
  input: React.JSX.Element;
} {
  const el = React.useRef<HTMLInputElement | null>(null);
  /** What the camera was opened for and when, until its photo (or its cancel) is back. */
  const asked = React.useRef<{ what: T; at: number } | null>(null);
  // The caller's newest `open`: the camera can stay open a long while.
  const run = React.useRef(open);
  React.useEffect(() => { run.current = open; });

  // The input's own events, put on when it mounts. React has no `cancel`
  // for a file input, so both are plain listeners.
  const wire = React.useCallback((node: HTMLInputElement | null) => {
    el.current = node;
    if (!node) return;
    const back = (first?: File) => {
      const a = asked.current;
      asked.current = null;
      if (a) run.current(a.what, first);
    };
    const onChange = () => {
      const first = node.files?.[0];
      node.value = ""; // the same photo can be taken again
      back(first);
    };
    const onCancel = () => back();
    node.addEventListener("change", onChange);
    node.addEventListener("cancel", onCancel);
    return () => {
      node.removeEventListener("change", onChange);
      node.removeEventListener("cancel", onCancel);
      el.current = null;
    };
  }, []);

  const start = (what: T) => {
    const node = el.current;
    const a = asked.current;
    // A second tap while the camera is opening: the first one stands.
    if (a && Date.now() - a.at < 1000) return;
    // No camera to open from here, or the last try brought nothing back:
    // the scanner's own first screen.
    if (!node || a || !window.matchMedia("(pointer: coarse)").matches) {
      asked.current = null;
      run.current(what);
      return;
    }
    asked.current = { what, at: Date.now() };
    node.click();
    // The scan's worker is fetched while the camera is open, so the photo
    // that comes back is not kept waiting on a download.
    void import("@/lib/scan/scanClient").then((m) => m.warmScan()).catch(() => {});
  };

  return {
    start,
    input: <input ref={wire} type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden className="sr-only" />,
  };
}
