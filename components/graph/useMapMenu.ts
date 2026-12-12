"use client";

// components/graph/useMapMenu.ts: one way to open the small menus on a
// map (Home's Shape, Layers and Key; the Full map's Key). A tap outside
// or Escape closes it. On a phone the open menu stops just above the
// bottom tabs and scrolls inside. Each menu keeps its own width, layer
// and padding; the rest is here, so a fix lands on all four.

import React from "react";
import { useEscapeClose } from "@/hooks/useEscapeClose";

/** How tall a menu opened under a button may be: down to just above the
 *  phone's bottom tabs (--tabbar-h), never past 60% of the screen, so no
 *  row hides under the tabs; the rest scrolls. */
const keyRoom = (top: number) => `min(60vh, max(140px, calc(100dvh - ${Math.round(top) + 18}px - var(--tabbar-h, 0px))))`;

/** The floating box each of these menus opens in: under its button, from
 *  the right. */
export const mapMenuBox = "ui-float ui-float-in absolute right-0 top-full mt-1.5 origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)]";

/** Open or shut, the box to hang the menu from (put `box` on the wrapper
 *  that holds the button and the menu), and how tall the menu may be. */
export function useMapMenu(): { open: boolean; box: React.RefObject<HTMLDivElement | null>; toggle: () => void; close: () => void; maxHeight: string } {
  const [open, setOpen] = React.useState(false);
  const [top, setTop] = React.useState(0);
  const box = React.useRef<HTMLDivElement | null>(null);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | TouchEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); };
  }, [open]);
  useEscapeClose(() => setOpen(false), open);
  // Measured on the tap: where the button sits now says how much room is
  // left under it.
  const toggle = () => { setTop(box.current?.getBoundingClientRect().bottom ?? 0); setOpen((o) => !o); };
  const close = () => setOpen(false);
  return { open, box, toggle, close, maxHeight: keyRoom(top) };
}
