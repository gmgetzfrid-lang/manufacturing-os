"use client";

// CoverRow - the cover sheet in the package's list: what it's printed on
// (the project's letterhead, the kit's own cover, or the logo cover) and up
// to two photos on it. One photo fills the space under the job; two sit side
// by side. A photo on the cover doesn't print again as a page of its own, so
// the package is shorter. Photos come from the package, the equipment's own
// photos in the registry, or a new upload. A photo dragged onto this row
// goes on the cover (anywhere else in the package it's added as a page).

import React, { useEffect, useState } from "react";
import DropZone from "@/components/ui/DropZone";
import { Button } from "@/components/ui/Button";
import { Check, FileStack, ImagePlus, RefreshCw, Trash2 } from "lucide-react";
import SignedImg from "@/components/assets/SignedImg";
import { listAssetPhotos, type AssetPhoto } from "@/lib/assets";
import { uploadToPath } from "@/lib/storage";
import { COVER_PHOTOS, coverPhotos, newItemId, packageFilePath, type PackageKit, type PkgItem, type WoPackage } from "@/lib/woPackages";
import type { PackageAsset } from "@/lib/equipmentFiles";
import type { Letterhead } from "@/lib/letterhead";
import { requestSetup } from "@/lib/scheduleSetup";

const tileBtn = "flex-1 inline-flex items-center justify-center gap-1 h-8 pointer-coarse:h-11 px-2 whitespace-nowrap rounded-md border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-50";
const link = "min-h-9 pointer-coarse:min-h-11 inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2";

