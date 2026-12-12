"use client";
// TakePhotosButton: "Take photos" next to any place that takes pictures.
// It opens the app's camera (CameraSheet): shoot as many as needed, then
// one tap hands them all to `onFiles`, which sends them on. By default it
// shows on touch screens only (a desktop has its file picker and drag and
// drop); `everywhere` shows it on a computer too (a profile photo from
// the webcam).
import React from "react";
import { Camera } from "lucide-react";
import CameraSheet, { type CameraFacing } from "@/components/camera/CameraSheet";

export const takePhotosQuiet =
  "ui-press inline-flex items-center justify-center gap-1.5 whitespace-nowrap h-10 pointer-coarse:h-11 px-3.5 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50";

/** The filled look, for the one place where taking photos is the screen's
 *  main action (adding pages to a package). */
export const takePhotosMain =
  "ui-press inline-flex items-center justify-center gap-2 min-h-12 px-4 rounded-lg bg-[var(--color-accent)] hover:bg-[var(--color-accent-hover)] text-[var(--color-accent-fg)] text-reading font-semibold shadow-[var(--shadow-action)] disabled:opacity-50";

export default function TakePhotosButton({
  onFiles, title, max, facing, label, doneLabel, everywhere = false, disabled = false, className = takePhotosQuiet, children,
}: {
  onFiles: (files: File[]) => void;
  /** At the top of the camera: "Photos of X-31". */
  title: string;
  max?: number;
  facing?: CameraFacing;
  /** The button's words; "Take photos" (or "Take a photo" when max is 1). */
  label?: string;
  doneLabel?: (n: number) => string;
  everywhere?: boolean;
  disabled?: boolean;
  className?: string;
  /** Replaces the icon and words. */
  children?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState(false);
  const words = label ?? (max === 1 ? "Take a photo" : "Take photos");
  return (
    <>
      <button type="button" disabled={disabled} onClick={() => setOpen(true)}
        className={`${everywhere ? "" : "pointer-fine:hidden"} ${className}`}>
        {children ?? <><Camera aria-hidden className="w-4 h-4" />{words}</>}
      </button>
      <CameraSheet open={open} title={title} max={max} facing={facing} doneLabel={doneLabel}
        onClose={() => setOpen(false)}
        onDone={(files) => { setOpen(false); if (files.length) onFiles(files); }} />
    </>
  );
}
