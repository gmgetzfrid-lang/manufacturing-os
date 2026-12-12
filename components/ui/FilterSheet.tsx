"use client";

// FilterSheet: a list's filters behind one button on a phone ("Filter · 2"),
// opening in a sheet from the bottom; on a wider screen they stay in the row
// where they were. The search box and the "N of M · Clear" line stay out in
// the open (L1): only the pickers fold away.
//
//   <FilterSheet on={2} title="Filter work orders" said="12 of 69 work orders" onClear={clear}>
//     <select …/> <select …/>
//   </FilterSheet>

import React, { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { Modal, ModalBody, ModalFooter, ModalHeader } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";

export default function FilterSheet({ on, title, said, onClear, children, buttonClass = "" }: {
  /** How many filters are on (the button says it). */
  on: number;
  /** The sheet's title ("Filter work orders"). */
  title: string;
  /** What's shown now ("12 of 69 work orders"), at the foot of the sheet. */
  said?: React.ReactNode;
  onClear?: () => void;
  /** The pickers: drawn in the row on a wide screen, in the sheet on a phone. */
  children: React.ReactNode;
  buttonClass?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="max-sm:hidden sm:contents">{children}</div>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog"
        className={`sm:hidden shrink-0 inline-flex items-center justify-center gap-1.5 h-11 px-3 rounded-lg border text-body font-medium transition-colors ${on ? "border-[var(--color-text)] bg-[var(--color-surface)] text-[var(--color-text)]" : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)]"} ${buttonClass}`}>
        <SlidersHorizontal aria-hidden className="w-4 h-4" />Filter
        {on > 0 && <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-[var(--color-accent-soft)] text-[var(--color-accent-text)] text-caption font-semibold tabular-nums">{on}</span>}
      </button>
      {open && (
        <Modal onClose={() => setOpen(false)} size="sm" label={title}>
          <ModalHeader title={title} onClose={() => setOpen(false)} />
          <ModalBody className="grid gap-4 [&_select]:w-full">{children}</ModalBody>
          <ModalFooter className="justify-between">
            <span className="min-w-0 text-body text-[var(--color-text-muted)] tabular-nums">{said}</span>
            <span className="flex items-center gap-2">
              {onClear && on > 0 && <Button variant="ghost" onClick={onClear}>Clear</Button>}
              <Button onClick={() => setOpen(false)}>Done</Button>
            </span>
          </ModalFooter>
        </Modal>
      )}
    </>
  );
}
