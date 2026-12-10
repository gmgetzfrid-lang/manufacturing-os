"use client";

// PackagePdfView - a work package in the app's drawing viewer, the one every
// document opens in: page thumbnails, zoom, and Edit with its markup tools
// (pen, text, clouds, stamps, notes). Save keeps the marks on the package,
// on the sheet they were drawn on, and they print on every copy
// (lib/woPackagesCore marksToPages / pagesToMarks). Its fillable forms are
// filled in right on the page (Fill in, or a press on a box): Save keeps
// what's typed on each form (lib/woPackagesCore setFills), and every copy
// prints it in the form's own boxes. Nothing opens a browser tab or downloads
// unless asked: Print opens the printer dialog, Download saves the file,
// both with the marks and fills on it. The main button is the package's next step.

import React, { useMemo } from "react";
import dynamic from "next/dynamic";
import type { LucideIcon } from "lucide-react";
import { download, printPdf } from "@/lib/packageOps";
import type { PackField } from "@/lib/packagePdf";
import type { FormFills } from "@/components/viewers/FullScreenViewer";

const FullScreenViewer = dynamic(() => import("@/components/viewers/FullScreenViewer"), { ssr: false });

export interface ShownPdf {
  pdf: Uint8Array;
  fileName: string;
  /** "WO 301470". */
  title: string;
  /** Over the title: "Work package · Draft · preview". */
  kicker: string;
  /** The package's kept marks, by page as built (shown as marks that can still change). */
  marks?: Record<number, object>;
  /** The boxes of its blank forms, on the package's pages (filled in here). */
  fields?: PackField[];
}

export default function PackagePdfView({ shown, onClose, primary, secondary, onPrinted, onMarks }: {
  shown: ShownPdf;
  onClose: () => void;
  /** The package's next step (Approve, Print for the field), with the marks as they are. */
  primary?: { label: string; icon?: LucideIcon; run: (pdf: Uint8Array, marks: Record<number, object>, fills?: FormFills) => void | Promise<void>; prints?: boolean };
  /** A second choice beside it, quiet (Reject, beside Accept). */
  secondary?: { label: string; icon?: LucideIcon; run: () => void | Promise<void> };
  /** This copy went to the field (printed or downloaded): mark it printed. */
  onPrinted?: () => void | Promise<void>;
  /** Save: keep the marks, and what's typed in the forms, on the package (and before the next step). */
  onMarks?: (marks: Record<number, object>, fills?: FormFills) => Promise<void>;
}) {
  const url = useMemo(() => URL.createObjectURL(new Blob([shown.pdf as BlobPart], { type: "application/pdf" })), [shown.pdf]);
  const close = () => { URL.revokeObjectURL(url); onClose(); };
  return (
    <FullScreenViewer isOpen onClose={close} url={url} bytes={shown.pdf} fileName={shown.fileName}
      title={shown.title} docNumber="" rev=""
      initialPageStates={shown.marks}
      formBoxes={shown.fields}
      onSave={onMarks}
      file={{
        kicker: shown.kicker,
        print: async (pdf) => { await printPdf(pdf); await onPrinted?.(); },
        download: async (pdf) => { download(pdf, shown.fileName); await onPrinted?.(); },
        primary,
        secondary,
      }} />
  );
}
