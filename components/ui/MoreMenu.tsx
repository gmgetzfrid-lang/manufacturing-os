"use client";

// MoreMenu - "More": a screen's less-used actions in one menu, so the few
// used every day stay in sight. Closes on a tap outside or Escape. The menu
// is drawn on top of the page (not inside its button's box), so a header
// band that clips its own edges never cuts it off. On a phone it is an
// action sheet: it slides up from the bottom, in thumb reach, with big rows.

import React, { useEffect, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { MoreHorizontal } from "lucide-react";
import { useEscapeClose } from "@/hooks/useEscapeClose";
import { isPhone } from "@/components/ui/Modal";
import { useSheetPull } from "@/hooks/useSheetPull";

export type MoreItem = { icon: React.ReactNode; label: string; onClick: () => void | Promise<void>; tone?: "good" | "bad"; line?: boolean; current?: boolean };

/** ⋯ More: the project's less-used actions in one menu. `label` and
 *  `triggerClass` dress the button (a tab bar's "More"); `iconOnly` keeps
 *  just the dots, with the label for screen readers. */
export default function MoreMenu({ items, label = "More", triggerClass, iconOnly, trigger, boxClass }: {
  items: MoreItem[]; label?: string; triggerClass?: string; iconOnly?: boolean;
  /** The button's own face (a workspace's logo, "+ New") instead of ⋯ and
   *  the label; `label` then names it for screen readers. */
  trigger?: React.ReactNode;
  /** Classes for the wrapper (e.g. "flex-1 min-w-0" for a full-width face). */
  boxClass?: string;
}) {
  const [open, setOpen] = useState(false);
  // A phone gets the sheet; measured when it opens.
  const [sheet, setSheet] = useState(false);
  // Where the menu goes: under the button, toward the side with room (the
  // button sits on the left on a phone). Near the bottom of the window it
  // opens upward instead, so no item ends up below the screen.
  const [at, setAt] = useState<{ top?: number; bottom?: number; left?: number; right?: number; maxH?: number }>({ top: 0 });
  const anchor = React.useRef<DOMRect | null>(null);
  const box = React.useRef<HTMLDivElement | null>(null);
  const menu = React.useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const inside = (t: EventTarget | null) => !!t && ((box.current?.contains(t as Node) ?? false) || (menu.current?.contains(t as Node) ?? false));
    const away = (e: MouseEvent | TouchEvent) => { if (!inside(e.target)) setOpen(false); };
    // The page moving under it: the menu would float away from its button.
    const moved = (e: Event) => { if (!inside(e.target)) setOpen(false); };
    // A phone's sheet is pinned to the screen, so the page settling under
    // it (a flick still gliding, the address bar folding) leaves it open.
    if (sheet) return;
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    window.addEventListener("scroll", moved, true);
    window.addEventListener("resize", moved);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away);
      window.removeEventListener("scroll", moved, true); window.removeEventListener("resize", moved);
    };
  }, [open, sheet]);
  const place = (r: DOMRect) => { anchor.current = r; setAt(r.right >= 232 ? { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) } : { top: r.bottom + 4, left: Math.max(8, r.left) }); };
  // Measured before it shows: it fits below, or opens upward when there's
  // more room above; either way it's never taller than the room it has
  // (it scrolls inside then), so the last item, often Take it out, is reachable.
  useLayoutEffect(() => {
    const r = anchor.current;
    if (!open || !r || !menu.current || sheet) return;
    const h = menu.current.scrollHeight, vh = window.innerHeight;
    const below = vh - r.bottom - 12, above = r.top - 12;
    if (h <= below || below >= above) setAt((a) => ({ ...a, top: r.bottom + 4, bottom: undefined, maxH: Math.max(120, below) }));
    else setAt((a) => ({ ...a, top: undefined, bottom: vh - r.top + 4, maxH: Math.max(120, above) }));
  }, [open, sheet]);
  // Escape closes the open menu first, not the screen or dialog under it.
  useEscapeClose(() => setOpen(false), open);
  // The phone sheet closes on a pull down, like a dialog's sheet. From its
  // handle only: the sheet itself scrolls.
  const sheetEl = React.useRef<HTMLDivElement | null>(null);
  const pull = useSheetPull(sheetEl, () => setOpen(false));
  return (
    <div ref={box} className={`relative ${boxClass ?? ""}`}>
      <button type="button" aria-haspopup="menu" aria-expanded={open} aria-label={iconOnly || trigger ? label : undefined} onClick={(e) => { place(e.currentTarget.getBoundingClientRect()); setSheet(isPhone()); setOpen((o) => !o); }}
        title={iconOnly ? label : undefined}
        className={triggerClass ?? "inline-flex items-center justify-center gap-1.5 h-10 pointer-coarse:h-11 pointer-coarse:min-w-11 px-3 rounded-lg border text-body font-medium transition-colors border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)] hover:border-[var(--color-border-control)]"}>
        {trigger ?? <><MoreHorizontal className="w-4 h-4" />{!iconOnly && <span>{label}</span>}</>}
      </button>
      {open && typeof document !== "undefined" && createPortal(
        sheet ? (
          // Phone: the whole screen dims and the actions come up from the
          // bottom. A tap on the dim closes it (and lands on nothing below).
          <div ref={menu} className="fixed inset-0 z-[650]">
            <div className="absolute inset-0 bg-[var(--color-ink)]/45 animate-in fade-in" onClick={() => setOpen(false)} />
            <div ref={sheetEl} role="menu" aria-label={label}
              className="on-sheet ui-float ui-sheet absolute inset-x-0 bottom-0 max-h-[80dvh] overflow-y-auto overscroll-contain rounded-t-2xl border-t border-[var(--color-border)] bg-[var(--color-surface)] pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
              <div aria-hidden {...pull} className="flex h-6 items-center justify-center touch-none cursor-grab"><span className="h-1 w-10 rounded-full bg-[var(--color-border-strong)]" /></div>
              <p className="px-5 pb-1 text-caption font-semibold text-[var(--color-text-muted)] truncate">{label}</p>
              {items.map((it, i) => (
                <React.Fragment key={it.label}>
                  {it.line && i > 0 && <div className="my-1 mx-5 h-px bg-[var(--color-border)]" />}
                  <button type="button" role="menuitem" aria-current={it.current ? "page" : undefined} onClick={() => { setOpen(false); void it.onClick(); }}
                    className={`w-full flex items-center gap-3 px-5 min-h-12 text-left text-body font-medium active:bg-[var(--color-surface-2)] ${it.current ? "bg-[var(--color-surface-2)]" : ""} ${it.tone === "bad" ? "text-[var(--state-overdue-text)]" : it.tone === "good" ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]"}`}>
                    {it.icon}{it.label}
                  </button>
                </React.Fragment>
              ))}
            </div>
          </div>
        ) : (
        // It floats (the one shadow for things above the page) and grows
        // out of the corner next to its button.
        <div ref={menu} role="menu" style={{ top: at.top, bottom: at.bottom, left: at.left, right: at.right, maxHeight: at.maxH, transformOrigin: `${at.bottom !== undefined ? "bottom" : "top"} ${at.right !== undefined ? "right" : "left"}` }}
          className="on-sheet ui-float ui-float-in fixed z-[650] w-56 max-w-[calc(100vw-2rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] py-1">
          {items.map((it, i) => (
            <React.Fragment key={it.label}>
              {it.line && i > 0 && <div className="my-1 h-px bg-[var(--color-border)]" />}
              <button type="button" role="menuitem" aria-current={it.current ? "page" : undefined} onClick={() => { setOpen(false); void it.onClick(); }}
                className={`w-full flex items-center gap-2.5 px-3 min-h-11 text-left text-body font-medium hover:bg-[var(--color-surface-2)] ${it.current ? "bg-[var(--color-surface-2)]" : ""} ${it.tone === "bad" ? "text-[var(--state-overdue-text)]" : it.tone === "good" ? "text-[var(--state-released-text)]" : "text-[var(--color-text)]"}`}>
                {it.icon}{it.label}
              </button>
            </React.Fragment>
          ))}
        </div>
        ),
        document.body,
      )}
    </div>
  );
}
