"use client";

// The map's color key: what each color and symbol is, for what a view
// draws. Home's site map shows it on the map's edge (a phone: behind a Key
// button beside Layers); the Full map behind a Key button beside Settings.
// Owner, Dec 8: "i dont see a legend for color site unit equipment etc etc".

import React from "react";
import { ChevronDown } from "lucide-react";
import { useTheme } from "@/components/providers/ThemeProvider";
import { useEscapeClose } from "@/hooks/useEscapeClose";
import { EQUIP, KIND, ROLE, TYPE_ROLE, type MapRole, type EquipKind } from "@/components/graph/graphTheme";
import { KindMark } from "@/components/graph/KindMark";
import { SYMBOLS } from "@/components/graph/mapSymbols";
import { equipIconOf } from "@/components/graph/equipColor";
import type { GraphNode } from "@/lib/orgGraph";

export type KeyLit = { color: string; label: string; how: "fill" | "outline" | "dot" | "ring" };
export type KeyData = { kinds: MapRole[]; equip: EquipKind[]; groups: boolean; unplaced: boolean; lit: KeyLit[];
  /** Say "the type is the larger one" (the site map draws it so). */
  typeNote?: boolean };
export const KEY_KINDS: MapRole[] = ["site", "area", "project", "library", "folder", "status", "document"];
export const RING_ROLES = new Set<MapRole>(["areaGroup", "eqGroup", "projects", "docgroup"]);
const KEY_NAME: Partial<Record<MapRole, string>> = { site: "Site", area: "Operating area", project: "Project", library: "Library", status: "Document status", document: "Document" };
const equipName = (k: EquipKind) => (k === "equipment" ? "Other equipment" : SYMBOLS[k].label);

