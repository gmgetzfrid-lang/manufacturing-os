"use client";

// Modal — the single overlay shell. One backdrop recipe, one container
// recipe, one entrance, token-driven so it follows theme + dark mode.
// On a phone it is a sheet: it slides up from the bottom, full width, with
// a handle you can pull down to close it (thumb reach, no centered box).
// The app had 76 hand-rolled `fixed inset-0` shells with ~12 backdrop
// variants; new/retrofitted modals compose this instead:
//
//   <Modal onClose={close} size="lg">
//     <ModalHeader icon={Layers} title="Bulk edit" subtitle="12 documents" onClose={close} />
//     <ModalBody>…</ModalBody>
//     <ModalFooter>
//       <Button variant="secondary" onClick={close}>Cancel</Button>
//       <Button onClick={save}>Save</Button>
//     </ModalFooter>
//   </Modal>

import React from "react";
import { createPortal } from "react-dom";
import { layerMark, nothingAbove, useEscapeClose } from "@/hooks/useEscapeClose";
import { X } from "lucide-react";
import { useSheetPull } from "@/hooks/useSheetPull";

// Where the last press landed, so a dialog can grow out of the button that
// opened it (not fade in from nowhere).
let lastPress: { x: number; y: number; at: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => { lastPress = { x: e.clientX, y: e.clientY, at: Date.now() }; }, { capture: true, passive: true });
}

/** The point a dialog grows from: the press that opened it (within the
 *  last second), else the focused control outside the dialog, else none
 *  (it grows from its center). */
function triggerPoint(panel: HTMLElement): { x: number; y: number } | null {
  if (lastPress && Date.now() - lastPress.at < 1000) return { x: lastPress.x, y: lastPress.y };
  const a = document.activeElement as HTMLElement | null;
  if (a && a !== document.body && !panel.contains(a)) {
    const r = a.getBoundingClientRect();
    if (r.width || r.height) return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }
  return null;
}

/** Phone width: dialogs and menus come up from the bottom as sheets. */
export function isPhone(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 639.98px)").matches;
}

// What Tab can stop on inside a dialog, and what counts as a field to type in.
const TAB_STOPS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex], [contenteditable="true"]';
const FIELDS = 'input:not([type="button"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), textarea, select, [contenteditable="true"]';

const SIZES = {
  sm: "max-w-md",
  md: "max-w-lg",
  lg: "max-w-2xl",
  xl: "max-w-4xl",
  "2xl": "max-w-6xl",
  full: "max-w-[min(96vw,1400px)]",
  /** A list with a column to read beside it. */
  split: "max-w-[min(96vw,1264px)]",
} as const;
export type ModalSize = keyof typeof SIZES;

/** True around dialogs that a full-screen view opened from them is covering
 *  (a drawing opened from a sheet over a dialog): every dialog inside steps
 *  out of sight and out of reach, as `hidden` does for one, and is back as
 *  it was left when the view closes. The view itself is drawn outside it. */
export const ModalCover = React.createContext(false);

