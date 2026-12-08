"use client";

// fileGraphIcons — one icon per kind of thing, shared by the canvas map and
// the result lists so a PDF looks like the same PDF everywhere.

import React, { useEffect, useRef, useState } from "react";
import {
  File, FileText, FileSpreadsheet, FileCode, FileImage, FileArchive, Presentation, Mail,
  DraftingCompass, Library, Folder, FolderOpen, HardDrive, Factory, Cpu, FolderKanban, Tag, Globe, type LucideIcon,
} from "lucide-react";
import type { FileIconKey, FileTypeInfo } from "@/lib/fileFinder/fileTypes";
import { SYMBOLS, type MapIcon } from "@/components/graph/mapSymbols";
import { EQUIP, type EquipKind } from "@/components/graph/graphTheme";

export const ICONS: Record<FileIconKey, LucideIcon> = {
  pdf: FileText, cad: DraftingCompass, sheet: FileSpreadsheet, doc: FileText, code: FileCode,
  image: FileImage, archive: FileArchive, slides: Presentation, mail: Mail, file: File,
  library: Library, folder: Folder, folderOpen: FolderOpen, drive: HardDrive,
  unit: Factory, equipment: Cpu, project: FolderKanban, tag: Tag, estate: Globe,
};

/** A type's icon in its colour, for lists and cards. */
export function FileTypeIcon({ type, className = "w-4 h-4" }: { type: FileTypeInfo; className?: string }) {
  const Icon = ICONS[type.key];
  return <Icon className={className} style={{ color: type.color }} aria-label={type.label} />;
}

/** Renders every icon once, off-screen (mount `<IconHost ref={hostRef} />`),
 *  and hands back rasterisable images for the canvas: white strokes for
 *  deep discs, dark ink ("ink:<key>") for pale ones. Pick with iconOn(). */
export function useIconImages(): { images: Map<string, HTMLImageElement>; hostRef: React.RefObject<HTMLDivElement | null> } {
  const host = useRef<HTMLDivElement | null>(null);
  const [images, setImages] = useState<Map<string, HTMLImageElement>>(new Map());

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const svgs = Array.from(el.querySelectorAll<SVGSVGElement>("svg[data-icon]"));
    const next = new Map<string, HTMLImageElement>();
    let pending = svgs.length;
    for (const svg of svgs) {
      const key = svg.dataset.icon as string;
      const clone = svg.cloneNode(true) as SVGSVGElement;
      clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
      const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
      const img = new Image();
      img.onload = () => { next.set(key, img); if (--pending === 0) setImages(new Map(next)); };
      img.onerror = () => { if (--pending === 0) setImages(new Map(next)); };
      img.src = src;
    }
  }, []);

  return { images, hostRef: host };
}

/** The site map's symbol for one kind of equipment (a pump, a column),
 *  solid in `fill`, its cut parts open, for the canvas: "eq:<kind>". */
function EquipSymbol({ kind, fill, id }: { kind: MapIcon; fill: string; id: string }) {
  const sym = SYMBOLS[kind];
  return (
    <svg data-icon={id} width={48} height={48} viewBox="-1 -1 26 26">
      {sym.cut && (
        <defs>
          <mask id={`m-${id.replace(/[^a-z]/gi, "")}`} maskUnits="userSpaceOnUse" x="-1" y="-1" width="26" height="26">
            <rect x="-1" y="-1" width="26" height="26" fill="#fff" />
            {sym.cut.map((c, i) => c.w
              ? <path key={i} d={c.d} fill="none" stroke="#000" strokeWidth={c.w} strokeLinecap="round" strokeLinejoin="round" />
              : <path key={i} d={c.d} fill="#000" />)}
          </mask>
        </defs>
      )}
      <g fill={fill} mask={sym.cut ? `url(#m-${id.replace(/[^a-z]/gi, "")})` : undefined}>{sym.body.map((d, i) => <path key={i} d={d} />)}</g>
    </svg>
  );
}

const EQUIP_KINDS = Object.keys(EQUIP.light) as EquipKind[];

/** Mount once near the canvas. Invisible. */
export const IconHost = React.forwardRef<HTMLDivElement>(function IconHost(_, ref) {
  return (
    <div ref={ref} aria-hidden style={{ position: "absolute", width: 0, height: 0, overflow: "hidden", opacity: 0 }}>
      {(Object.keys(ICONS) as FileIconKey[]).map((k) => {
        const Icon = ICONS[k];
        return (
          <React.Fragment key={k}>
            <Icon data-icon={k} width={48} height={48} strokeWidth={1.9} color="#ffffff" />
            <Icon data-icon={`ink:${k}`} width={48} height={48} strokeWidth={1.9} color="#0f1420" />
          </React.Fragment>
        );
      })}
      {EQUIP_KINDS.map((k) => (
        <React.Fragment key={`eq-${k}`}>
          <EquipSymbol kind={k} fill="#ffffff" id={`eq:${k}`} />
          <EquipSymbol kind={k} fill="#0f1420" id={`ink:eq:${k}`} />
        </React.Fragment>
      ))}
    </div>
  );
});

/** The icon that reads on a disc of this fill: dark ink on a pale disc
 *  (the map's dark-mode colors), white on a deep one. */
export function iconOn(images: Map<string, HTMLImageElement>, key: string, fill: string): HTMLImageElement | undefined {
  const m = /^#?([0-9a-f]{6})$/i.exec(fill.trim());
  if (m) {
    const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    const v = parseInt(m[1], 16);
    const L = 0.2126 * lin(((v >> 16) & 255) / 255) + 0.7152 * lin(((v >> 8) & 255) / 255) + 0.0722 * lin((v & 255) / 255);
    // White wins only when it clears 3:1 against the fill.
    if ((1.05) / (L + 0.05) < 3) return images.get(`ink:${key}`) ?? images.get(key);
  }
  return images.get(key);
}
