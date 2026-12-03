"use client";
// SwipeRow: a list row with its quick actions (Done, Later) under it.
// On a phone, swipe the row left to show them, the way mail apps do; with
// a mouse they appear at the row's right end while you point at it (or
// tab into it), so a desktop never needs a swipe. The row's own content
// keeps its normal links and buttons.
import React from "react";

export type SwipeAction = {
  label: string;
  icon?: React.ReactNode;
  onClick: () => void;
  /** Background on the phone's swipe panel. */
  tone?: "good" | "quiet" | "bad";
};

const TONE: Record<NonNullable<SwipeAction["tone"]>, string> = {
  good: "bg-[var(--state-released)] text-white",
  quiet: "bg-[var(--color-text-muted)] text-[var(--color-surface)]",
  bad: "bg-[var(--state-overdue)] text-white",
};

export function SwipeRow({ children, actions, className = "" }: {
  children: React.ReactNode; actions: SwipeAction[]; className?: string;
}) {
  return (
    <div className={`ui-swipe group/sw ${className}`}>
      <div className="relative min-w-0 bg-[var(--color-surface)]">
        {children}
        {/* Mouse: the actions at the row's end while pointing at it. */}
        <div className="pointer-coarse:hidden absolute right-2 top-1/2 -translate-y-1/2 flex gap-1 pl-6 opacity-0 group-hover/sw:opacity-100 group-focus-within/sw:opacity-100 transition-opacity bg-[linear-gradient(90deg,transparent,var(--color-surface)_24px)]">
          {actions.map((a) => (
            <button key={a.label} type="button" onClick={a.onClick} title={a.label} aria-label={a.label}
              className="ui-press w-9 h-9 grid place-items-center rounded-lg border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">
              {a.icon ?? a.label}
            </button>
          ))}
        </div>
      </div>
      {/* Phone: swipe left to reveal. */}
      <div>
        {actions.map((a) => (
          <button key={a.label} type="button" onClick={a.onClick}
            className={`w-[84px] grid place-items-center content-center gap-1 text-caption font-semibold ${TONE[a.tone ?? "quiet"]}`}>
            {a.icon}{a.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export default SwipeRow;
