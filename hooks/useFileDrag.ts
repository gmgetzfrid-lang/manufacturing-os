"use client";

// A drop box that answers back: while files are dragged over it, it lights
// up and says what will happen. Only file drags count (not text or rows).
//
// Two more things, shared by every drop zone on the page:
//   - The page knows when files are being dragged into the window at all
//     (one set of window listeners for the whole app), so every zone can
//     show "you can drop here" before the file reaches it
//     (`usePageFileDrag`, and `page` on the hook).
//   - Given `accept`, a zone refuses a file it can't take while it is
//     still over it ("PDFs only") instead of lighting up, and the cursor
//     says no.
// A file let go anywhere else on the page is caught, so the browser never
// opens it in place of the app.
//
// The drop zone itself (the look, the picker, paste, the list of picked
// files) is components/ui/DropZone; use that for any new place.
import { useRef, useState, useSyncExternalStore } from "react";
import { describeAccept, letGoWords, onlyWords, typeVerdict } from "@/lib/fileDrop";

const isFileDrag = (e: { dataTransfer?: DataTransfer | null }) =>
  Array.from(e.dataTransfer?.types ?? []).includes("Files");

/** How many files a drag carries (at least 1: some browsers hide them). */
function fileCount(dt: DataTransfer | null | undefined): number {
  const items = Array.from(dt?.items ?? []).filter((i) => i.kind === "file");
  return Math.max(1, items.length);
}

// ── The page-wide drag: one set of window listeners, shared ──────────
let pageCount = 0;
/** Goes up by one each time a new drag comes onto the page, so a zone
 *  can tell a fresh drag from what was left over from the last one. */
let session = 0;
let depth = 0;
let watchdog: number | undefined;
const subscribers = new Set<() => void>();

function setPage(n: number) {
  if (n === pageCount) return;
  if (pageCount === 0) session += 1;
  pageCount = n;
  subscribers.forEach((fn) => fn());
}
function resetPage() {
  depth = 0;
  window.clearTimeout(watchdog);
  setPage(0);
}
/** A drag that leaves without telling us (some browsers skip the last
 *  dragleave) ends itself: dragover fires every few hundred ms while a
 *  file is over the page, so a second of quiet means it's gone. */
function arm() {
  window.clearTimeout(watchdog);
  watchdog = window.setTimeout(resetPage, 1000);
}
const isEditable = (t: EventTarget | null) =>
  t instanceof Element && !!t.closest("input, textarea, [contenteditable=''], [contenteditable='true']");

const onEnter = (e: DragEvent) => {
  if (!isFileDrag(e)) return;
  depth += 1;
  setPage(fileCount(e.dataTransfer));
  arm();
};
const onOverCapture = (e: DragEvent) => {
  if (!isFileDrag(e)) return;
  if (pageCount === 0) setPage(fileCount(e.dataTransfer));
  arm();
};
const onLeave = (e: DragEvent) => {
  if (!isFileDrag(e)) return;
  depth = Math.max(0, depth - 1);
  if (depth === 0) resetPage();
};
const onEnd = () => resetPage();
// Not over a drop zone: say no (the cursor shows it) and never let the
// browser open the file in place of the app. Fields keep their own drop.
const onOverBubble = (e: DragEvent) => {
  if (!isFileDrag(e) || e.defaultPrevented || isEditable(e.target)) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
};
const onDropBubble = (e: DragEvent) => {
  if (!isFileDrag(e) || e.defaultPrevented || isEditable(e.target)) return;
  e.preventDefault();
};

function subscribe(fn: () => void) {
  if (subscribers.size === 0) {
    window.addEventListener("dragenter", onEnter, true);
    window.addEventListener("dragover", onOverCapture, true);
    window.addEventListener("dragleave", onLeave, true);
    window.addEventListener("drop", onEnd, true);
    window.addEventListener("dragend", onEnd, true);
    window.addEventListener("dragover", onOverBubble);
    window.addEventListener("drop", onDropBubble);
  }
  subscribers.add(fn);
  return () => {
    subscribers.delete(fn);
    if (subscribers.size === 0) {
      window.removeEventListener("dragenter", onEnter, true);
      window.removeEventListener("dragover", onOverCapture, true);
      window.removeEventListener("dragleave", onLeave, true);
      window.removeEventListener("drop", onEnd, true);
      window.removeEventListener("dragend", onEnd, true);
      window.removeEventListener("dragover", onOverBubble);
      window.removeEventListener("drop", onDropBubble);
      resetPage();
    }
  };
}

