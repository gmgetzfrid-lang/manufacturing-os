"use client";

// MoreDetails: the optional part of a form, folded. A form shows only what
// it needs to save (about 3 fields, design rule W1); everything optional
// sits behind one line that says how much is there and what is already
// filled, so nothing is hidden and nothing is asked up front. Opens by
// itself when any of it already holds a value.

import React, { useState } from "react";
import { ChevronRight } from "lucide-react";

/** The line that opens and closes a folded part: a chevron and its name.
 *  One piece, so every fold in the app looks and taps the same. */
export function FoldButton({ open, onToggle, children, className = "" }: {
  open: boolean; onToggle: () => void; children: React.ReactNode; className?: string;
}) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open}
      className={`inline-flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 -ml-1 px-1 rounded-md text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] ${className}`}>
      <ChevronRight aria-hidden className={`w-4 h-4 text-[var(--color-text-muted)] transition-transform ${open ? "rotate-90" : ""}`} />
      {children}
    </button>
  );
}

export function MoreDetails({ label = "More details", filled = 0, total, children, defaultOpen }: {
  label?: string;
  /** How many of the folded fields already hold a value. */
  filled?: number;
  /** How many fields are folded. */
  total?: number;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen ?? filled > 0);
  const count = total != null ? (filled ? `${filled} of ${total} filled` : `${total} optional`) : filled ? `${filled} filled` : "optional";
  return (
    <div>
      <FoldButton open={open} onToggle={() => setOpen((o) => !o)}>
        {label}
        <span className="font-normal text-[var(--color-text-muted)]">· {count}</span>
      </FoldButton>
      {open && <div className="mt-2 space-y-4 ui-reveal">{children}</div>}
    </div>
  );
}

export default MoreDetails;
