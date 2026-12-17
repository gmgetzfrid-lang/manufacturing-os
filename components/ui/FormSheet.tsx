"use client";

// FormSheet: a form that isn't the screen's main job, opened from one button
// (rule B9) instead of standing open under the list. A sheet from the bottom
// on a phone, a dialog on a computer. The form's own button (Add, Save) does
// the work; Done closes it. Several can be added in a row before Done.

import React from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader, type ModalSize } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { InSheet } from "@/components/ui/InSheet";

export default function FormSheet({ open, onClose, title, subtitle, icon, size = "md", children }: {
  open: boolean; onClose: () => void;
  title: string; subtitle?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  size?: ModalSize;
  children: React.ReactNode;
}) {
  // A computer: the first box is ready to type in when the sheet opens (each
  // add began with a click into it). Never on a phone: the keyboard would
  // cover a sheet that sits at the bottom of the screen.
  const body = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open || !window.matchMedia("(pointer: fine)").matches) return;
    // After paint, and after the dialog itself has taken focus (Modal asks
    // for its frame first).
    const raf = requestAnimationFrame(() => {
      const el = body.current;
      // Something inside already has focus (its own autoFocus): left alone.
      if (!el || el.contains(document.activeElement)) return;
      el.querySelector<HTMLElement>('input:not([type="hidden"]):not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled])')?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [open]);
  if (!open) return null;
  return (
    <Modal onClose={onClose} size={size} label={title}>
      <ModalHeader icon={icon} title={title} subtitle={subtitle} onClose={onClose} />
      {/* One column that can shrink: a wide child wraps or scrolls inside
          itself, it never pushes the dialog's side out. */}
      <ModalBody className="grid grid-cols-[minmax(0,1fr)] gap-3"><div ref={body} className="contents"><InSheet>{children}</InSheet></div></ModalBody>
      <ModalFooter><Button type="button" variant="secondary" onClick={onClose}>Done</Button></ModalFooter>
    </Modal>
  );
}
