"use client";
// PhaseStrip: where a job is in its life at a glance (Plan, Prep,
// Execute, Close, or whatever its kind calls them). Done phases are
// filled, the current one fills as far as it has got, later ones are
// empty; the current phase's name is the one in bold. Fits a card
// (compact) or a page header.
import React from "react";

export function PhaseStrip({
  phases, current, progress, compact = false, className = "",
}: {
  /** The phase names, in order. */
  phases: string[];
  /** The index of the phase the job is in; past the end means all done. */
  current: number;
  /** How far through the current phase, 0 to 1 (unknown: a sliver). */
  progress?: number | null;
  compact?: boolean;
  className?: string;
}) {
  const p = progress == null ? 0.08 : Math.max(0.04, Math.min(1, progress));
  const label = current >= phases.length ? "All phases done" : `In ${phases[current]}, phase ${current + 1} of ${phases.length}`;
  return (
    <div role="img" aria-label={label} className={className}>
      <div aria-hidden className="grid gap-1" style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))` }}>
        {phases.map((_, i) => (
          <span key={i} className={`h-1.5 rounded-full overflow-hidden ${i < current ? "bg-[var(--state-released)]" : "bg-[var(--color-surface-2)] shadow-[inset_0_0_0_1px_var(--color-border)]"}`}>
            {i === current && <span className="ui-grow block h-full rounded-full bg-[var(--color-current)]" style={{ width: `${p * 100}%` }} />}
          </span>
        ))}
      </div>
      {!compact || phases.length <= 5 ? (
        <div aria-hidden className="mt-1.5 grid gap-1 text-caption leading-none" style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))` }}>
          {phases.map((n, i) => (
            <span key={i} className={`truncate ${i === current ? "font-bold text-[var(--color-text)]" : "text-[var(--color-text-muted)]"}`}>{n}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export default PhaseStrip;
