"use client";

// KindMark: the small mark of one kind of thing on the site map, the same
// shape and color the map draws it in. Used on the layer switches, the
// count line, the legends and the cards, so the map explains itself.

import React from "react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { KIND, MAP_BG, ROLE, SHEET_EDGE_LIGHT, mixHex, type MapRole } from "@/components/graph/graphTheme";

export function KindMark({ role, size = 10, hollow = false, faded = false, className = "" }: {
  role: MapRole;
  /** Width in px. */
  size?: number;
  /** Drawn as an outline only (e.g. equipment with no documents). */
  hollow?: boolean;
  /** At part strength (a layer that holds the closed ones). */
  faded?: boolean;
  className?: string;
}) {
  const { mode } = useTheme();
  const dark = mode === "dark";
  const fill = KIND[dark ? "dark" : "light"][role];
  const bg = dark ? MAP_BG.dark : MAP_BG.light;
  const shape = ROLE[role].shape;
  const inner = mixHex(fill, bg, 0.62);
  const sw = Math.max(1.5, size * 0.16);
  const r = size / 2;
  const body = (() => {
    if (shape === 1 || shape === 4) {
      return <circle cx={r} cy={r} r={r - sw / 2} fill={hollow ? "none" : inner} stroke={fill} strokeWidth={sw} strokeDasharray={shape === 4 ? `${size * 0.26} ${size * 0.18}` : undefined} />;
    }
    if (shape === 2) {
      const w = size * 0.74, h = size * 0.96;
      return <rect x={(size - w) / 2} y={(size - h) / 2} width={w} height={h} rx={size * 0.16} fill={hollow ? "none" : fill}
        stroke={hollow ? fill : dark ? "none" : SHEET_EDGE_LIGHT} strokeWidth={hollow ? sw : 1} />;
    }
    if (shape === 3) {
      const d = `M${r} ${0.5} L${size - 0.5} ${r} L${r} ${size - 0.5} L${0.5} ${r} Z`;
      return <path d={d} fill={hollow ? "none" : fill} stroke={hollow ? fill : "none"} strokeWidth={hollow ? sw : 0} />;
    }
    return <circle cx={r} cy={r} r={hollow ? r - sw / 2 : r} fill={hollow ? "none" : fill} stroke={hollow ? fill : "none"} strokeWidth={hollow ? sw : 0} />;
  })();
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={`shrink-0 ${className}`} style={faded ? { opacity: 0.45 } : undefined}>
      {body}
    </svg>
  );
}
