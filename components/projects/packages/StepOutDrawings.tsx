"use client";

// StepOutDrawings - the equipment's drawings, offered right under the
// step-out's facts (Dec 17, his words: "hey i dont see equipment drawings
// to v-4 do you want to add them to the library and package now"). One
// line says what the app has on file for the package's equipment and what
// of it is not in the package (lib/stepOutDrawings has the words); one
// button adds it all, another opens the rest in a sheet: pick from what's
// on file, search the app, or add files from this computer (filed to the
// equipment in the library, and in the package). Every piece is the
// package builder's own (AddFromApp, FileToAsset, its add and upload):
// nothing here is a second copy.

import React, { useState } from "react";
import { Library } from "lucide-react";
import { Button } from "@/components/ui/Button";
import FormSheet from "@/components/ui/FormSheet";
import { ErrorNote } from "@/components/ui/ErrorNote";
import AddFromApp from "@/components/projects/packages/AddFromApp";
import type { PackageAsset } from "@/lib/equipmentFiles";
import type { FindDoc } from "@/lib/findEverywhere";
import { drawingsOnFile } from "@/lib/stepOutDrawings";

export default function StepOutDrawings({ orgId, asset, failed, onRetry, assetMissing, onFile, withheld = 0, ownFolder, inPkg, busy, error, note, onAdd, onFiles, onOpen, onOpenDoc, filing }: {
  orgId: string;
  /** Open a document over the work (it closes back to this sheet). Left
   *  out: a name opens in a new tab. */
  onOpenDoc?: (docId: string) => void;
  /** The package's equipment in the registry (undefined while it loads). */
  asset: PackageAsset | null | undefined;
  /** The read of the equipment or its documents failed: said, with a way to try again. */
  failed?: boolean;
  onRetry?: () => void;
  /** Its number or tag as the list has it, when the registry doesn't have it. */
  assetMissing: string | null;
  /** What's on file for it (null while it loads). */
  onFile: FindDoc[] | null;
  /** Its own folder in Equipment Files (null: none kept for it). */
  ownFolder: string | null;
  /** How many more are on file that this person isn't let read: said. */
  withheld?: number;
  /** The documents already in the package. */
  inPkg: Set<string>;
  /** The builder's own busy words, error and note: what an add or a filing says. */
  busy: string | null; error: string | null; note: string | null;
  onAdd: (docs: FindDoc[]) => Promise<void>;
  /** Files from this computer, into the package. */
  onFiles: (files: File[]) => void;
  /** The sheet is opening (the builder clears what it said before). */
  onOpen?: () => void;
  /** Files just added, offered to the equipment for good (the builder's FileToAsset). */
  filing: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  // What the builder was already saying when the step-out opened isn't
  // this row's to repeat: only an error that followed something done here.
  const [tried, setTried] = useState(false);
  const show = () => { setTried(true); onOpen?.(); setOpen(true); };

  const loading = !failed && (asset === undefined || (!!asset && onFile === null));
  const say = !failed && asset && onFile ? drawingsOnFile({ tag: asset.tag, docs: onFile, ownFolder, inPkg, withheld }) : null;
  const missing = say?.missing ?? [];
  const addAll = async () => { setTried(true); setAdding(true); try { await onAdd(missing); } finally { setAdding(false); } };
  // The one add names what it puts in ("Add D-2001"): the words before it
  // may be about adding the equipment's own drawings, which it doesn't do.
  const addOne = missing.length === 1 && missing[0].number ? `Add ${missing[0].number}` : "Add it";

  return (
    <>
      <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <p role="status" className="min-w-0 flex-1 basis-56 text-body text-[var(--color-text)]">
          {/* In the sentence's own line: at 320 px an icon beside it was left on a line by itself. */}
          <Library aria-hidden className="inline w-4 h-4 -mt-0.5 mr-2 text-[var(--color-text-muted)]" />
          {loading ? "Looking for its drawings…"
            : failed ? "Couldn't read what's on file for this equipment. Try again, or find its drawings in the app and add them from this device."
            : say ? <>{say.lead && <b>{say.lead} </b>}{say.rest}</>
            : assetMissing ? `${assetMissing} isn't in the equipment registry yet, so the app has no drawings on file for it. Find its drawings in the app, or add them from this device.`
            : "This work is on a whole unit, so no one piece of equipment has drawings to offer. Find the unit's drawings in the app, or add them from this device."}
        </p>
        {/* These name a document or a tag, as long as it is: they wrap, never push the row past the screen. */}
        {!loading && missing.length > 0 && <Button variant="secondary" wrap className="max-w-full" loading={adding} disabled={adding || !!busy} onClick={() => void addAll()}>{missing.length === 1 ? addOne : `Add all ${missing.length}`}</Button>}
        {failed && onRetry && <Button variant="secondary" wrap onClick={onRetry}>Try again</Button>}
        {!loading && <Button variant={missing.length || failed ? "ghost" : "secondary"} wrap className="max-w-full" onClick={show}>{say?.more ?? "Add drawings"}</Button>}
        {/* An add from this row that failed says so here (the sheet says its own). */}
        {error && tried && !open && <ErrorNote compact title={error} next="" className="basis-full" />}
      </div>

      <FormSheet open={open} onClose={() => setOpen(false)} icon={Library} size="lg"
        title={asset ? `Drawings for ${asset.tag}` : "Drawings for this package"}
        subtitle={asset ? `What you add goes in the package. Files from this device can be filed to ${asset.tag} in the library too.` : "What you add goes in the package."}>
        {error && <ErrorNote title={error} />}
        {note && !busy && <p role="status" className="text-body text-[var(--color-text)]">{note}</p>}
        {filing}
        <AddFromApp orgId={orgId} asset={asset} failed={failed} assetMissing={assetMissing} onFile={onFile} withheld={withheld} inPkg={inPkg} onAdd={onAdd} onDone={() => setOpen(false)} onFiles={onFiles} busy={busy} onOpenDoc={onOpenDoc} />
      </FormSheet>
    </>
  );
}
