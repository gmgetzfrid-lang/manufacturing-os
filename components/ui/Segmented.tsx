"use client";
// Segmented: a few views of one list side by side (All, Active, Planning,
// Done), each with an optional count. Projects, Inbox and the unit glance
// all use this one, so a filter looks and moves the same everywhere. The
// white thumb slides to the one picked, the way a phone's own switches
// do; with reduced motion it simply moves. On a phone the count sits under
// its word, so four fit at 320 px with nothing cut off; a count not known
// yet is left out rather than shown as 0.

import React from "react";

export interface SegOption<T extends string> { value: T; label: string; count?: number | null }

export function Segmented<T extends string>({ options, value, onChange, label, className = "" }: {
  options: Array<SegOption<T>>;
  /** The one picked; a value not among the options leaves none picked. */
  value: T;
  onChange: (v: T) => void;
  /** What it picks, for screen readers ("Show"). */
  label: string;
  className?: string;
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
    onChange(options[j].value);
    box.current?.querySelectorAll<HTMLButtonElement>("button")[j]?.focus();
  };
  return (
    <div ref={box} role="group" aria-label={label}
      className={`relative inline-flex max-sm:flex p-1 rounded-xl bg-[color-mix(in_srgb,var(--color-text)_7%,transparent)] max-w-full ${className}`}>
      <span ref={thumb} aria-hidden
        className="absolute top-1 bottom-1 left-1 rounded-lg bg-[var(--color-surface)] shadow-[var(--shadow-control)] opacity-0 pointer-events-none [&.is-ready]:transition-[transform,width] [&.is-ready]:duration-300 [&.is-ready]:[transition-timing-function:var(--ease-fluid)] motion-reduce:[&.is-ready]:transition-none" />
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={o.value} type="button" aria-pressed={on} onClick={() => onChange(o.value)} onKeyDown={(e) => onKey(e, i)}
            className={`ui-press relative z-[1] max-sm:flex-1 sm:flex-none min-w-0 min-h-9 pointer-coarse:min-h-11 px-3 max-sm:px-1 rounded-lg inline-flex max-sm:flex-col items-center justify-center sm:gap-1.5 text-body font-semibold leading-tight whitespace-nowrap transition-colors ${on ? "text-[var(--color-text)]" : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`}>
            {o.label}
            {o.count != null && <span className={`max-sm:text-caption tabular-nums ${on ? "text-[var(--color-text-muted)]" : "text-[var(--color-text-faint)]"} font-medium`}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export default Segmented;
