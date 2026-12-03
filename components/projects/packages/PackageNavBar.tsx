"use client";

// PackageNavBar - going through packages one after another, in the work
// order list's order as it's filtered (Plan: "Exchangers"). Previous on the
// left, where you are in the middle ("3 of 12 · Exchangers"), Next on the
// right: the same place on a package and on its step-out (W3).

import React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PackageNav } from "@/lib/woPackages";

const BTN = "inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 px-2 rounded-lg text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-40 disabled:hover:bg-transparent disabled:cursor-default";

export default function PackageNavBar({ nav, onGo, disabled = false, className = "" }: {
  nav: PackageNav;
  /** Open that package (after anything unsaved is dealt with). */
  onGo: (to: { key: string; label: string }) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { prev, next } = nav;
  return (
    // min-w-0: in a grid cell a long "where you are" can't push Next off a phone.
    <nav aria-label="Packages one by one" className={`min-w-0 flex items-center gap-2 ${className}`}>
      <button type="button" className={`${BTN} -ml-2`} disabled={disabled || !prev} onClick={() => prev && onGo(prev)}
        aria-label={prev ? `Previous package: ${prev.label}` : "No package before this one"} title={prev?.label}>
        <ChevronLeft aria-hidden className="w-4 h-4" />Previous
      </button>
      <span className="flex-1 min-w-0 text-center text-caption text-[var(--color-text-muted)] tabular-nums truncate">
        {nav.at} of {nav.of}{nav.said ? ` · ${nav.said}` : ""}
      </span>
      <button type="button" className={`${BTN} -mr-2 min-w-0`} disabled={disabled || !next} onClick={() => next && onGo(next)}
        aria-label={next ? `Next package: ${next.label}` : "No package after this one"} title={next?.label}>
        {next && <span className="hidden sm:inline min-w-0 truncate max-w-[14rem] font-normal text-[var(--color-text-muted)]">{next.label}</span>}
        Next<ChevronRight aria-hidden className="w-4 h-4 shrink-0" />
      </button>
    </nav>
  );
}
