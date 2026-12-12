"use client";

// useSheetPull: a phone sheet closes when its handle is pulled down. The
// sheet follows the finger; let go past a third of the way (160 px at most)
// and it slides off and closes, else it springs back. One pull for every
// sheet that draws the handle (components/ui/Modal, components/ui/MoreMenu),
// so two sheets that look the same behave the same.
//
// Put the handlers on the handle strip only, never on the whole header:
// taking the pointer there would swallow the close button's tap.

import React from "react";
import { prefersReducedMotion } from "@/lib/viewTransition";

export function useSheetPull(panelRef: React.RefObject<HTMLElement | null>, onClose: () => void, enabled = true) {
  const pull = React.useRef<{ y: number; id: number } | null>(null);
  // The close waits for the slide; a sheet taken away first clears it.
  const timer = React.useRef(0);
  const close = React.useRef(onClose);
  React.useEffect(() => { close.current = onClose; });
  React.useEffect(() => () => window.clearTimeout(timer.current), []);

  const onPointerDown = (e: React.PointerEvent) => {
    if (!enabled) return;
    pull.current = { y: e.clientY, id: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const p = pull.current, el = panelRef.current;
    if (!p || !el || p.id !== e.pointerId) return;
    // Written straight to the sheet: no render for every pixel.
    el.style.transition = "none";
    el.style.transform = `translateY(${Math.max(0, e.clientY - p.y)}px)`;
  };
  const onPointerEnd = (e: React.PointerEvent) => {
    const p = pull.current, el = panelRef.current;
    pull.current = null;
    if (!p || !el) return;
    const dy = Math.max(0, e.clientY - p.y);
    // Motion turned off: it closes or goes back at once, with no slide.
    const still = prefersReducedMotion();
    el.style.transition = still ? "none" : "transform 180ms var(--ease-out-quick)";
    if (dy > Math.min(160, el.offsetHeight / 3)) {
      el.style.transform = "translateY(100%)";
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        close.current();
        // A close that asks first ("Discard this checklist?") can be turned
        // down: a sheet still here a moment later comes back up, never left
        // off the screen behind its own dim.
        timer.current = window.setTimeout(() => { if (el.isConnected) el.style.transform = ""; }, 300);
      }, still ? 0 : 150);
    } else el.style.transform = "";
  };
  return { onPointerDown, onPointerMove, onPointerUp: onPointerEnd, onPointerCancel: onPointerEnd };
}
