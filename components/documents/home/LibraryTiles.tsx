"use client";

// LibraryTiles - the libraries as pictures you can open: each tile shows
// the library's own cover when it has one, else the first page of the
// document changed in it last (a real picture of what is inside), else a
// clean face in the library's color and icon. Under it: its name, how many
// documents, and when it last changed. Doc Control's tools for a library
// sit in one ⋯ menu on its corner (shown on hover with a mouse, always on
// a touch screen).

import React from "react";
import Link from "next/link";
import { Library, Loader2, Lock, MoreHorizontal } from "lucide-react";
import { CountUp } from "@/components/ui/CountUp";
import { Skeleton } from "@/components/ui/Skeleton";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { NodeIcon } from "@/lib/nodeIcons";
import { resolveFileUrl } from "@/lib/storage";
import DocCover from "./DocCover";
import { whenWords } from "./docsHomeWords";

export interface TileLibrary {
  id: string;
  name: string;
  description?: string | null;
  color?: string | null;
  icon?: string | null;
  coverImageUrl?: string | null;
  coverTint?: "none" | "brand" | "mono" | null;
  /** Can this person read it (a controller sees ones they can't). */
  canRead: boolean;
  /** Everyone in the workspace can read it. */
  publicRead: boolean;
}

/** What changed last in a library, and its file (the tile's picture). */
export interface LibraryLast { number: string; rev: string | null; at: string; filePath: string | null; fileType: string | null }

/** The library's own face: its color, softly, and its icon. */
function PlainFace({ lib }: { lib: TileLibrary }) {
  const tint = lib.color ? `color-mix(in srgb, ${lib.color} 16%, var(--color-surface-2))` : "var(--color-surface-2)";
  return (
    <span aria-hidden className="absolute inset-0 grid place-items-center" style={{ background: tint, color: lib.color || "var(--color-text-faint)" }}>
      {lib.icon ? <NodeIcon name={lib.icon} className="w-8 h-8" /> : <Library className="w-8 h-8" />}
    </span>
  );
}

/** A cover picture set in Customize appearance (a link or a stored file). */
function CoverPicture({ src: raw, tint, fallback }: { src: string; tint?: TileLibrary["coverTint"]; fallback: React.ReactNode }) {
  const direct = /^(https?:|data:|blob:)/i.test(raw);
  const [got, setGot] = React.useState<{ raw: string; url: string | null } | null>(null);
  React.useEffect(() => {
    if (direct) return;
    let alive = true;
    void resolveFileUrl(raw).then((u) => { if (alive) setGot({ raw, url: u }); });
    return () => { alive = false; };
  }, [raw, direct]);
  const url = direct ? raw : got?.raw === raw ? got.url : undefined;
  if (url === null) return <>{fallback}</>;
  if (!url) return <span aria-hidden className="absolute inset-0 bg-[var(--color-surface-2)] motion-safe:animate-pulse" />;
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a pasted link or a signed storage link
    <img src={url} alt="" draggable={false} className="absolute inset-0 w-full h-full object-cover"
      style={tint === "mono" || tint === "brand" ? { filter: "grayscale(1) contrast(1.05)" } : undefined} />
  );
}

const grid = "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3";

export function LibraryTilesSkeleton({ n = 4 }: { n?: number }) {
  return (
    <ul className={grid} aria-label="Loading the libraries">
      {Array.from({ length: n }, (_, i) => (
        <li key={i} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] p-1.5">
          <Skeleton className="aspect-[4/3] w-full !rounded-md" />
          <div className="px-1.5 pt-2.5 pb-1.5 space-y-2"><Skeleton className="h-4 w-3/4" /><Skeleton className="h-3.5 w-1/2" /></div>
        </li>
      ))}
    </ul>
  );
}

export default function LibraryTiles({
  libs, counts, last, pendingId, deletingId, adminItems, onOpen,
}: {
  libs: TileLibrary[];
  counts: Map<string, number>;
  last: Map<string, LibraryLast>;
  /** The tile just tapped, while its library opens. */
  pendingId?: string | null;
  deletingId?: string | null;
  /** Doc Control's tools for a library (none: no ⋯ menu). */
  adminItems?: (lib: TileLibrary) => MoreItem[];
  /** A plain click on a tile (the link still works for a new tab). */
  onOpen: (lib: TileLibrary, e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <ul className={`${grid} ui-stagger`}>
      {libs.map((lib) => {
        const n = counts.get(lib.id);
        const ch = last.get(lib.id);
        const face = <PlainFace lib={lib} />;
        const items = adminItems?.(lib) ?? [];
        const busy = pendingId === lib.id || deletingId === lib.id;
        const changed = ch ? whenWords(ch.at) : "";
        return (
          <li key={lib.id} data-doc-lib={lib.id}
            className={`group relative min-w-0 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] shadow-[var(--shadow-card)] ui-spot ui-lift transition-opacity ${busy ? "opacity-60" : ""}`}>
            <Link href={`/documents/${lib.id}`} onClick={(e) => onOpen(lib, e)} title={lib.description || lib.name}
              className="ui-press block h-full rounded-xl p-1.5">
              <span className="relative block aspect-[4/3] rounded-md overflow-hidden border border-[var(--color-border)]">
                {/* The picture leans in a little under the mouse. */}
                <span className="absolute inset-0 transition-transform duration-300 ease-out motion-safe:group-hover:scale-[1.03]">
                  {lib.coverImageUrl
                    ? <CoverPicture src={lib.coverImageUrl} tint={lib.coverTint} fallback={face} />
                    : ch?.filePath ? <DocCover filePath={ch.filePath} fileType={ch.fileType} fallback={face} />
                    : face}
                </span>
              </span>
              <span className="block px-1.5 pt-2 pb-1">
                <span className="flex items-start gap-1.5 min-w-0">
                  <span className="min-w-0 line-clamp-2 [overflow-wrap:anywhere] text-reading leading-snug font-semibold text-[var(--color-text)]">{lib.name}</span>
                  {!lib.publicRead && <Lock aria-label="Controlled: only some roles can open it" className="mt-1 w-3.5 h-3.5 shrink-0 text-[var(--color-text-faint)]" />}
                  {busy && <Loader2 aria-label={deletingId === lib.id ? "Deleting" : "Opening"} className="mt-1 w-3.5 h-3.5 shrink-0 motion-safe:animate-spin text-[var(--color-text-faint)]" />}
                </span>
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-[var(--color-text-muted)] tabular-nums">
                  {n == null ? <span className="invisible">0 documents</span>
                    : n === 0 ? "No documents yet"
                    : <span><CountUp value={n} /> document{n === 1 ? "" : "s"}</span>}
                  {!lib.canRead && <span className="ui-pill is-warn">No access</span>}
                </span>
                {changed && (
                  <span className="block truncate text-body text-[var(--color-text-faint)]"
                    title={`Last change: ${ch!.number}${ch!.rev ? ` rev ${ch!.rev}` : ""}`}>
                    Changed {changed}
                  </span>
                )}
              </span>
            </Link>
            {items.length > 0 && (
              <div className="absolute top-3 right-3 z-[1] transition-opacity opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100 has-[[aria-expanded=true]]:opacity-100">
                <MoreMenu items={items} iconOnly label={`Library tools: ${lib.name}`}
                  trigger={<MoreHorizontal aria-hidden className="w-4 h-4" />}
                  triggerClass="ui-hit size-8 grid place-items-center rounded-full border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text-muted)] shadow-[var(--shadow-control)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors" />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
