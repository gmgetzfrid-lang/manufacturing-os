"use client";

// PackagePdfView - a work package (or several) shown in the app, page by
// page, over the screen it came from: the preview, and the copy about to be
// printed. Nothing opens a browser tab or downloads unless asked: Print
// opens the printer dialog, Download saves the file. A copy for the field
// is marked printed when it's printed or saved, not when it's shown.

import React, { useMemo, useRef } from "react";
import dynamic from "next/dynamic";
import { download, printPdf } from "@/lib/packageOps";
import { appAlert } from "@/components/providers/DialogProvider";

const SharedPdfViewer = dynamic(() => import("@/components/viewers/SharedPdfViewer"), { ssr: false });

export interface ShownPdf {
  pdf: Uint8Array;
  fileName: string;
  title: string;
  sub?: string;
  /** "preview": to look at (nothing is marked); "print": the field copy. */
  mode: "preview" | "print";
  pages: number;
}

export default function PackagePdfView({ shown, onClose, onPrinted }: {
  shown: ShownPdf;
  onClose: () => void;
  /** The field copy was printed or saved: mark it printed (once). */
  onPrinted?: () => void | Promise<void>;
}) {
  // The PDF's address for the viewer, let go when it's closed.
  const url = useMemo(() => URL.createObjectURL(new Blob([shown.pdf as BlobPart], { type: "application/pdf" })), [shown.pdf]);
  const close = () => { URL.revokeObjectURL(url); onClose(); };
  const marked = useRef(false);
  const mark = () => { if (shown.mode === "print" && !marked.current) { marked.current = true; void onPrinted?.(); } };
  const pages = `${shown.pages} page${shown.pages === 1 ? "" : "s"}`;
  return (
    <SharedPdfViewer url={url} title={shown.title} sub={shown.sub ? `${shown.sub} · ${pages}` : pages} onClose={close}
      portal zIndex={600} back closeLabel={shown.mode === "preview" ? "Back to the package" : "Back"}
      errorText="The package couldn't be shown. Close this and try again."
      note={shown.mode === "preview"
        ? "Preview: this is how it prints. Nothing is marked printed."
        : "Print it, or download it to print later. It's marked printed when you do."}
      onPrint={() => { void printPdf(shown.pdf).then(mark, (e) => void appAlert({ title: "It couldn't be printed", message: e instanceof Error ? e.message : "Download it and print the file." })); }}
      onDownload={() => { download(shown.pdf, shown.fileName); mark(); }} />
  );
}