export function Modal({
  onClose,
  size = "md",
  dismissable = true,
  outsideCloses = true,
  zIndex = 400,
  className = "",
  labelledBy,
  label,
  hidden: hiddenProp = false,
  children,
}: {
  onClose: () => void;
  size?: ModalSize;
  /** false = backdrop click / Escape don't close (mid-flight operations). */
  dismissable?: boolean;
  /** false = a press on the dimmed edge does nothing (a place someone works
   *  in for a long while: a stray click must not close it). Escape, the X
   *  and the pull still close it. */
  outsideCloses?: boolean;
  /** Kept as it is but out of sight and out of reach, while a full-screen
   *  view opened from it covers the page: back from that view, its scroll
   *  place and whatever was open in it are where they were left. */
  hidden?: boolean;
  zIndex?: number;
  className?: string;
  /** The id of the dialog's title, or a label when it has none. */
  labelledBy?: string;
  label?: string;
  children: React.ReactNode;
}) {
  // Escape closes the dialog on top only: a dialog opened over another
  // closes first (one shared stack with every other dialog).
  // It keeps its place in the stack while it can't be closed (Escape then
  // does nothing), so it never ends up above a dialog opened over it.
  const covered = React.useContext(ModalCover);
  const hidden = hiddenProp || covered;
  useEscapeClose(onClose, true, dismissable && !hidden);
  const hiddenNow = React.useRef(hidden);
  React.useEffect(() => { hiddenNow.current = hidden; });

  // Grow from the trigger: a short scale and fade (globals.css
  // .ui-float-in) whose origin is the button that opened the dialog.
  const panel = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const el = panel.current;
    if (!el || isPhone()) return;
    const p = triggerPoint(el);
    if (!p) return;
    const r = el.getBoundingClientRect();
    el.style.transformOrigin = `${Math.round(p.x - r.left)}px ${Math.round(p.y - r.top)}px`;
  }, []);

  // Focus: the dialog takes it when it opens, keeps Tab inside while it is
  // the layer on top, and gives it back to the button that opened it.
  // The mark is taken after useEscapeClose above has put this dialog in the
  // stack: anything opened later is above it.
  const mark = React.useRef(0);
  React.useEffect(() => { mark.current = layerMark(); }, []);
  React.useEffect(() => {
    const el = panel.current;
    if (!el) return;
    const opener = document.activeElement as HTMLElement | null;
    // After paint, and only when nothing inside took focus itself (React's
    // autoFocus leaves no attribute to look for, so ask where focus is).
    // The panel takes it, not a field: on a phone a focused field brings
    // the keyboard up over a sheet that sits at the bottom.
    const raf = requestAnimationFrame(() => { if (!el.contains(document.activeElement)) el.focus({ preventScroll: true }); });
    const onKey = (e: KeyboardEvent) => {
      // Hidden under a viewer or a box drawn over it: Tab belongs to that.
      if (e.key !== "Tab" || e.defaultPrevented || hiddenNow.current || !nothingAbove(mark.current)) return;
      const at = document.activeElement as HTMLElement | null;
      const inside = !!at && el.contains(at);
      // Focus in a menu or picker drawn outside the dialog: left to it.
      if (!inside && at && at !== document.body) return;
      const stops = Array.from(el.querySelectorAll<HTMLElement>(TAB_STOPS)).filter((x) => x.tabIndex >= 0 && x.getClientRects().length > 0);
      const first = stops[0], last = stops[stops.length - 1];
      if (!first) { e.preventDefault(); el.focus({ preventScroll: true }); return; }
      // Past the last control Tab starts again at the first, and back.
      const out = e.shiftKey ? (!inside || at === first || at === el) : (!inside || at === last);
      if (out) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey);
      // Back to the button that opened it, when it is still on the page and
      // nothing else took focus. Not to a field: focus there can open its
      // picker again, or bring a phone's keyboard up.
      if (!opener || opener === document.body || !opener.isConnected || opener.matches(FIELDS)) return;
      const now = document.activeElement;
      if (!now || now === document.body || el.contains(now)) opener.focus({ preventScroll: true });
    };
  }, []);

  // Pull the handle down to close the sheet (phone): the same pull as the
  // menu's sheet (hooks/useSheetPull). Off while the dialog can't be closed.
  const pull = useSheetPull(panel, onClose, dismissable);

  // Modals are interaction-driven, so the document always exists by the
  // time one renders; the guard only protects an SSR edge case.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div
      className="fixed inset-0 flex items-center justify-center p-4 max-sm:items-end max-sm:p-0"
      style={hidden ? { zIndex, visibility: "hidden" } : { zIndex }}
      inert={hidden}
      role="dialog"
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-label={labelledBy ? undefined : label}
    >
      <div
        className="absolute inset-0 bg-[var(--color-ink)]/55 animate-in fade-in"
        onClick={dismissable && outsideCloses ? onClose : undefined}
      />
      <div
        ref={panel}
        tabIndex={-1}
        className={`relative outline-none w-full ${SIZES[size]} max-h-[90vh] max-sm:max-w-none max-sm:max-h-[92dvh] max-sm:rounded-b-none max-sm:rounded-t-2xl max-sm:border-x-0 max-sm:border-b-0 max-sm:pb-[env(safe-area-inset-bottom)] flex flex-col bg-[var(--color-surface)] text-[var(--color-text)] border border-[var(--color-border)] rounded-xl ui-float ui-float-in ui-sheet ${className}`}
      >
        {/* The handle: 24 px tall, so a thumb can take it. Only this strip
            pulls, never the header: taking the pointer there would swallow
            the close button's tap. A dialog that can't be closed shows no
            bar (nothing to pull) and keeps a little room. */}
        <div aria-hidden {...pull}
          className={`sm:hidden shrink-0 flex items-center justify-center ${dismissable ? "h-6 touch-none cursor-grab" : "h-3"}`}>
          {dismissable && <span className="h-1 w-10 rounded-full bg-[var(--color-border-strong)]" />}
        </div>
        {children}
      </div>
    </div>,
    document.body
  );
}

export function ModalHeader({
  icon: Icon,
  iconClassName = "",
  title,
  subtitle,
  onClose,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  /** Override for semantic tones, e.g. a state tint and its readable state word color. */
  iconClassName?: string;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  onClose?: () => void;
}) {
  // A plain icon at text size (no tile); a state color passed in
  // iconClassName (text-*) is kept, fills are dropped.
  const iconText = iconClassName.split(/\s+/).filter((c) => /^(?:dark:)?text-/.test(c)).join(" ") || "text-[var(--color-text-faint)]";
  return (
    <div className="flex items-start gap-2.5 px-5 py-4 max-sm:pt-1.5 border-b border-[var(--color-border)] shrink-0">
      {Icon && (
        <span aria-hidden className={`inline-flex shrink-0 mt-[3px] ${iconText}`}>
          <Icon className="w-5 h-5" />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <h2 className="font-display text-section leading-tight font-semibold sm:truncate max-sm:line-clamp-2 max-sm:break-words">{title}</h2>
        {subtitle && <p className="text-body text-[var(--color-text-muted)] mt-0.5">{subtitle}</p>}
      </div>
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close" title="Close"
          className="ui-hit p-1.5 -m-1 rounded-lg text-[var(--color-text-faint)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}

export function ModalBody({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return <div className={`px-5 py-4 overflow-y-auto overscroll-contain custom-scrollbar ${className}`}>{children}</div>;
}

export function ModalFooter({ className = "", children }: { className?: string; children: React.ReactNode }) {
  return (
    <div
      className={`flex flex-wrap items-center justify-end gap-2 px-5 py-3.5 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] rounded-b-xl shrink-0 ${className}`}
    >
      {children}
    </div>
  );
}

export default Modal;