/** How many files are being dragged somewhere over the page (0 when none). */
export function usePageFileDrag(): number {
  return useSyncExternalStore(subscribe, () => pageCount, () => 0);
}
function usePageSession(): number {
  return useSyncExternalStore(subscribe, () => session, () => 0);
}

export interface FileDragOptions {
  /** What the place takes, as for <input accept>. A file it can't take is
   *  refused while still over the zone. */
  accept?: string;
  /** Plain words for `accept` ("Excel or CSV"); worked out when left out. */
  kinds?: string;
  /** False: one file at a time (the words say the first one is taken). */
  multiple?: boolean;
  /** The place takes nothing right now, and says why while a file is
   *  over it ("Two photos fill the cover"). The drop is still caught, so
   *  the file doesn't fall through to a zone around it. */
  refuse?: string | null;
}

export function useFileDrag(
  onFiles: (files: File[]) => void,
  disabled = false,
  /** Take the whole drop instead (e.g. to read dragged folders with their
   *  structure); onFiles is then not called. */
  onDropEvent?: (e: React.DragEvent) => void,
  opts: FileDragOptions = {},
) {
  // What is over this zone now, stamped with the page's drag it belongs to.
  const [st, setSt] = useState({ count: 0, refused: null as string | null, session: -1 });
  const zoneDepth = useRef({ n: 0, session: -1 });
  const page = usePageFileDrag();
  const pageSession = usePageSession();
  const multiple = opts.multiple ?? true;
  const clear = () => setSt({ count: 0, refused: null, session: -1 });

  /** Of the dragged files, how many this place can take; the words when none. */
  const judge = (dt: DataTransfer) => {
    if (opts.refuse) return { fits: 0, no: opts.refuse };
    const items = Array.from(dt.items ?? []).filter((i) => i.kind === "file");
    if (!opts.accept || !items.length) return { fits: fileCount(dt), no: null as string | null };
    const verdicts = items.map((i) => typeVerdict(i.type, opts.accept));
    const fits = verdicts.filter((v) => v !== "no").length;
    if (fits > 0) return { fits, no: null };
    const kinds = opts.kinds ?? describeAccept(opts.accept);
    return { fits: 0, no: kinds ? onlyWords(kinds) : "Can't go here" };
  };

  const bind = {
    onDragEnter: (e: React.DragEvent) => {
      if (disabled || !isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // A count left from an earlier drag (one let go elsewhere) starts over.
      if (zoneDepth.current.session !== session) zoneDepth.current = { n: 0, session };
      zoneDepth.current.n += 1;
      const j = judge(e.dataTransfer);
      setSt({ count: Math.max(1, j.fits), refused: j.no, session });
    },
    onDragOver: (e: React.DragEvent) => {
      if (disabled || !isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      // A refused file can't be let go here: the cursor says no.
      e.dataTransfer.dropEffect = st.refused ? "none" : "copy";
    },
    onDragLeave: (e: React.DragEvent) => {
      if (disabled || !isFileDrag(e)) return;
      e.stopPropagation();
      zoneDepth.current.n = Math.max(0, zoneDepth.current.n - 1);
      if (zoneDepth.current.n === 0) clear();
    },
    onDrop: (e: React.DragEvent) => {
      if (disabled || !isFileDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      zoneDepth.current.n = 0;
      clear();
      if (onDropEvent) { onDropEvent(e); return; }
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length) onFiles(files);
    },
  };
  // A zone that missed its last dragleave (the drag was let go somewhere
  // else, or left the window) clears with the page's drag.
  const over = st.count > 0 && page > 0 && st.session === pageSession;
  const refused = over ? st.refused : null;
  return {
    /** A file is over this zone (taken or refused). */
    over,
    /** How many of the dragged files it can take. */
    count: over ? st.count : 0,
    /** While over: the words for a file it can't take ("PDFs only"). */
    refused,
    /** A file is being dragged somewhere over the page. */
    page: !disabled && page > 0,
    bind,
    /** Classes for the box while a file is over it. */
    ring: over
      ? refused
        ? "ring-2 ring-[var(--state-overdue)]"
        : "ring-2 ring-[var(--color-current)] bg-[var(--color-accent-soft)]"
      : "",
    /** What letting go will do. */
    say: refused ?? letGoWords(st.count, multiple),
  };
}
