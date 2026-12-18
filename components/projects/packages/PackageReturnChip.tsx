"use client";

// PackageReturnChip - the way straight back into a package that was left
// through one of its own links (its equipment's page, the Materials tab,
// the library) or by jumping somewhere else with it open. One tap opens it
// again, on its step-out when that was open, with what was typed there
// (lib/packageReturn, lib/stepOutDraft). It stands in the corner on every
// page until the package is open again, or until it's hidden with its X.
//
// A quiet pill on the page's own surface (never a dark slab: rule C9).

import React, { useMemo, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, X } from "lucide-react";
import { CornerPortal } from "@/components/ui/CornerDock";
import { clearPackageReturn, onPackageReturn, packageReturnMark, readPackageReturn } from "@/lib/packageReturn";

export default function PackageReturnChip() {
  const router = useRouter();
  const mark = useSyncExternalStore(onPackageReturn, packageReturnMark, () => "");
  const back = useMemo(() => (mark ? readPackageReturn() : null), [mark]);
  if (!back) return null;
  return (
    <CornerPortal>
      <div role="group" aria-label={`Back to ${back.label}`}
        className="pointer-events-auto max-w-[calc(100vw-2rem)] inline-flex items-center rounded-full border border-[var(--color-border-strong)] bg-[var(--color-surface)] shadow-[var(--shadow-xs)]"
        style={{ animation: "rise 0.3s var(--ease-fluid) backwards" }}>
        <button type="button" onClick={() => router.push(back.href)} title={`Open ${back.label} again, where you left it`}
          className="ui-press min-w-0 inline-flex items-center gap-1.5 h-9 pointer-coarse:h-11 pl-3.5 pr-2 rounded-l-full text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors">
          <ArrowLeft aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
          <span className="truncate">Back to {back.label}</span>
        </button>
        <button type="button" onClick={clearPackageReturn} aria-label={`Hide Back to ${back.label}`} title="Hide"
          className="ui-press shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-r-full text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] transition-colors">
          <X aria-hidden className="w-4 h-4" />
        </button>
      </div>
    </CornerPortal>
  );
}
