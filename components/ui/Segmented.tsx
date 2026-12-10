"use client";
// Segmented: a few views of one list side by side (All, Active, Planning,
// Done), each with an optional count. Projects, Inbox and the unit glance
// all use this one, so a filter looks and moves the same everywhere. The
// white thumb slides to the one picked, the way a phone's own switches
// do; with reduced motion it simply moves. On a phone the count sits under
// its word, so four fit at 320 px with nothing cut off; a count not known
// yet is left out rather than shown as 0. A row with more choices than fit
// (the answer's five shapes) keeps each at its size and scrolls sideways,
// showing part of the next one (T6).

import React from "react";

export interface SegOption<T extends string> { value: T; label: string; count?: number | null; /** Said on hover and to screen readers. */ title?: string }

export function Segmented<T extends string>({ options, value, onChange, label, className = "", fit = "fill", manual = false }: {
  options: Array<SegOption<T>>;
  /** The one picked; a value not among the options leaves none picked. */
  value: T;
  onChange: (v: T) => void;
  /** What it picks, for screen readers ("Show"). */
  label: string;
  className?: string;
  /** "fill": on a phone the choices share the width. "scroll": each keeps
   *  its size and the host scrolls the row sideways. */
  fit?: "fill" | "scroll";
  /** Choosing starts something (asking again): arrow keys only move along,
   *  and a tap, Enter or Space chooses. */
  manual?: boolean;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const thumb = React.useRef<HTMLSpanElement>(null);
  const sig = options.map((o) => `${o.value}:${o.count ?? ""}`).join("|");
  React.useLayoutEffect(() => {
    const el = box.current, t = thumb.current;
    if (!el || !t) return;
    const place = () => {
      const cur = el.querySelector<HTMLElement>('button[aria-pressed="true"]');
      if (!cur || !cur.offsetWidth) { t.style.opacity = "0"; return; }
      t.style.opacity = "1";
      t.style.width = `${cur.offsetWidth}px`;
      t.style.transform = `translateX(${cur.offsetLeft - 4}px)`;
    };
    place();
    // The first placing doesn't slide; every pick after it does.
    const raf = requestAnimationFrame(() => t.classList.add("is-ready"));
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [value, sig]);
  // Arrow keys move along, as in any row of choices.
  const onKey = (e: React.KeyboardEvent, i: number) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const j = (i + d + options.length) % options.length;
    if (!manual) onChange(options[j].value);
    box.current?.querySelectorAll<HTMLButtonElement>("button")[j]?.focus();
  };
  return (
    <div ref={box} role="group" aria-label={label}
      className={`relative inline-flex ${fit === "fill" ? "max-sm:flex max-w-full" : ""} p-1 rounded-xl bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)] ${className}`}>
      <span ref={thumb} aria-hidden
        className="absolute top-1 bottom-1 left-1 rounded-lg bg-[var(--color-surface)] shadow-[var(--shadow-control)] opacity-0 pointer-events-none [&.is-ready]:transition-[transform,width] [&.is-ready]:duration-300 [&.is-ready]:[transition-timing-function:var(--ease-fluid)] motion-reduce:[&.is-ready]:transition-none" />
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" aria-pressed={on} title={o.title} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}
            className={`ui-press relative z-[1] ${fit === "fill" ? "max-sm:flex-1 sm:flex-none min-w-0 max-sm:px-1 max-sm:flex-col sm:gap-1.5" : "flex-none gap-1.5"} min-h-9 pointer-coarse:min-h-11 px-3 rounded-lg inline-flex items-center justify-center text-body font-semibold leading-tight whitespace-nowrap transition-colors ${on ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
            {o.label}
            {o.count != null && <span className={`max-sm:text-caption tabular-nums ${on ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"} font-medium`}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export default Segmented;
