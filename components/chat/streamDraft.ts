// The words of the answer being written, kept outside the chat's own state.
//
// They arrive many times a second. Held in the chat shell's state, every
// arrival re-rendered the whole chat: every earlier answer, the side panel,
// the question box. Here only the piece that shows the words listens, and
// what arrived within one frame is shown in one go.

import { useSyncExternalStore } from "react";

let draft = "";
let pending = "";
// The answer started over: its next words take the draft's place.
let fresh = false;
let frame = 0;
const listeners = new Set<() => void>();

function flush(): void {
  frame = 0;
  if (!pending) return;
  draft = fresh ? pending : draft + pending;
  fresh = false;
  pending = "";
  for (const fn of listeners) fn();
}

export const streamDraft = {
  /** More words arrived. */
  add(text: string): void {
    pending += text;
    if (frame) return;
    // A tab in the background gets no frames: a timer shows the words there.
    frame = typeof requestAnimationFrame === "function" && typeof document !== "undefined" && document.visibilityState === "visible"
      ? requestAnimationFrame(flush)
      : (setTimeout(flush, 50) as unknown as number);
  },
  /** This answer starts over (a late look in the library, or the files read
   *  another way). What is on screen stays, under the status line, until
   *  the new answer's first words arrive and take its place: the person is
   *  never left looking at a blank where they were reading. */
  restart(): void {
    pending = "";
    fresh = draft !== "";
  },
  /** A new answer starts: nothing on screen. */
  reset(): void {
    pending = "";
    fresh = false;
    if (draft === "") return;
    draft = "";
    for (const fn of listeners) fn();
  },
  get(): string { return draft; },
  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
  },
};

/** The answer's words so far, for the piece that shows them. */
export function useStreamDraft(): string {
  return useSyncExternalStore(streamDraft.subscribe, streamDraft.get, () => "");
}