export function MapKeyBody({ data }: { data: KeyData }) {
  const row = "flex items-center gap-2 min-h-6 text-caption text-[var(--color-text)]";
  return (
    <div className="space-y-2">
      <ul className="space-y-0.5">
        {data.kinds.map((r) => <li key={r} className={row}><KindMark role={r} size={14} />{KEY_NAME[r] ?? ROLE[r].label}</li>)}
        {data.groups && (
          <li className={row}>
            <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" className="shrink-0 text-[var(--color-text-muted)]"><circle cx={12} cy={12} r={9.5} fill="none" stroke="currentColor" strokeWidth={3} /></svg>
            A group: its name says how many
          </li>
        )}
        {data.unplaced && <li className={row}><KindMark role="unplaced" size={14} />Not placed yet</li>}
      </ul>
      {data.equip.length > 0 && (
        <div>
          <p className="text-caption font-medium text-[var(--color-text-muted)]">Equipment, by type</p>
          <ul className="mt-0.5 grid grid-cols-1 gap-y-0.5">
            {data.equip.map((k) => <li key={k} className={row}><KindMark role="asset" icon={k} size={14} />{equipName(k)}</li>)}
          </ul>
          {data.typeNote !== false && <p className="mt-0.5 text-caption text-[var(--color-text-faint)]">The type is the larger one.</p>}
        </div>
      )}
      {data.lit.length > 0 && (
        <div>
          <p className="text-caption font-medium text-[var(--color-text-muted)]">Lit up</p>
          <ul className="mt-0.5 space-y-0.5">
            {data.lit.map((l) => (
              <li key={l.label} className={row}>
                <svg aria-hidden width={14} height={14} viewBox="0 0 24 24" className="shrink-0">
                  {l.how === "fill" && <circle cx={12} cy={12} r={9} fill={l.color} />}
                  {l.how === "outline" && <circle cx={12} cy={12} r={8.5} fill="none" stroke={l.color} strokeWidth={3} />}
                  {l.how === "dot" && <><circle cx={12} cy={12} r={9} fill="none" stroke="var(--color-border-strong)" strokeWidth={2} /><circle cx={18} cy={6} r={5} fill={l.color} /></>}
                  {l.how === "ring" && <><circle cx={12} cy={12} r={9} fill="none" stroke="var(--color-border-strong)" strokeWidth={2} /><circle cx={18} cy={6} r={4} fill="none" stroke={l.color} strokeWidth={2.5} /></>}
                </svg>
                <span className="min-w-0">{l.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The folded key: a few of its colors, so you know what it is. */
export function KeySwatches({ data }: { data: KeyData }) {
  return (
    <span aria-hidden className="inline-flex items-center -space-x-0.5">
      {data.kinds.slice(1, 2).map((r) => <KindMark key={r} role={r} size={14} />)}
      {data.equip.slice(0, 3).map((k) => <KindMark key={k} role="asset" icon={k} size={14} />)}
    </span>
  );
}

/** The phone's Key button: three of the map's colors in a small cluster,
 *  the width of an icon. */
export function KeyDots({ data }: { data: KeyData }) {
  const dark = useTheme().mode === "dark";
  const cols = [
    ...data.equip.map((k) => EQUIP[dark ? "dark" : "light"][k]),
    ...data.kinds.slice(1).map((r) => KIND[dark ? "dark" : "light"][r]),
  ].slice(0, 3);
  return (
    <span aria-hidden className="relative inline-block w-4 h-4 shrink-0">
      {cols.map((c, i) => (
        <span key={i} className="absolute w-2 h-2 rounded-full" style={{ background: c, left: i === 1 ? 8 : i === 2 ? 4 : 0, top: i === 2 ? 8 : 1 }} />
      ))}
    </span>
  );
}


/** What the Full map draws, as key rows: the kinds present, and each
 *  equipment type present (most pieces first). */
export function keyFromNodes(nodes: GraphNode[]): KeyData {
  const roles = new Set<MapRole>();
  const count = new Map<EquipKind, number>();
  for (const n of nodes) {
    const r = TYPE_ROLE[n.type];
    if (r) roles.add(r);
    if (n.type === "asset") {
      const k = equipIconOf(n) as EquipKind;
      if (k in EQUIP.light) count.set(k, (count.get(k) ?? 0) + 1);
    }
  }
  return {
    kinds: KEY_KINDS.filter((r) => roles.has(r)),
    equip: [...count].sort((a, b) => b[1] - a[1]).map(([k]) => k),
    groups: false, unplaced: false, lit: [], typeNote: false,
  };
}

/** How tall a key opened under a button may be: down to just above the
 *  phone's bottom tabs (--tabbar-h), never past 60% of the screen, so no
 *  row hides under the tabs; the rest scrolls. */
export const keyRoom = (top: number) => `min(60vh, max(140px, calc(100dvh - ${Math.round(top) + 18}px - var(--tabbar-h, 0px))))`;

/** The Full map's Key: a button beside Settings, the key under it. */
export function GraphKey({ nodes }: { nodes: GraphNode[] }) {
  const [open, setOpen] = React.useState(false);
  const [top, setTop] = React.useState(0);
  const box = React.useRef<HTMLDivElement | null>(null);
  const data = React.useMemo(() => keyFromNodes(nodes), [nodes]);
  React.useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent | TouchEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", away);
    document.addEventListener("touchstart", away);
    return () => { document.removeEventListener("mousedown", away); document.removeEventListener("touchstart", away); };
  }, [open]);
  useEscapeClose(() => setOpen(false), open);
  if (!data.kinds.length && !data.equip.length) return null;
  return (
    <div ref={box} className="relative">
      <button type="button" aria-expanded={open} onClick={() => { setTop(box.current?.getBoundingClientRect().bottom ?? 0); setOpen((o) => !o); }} title="What each color and symbol is"
        className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11 rounded-full border text-body font-semibold shadow-sm ${
          open ? "border-[var(--color-text)] text-[var(--color-text)] bg-[var(--color-surface)]"
               : "border-[var(--color-border-strong)] text-[var(--color-text)] bg-[var(--color-surface)]/90 backdrop-blur"}`}>
        <KeyDots data={data} />
        Key
        <ChevronDown aria-hidden className={`w-3.5 h-3.5 transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div role="region" aria-label="Color key"
          style={{ maxHeight: keyRoom(top) }}
          className="ui-float ui-float-in absolute right-0 top-full mt-1.5 z-30 w-60 max-w-[calc(100vw-1.5rem)] overflow-y-auto overscroll-contain origin-top-right rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-left">
          <MapKeyBody data={data} />
        </div>
      )}
    </div>
  );
}
