"use client";

// TypedPicks - under a field that has a drop list: the choices the typed
// text means, however it was typed.
//
// A browser's own drop list (a <datalist>) only offers a choice that holds
// the typed letters exactly as they stand: "v4" is offered nothing for V-4,
// and typing the equipment offers nothing when the choices are work order
// numbers. This row offers what the app's own search finds (lib/fuzzySearch,
// the same matching as every list), and only what the browser's list can't,
// so nothing is offered twice. One tap fills the field.

import React from "react";
import { hasQuery, searchFilter } from "@/lib/fuzzySearch";

export default function TypedPicks<T>({ typed, items, listed, valueOf, textOf, labelOf, onPick, max = 4, lead = "Did you mean", className = "" }: {
  /** What's in the field now. */
  typed: string;
  items: readonly T[];
  /** The choices the browser's own list really holds, when it's cut short
   *  (the first 400 of a long registry). All of them when left out. */
  listed?: readonly T[];
  /** What a pick puts in the field (also what the browser's own list offers). */
  valueOf: (x: T) => string;
  /** What a choice is found by (its value when left out): a work order's number, tag and job. */
  textOf?: (x: T) => string;
  /** What the pick's button says (its value when left out). */
  labelOf?: (x: T) => string;
  onPick: (x: T) => void;
  max?: number;
  /** The words before the picks. */
  lead?: string;
  className?: string;
}) {
  const t = typed.trim().toLowerCase();
  if (!hasQuery(typed)) return null;
  // Already one of the choices: nothing to offer.
  if (items.some((x) => valueOf(x).trim().toLowerCase() === t)) return null;
  const inList = listed ? new Set(listed) : null;
  const picks = searchFilter([...items], typed, textOf ?? valueOf)
    // The browser's list already offers a choice that holds the typed text
    // (when that choice is in its list at all).
    .filter((x) => (inList && !inList.has(x)) || !valueOf(x).toLowerCase().includes(t))
    .slice(0, max);
  if (!picks.length) return null;
  return (
    <div role="group" aria-label={lead} className={`mt-1.5 flex flex-wrap items-center gap-1.5 min-w-0 ${className}`}>
      <span className="text-caption text-[var(--color-text-muted)]">{lead}</span>
      {picks.map((x, i) => (
        <button key={`${valueOf(x)}-${i}`} type="button" onClick={() => onPick(x)} className="ui-chip max-w-full">
          <span className="truncate">{(labelOf ?? valueOf)(x)}</span>
        </button>
      ))}
    </div>
  );
}
