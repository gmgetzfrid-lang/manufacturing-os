"use client";

// The AI's face is the app's own mark: the spectacle blind on navy
// (components/brand/AppMark), never a borrowed sparkle (Dec 9: "it looks
// like its using a gemini logo to think instead of ours"). While it works
// the blind turns slowly on its web, like a blind being swung; with reduced
// motion it holds still. Used on the empty chat (large), beside each answer
// and on the answer being written (small).

import React from "react";
import { APP_NAVY, BlindShape } from "@/components/brand/AppMark";

export default function AiMark({ size = 32, thinking = false, className = "" }: {
  size?: number;
  /** Turns while an answer is on its way. */
  thinking?: boolean;
  className?: string;
}) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 1024 1024" className={`shrink-0 ${className}`}>
      <rect width="1024" height="1024" rx="228" fill={APP_NAVY} />
      <g className={thinking ? "motion-safe:animate-[ai-swing_2.4s_ease-in-out_infinite]" : ""}
        style={{ transformOrigin: "512px 512px", transformBox: "view-box" }}>
        <BlindShape small={size <= 32} />
      </g>
      <style>{"@keyframes ai-swing { 0%, 100% { transform: rotate(0deg); } 50% { transform: rotate(180deg); } }"}</style>
    </svg>
  );
}
