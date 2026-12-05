"use client";

// CountUp: a page's headline number runs up to its value when the page
// opens, and from the old value to the new one when it changes (a reload
// that finds one more overdue item ticks, it doesn't jump). About half a
// second, easing out. Only whole numbers ("8", "1,204"); anything else
// ("4 h", "62%", a link) is shown as given. Reduced motion: the value,
// at once, and it follows the setting live (switched on mid-count, the
// count stops at the value). Screen readers get the real value, never
// the running one.

import React, { useEffect, useRef, useState, useSyncExternalStore } from "react";

const REDUCE = "(prefers-reduced-motion: reduce)";

const prefersReduced = () =>
  typeof window !== "undefined" && !!window.matchMedia?.(REDUCE).matches;

function subscribeReduced(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const m = window.matchMedia(REDUCE);
  m.addEventListener?.("change", onChange);
  return () => m.removeEventListener?.("change", onChange);
}

/** True while the person asks for less motion; follows the setting live
 *  (false on the server and before the page has a window). */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduced, prefersReduced, () => false);
}

const parse = (v: React.ReactNode): number | null => {
  if (typeof v === "number") return Number.isInteger(v) ? v : null;
  if (typeof v !== "string" || !/^\s*-?\d{1,3}(?:,\d{3})*\s*$|^\s*-?\d+\s*$/.test(v)) return null;
  return Number(v.replace(/[,\s]/g, ""));
};

export function CountUp({ value }: { value: React.ReactNode }) {
  const target = parse(value);
  const reduced = useReducedMotion();
  // The running value while it counts; null when it shows the value
  // itself. A first paint starts at 0 so nothing flashes the end value.
  const [running, setRunning] = useState<number | null>(() =>
    target !== null && target !== 0 && !prefersReduced() ? 0 : null);
  const from = useRef(0);

  useEffect(() => {
    if (target === null) return;
    if (reduced) {
      // No count: the value, now (and a count cut short lets go of its
      // running number, so turning motion back on doesn't show it).
      from.current = target;
      const raf = requestAnimationFrame(() => setRunning(null));
      return () => cancelAnimationFrame(raf);
    }
    // `from` moves only when a run finishes, so a run that's cut short
    // (React re-running the effect, a new value mid-count) starts again
    // from the last value that was fully shown.
    const start = from.current;
    if (start === target) return;
    const t0 = performance.now();
    const dur = Math.min(700, 380 + Math.abs(target - start) * 12);
    let raf = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const eased = 1 - Math.pow(1 - k, 3);
      setRunning(k < 1 ? Math.round(start + (target - start) * eased) : null);
      if (k < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, reduced]);

  if (target === null) return <>{value}</>;
  const shown = reduced ? target : running ?? target;
  return (
    <>
      <span aria-hidden>{shown.toLocaleString()}</span>
      <span className="sr-only">{target.toLocaleString()}</span>
    </>
  );
}

export default CountUp;
