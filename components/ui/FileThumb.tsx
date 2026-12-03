"use client";

// Proof you picked the right file: a photo shows itself, anything else
// shows its type. Size goes beside it, where the caller puts it.
//
// The picture's link is kept per file and let go a moment after the last
// thumbnail of it goes away. Letting it go at once broke the picture
// whenever React set the thumbnail up twice (it does in development, and
// a list that re-orders can too): the second one pointed at a dead link.
import React, { useEffect, useMemo } from "react";
import { FileText } from "lucide-react";

const links = new Map<File, { url: string; users: number }>();

function linkFor(file: File): string {
  let e = links.get(file);
  if (!e) { e = { url: URL.createObjectURL(file), users: 0 }; links.set(file, e); }
  return e.url;
}

export default function FileThumb({ file, size = 40 }: { file: File; size?: number }) {
  const isImage = file.type.startsWith("image/");
  const url = useMemo(() => (isImage ? linkFor(file) : null), [file, isImage]);
  useEffect(() => {
    if (!isImage) return;
    linkFor(file);
    const e = links.get(file);
    if (!e) return;
    e.users++;
    return () => {
      e.users--;
      window.setTimeout(() => {
        if (e.users <= 0 && links.get(file) === e) { URL.revokeObjectURL(e.url); links.delete(file); }
      }, 1000);
    };
  }, [file, isImage]);
  const ext = (file.name.split(".").pop() || "").slice(0, 4).toUpperCase();
  return url ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" width={size} height={size} className="rounded-md object-cover border border-[var(--color-border)] shrink-0" style={{ width: size, height: size }} />
  ) : (
    <span className="rounded-md bg-[var(--color-surface-2)] text-[var(--color-text-muted)] shrink-0 inline-flex flex-col items-center justify-center" style={{ width: size, height: size }}>
      <FileText className="w-4 h-4" />
      {ext && <span className="text-caption font-semibold leading-none mt-0.5">{ext}</span>}
    </span>
  );
}
