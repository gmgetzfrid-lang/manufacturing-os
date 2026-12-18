"use client";

// FileToAsset - files added to a work package, filed to its equipment for
// good: each becomes a controlled document in the workspace's place for
// equipment files (the unit's folder when there is one), tagged to the
// equipment, and the package item becomes that drawing (printed at its
// current revision from then on). Offered on its own when the equipment has
// nothing on file yet, so the system builds itself out while the work gets
// done; any file can be filed from its ⋯ menu. The place is asked once for
// the workspace (a library named for drawings or equipment is suggested).

import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Library } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { useInSheet } from "@/components/ui/InSheet";
import { field as fieldCls } from "@/components/admin/kit";
import { sayError } from "@/components/projects/sayError";
import { deleteFile } from "@/lib/storage";
import { fetchStored } from "@/lib/packageOps";
import { ownedPaths } from "@/lib/packageItemFiles";
import { appConfirm } from "@/components/providers/DialogProvider";
import {
  assetWords, existingDoc, fileToAsset, folderFor, hasTree, listLibraries, loadEquipmentPlace, makesFolders, mayFileTo, numberFromName, saveEquipmentPlace, suggestLibrary,
  type EquipmentFilesPlace, type LibraryLite, type PackageAsset,
} from "@/lib/equipmentFiles";
import { addRefusal, type AddAnswer } from "@/lib/libraryAddRule";
import { readableDocIds } from "@/lib/readableDocs";
import { useRole } from "@/components/providers/RoleContext";
import type { PkgItem } from "@/lib/woPackages";

export interface Filed { itemId: string; documentId: string; libraryId: string; versionId: string | null; rev: string | null; title: string; deletePaths?: string[] }

