"use client";

// DocCover - a document's real first page, filling the box it sits in (a
// card's picture). A PDF draws its first page (the same renderer as every
// thumbnail in the app, DocThumbCanvas), sharp on a phone's screen; a
// photo shows itself; anything else shows its file type ("DOCX", "DWG").
// Nothing loads until the box is near the screen. A file that can't be
// drawn falls back quietly, never breaking the card.

import React from "react";
import dynamic from "next/dynamic";
import { FileText } from "lucide-react";
import { resolveFileUrl } from "@/lib/storage";
import { fileKind } from "./docsHomeWords";

const DocThumbCanvas = dynamic(() => import("@/components/documents/DocThumbCanvas"), { ssr: false });

/** The file type in place of a picture. */
export function FileTypeFace({ ext }: { ext: string }) {
  return (
    <span className="absolute inset-0 grid place-content-center justify-items-center gap-1.5 bg-[var(--color-surface-2)] text-[var(--color-text-muted)]">
      <FileText aria-hidden className="w-7 h-7" />
      {ext && <span className="text-body font-semibold tracking-[0.06em]">{ext}</span>}
    </span>
  );
}

export default function DocCover({ filePath, fileType, fallback, className = "" }: {
  filePath?: string | null;
  fileType?: string | null;
  /** What to show when there is no picture (default: the file type). */
  fallback?: React.ReactNode;
  className?: string;
}) {
  const box = React.useRef<HTMLDivElement>(null);
  const [near, setNear] = React.useState(false);
  const [width, setWidth] = React.useState(0);
  const [url, setUrl] = React.useState<{ path: string; url: string } | null>(null);
  const [failed, setFailed] = React.useState<string | null>(null);
  const { kind, ext } = fileKind(filePath, fileType);
  const path = filePath ?? null;
  const pictured = !!path && (kind === "pdf" || kind === "image");

  // Start only when the card comes near the screen.
  React.useEffect(() => {
    const el = box.current;
    if (!el || near || !pictured) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setNear(true); io.disconnect(); } }, { rootMargin: "240px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near, pictured]);

  // The page is drawn at the box's width (twice that on a sharp screen),
  // in steps so a small resize doesn't draw it again; never smaller.
  React.useEffect(() => {
    const el = box.current;
    if (!el || kind !== "pdf") return;
    const measure = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.ceil((el.clientWidth * dpr) / 80) * 80;
      if (w > 0) setWidth((cur) => Math.max(cur, w));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [kind]);

  React.useEffect(() => {
    if (!near || !pictured || !path) return;
    let alive = true;
    void resolveFileUrl(path).then((u) => {
      if (!alive) return;
      if (u) setUrl({ path, url: u }); else setFailed(path);
    });
    return () => { alive = false; };
  }, [near, pictured, path]);

  const src = url && url.path === path ? url.url : null;
  const broken = failed === path;
  const face = fallback ?? <FileTypeFace ext={ext} />;

  return (
    <div ref={box} className={`absolute inset-0 overflow-hidden ${className}`}>
      {!pictured || broken ? face
        : !src ? <span aria-hidden className="absolute inset-0 bg-[var(--color-surface-2)] motion-safe:animate-pulse" />
        : kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element -- a signed storage link; next/image can't optimize it
          <img src={src} alt="" draggable={false} onError={() => setFailed(path)}
            className="absolute inset-0 w-full h-full object-cover" />
        ) : (
          // Paper is white in both themes: the page as printed. A wide
          // drawing sits in the middle; a tall page shows its top.
          <div className="absolute inset-0 flex flex-col [justify-content:safe_center] bg-white [&_.react-pdf__Document]:w-full [&_.react-pdf__Page]:!min-w-0 [&_.react-pdf__Page]:!min-h-0 [&_.react-pdf__Page]:!w-full [&_.react-pdf__Page]:!h-auto [&_canvas]:!w-full [&_canvas]:!h-auto">
            {width > 0 && <DocThumbCanvas url={src} width={width} onFail={() => setFailed(path)} />}
          </div>
        )}
    </div>
  );
}
