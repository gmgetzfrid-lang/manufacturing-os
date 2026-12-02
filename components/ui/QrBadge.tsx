"use client";

// QrBadge — the one QR renderer for every screen surface.
//
// Point-and-scan beats type-and-search: this exists so any surface can turn
// "the thing you're looking at" into "the thing on your phone" with zero
// configuration. Drawn locally in the app's one QR look (lib/brandQr: the
// same rounded dots and eyes as every printed code, in the open workspace's
// colors with its logo when it reads), as a plain <img>, silent on failure.

import React, { useEffect, useState } from "react";
import { logoDataUrl, qrCode, qrLevelFor, qrSvg } from "@/lib/brandQr";
import { workspaceQrStyle } from "@/lib/workspaceQr";

/** A code as an SVG image (data URL) in the open workspace's look. Null
 *  for empty text or a code that can't be made. */
export async function workspaceQrSrc(value: string | null | undefined): Promise<string | null> {
  if (!value) return null;
  try {
    const style = await workspaceQrStyle().catch(() => null);
    const code = await qrCode(value, qrLevelFor(style));
    if (!code) return null;
    const svg = qrSvg(code, style, { logoHref: logoDataUrl(style?.logo) });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  } catch {
    return null;
  }
}

/** The code for `value`, made once per value; null while it's made. */
export function useWorkspaceQr(value: string | null | undefined): string | null {
  const [made, setMade] = useState<{ value: string; src: string | null } | null>(null);
  useEffect(() => {
    if (!value) return;
    let alive = true;
    void workspaceQrSrc(value).then((src) => { if (alive) setMade({ value, src }); });
    return () => { alive = false; };
  }, [value]);
  return value && made?.value === value ? made.src : null;
}

/** An SVG image drawn into a PNG `px` square on white (for "Download PNG"). */
export async function qrSrcToPng(src: string, px: number): Promise<string | null> {
  try {
    const img = new Image();
    img.src = src;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = px; canvas.height = px;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, px, px);
    ctx.drawImage(img, 0, 0, px, px);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

interface QrBadgeProps {
  /** The URL (or text) to encode. */
  value: string;
  /** Rendered size in px. Default 128. */
  size?: number;
  /** Optional caption under the code. */
  caption?: string;
  className?: string;
}

export default function QrBadge({ value, size = 128, caption, className }: QrBadgeProps) {
  const src = useWorkspaceQr(value);
  if (!src) return null;
  return (
    <div className={`inline-flex flex-col items-center gap-1 ${className ?? ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt="QR code"
        width={size}
        height={size}
        className="rounded-lg border border-[var(--color-border)] bg-white"
      />
      {caption && (
        <span className="text-caption text-[var(--color-text-muted)] text-center max-w-[160px] leading-tight">
          {caption}
        </span>
      )}
    </div>
  );
}
