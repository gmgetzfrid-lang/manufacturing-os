"use client";

// AddFromApp - documents into a work package from what the app already
// knows. First what's on file for the package's equipment (tagged by a
// person or found on the sheets by the drawing reader), then the app's own
// search, the same one Documents and the top bar use: equipment by tag or
// number, document numbers and titles, tags read off drawings and words
// inside the pages, each saying why it matched. Files from the computer
// are dropped anywhere on the package; in a sheet over the step-out (no
// package under the pointer to drop on) it has its own drop zone.

import React, { useEffect, useId, useRef, useState } from "react";
import { Loader2, Search, Undo2, Wrench } from "lucide-react";
import { Button } from "@/components/ui/Button";
import DropZone from "@/components/ui/DropZone";
import { useInSheet } from "@/components/ui/InSheet";
import { field as fieldCls } from "@/components/admin/kit";
import { useFind } from "@/components/find/useFind";
import { assetWords, type PackageAsset } from "@/lib/equipmentFiles";
import { docHref } from "@/lib/findCore";
import { docName, equipLabel, type FindDoc } from "@/lib/findEverywhere";
import { heldBack } from "@/lib/stepOutDrawings";

export default function AddFromApp({ orgId, asset, failed, onRetry, assetMissing, onFile, withheld = 0, inPkg, onAdd, onTakeOut, onDone, onFiles, onDeviceFiles, busy, onOpenDoc, q: qGiven, onQ }: {
  /** Read the equipment and what's on file again, after a failed read. */
  onRetry?: () => void;
  /** A document's name opens it here, over the work, and closes back to it
   *  (without it the name is a link to a new tab). */
  onOpenDoc?: (docId: string) => void;
  /** The search words, when whoever shows this keeps them (the same search
   *  in a column and in a sheet). */
  q?: string;
  onQ?: (q: string) => void;
  /** On a touch screen, with no drop zone of its own: the way to pick files from the device. */
  onDeviceFiles?: () => void;
  orgId: string;
  /** The package's equipment in the registry (undefined while it loads). */
  asset: PackageAsset | null | undefined;
  /** The read of the equipment or its documents failed: said, never "not in the registry" or "nothing on file". */
  failed?: boolean;
  /** Said when the registry doesn't have it ("2030.71"). */
  assetMissing: string | null;
  /** What's on file for it (null while it loads). */
  onFile: FindDoc[] | null;
  /** How many more are on file that this person isn't let read: said. */
  withheld?: number;
  inPkg: Set<string>;
  /** Left out: to read only (the Look up column). Nothing is added from it,
   *  and a row says when its document is already in the package. */
  onAdd?: (docs: FindDoc[]) => Promise<void>;
  /** Takes back one added on this visit (by its document id). */
  onTakeOut?: (docId: string) => void;
  onDone?: () => void;
  /** Files from the computer, taken here (where there's no package under
   *  the pointer to drop them on), and the words while they go in. */
  onFiles?: (files: File[]) => void;
  busy?: string | null;
}) {
  // In a sheet: the sheet has the frame and its own Done.
  const inSheet = useInSheet();
  const qId = useId();
  const [qOwn, setQOwn] = useState("");
  const q = qGiven ?? qOwn;
  const setQ = (v: string) => { if (onQ) onQ(v); else setQOwn(v); };
  const [adding, setAdding] = useState<string | null>(null);
  const reading = !onAdd;
  // Opened under the package's list: brought into view. (Not the column to
  // read: it stands where it is.)
  const box = useRef<HTMLElement>(null);
  useEffect(() => { if (!reading) box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const f = useFind(orgId, q, asset?.unitCode ?? null);
  // What went in on this visit can come straight back out, on its own row.
  const [mine, setMine] = useState<Set<string>>(new Set());
  const add = async (docs: FindDoc[], id: string) => { if (!onAdd) return; setAdding(id); try { await onAdd(docs); setMine((m) => new Set([...m, ...docs.map((x) => x.id)])); } finally { setAdding(null); } };
  const takeOut = (d: FindDoc) => { setMine((m) => { const n = new Set(m); n.delete(d.id); return n; }); onTakeOut?.(d.id); };

  const searching = q.trim().length >= 2;
  const picked = f.pickedDocIds.map((id) => f.docs[id]).filter((d): d is FindDoc => !!d);
  const shownIds = new Set(picked.map((d) => d.id));
  const more = f.docOrder.filter((id) => !shownIds.has(id)).map((id) => f.docs[id]).filter((d): d is FindDoc => !!d);
  const results = [...picked, ...more].slice(0, 40);
  const notIn = (onFile ?? []).filter((d) => !inPkg.has(d.id));
  const why = (d: FindDoc) => {
    const tags = [...new Set([...(d.tags ?? []), ...(d.rels ?? []).map((r) => r.label)])];
    return [tags.length ? `Has ${tags.slice(0, 4).join(", ")}${tags.length > 4 ? ` and ${tags.length - 4} more` : ""}` : "", d.hit ? `Page ${d.hit.page}: ${d.hit.text}` : ""].filter(Boolean);
  };

  const Row = ({ d, sub }: { d: FindDoc; sub: string[] }) => {
    const has = inPkg.has(d.id);
    return (
      <li className="flex items-start gap-3 py-2 border-t border-[var(--color-border)] first:border-t-0">
        <div className="min-w-0 flex-1">
          {/* Its name opens it right here, over the work, to look before adding:
              closing it lands back where this was left. (Shown somewhere
              that can't open it in place, the name is a link to a new tab.) */}
          <div className="text-body font-medium text-[var(--color-text)] break-words">
            {onOpenDoc
              ? <button type="button" onClick={() => onOpenDoc(d.id)} title={`Open ${docName(d)} here`} className="text-left font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11">{docName(d)}</button>
              : <a href={docHref(d)} target="_blank" rel="noreferrer" title={`Open ${docName(d)} in a new tab`} className="hover:underline underline-offset-2 decoration-[var(--color-border-control)] pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11">{docName(d)}</a>}
            {d.rev ? <span className="font-normal text-[var(--color-text-muted)]"> · rev {d.rev}</span> : null}
          </div>
          {(d.folderName || sub.length > 0) && (
            <div className="text-caption text-[var(--color-text-muted)] grid">
              {d.folderName && <span className="truncate">In {d.folderName}</span>}
              {sub.map((s) => <span key={s} className="line-clamp-2">{s}</span>)}
            </div>
          )}
        </div>
        {reading
          ? (has ? <span className="shrink-0 pt-0.5 text-caption text-[var(--color-text-muted)]">In the package</span> : null)
          : has && mine.has(d.id) && onTakeOut
          ? <Button variant="ghost" disabled={!!adding || !!busy} onClick={() => takeOut(d)}><Undo2 aria-hidden className="w-4 h-4" /> Take it out</Button>
          : <Button variant="secondary" disabled={has || !!adding} loading={adding === d.id} onClick={() => void add([d], d.id)}>{has ? "In it" : "Add"}</Button>}
      </li>
    );
  };

  return (
    <section ref={box} aria-label={reading ? "Drawings and documents" : "Add from the app"} className={reading || inSheet ? "grid gap-4" : "rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-3"}>
      {/* What's on file for the package's equipment, up front. */}
      <div className="grid gap-1.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Wrench aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span className="text-body font-semibold text-[var(--color-text)]">
            {asset === undefined ? "Finding its equipment…" : asset ? `On file for ${assetWords(asset)}` : "Its equipment"}
          </span>
          {!reading && notIn.length > 1 && <Button variant="secondary" className="ml-auto" loading={adding === "all"} disabled={!!adding} onClick={() => void add(notIn, "all")}>Add all {notIn.length}</Button>}
        </div>
        {failed && <p role="status" className="text-body text-[var(--color-text-muted)]">Couldn&apos;t read what&apos;s on file for this equipment.{onRetry && <> <button type="button" onClick={onRetry} className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:items-center pointer-coarse:min-h-11">Try again</button>, or search below{onFiles ? " or add its drawings from this device" : ""}.</>}{!onRetry && <> Search below{onFiles ? ", or add its drawings from this device" : ""}.</>}</p>}
        {!failed && asset === null && <p className="text-body text-[var(--color-text-muted)]">{assetMissing ? `${assetMissing} isn't in the equipment registry, so nothing is on file for it. Search below${reading ? "." : "; an admin can add it to the registry."}` : "This work is on a whole unit, not one piece of equipment. Search below."}</p>}
        {asset && onFile === null && !failed && <p role="status" className="text-body text-[var(--color-text-muted)] inline-flex items-center gap-1.5"><Loader2 aria-hidden className="w-4 h-4 animate-spin" />Looking for its drawings…</p>}
        {!failed && asset && onFile && withheld > 0 && <p role="status" className="text-body text-[var(--color-text-muted)]">{heldBack(withheld, asset.tag, onFile.length > 0)}</p>}
        {!failed && asset && onFile && !onFile.length && !withheld && (reading
          ? <p className="text-body text-[var(--color-text-muted)]">Nothing is on file for {asset.tag} yet. Search below for it anywhere in the app.</p>
          : <p className="text-body text-[var(--color-text-muted)]">Nothing is on file for {asset.tag} yet. {onFiles ? "Add its drawings below" : <><span className="pointer-coarse:hidden">Drop its drawings on the package</span><span className="hidden pointer-coarse:inline">Add its drawings with &ldquo;Files from this device&rdquo;</span></>} and the app offers to file them to {asset.tag} for good.</p>)}
        {asset && onFile && onFile.length > 0 && (
          <ul className={reading ? "" : "max-h-64 overflow-y-auto custom-scrollbar"}>{onFile.map((d) => <Row key={d.id} d={d} sub={why(d)} />)}</ul>
        )}
      </div>

      {/* The app's own search. */}
      <div className="grid gap-1.5">
        <label htmlFor={qId} className="text-body font-semibold text-[var(--color-text)]">Search everything</label>
        <div className="relative">
          <Search aria-hidden className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[var(--color-text-muted)] pointer-events-none" />
          <input id={qId} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="A tag, a document number, words on a drawing" className={`${fieldCls} pl-9`} autoComplete="off" />
        </div>
        {searching && (
          <>
            {(f.exact.length > 1 || (f.quick?.equipment.length ?? 0) > 0) && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-caption text-[var(--color-text-muted)]">Equipment</span>
                {(f.quick?.equipment ?? []).slice(0, 8).map((e) => (
                  <button key={e.id} type="button" aria-pressed={f.picked?.id === e.id} onClick={() => f.pick(f.picked?.id === e.id ? null : e.id)} className="ui-chip">
                    {equipLabel(e)}<span className="tabular-nums text-[var(--color-text-muted)]">{e.docIds.length}</span>
                  </button>
                ))}
              </div>
            )}
            {f.loading && !results.length ? <p role="status" className="text-body text-[var(--color-text-muted)] inline-flex items-center gap-1.5"><Loader2 aria-hidden className="w-4 h-4 animate-spin" />Searching…</p>
              : f.failed ? <p className="text-body text-[var(--state-overdue-text)]">The search didn&apos;t go through. Try again.</p>
              : !results.length && !f.deepLoading ? <p className="text-body text-[var(--color-text-muted)]">Nothing in the app matches that.</p>
              : (
                <ul className={reading ? "" : "max-h-80 overflow-y-auto custom-scrollbar"}>
                  {results.map((d) => <Row key={d.id} d={d} sub={why(d)} />)}
                  {f.deepLoading && <li role="status" className="py-2 text-caption text-[var(--color-text-muted)] inline-flex items-center gap-1.5"><Loader2 aria-hidden className="w-3.5 h-3.5 animate-spin" />Looking inside the drawings…</li>}
                </ul>
              )}
          </>
        )}
      </div>

      {reading ? null : onFiles ? (
        <div className="grid gap-1.5">
          <span className="text-body font-semibold text-[var(--color-text)]">Not in the app yet</span>
          <DropZone variant="compact" multiple accept="application/pdf,image/jpeg,image/png" kinds="PDF, JPEG or PNG"
            what={asset ? `${asset.tag}'s drawings` : "drawings"} chooseLabel="Choose files" busy={busy ?? false} onFiles={onFiles}
            hint={asset ? `PDF, JPEG or PNG. They go in this package, and the app offers to file them to ${asset.tag} in the library.` : "PDF, JPEG or PNG. They go in this package."} />
          {!inSheet && <Button variant="ghost" className="justify-self-start" onClick={onDone}>Done</Button>}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {!inSheet && <Button variant="ghost" onClick={onDone}>Done</Button>}
          {/* A mouse can drop files on the package; a phone gets the way to pick them (never told to "drop"). */}
          <span className="text-caption text-[var(--color-text-muted)] pointer-coarse:hidden">Files on your computer: drop them anywhere on the package.</span>
          {onDeviceFiles && <button type="button" onClick={onDeviceFiles} className="hidden pointer-coarse:inline-flex items-center min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Files from this device</button>}
        </div>
      )}
    </section>
  );
}