export default function FileToAsset({ orgId, projectId, asset, items, nothingOnFile, from, uid, actorEmail, onFiled, onCancel, footer }: {
  /** In a dialog: the dialog's footer, where its buttons stand so they never
   *  scroll away (rule D5). null while the footer isn't on the page yet;
   *  left out, the buttons stand under the form. */
  footer?: HTMLElement | null;
  orgId: string; projectId?: string; asset: PackageAsset;
  /** The package's files and photos to offer. */
  items: PkgItem[];
  /** The equipment has nothing on file: said up front. */
  nothingOnFile: boolean;
  /** What they're filed from ("WO 1001 package"). */
  from: string;
  uid: string | null; actorEmail?: string;
  onFiled: (done: Filed[], words: string) => Promise<void>;
  onCancel: () => void;
}) {
  // Inside the builder's sheet the sheet is the frame: no box in a box.
  const inSheet = useInSheet();
  const [place, setPlace] = useState<EquipmentFilesPlace | null | undefined>(undefined);
  const [libs, setLibs] = useState<LibraryLite[]>([]);
  const [lib, setLib] = useState("");
  const [changing, setChanging] = useState(false);
  // No Equipment Files library yet: filed to a library picked for now.
  const [forNow, setForNow] = useState(false);
  const [where, setWhere] = useState<string | null>(null);
  // What's asked of each file; one added while this is open starts the same
  // way (it used to come in unticked, its name as its number).
  const [picked, setPick] = useState<Record<string, { on: boolean; number: string }>>({});
  // (Decided once, as it opens: when the others are filed and one photo is left, it doesn't tick itself.)
  const [alone] = useState(() => items.length === 1);
  const pick: typeof picked = Object.fromEntries(items.map((it) => [it.id, picked[it.id] ?? { on: it.kind === "file" || it.mime === "application/pdf" || alone, number: numberFromName(it.title) }]));
  // (The only one offered starts ticked, a photo too: it was sent here by name.)
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [taken, setTaken] = useState<Record<string, { id: string; libraryId: string; currentVersionId: string | null; rev: string | null }>>({});
  // The library's own rules decide who adds to it (as on the library page);
  // folders are made by Admin and Document Control only (so the database says).
  const { roles, hasAnyRole } = useRole();
  const canMake = makesFolders(roles);
  // Making the library is Operating areas (Admin) or the site codebook (Document Control).
  const setUpHref = hasAnyRole(["Admin"]) ? "/admin/assets?equipmentFiles=1" : hasAnyRole(["DocCtrl"]) ? "/admin/codebook" : null;
  // The answer, kept with what was asked: an answer for another library or
  // another piece of equipment is no answer here. Until this one is in, the
  // File button stays off (a check still running is not a yes).
  const [mayFor, setMay] = useState<(AddAnswer & { key: string }) | null>(null);
  // Equipment new since the library was set up, filed by someone who can't
  // make its folder: it goes in the nearest folder, and that's said.
  const [nearest, setNearest] = useState(false);

  useEffect(() => {
    let on = true;
    void Promise.all([loadEquipmentPlace(orgId).catch(() => null), listLibraries(orgId).catch(() => [])]).then(([p, ls]) => {
      if (!on) return;
      setLibs(ls); setPlace(p);
      setLib(p?.libraryId ?? suggestLibrary(ls)?.id ?? ls[0]?.id ?? "");
    });
    return () => { on = false; };
  }, [orgId]);
  // Where they'd land, in words.
  const libId = !place || changing ? lib : place.libraryId;
  // The place they'd go to: the workspace's own (with its folders) whenever
  // its library is the one chosen, else the chosen library's top.
  const target = (): EquipmentFilesPlace => (place && place.libraryId === libId ? place : { libraryId: libId, collectionId: null });
  const askKey = `${orgId}|${libId}|${asset.id}|${uid ?? ""}`;
  const may = mayFor && mayFor.key === askKey ? mayFor : null;
  const NOT_KNOWN: AddAnswer = { ok: false, who: "", unknown: true };
  useEffect(() => {
    if (!libId) { setWhere(null); return; }
    let on = true;
    const p = place && place.libraryId === libId ? place : { libraryId: libId, collectionId: null };
    // A preview: nothing is made here (canMake false never writes).
    void folderFor(orgId, p, asset, uid, { canMake: false }).then(async (w) => {
      if (!on) return;
      // No folder of its own (new since the push, or its folder was deleted).
      const isNew = hasTree(p) && !w.own;
      setNearest(isNew && !canMake);
      // New since the push, filed by Admin or Document Control: its folder is made when it's filed.
      setWhere(isNew && canMake ? `${w.words} › a new folder for ${asset.tag}` : w.words);
      // A check that fails is not a yes.
      const a = uid ? await mayFileTo(p.libraryId, w.collectionId, { uid, orgId, roles }).catch(() => NOT_KNOWN) : NOT_KNOWN;
      if (on) setMay({ ...a, key: askKey });
    }, () => { if (on) { setWhere(null); setMay({ ...NOT_KNOWN, key: askKey }); } });
    return () => { on = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- askKey is made of orgId, libId, asset and uid
  }, [orgId, libId, place, asset, uid, canMake, roles]);

  const chosen = items.filter((it) => pick[it.id]?.on);
  const asking = place === null || changing;
  // Equipment Files isn't set up (and nobody picked a library for now): that comes first.
  const setUpFirst = place === null && !forNow;
  // The library doesn't let this person add (known, not "couldn't check").
  const cant = !setUpFirst && !!may && !may.ok && !may.unknown;

  const go = async () => {
    if (!uid) { setErr("Sign in again to file documents."); return; }
    if (!libId) { setErr("Pick the library equipment files go in."); return; }
    // Nothing ticked: said, and the first box takes focus (the button is never dead without a word why).
    if (!chosen.length) { setErr(`Tick what goes to ${asset.tag}.`); document.getElementById("fta-first")?.focus(); return; }
    // A file with other copies of it in the package (a newer scan put in its
    // place): the copy that stands is what's filed, and that is asked first,
    // because the other copies go with the package's own file.
    const copied = chosen.filter((it) => it.signed || it.history?.length);
    if (copied.length && !(await appConfirm({
      title: copied.length === 1 ? `File ${copied[0].title} as it stands?` : `File ${copied.length} files as they stand?`,
      message: `${copied.length === 1 ? "It has" : "They have"} other copies in the package. The copy that stands in ${copied.length === 1 ? "its" : "their"} place is what goes to ${asset.tag}. The other copies are deleted from the package once it's filed.`,
      confirmLabel: copied.length === 1 ? "File it as it stands" : "File them as they stand", tone: "danger",
    }))) return;
    setErr(null); setBusy("Filing");
    const p = target();
    try {
      // Asked again as they press: the rule may have changed since this
      // opened. (The filing itself asks once more, and so does the server.)
      const spot = await folderFor(orgId, p, asset, uid, { canMake: false });
      const again = await mayFileTo(p.libraryId, spot.collectionId, { uid, orgId, roles }).catch(() => NOT_KNOWN);
      if (!again.ok) { setMay({ ...again, key: askKey }); return; }
      // The workspace's place is set by Admin or Document Control; anyone else
      // files there this once. Choosing the same library again keeps its folders.
      if (asking && canMake && p !== place) { await saveEquipmentPlace(orgId, p); setPlace(p); }
      if (changing) setChanging(false);
      const done: Filed[] = [];
      const clash: typeof taken = {};
      let words = where ?? "";
      for (const [i, it] of chosen.entries()) {
        const number = (pick[it.id]?.number ?? "").trim();
        if (!number) { setErr(`Give ${it.title} a number.`); continue; }
        // What stands in the package: a newer copy put in its place, or the file as it was added.
        const src = it.signed?.path ?? it.path, mime = it.signed?.mime ?? it.mime;
        if (!src) continue;
        setBusy(`Filing ${i + 1} of ${chosen.length}`);
        const there = await existingDoc(orgId, number);
        if (there) {
          // The number is taken. That document is offered in this file's
          // place only when it has a file and is theirs to read.
          const mine = !!there.currentVersionId && (await readableDocIds(orgId, [there.id])).has(there.id);
          if (mine) clash[it.id] = there;
          else setErr(`${number} is already the number of a document ${there.currentVersionId ? "that isn't yours to read" : "with no file yet"}. Give this file another number, or ask Document Control.`);
          continue;
        }
        const bytes = await fetchStored(src);
        const file = new File([bytes as BlobPart], `${number}.${mime === "image/png" ? "png" : mime === "image/jpeg" ? "jpg" : "pdf"}`, { type: mime || "application/pdf" });
        const r = await fileToAsset({ orgId, place: p, asset, file, number, title: number, from, projectId, actorUserId: uid, actorEmail, canMakeFolders: canMake });
        words = r.words;
        done.push({ itemId: it.id, documentId: r.documentId, libraryId: r.libraryId, versionId: r.versionId, rev: "0", title: number, deletePaths: ownedPaths(it) });
      }
      setTaken(clash);
      if (done.length) {
        await onFiled(done, words);
        // (A photo borrowed from the equipment's own page is the registry's, and stays.)
        for (const d of done) for (const g of d.deletePaths ?? []) void deleteFile(g).catch(() => undefined);
      }
    } catch (e) { setErr(sayError(e)); } finally { setBusy(null); }
  };
  // A file whose number is already in document control: use that document.
  const takeExisting = async (it: PkgItem) => {
    const t = taken[it.id];
    if (!t) return;
    // The package's own file is deleted by this, so it's asked by name first.
    const number = pick[it.id]?.number || it.title;
    if (!(await appConfirm({
      title: `Use ${number} from the library in place of ${it.title}?`,
      message: `The package gets the library's ${number} at its current revision. The file added to this package${it.signed || it.history?.length ? ", and its other copies, are" : " is"} deleted.`,
      confirmLabel: "Use the library's document", tone: "danger",
    }))) return;
    setBusy("Adding"); setErr(null);
    try {
      // Checked again at the swap: the package's own copy is deleted after
      // it, so the document must have a file and be theirs to read.
      if (!t.currentVersionId || !(await readableDocIds(orgId, [t.id])).has(t.id)) {
        setErr("That document can't stand in for this file. Give this file another number, or ask Document Control.");
        return;
      }
      await onFiled([{ itemId: it.id, documentId: t.id, libraryId: t.libraryId, versionId: t.currentVersionId, rev: t.rev, title: number, deletePaths: ownedPaths(it) }], "");
      for (const g of ownedPaths(it)) void deleteFile(g).catch(() => undefined);
      setTaken((x) => { const n = { ...x }; delete n[it.id]; return n; });
    } catch (e) { setErr(sayError(e)); } finally { setBusy(null); }
  };

  // Its buttons, and what went wrong said beside them: in a dialog they
  // stand in the dialog's footer, always in view; else under the form.
  const inFooter = footer !== undefined;
  const actions = (
    <>
      {err && <p role="alert" className={`text-body font-medium text-[var(--state-overdue-text)] ${inFooter ? "basis-full" : ""}`}>{err}</p>}
      {inFooter && <Button variant={cant ? "secondary" : "ghost"} onClick={onCancel} disabled={!!busy}>{cant ? "Close" : "Not now"}</Button>}
      {/* Off only while the answer it waits for is being read or is a no, and that is said in words above. */}
      {!cant && <Button variant={inFooter ? "primary" : "secondary"} onClick={() => void go()} loading={!!busy} disabled={place === undefined || setUpFirst || may?.ok !== true}><Check className="w-4 h-4" /> {busy && busy !== "Filing" ? busy : `File ${chosen.length || ""} to ${asset.tag}`.replace("  ", " ")}</Button>}
      {!inFooter && <Button variant={cant ? "secondary" : "ghost"} onClick={onCancel} disabled={!!busy}>{cant ? "Close" : "Not now"}</Button>}
    </>
  );
  return (
    <section aria-label={`File to ${asset.tag}`} className={inSheet ? "grid gap-3" : "rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-3"}>
      <div>
        {/* (In a dialog its title already says it.) */}
        {!(inSheet && !nothingOnFile) && <h3 className="text-body font-semibold text-[var(--color-text)]">{cant ? `Filing these to ${assetWords(asset)} for good` : nothingOnFile ? `${asset.tag} has no drawings on file yet. File these to it for good?` : `File to ${assetWords(asset)} for good?`}</h3>}
        <p className="text-body text-[var(--color-text-muted)]">{cant ? "Once filed, they" : "They"} become controlled documents{where && !setUpFirst ? ` in ${where}` : ""}, tagged to {asset.tag}. Anyone looking at {asset.tag}, the library and the next package find them, at their current revision.</p>
      </div>

      {place === undefined ? <p role="status" className="text-body text-[var(--color-text-muted)]">Checking where equipment files go…</p>
        : setUpFirst ? (
          <div className="rounded-lg bg-[var(--color-surface-2)] p-3 grid gap-2">
            <p className="text-body text-[var(--color-text)]"><b>Equipment files don&apos;t have their library yet.</b> {setUpHref ? "Make it once" : "An admin makes it once"} in Operating areas: a library laid out like your units, equipment types and equipment, so this lands in {asset.tag}&apos;s own folder and shows on {asset.tag}&apos;s page. Then come back and file it.</p>
            <div className="flex flex-wrap items-center gap-2">
              {setUpHref && <a href={setUpHref} target="_blank" rel="noreferrer" className="inline-flex items-center min-h-10 pointer-coarse:min-h-11 px-3 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]">{setUpHref.includes("codebook") ? "Set it up in the site codebook" : "Set it up in Operating areas"}</a>}
              <button type="button" onClick={() => setForNow(true)} className="min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Or file it to a library for now</button>
            </div>
          </div>
        ) : asking ? (
          <div className="grid gap-1.5">
            <label htmlFor="fta-lib" className="text-body font-medium text-[var(--color-text)]">{canMake ? "Where equipment files go" : "Which library"} <span className="font-normal text-[var(--color-text-muted)]">{canMake ? "(set once for the workspace)" : "(for these files)"}</span></label>
            {libs.length ? (
              <select id="fta-lib" value={lib} onChange={(e) => setLib(e.target.value)} className={fieldCls}>
                {libs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            ) : <p className="text-body text-[var(--state-held-text)]">Document control has no library yet. An admin makes one (a &ldquo;Drawings&rdquo; library works), then files can go there.</p>}
            <p className="text-caption text-[var(--color-text-muted)]">Each file goes in its unit&apos;s folder when the library has one. The equipment registry lists them; it doesn&apos;t keep a second copy. The Equipment Files library (Operating areas) gives each piece of equipment its own folder.</p>
          </div>
        ) : (
          <div className="grid gap-1">
            <p className="text-body text-[var(--color-text)] inline-flex flex-wrap items-center gap-x-2"><Library aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />Goes to {where ?? "…"}
              {canMake && <button type="button" onClick={() => setChanging(true)} className="min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Change</button>}</p>
            {nearest && may?.ok !== false && <p className="text-body text-[var(--color-text-muted)]">{asset.tag} has no folder of its own yet, and only Admin or Document Control make folders. It goes here, tagged to {asset.tag}, and shows on {asset.tag}&apos;s page; {asset.tag} gets its own folder the next time an admin updates the library.</p>}
          </div>
        )}
      {!setUpFirst && place !== undefined && !!libId && (may === null
        ? <p role="status" className="text-body text-[var(--color-text-muted)]">Checking who can add files to this library…</p>
        : !may.ok && <p role="status" className="text-body text-[var(--state-held-text)]">{may.unknown ? addRefusal(may) : `${addRefusal(may)} Ask one of them to file it; it stays in this package until then.`}</p>
      )}

      {/* Someone the library doesn't let add is told who can, and nothing
          here asks them for a number or shows a button that can't work. */}
      {!cant && <ul className="grid gap-2">
        {items.map((it, k) => {
          const p = pick[it.id] ?? { on: false, number: it.title };
          const t = taken[it.id];
          return (
            <li key={it.id} className="grid gap-1.5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center gap-x-3">
              <label className="flex items-center gap-2 min-h-11 cursor-pointer">
                <input id={k === 0 ? "fta-first" : undefined} type="checkbox" checked={p.on} onChange={(e) => { setErr(null); setPick((x) => ({ ...x, [it.id]: { ...p, on: e.target.checked } })); }} className="w-4 h-4" />
                <span className="text-body text-[var(--color-text)]">{it.title}<span className="text-caption text-[var(--color-text-muted)]"> · {it.kind === "photo" && !it.signed ? "photo" : `${it.signed?.pages ?? it.pages ?? 1} page${(it.signed?.pages ?? it.pages ?? 1) === 1 ? "" : "s"}`}{it.signed ? ", the newer copy in its place" : ""}</span></span>
              </label>
              {p.on && (
                <label className="grid gap-0.5 text-caption text-[var(--color-text-muted)]">Document number
                  <input value={p.number} onChange={(e) => setPick((x) => ({ ...x, [it.id]: { ...p, number: e.target.value } }))} className={fieldCls} />
                </label>
              )}
              {t && (
                <p className="sm:col-span-2 text-body text-[var(--state-held-text)]">{p.number} is already in document control.{" "}
                  <button type="button" onClick={() => void takeExisting(it)} className="font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Use that one in the package</button> or give this a new number.</p>
              )}
            </li>
          );
        })}
      </ul>}

      {inFooter ? (footer ? createPortal(actions, footer) : null) : <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </section>
  );
}
