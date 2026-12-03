"use client";
// Rings: a number drawn as a circle, for the one figure a card is about
// ("41 of 69 ready", "2 days left to return it", "10 need you").
//   ProgressRing: one share of a whole, the number in the middle.
//   SegmentRing: a few parts of one count side by side (overdue, your
//     turn, updates), each in its own color, the total in the middle.
// They fill as they appear (.ui-ring-draw, half a second); with reduced
// motion they are simply there. The words are on the page too: a ring is
// never the only place a number is said (screen readers get `label`).
import React from "react";

const TAU = Math.PI * 2;

export function ProgressRing({
  value, max, size = 44, stroke = 5, color = "var(--state-released)", track = "var(--color-surface-2)",
  label, children, className = "",
}: {
  value: number; max: number; size?: number; stroke?: number; color?: string; track?: string;
  /** What the ring says, for screen readers ("41 of 69 packages ready"). */
  label: string;
  /** The middle: by default the percent. */
  children?: React.ReactNode;
  className?: string;
}) {
  const r = (size - stroke) / 2;
  const c = TAU * r;
  const f = max > 0 ? Math.max(0, Math.min(1, value / max)) : 0;
  return (
    <span role="img" aria-label={label} className={`relative inline-grid place-items-center shrink-0 ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {f > 0 && (
          <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
            className="ui-ring-draw"
            style={{ strokeDasharray: c, strokeDashoffset: c * (1 - f), ["--ring-full" as string]: c } as React.CSSProperties} />
        )}
      </svg>
      <span aria-hidden className="absolute inset-0 grid place-items-center text-caption font-bold tabular-nums leading-none">
        {children ?? `${Math.round(f * 100)}%`}
      </span>
    </span>
  );
}

export type RingPart = { value: number; color: string; label: string };

export function SegmentRing({
  parts, size = 112, stroke = 11, track = "color-mix(in srgb, currentColor 12%, transparent)", label, children, className = "",
}: {
  parts: RingPart[]; size?: number; stroke?: number; track?: string;
  label: string; children?: React.ReactNode; className?: string;
}) {
  const r = (size - stroke) / 2;
  const c = TAU * r;
  const total = parts.reduce((n, p) => n + Math.max(0, p.value), 0);
  // A small gap between parts; round ends reach into it, so the gap
  // allows for them.
  const shown = parts.filter((p) => p.value > 0);
  const gap = shown.length > 1 ? stroke + 4 : 0;
  let start = 0;
  return (
    <span role="img" aria-label={label} className={`relative inline-grid place-items-center shrink-0 ${className}`} style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90" aria-hidden>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        {total > 0 && shown.map((p, i) => {
          const len = (p.value / total) * c;
          const vis = Math.max(0.001, len - gap);
          const off = -(start + gap / 2);
          start += len;
          return (
            <circle key={i} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p.color} strokeWidth={stroke}
              strokeLinecap={shown.length > 1 ? "round" : "butt"} className="ui-seg-draw"
              style={{ strokeDasharray: `${vis} ${c}`, strokeDashoffset: off, ["--ring-c" as string]: c } as React.CSSProperties} />
          );
        })}
      </svg>
      {children != null && <span className="absolute inset-0 grid place-items-center text-center leading-none">{children}</span>}
    </span>
  );
}
