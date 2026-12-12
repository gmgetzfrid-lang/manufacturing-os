"use client";

// A screen that covers the whole page and is drawn by hand (the scanner, the
// phone's fill-in screen): Escape steps out of it, the page behind holds
// still, focus starts inside and stays inside, and goes back to whatever
// opened it when it closes. A dialog or a sheet gets all this from
// components/ui/Modal; this is for the few layers that can't be one.
import { useEffect, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from "react";
import { useEscapeClose } from "@/hooks/useEscapeClose";

const FOCUSABLE = 'button:not([disabled]):not([tabindex="-1"]), [href], input:not([disabled]):not([tabindex="-1"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** `panel`: the layer's own box. `onEscape`: what Escape does (the same as
 *  its Back or Close, so nothing typed is lost). `step`: changes when the
 *  layer shows a new step, so that step's main control (marked
 *  data-autofocus), else its first one, takes focus. Gives back the key
 *  handler to put on the layer (onKeyDown): it keeps Tab inside. */
export function useFullScreenLayer(panel: RefObject<HTMLElement | null>, onEscape: () => void, step = ""): (e: ReactKeyboardEvent) => void {
  useEscapeClose(onEscape);

  // While open: the page behind doesn't scroll, and focus goes back to
  // whatever opened the layer when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  // Each step focuses its main control (marked data-autofocus), else the first one.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    (el.querySelector<HTMLElement>("[data-autofocus]") ?? el.querySelector<HTMLElement>(FOCUSABLE))?.focus();
  }, [panel, step]);

  // Tab stays inside the layer.
  return (e) => {
    if (e.key !== "Tab" || !panel.current) return;
    const list = Array.from(panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
}
