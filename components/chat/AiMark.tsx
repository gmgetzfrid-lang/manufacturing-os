"use client";

// The AI's face: a small rounded tile in the app's main color, lit from
// its top corner (one hue, lighter to deeper: design-rules C6), with the
// spark the Ask tab uses. While it thinks it breathes; with reduced motion
// it holds still. Used on the empty chat (large), beside each answer and
// on the answer being written (small).

import React from "react";
import { Sparkles } from "lucide-react";

export default function AiMark({ size = 32, thinking = false, className = "" }: {
  size?: number;
  /** Breathes while an answer is on its way. */
  thinking?: boolean;
  className?: string;
}) {
  const icon = Math.round(size * 0.5);
  return (
    <span aria-hidden
      className={`relative inline-grid place-items-center shrink-0 text-white ${thinking ? "motion-safe:animate-[ai-breathe_1.6s_ease-in-out_infinite]" : ""} ${className}`}
      style={{
        width: size, height: size, borderRadius: Math.round(size * 0.32),
        background: "radial-gradient(120% 120% at 25% 15%, color-mix(in srgb, var(--color-main) 62%, white) 0%, var(--color-main) 55%, color-mix(in srgb, var(--color-main) 72%, black) 100%)",
        boxShadow: "0 1px 2px rgb(0 0 0 / 0.12), inset 0 1px 0 rgb(255 255 255 / 0.25)",
      }}>
      <Sparkles style={{ width: icon, height: icon }} strokeWidth={2} />
      <style>{"@keyframes ai-breathe { 0%, 100% { transform: scale(1); filter: brightness(1); } 50% { transform: scale(1.06); filter: brightness(1.12); } }"}</style>
    </span>
  );
}
