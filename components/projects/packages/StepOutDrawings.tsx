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

export default function StepOutDrawings({ orgId, asset, assetMissing, onFile, ownFolder, inPkg, busy, error, note, onAdd, onFiles, onOpen, filing }: {
  orgId: string;
  /** The package's equipment in the registry (undefined while it loads). */
  asset: PackageAsset | null | undefined;
  /** Its number or tag as the list has it, when the registry doesn't have it. */
  assetMissing: string | null;
  /** What's on file for it (null while it loads). */
  onFile: FindDoc[] | null;
  /** Its own folder in Equipment Files (null: none kept for it). */
  ownFolder: string | null;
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
  const show = () => { onOpen?.(); setOpen(true); };

  const loading = asset === undefined || (!!asset && onFile === null);
  const say = asset && onFile ? drawingsOnFile({ tag: asset.tag, docs: onFile, ownFolder, inPkg }) : null;
  const missing = say?.missing ?? [];
  const addAll = async () => { setAdding(true); try { await onAdd(missing); } finally { setAdding(false); } };

  return (
    <>
      <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
        <Library aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
        <p role="status" className="min-w-0 flex-1 basis-56 text-body text-[var(--color-text)]">
          {loading ? "Looking for its drawings…"
            : say ? <>{say.lead && <b>{say.lead} </b>}{say.rest}</>
            : assetMissing ? `${assetMissing} isn't in the equipment registry yet, so the app has no drawings on file for it. Find its drawings in the app, or add them from this computer.`
            : "This work is on a whole unit, so no one piece of equipment has drawings to offer. Find the unit's drawings in the app, or add them from this computer."}
        </p>
        {!loading && missing.length > 0 && <Button variant="secondary" loading={adding} disabled={adding || !!busy} onClick={() => void addAll()}>{missing.length === 1 ? "Add it" : `Add all ${missing.length}`}</Button>}
        {!loading && <Button variant={missing.length ? "ghost" : "secondary"} onClick={show}>{say?.more ?? "Add drawings"}</Button>}
        {/* An add from this row that failed says so here (the sheet says its own). */}
        {error && !open && <ErrorNote compact title={error} next="" className="basis-full" />}
      </div>

      <FormSheet open={open} onClose={() => setOpen(false)} icon={Library} size="lg"
        title={asset ? `Drawings for ${asset.tag}` : "Drawings for this package"}
        subtitle={asset ? `What you add goes in the package. Files from this computer can be filed to ${asset.tag} in the library too.` : "What you add goes in the package."}>
        {error && <ErrorNote title={error} />}
        {note && !busy && <p role="status" className="text-body text-[var(--color-text)]">{note}</p>}
        {filing}
        <AddFromApp orgId={orgId} asset={asset} assetMissing={assetMissing} onFile={onFile} inPkg={inPkg} onAdd={onAdd} onDone={() => setOpen(false)} onFiles={onFiles} busy={busy} />
      </FormSheet>
    </>
  );
}
