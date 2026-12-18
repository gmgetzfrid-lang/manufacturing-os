"use client";

// Escape closes the dialog on top, and only that one. Dialogs that use this
// hook form a stack: a dialog opened over another closes first, so Escape
// steps out one layer at a time instead of closing everything at once.
import { useEffect, useRef } from "react";

const stack: number[] = [];
let seq = 0;

/** True while any dialog using this hook is open (a side drawer under one
 *  leaves Escape to it). */
export function escapeStackBusy(): boolean {
  return stack.length > 0;
}

/** A mark for a layer that opens now: whatever joins the stack after it is
 *  above it. Taken in an effect placed after the layer's own useEscapeClose. */
export function layerMark(): number {
  return ++seq;
}

/** True when nothing opened after `mark` is still open: the layer that took
 *  the mark is the one on top (a dialog holds Tab only then). */
export function nothingAbove(mark: number): boolean {
  return !stack.length || stack[stack.length - 1] <= mark;
}

/** `enabled`: the layer is open (it is in the stack only then). `canClose`:
 *  false while it must not be closed (a save in flight): it keeps its place
 *  in the stack and Escape does nothing. It used to leave the stack and join
 *  again on top, over whatever had opened above it since, so Escape in a
 *  dialog over it closed the one underneath. */
export function useEscapeClose(onClose: () => void, enabled = true, canClose = true) {
  const close = useRef(onClose);
  const can = useRef(canClose);
  useEffect(() => { close.current = onClose; can.current = canClose; });

  useEffect(() => {
    if (!enabled) return;
    const id = ++seq;
    stack.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (stack[stack.length - 1] !== id) return;
      e.preventDefault();
      if (can.current) close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const at = stack.indexOf(id);
      if (at >= 0) stack.splice(at, 1);
    };
  }, [enabled]);
}
