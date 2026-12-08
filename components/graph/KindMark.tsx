"use client";

// KindMark: the small mark of one kind of thing on the site map, the same
// symbol and color the map draws it in (components/graph/mapSymbols): a
// unit for an operating area, a pump or a column for equipment, a sheet for
// a document, a group's ring with what it holds inside. Used on the layer
// switches, the count line, the legends and the cards, so the map explains
// itself.

import React from "react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { KIND, MAP_BG, ROLE, markHex, mixHex, type MapRole } from "@/components/graph/graphTheme";
import { ICON_MODE, ROLE_ICON, SYMBOLS, type MapIcon } from "@/components/graph/mapSymbols";

/** One symbol in a 24 box: its body in `fill`, its cut parts cut out. */
function Symbol24({ icon, fill, hollow, cutId }: { icon: MapIcon; fill: string; hollow?: boolean; cutId: string }) {
  const sym = SYMBOLS[icon];
  if (hollow) return <g fill="none" stroke={fill} strokeWidth={2} strokeLinejoin="round">{sym.body.map((d, i) => <path key={i} d={d} />)}</g>;
  return (
    <>
      {sym.cut && (
        <defs>
          <mask id={cutId} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
            <rect width="24" height="24" fill="#fff" />
            {sym.cut.map((c, i) => c.w
              ? <path key={i} d={c.d} fill="none" stroke="#000" strokeWidth={c.w} strokeLinecap="round" strokeLinejoin="round" />
              : <path key={i} d={c.d} fill="#000" />)}
          </mask>
        </defs>
      )}
      <g fill={fill} mask={sym.cut ? `url(#${cutId})` : undefined}>{sym.body.map((d, i) => <path key={i} d={d} />)}</g>
    </>
  );
}

export function KindMark({ role, icon, size = 12, hollow = false, faded = false, className = "" }: {
  role: MapRole;
  /** The symbol, when the point says more than its kind (a pump, a column). */
  icon?: MapIcon | null;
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
  // A pump in the pump's color, a column in the column's (graphTheme EQUIP).
  const fill = icon ? markHex(role, icon, dark) : KIND[dark ? "dark" : "light"][role];
  const bg = dark ? MAP_BG.dark : MAP_BG.light;
  const cutId = `km${React.useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const sym = icon ?? ROLE_ICON[role];
  const how = ICON_MODE[role];
  const style = faded ? { opacity: 0.45 } : undefined;

  if (sym && how === "solid") {
    return (
      <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className={`shrink-0 ${className}`} style={style}>
        <Symbol24 icon={sym} fill={fill} hollow={hollow} cutId={cutId} />
      </svg>
    );
  }
  if (sym && how === "ring") {
    // A group: its ring (dashed when not placed yet), what it holds inside.
    return (
      <svg aria-hidden width={size} height={size} viewBox="0 0 24 24" className={`shrink-0 ${className}`} style={style}>
        <circle cx={12} cy={12} r={10.6} fill={hollow ? "none" : mixHex(fill, bg, 0.78)} stroke={fill} strokeWidth={2.4}
          strokeDasharray={ROLE[role].shape === 4 ? "4.2 3" : undefined} />
        <g transform="translate(5.6 5.6) scale(0.533)"><Symbol24 icon={sym} fill={fill} cutId={cutId} /></g>
      </svg>
    );
  }
  // No symbol (a plain group): the ring alone.
  const sw = Math.max(1.5, size * 0.16);
  const r = size / 2;
  return (
    <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={`shrink-0 ${className}`} style={style}>
      <circle cx={r} cy={r} r={r - sw / 2} fill={hollow ? "none" : mixHex(fill, bg, 0.62)} stroke={fill} strokeWidth={sw} />
    </svg>
  );
}
