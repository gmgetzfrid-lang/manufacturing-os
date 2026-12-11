"use client";

// FormSheet: a form that isn't the screen's main job, opened from one button
// (rule B9) instead of standing open under the list. A sheet from the bottom
// on a phone, a dialog on a computer. The form's own button (Add, Save) does
// the work; Done closes it. Several can be added in a row before Done.

import React from "react";
import { Modal, ModalBody, ModalFooter, ModalHeader, type ModalSize } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";

export default function FormSheet({ open, onClose, title, subtitle, icon, size = "md", children }: {
  open: boolean; onClose: () => void;
  title: string; subtitle?: React.ReactNode;
  icon?: React.ComponentType<{ className?: string }>;
  size?: ModalSize;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <Modal onClose={onClose} size={size} label={title}>
      <ModalHeader icon={icon} title={title} subtitle={subtitle} onClose={onClose} />
      <ModalBody className="grid gap-3">{children}</ModalBody>
      <ModalFooter><Button variant="secondary" onClick={onClose}>Done</Button></ModalFooter>
    </Modal>
  );
}