export default function CoverRow({ orgId, projectId, pkgKey, items, kit, asset, letterhead, letterheadFrom, withQr, contents = false, canEdit, change }: {
  orgId: string; projectId: string; pkgKey: string; items: PkgItem[]; kit: PackageKit;
  asset: PackageAsset | null | undefined;
  /** The project's letterhead (undefined while it's read). */
  letterhead: Letterhead | null | undefined;
  /** The project it was saved on, when it's the workspace's (this project has none of its own). */
  letterheadFrom?: string | null;
  withQr: boolean;
  /** The contents print on the cover (they fit: one page). */
  contents?: boolean;
  canEdit: boolean;
  /** Change the package; `said` is what was done, for its Undo ("Took out the photo"). */
  change: (words: string, fn: (p: WoPackage) => WoPackage, said?: string) => Promise<unknown>;
}) {
  const on = coverPhotos(items);
  const full = on.length >= COVER_PHOTOS;
  const [picking, setPicking] = useState(false);
  const [theirs, setTheirs] = useState<AssetPhoto[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // (A photo removed or swapped out is taken back with the package's own
  // Undo, in view by its buttons: every change to the list is on that one
  // history, and a removed file is kept until the package closes.)
  // Change: the photo the next pick replaces.
  const [swap, setSwap] = useState<PkgItem | null>(null);
  // The equipment's own photos, once the picker opens.
  useEffect(() => {
    if (!picking || !asset || theirs) return;
    let live = true;
    void listAssetPhotos(asset.id).then((p) => { if (live) setTheirs(p.filter((x) => x.status !== "superseded" && /^image\/(jpeg|png)$/.test(x.content_type ?? "image/jpeg"))); }, () => { if (live) setTheirs([]); });
    return () => { live = false; };
  }, [picking, asset, theirs]);
  useEffect(() => { if (full && !swap) setPicking(false); }, [full, swap]);

  const own = !kit.cover;
  // What's on it, in order: the job, the photos, the contents, the QR.
  const parts = [
    ...(on.length ? [on.length === 1 ? "a photo" : "two photos"] : []),
    ...(contents && !kit.cover ? ["the contents"] : []),
    ...(withQr ? ["the package's QR"] : []),
  ];
  const join = parts.length === 1 ? " and " : ", ";
  const tail = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0] ?? "";
  const what = kit.cover
    ? `your kit's cover, with the work order filled in${withQr ? " and the package's QR" : ""}`
    : letterhead ? `on the ${letterheadFrom ? "company" : "project's"} letterhead, with the job${tail ? `${join}${tail}` : ""}`
      : `made for it, with your logo${tail ? `${join}${tail}` : ""}`;
  const pkgPhotos = items.filter((i) => i.kind === "photo" && !i.cover && i.path);

  // Every way onto the cover goes through here: with Change, the photo it
  // replaces comes out of the package in the same step (Undo brings it back).
  const onCover = async (words: string, add: (items: PkgItem[]) => PkgItem[]) => {
    const old = swap;
    const ok = await change("Saving", (p) => ({ ...p, items: add(old ? p.items.filter((x) => x.id !== old.id) : p.items) }), old ? `Changed the cover photo (${old.title} is out)` : words);
    if (ok === false) return;
    setSwap(null); setPicking(false);
  };
  const putOn = (it: PkgItem) => onCover(`Put ${it.title} on the cover`, (list) => list.map((x) => (x.id === it.id ? { ...x, cover: true } : x)));
  // Remove: out of the package (not back to a page). The package's Undo puts it back.
  const removePhoto = async (it: PkgItem) => {
    const ok = await change("Saving", (p) => ({ ...p, items: p.items.filter((x) => x.id !== it.id) }), `Took out ${it.title}`);
    if (ok === false) return;
    setSwap(null); setPicking(false);
  };
  // Off the cover and back to a page of its own (it stays in the package).
  const toPage = (it: PkgItem) => change("Saving", (p) => ({ ...p, items: p.items.map((x) => (x.id === it.id ? { ...x, cover: undefined, coverOnly: undefined } : x)) }), `Moved ${it.title} off the cover, to a page of its own`);
  const borrow = (ph: AssetPhoto) => onCover("Put a photo on the cover", (list) => [
    ...list, { id: newItemId(), kind: "photo", title: ph.caption?.trim() || `${asset?.tag ?? "Equipment"} photo`, path: ph.file_url, mime: ph.content_type ?? "image/jpeg", pages: 1, cover: true, shared: true },
  ]);
  const upload = async (f: File | undefined) => {
    if (!f) return;
    const mime = f.type;
    if (!/^image\/(jpeg|png)$/.test(mime)) { setErr(`${f.name}: add a JPEG or PNG photo.`); return; }
    setErr(null); setBusy(true);
    try {
      const path = packageFilePath(orgId, projectId, pkgKey, mime === "image/png" ? "png" : "jpg");
      await uploadToPath(f, path, { contentType: mime });
      await onCover("Put a photo on the cover", (list) => [...list, { id: newItemId(), kind: "photo", title: f.name.replace(/\.[a-z0-9]+$/i, ""), path, mime, pages: 1, cover: true, coverOnly: true }]);
    } catch (e) { setErr(e instanceof Error ? e.message : "The photo didn't upload."); }
    finally { setBusy(false); }
  };
  const borrowed = new Set(items.filter((i) => i.shared).map((i) => i.path));
  const Thumb = ({ path, alt }: { path: string; alt: string }) => (
    <SignedImg path={path} alt={alt} className="w-full h-full object-cover" placeholder={<span className="text-caption text-[var(--color-text-muted)]">Photo</span>} />
  );

  // The row takes a dropped photo while the cover is the app's own and has room.
  const takesDrop = own && canEdit;
  return (
    <li id="pb-cover" className="bg-[var(--color-surface-2)]">
      <DropZone variant="wrap" accept="image/jpeg,image/png" kinds="JPEG or PNG" what="a photo for the cover"
        disabled={!takesDrop}
        refuse={full ? "Two photos fill the cover. Change or remove one first." : busy ? "One photo is still uploading. Drop the next when it's on." : null}
        letGo={() => (on.length ? "Let go to put it on the cover, beside the first" : "Let go to put it on the cover")}
        // Full: the line under the photos already says so.
        onReject={(m) => { if (!full) setErr(m.join(" ")); }}
        onFiles={(fs) => void upload(fs[0])}
        className="px-2.5 py-2 grid gap-2">
      <div className="flex items-center gap-2.5 min-h-8">
        <span className="w-4 shrink-0 pointer-coarse:hidden" />
        <span className="w-6 shrink-0" />
        <FileStack aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
        <span className="min-w-0 flex-1">
          <span className="block text-reading text-[var(--color-text)]">Cover sheet</span>
          <span className="block text-caption text-[var(--color-text-muted)]">Page 1 · {what}</span>
        </span>
      </div>

      {own && (on.length > 0 || canEdit) && (
        <div className="pl-[calc(1rem+1.5rem+1rem+1.875rem)] max-sm:pl-0 grid gap-2">
          {on.length > 0 && (
            <ul aria-label="Photos on the cover" className="flex flex-wrap gap-2">
              {on.map((it) => (
                <li key={it.id} className="w-48 grid gap-1.5">
                  <div className="h-24 rounded-md overflow-hidden border border-[var(--color-border)] bg-[var(--color-surface)]">
                    {it.path && <Thumb path={it.path} alt={it.title} />}
                  </div>
                  <span className="text-caption text-[var(--color-text-muted)] truncate" title={it.title}>{swap?.id === it.id ? `Changing ${it.title}…` : it.title}</span>
                  {/* Change and Remove in words, right under the photo. */}
                  {canEdit && (
                    <span className="flex gap-1.5">
                      <button type="button" disabled={busy} onClick={() => { setSwap(it); setPicking(true); }} aria-label={`Change ${it.title} for another photo`} className={tileBtn}>
                        <RefreshCw aria-hidden className="w-3.5 h-3.5" />Change
                      </button>
                      <button type="button" disabled={busy} onClick={() => void removePhoto(it)} aria-label={`Take ${it.title} out of the package`} className={tileBtn}>
                        <Trash2 aria-hidden className="w-3.5 h-3.5" />Take out
                      </button>
                    </span>
                  )}
                  {/* Still wanted, just not on the cover: back to a page of its own. */}
                  {canEdit && !it.shared && <button type="button" disabled={busy} onClick={() => void toPage(it)} className={`${link} justify-self-start`}>Make it a page instead</button>}
                </li>
              ))}
            </ul>
          )}
          {/* A photo in the package that isn't on the cover: said here, with the one tap that moves it. */}
          {canEdit && !picking && on.length === 0 && pkgPhotos.length > 0 && (
            <ul aria-label="Photos in the package, not on the cover" className="grid gap-2">
              {pkgPhotos.slice(0, COVER_PHOTOS).map((it) => (
                <li key={it.id} className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span className="w-16 h-12 shrink-0 rounded-md overflow-hidden border border-[var(--color-border)]"><Thumb path={it.path!} alt="" /></span>
                  <span className="min-w-0 flex-1 basis-40 text-body text-[var(--color-text)]"><b className="font-medium break-words">{it.title}</b> prints as its own page, not on the cover.</span>
                  <Button variant="secondary" disabled={busy} onClick={() => void putOn(it)}>Put it on the cover</Button>
                </li>
              ))}
            </ul>
          )}
          {canEdit && !full && !picking && (
            <button type="button" onClick={() => setPicking(true)} className={`${link} justify-self-start`}>
              <ImagePlus aria-hidden className="w-4 h-4" />{on.length ? "Add a second photo" : pkgPhotos.length ? "Pick another photo for the cover" : "Add a photo to the cover"}
            </button>
          )}
          {err && <p role="alert" className="text-body text-[var(--state-overdue-text)]">{err}</p>}
          {picking && (!full || swap) && (
            <div className="rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] p-3 grid gap-3">
              <p className="text-body text-[var(--color-text-muted)]">{swap ? <>Pick the photo to use instead of <b className="font-medium text-[var(--color-text)]">{swap.title}</b>. {swap.title} comes out of the package (Undo brings it back).</> : <>{on.length ? "A second photo sits beside the first." : "One photo fills the space under the job; a second sits beside it."} A photo on the cover isn&apos;t printed again as its own page.</>}</p>
              {pkgPhotos.length > 0 && (
                <div className="grid gap-1.5">
                  <span className="text-body font-medium text-[var(--color-text)]">In this package</span>
                  <div className="flex flex-wrap gap-2">
                    {pkgPhotos.map((it) => (
                      <button key={it.id} type="button" disabled={busy} onClick={() => void putOn(it)} className="w-28 grid gap-1 text-left rounded-md hover:bg-[var(--color-surface-2)] p-1 disabled:opacity-50" aria-label={`Put ${it.title} on the cover`}>
                        <span className="block h-20 rounded-md overflow-hidden border border-[var(--color-border)]"><Thumb path={it.path!} alt="" /></span>
                        <span className="text-caption text-[var(--color-text)] truncate">{it.title}</span>
                        <span className="text-caption font-medium text-[var(--color-accent-text)]">{swap ? "Use this one" : "Put on the cover"}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {asset && (
                <div className="grid gap-1.5">
                  <span className="text-body font-medium text-[var(--color-text)]">{asset.tag}&apos;s photos</span>
                  {theirs === null ? <span role="status" className="text-body text-[var(--color-text-muted)]">Looking…</span>
                    : !theirs.length ? <span className="text-body text-[var(--color-text-muted)]">None on file for {asset.tag} yet.</span>
                    : (
                      <div className="flex flex-wrap gap-2">
                        {theirs.slice(0, 12).map((ph) => {
                          const used = borrowed.has(ph.file_url);
                          return (
                            <button key={ph.id} type="button" disabled={used} onClick={() => void borrow(ph)} className="w-28 grid gap-1 text-left rounded-md hover:bg-[var(--color-surface-2)] p-1 disabled:opacity-60" aria-label={used ? `${ph.caption || "This photo"} is on the cover` : `Put ${ph.caption || "this photo"} on the cover`}>
                              <span className="relative block h-20 rounded-md overflow-hidden border border-[var(--color-border)]">
                                <Thumb path={ph.file_url} alt="" />
                                {used && <Check aria-hidden className="absolute top-1 right-1 w-4 h-4 text-[var(--state-released)]" />}
                              </span>
                              <span className="text-caption text-[var(--color-text)] truncate">{ph.caption || "Photo"}</span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                </div>
              )}
              <DropZone variant="compact" accept="image/jpeg,image/png" kinds="JPEG or PNG" what="a cover photo"
                chooseLabel="Choose a photo" busy={busy ? "Uploading the photo" : false}
                photos={{ title: "Cover photo", max: 1 }} onFiles={(fs) => void upload(fs[0])} />
              <button type="button" onClick={() => { setPicking(false); setSwap(null); }} className="justify-self-start min-h-9 pointer-coarse:min-h-11 text-body text-[var(--color-text-muted)] hover:text-[var(--color-text)]">{swap ? "Keep this photo" : "Done"}</button>
            </div>
          )}
          {/* Whose letterhead it is, and the way to change it, in one line. */}
          {letterhead && letterheadFrom && <p className="text-caption text-[var(--color-text-muted)]">It&apos;s the letterhead saved on {letterheadFrom}.</p>}
          {letterhead && letterheadFrom && canEdit && <button type="button" onClick={() => requestSetup("print")} className={`${link} justify-self-start`}>Give this project its own letterhead</button>}
          {letterhead === null && <p className="text-caption text-[var(--color-text-muted)]">No letterhead yet, so the cover prints on the plain logo page.</p>}
          {letterhead === null && canEdit && <button type="button" onClick={() => requestSetup("print")} className={`${link} justify-self-start`}>Add the company letterhead</button>}
        </div>
      )}
      {kit.cover && items.some((i) => i.cover) && <p className="pl-[calc(1rem+1.5rem+1rem+1.875rem)] max-sm:pl-0 text-caption text-[var(--color-text-muted)]">The kit has its own cover sheet, so photos print on their own pages.</p>}
      </DropZone>
    </li>
  );
}
