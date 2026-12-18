"use client";

// PackageBuilder - one work order package, from draft to filed.
//
// The cover and the contents page are made for it (from the kit's own, or
// the app's clean ones) and always lead. Then the items in the order they're
// printed: kit forms, library drawings (always printed at their current
// revision), photos and files. Drag to reorder (or Move up / Move down), add
// from the kit, the library, a file or a phone scan; the contents page
// renumbers itself when it's printed.
//
// One main button, always in view in the footer, named by what the package
// needs next (lib/packageNext): Review the scan → Write the step-out → Add
// forms and drawings → Approve → Print for the field → Add a signed copy →
// File it. Beside it: Add (one sheet for every way in) and More. Printing
// puts the package's own QR on the cover: crews check the drawings are
// current, and send signed forms back by scanning them. A signed form takes
// its blank's place. Filing writes the finished PDF to the project's network
// folder and keeps its path.
//
// Every change to the list can be undone and redone (lib/packageUndo), from
// the status line pinned over the footer or Ctrl+Z; a page taken out keeps
// its files until the package closes. Forms (add, file, rename, name a
// scan) open in a sheet, never under the list.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Camera, Check, ClipboardList, ClipboardCopy, Clock, FileImage, FileStack, FileText, FolderOpen, GripVertical, Library, Link2,
  ChevronUp, ListChecks, ListPlus, Lock, LockOpen, MoveDown, MoveUp, Pencil, Plus, Printer, Upload, X, Eye, History, Undo2, Redo2,
  ArrowDownToLine, ArrowUpToLine, ChevronLeft, ChevronRight, ExternalLink, RotateCcw, Settings2, Trash2,
} from "lucide-react";
import FormSheet from "@/components/ui/FormSheet";
import { InSheet } from "@/components/ui/InSheet";
import { ModalBody, ModalFooter, ModalHeader } from "@/components/ui/Modal";
import { NO_HISTORY, applyItems, didEdit, didStep, droppedTaken, heldItems, keepTaken, listEdit, noRedo, swapHeld, takenHere, type ListEdit, type ListHistory } from "@/lib/packageUndo";
import { packageNext, packageStrip, type StripPart } from "@/lib/packageNext";
import { docHref } from "@/lib/findCore";
import { linkDocumentToProject } from "@/lib/operationalGraph";
import { formsFor, workingPaths } from "@/lib/woPackagesCore";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import SignedImg from "@/components/assets/SignedImg";
import StepOutEditor from "@/components/projects/packages/StepOutEditor";
import type { PackageNav } from "@/lib/woPackages";
import { craftsInForce, stepOutShown, stepOutStarted, stepOutTotals, stepOutWithDefaults, totalsWords, type CraftName } from "@/lib/stepOut";
import type { CrewNaming } from "@/components/projects/packages/CrewNames";
import { useRole } from "@/components/providers/RoleContext";
import { useProjectType } from "@/lib/shiftTimesStore";
import { Button } from "@/components/ui/Button";
import { Modal, ModalCover } from "@/components/ui/Modal";
import LookUp, { LookUpRow, LookUpSheet, useLookUp, type LookUpData, type LookUpPart } from "@/components/projects/packages/LookUp";
import { packageHref, packageLabel, rememberPackage } from "@/lib/packageReturn";
import { phasesFor } from "@/lib/stepOut";
import type { WoOnSchedule } from "@/lib/woIntake";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { ErrorNote } from "@/components/ui/ErrorNote";
import DropZone from "@/components/ui/DropZone";
import { field as fieldCls, label as labelCls } from "@/components/admin/kit";
import { appAlert, appConfirm } from "@/components/providers/DialogProvider";
import { purgeItemFiles as purge } from "@/lib/packageItemFiles";
import { sayError } from "@/components/projects/sayError";
import { DocScanner, warmScanner } from "@/components/scan/lazy";
import { useScanStart } from "@/components/scan/useScanStart";
import AddFromApp from "@/components/projects/packages/AddFromApp";
import StepOutDrawings from "@/components/projects/packages/StepOutDrawings";
import { stepOutUnit } from "@/lib/stepOutKnown";
import { useProfileName } from "@/components/ui/PersonName";
import FileToAsset, { type Filed } from "@/components/projects/packages/FileToAsset";
import CoverRow from "@/components/projects/packages/CoverRow";
import PackagePdfView, { type ShownPdf } from "@/components/projects/packages/PackagePdfView";
import type { FormFills } from "@/components/viewers/FullScreenViewer";
import { useLetterheadFor } from "@/lib/letterheadStore";
import { listMaterials, onMaterialsChanged, type Material } from "@/lib/materials";
import type { ProjectPhase } from "@/lib/projectPhases";
import dynamic from "next/dynamic";
import { orNotLoaded } from "@/components/ui/NotLoaded";
import { bomLinesFor, changedSince } from "@/lib/bom";
import { assetDocs, findPackageAsset, type PackageAsset } from "@/lib/equipmentFiles";
import { docName, docsByIds, type FindDoc } from "@/lib/findEverywhere";
import { readableDocIds } from "@/lib/readableDocs";
import { drawingNo, oneDrawing } from "@/lib/stepOutDrawings";
import { contentsAfterCover, contentsPages, stepOutPages } from "@/lib/packagePdf";
import { supabase } from "@/lib/supabase";
import { uploadToPath } from "@/lib/storage";
import {
  COVER_PHOTOS, acceptPending, backToBlank, copyWord, coverPhotos, pageItems, putCopyBack, replaceable, undoAccept, draftPackage, groupProfile, joinPath, kitItem, markedPages, marksToPages, moveItem, newItemId, packageFilePath, packageStage, pagesToMarks, rejectPending, sayPackagesChanged,
  forgetPackages, loadPackages, setFills, updateKit, updatePackage, updatePackages, type PackageKit, type PendingReturn, type PkgItem, type ProjectPackages, type SignedCopy, type WoPackage,
} from "@/lib/woPackages";
import { clearScanNotices, reopenScanNotices } from "@/lib/inAppNotifications";
import {
  buildPackagePdf, canWriteToFolder, checkQrLands, deleteWorkingCopies, download, drawingPages, fetchStored, packageCodesWithDesk, packageUrl, printPdf, type Built, type QrCheck,
  pagesOf, projectFolder, rememberedFolderName, withDrawings, writeToFolder,
} from "@/lib/packageOps";
import type { ScopeWO } from "@/lib/woIntake";
import type { PackageChange } from "@/lib/packageSync";
import { ListChangeNote } from "@/components/projects/packages/ListChanges";
import ReturnsSecurity from "@/components/projects/packages/ReturnsSecurity";

/** A package with what the list changed taken off (seen). */
const withoutListChange = (p: WoPackage): WoPackage => { const { listChange: _l, ...rest } = p; void _l; return rest; };

/** Quick names for scanned pages that aren't a kit form. */
const SCAN_NAMES = ["Inspection photos", "Torque record", "Pressure test chart", "Punch list", "Material certs", "Field sketch"];
const KIND_WORD: Record<PkgItem["kind"], string> = { form: "Kit form", drawing: "Drawing", photo: "Photo", file: "File" };
const STATUS: Record<WoPackage["status"], { word: string; dot: string }> = {
  draft: { word: "Draft", dot: "bg-[var(--color-text-faint)]" },
  approved: { word: "Approved", dot: "bg-[var(--state-locked)]" },
  issued: { word: "Printed for the field", dot: "bg-[var(--state-held)]" },
  filed: { word: "Filed", dot: "bg-[var(--state-released)]" },
};
const when = (iso: string, tz?: string) => new Date(iso).toLocaleString("en-US", { timeZone: tz, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

/** The materials register for the bill of materials: one read shared by
 *  every package opened (it was read whole on each one), again after half a
 *  minute, when asked, or as soon as a line is saved anywhere (the Materials
 *  tab, another browser tab): the two are one list, both ways. */
const registers = new Map<string, { at: number; rows: Promise<Material[]> }>();
if (typeof window !== "undefined") onMaterialsChanged((projectId) => registers.delete(projectId));
function registerOf(projectId: string, fresh: boolean | "now" = false): Promise<Material[]> {
  if (fresh === "now") registers.delete(projectId);
  const hit = registers.get(projectId);
  if (hit && !fresh && Date.now() - hit.at < 30_000) return hit.rows;
  if (hit && fresh && Date.now() - hit.at < 3_000) return hit.rows;
  const rows = listMaterials(projectId).then((r) => r.rows);
  rows.catch(() => registers.delete(projectId));
  registers.set(projectId, { at: Date.now(), rows });
  return rows;
}

// The bill of materials changed on the package: the Materials tab's add row
// and line form, read in only when opened.
const BomEditor = dynamic(orNotLoaded(() => import("@/components/projects/MaterialsRegister").then((m) => ({ default: m.BomEditor }))), {
  ssr: false,
  loading: () => <p role="status" className="text-body text-[var(--color-text-muted)]">Opening the list…</p>,
});
const NO_PHASES: ProjectPhase[] = [];
// One drawing opened over the package, to look at (Back closes it).
const DocInPlace = dynamic(() => import("@/components/documents/DocInPlace"), { ssr: false });
/** The small square buttons on the status line and in the header. */
const ICON_BTN = "ui-press shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)] disabled:opacity-40 disabled:hover:bg-transparent";

export default function PackageBuilder({
  orgId, projectId, projectName, workspace, logoUrl, tz, uid, actorEmail, phases = NO_PHASES, canManage, group, pkgKey, listChange = null, kit, all, onClose, onMarkScope, onOpenKit, onKit, nav, openStepOut = false,
  reviewId = null, onReviewShown, openBom = false, onBomShown, scopeItems = null, byWo = null, onStepOut,
}: {
  /** The project's whole work order list, and each work order on the
   *  schedule: read beside the work (Look up), never changed from here. */
  scopeItems?: ScopeWO[] | null;
  byWo?: Record<string, WoOnSchedule> | null;
  /** The step-out editor opened or closed (the address keeps it, so coming back lands in it). */
  onStepOut?: (open: boolean) => void;
  /** Opened for its bill of materials (from the Materials tab): that sheet open and in view. */
  openBom?: boolean;
  /** The bill of materials was shown (or the package has none). */
  onBomShown?: () => void;
  /** The kit as just saved here (the site's crew names live on it). */
  onKit?: (kit: PackageKit) => void;
  orgId: string; projectId: string; projectName: string; workspace: string; logoUrl?: string | null; tz?: string;
  /** The signed-in person (filing a file to the equipment makes a controlled document). */
  uid?: string | null;
  actorEmail?: string; canManage: boolean;
  /** The project's phases: an item added to the bill of materials takes its work order's. */
  phases?: ProjectPhase[];
  /** The equipment's work orders (they share one package). */
  group: ScopeWO[];
  /** The package's key (lib/packageSync: it stays when the list's order or
   *  work orders change). Its group's first work order when not given. */
  pkgKey?: string;
  /** What the work order list changed on it since someone last looked. */
  listChange?: PackageChange | null;
  kit: PackageKit;
  all: ProjectPackages;
  onClose: () => void;
  /** Mark the group's work orders built (drafted) or approved on the scope. */
  onMarkScope: (what: "drafted" | "approved" | "unapproved") => Promise<void>;
  /** Open the package kit (for its bill of materials, when asked). */
  onOpenKit: (focus?: "bom") => void;
  /** The packages before and after it in the list as filtered: Previous and Next. */
  nav?: PackageNav | null;
  /** Open on its step-out (going through the step-outs one by one). */
  openStepOut?: boolean;
  /** A waiting scan to open in the viewer at once (from its notice). */
  reviewId?: string | null;
  /** That scan is open, or isn't waiting any more. */
  onReviewShown?: () => void;
}) {
  const key = pkgKey ?? group[0].wo;
  // An edit shows at once (Dec 10: rows snapped back for a few seconds, then
  // jumped), and stays shown while any save is still out (the second of two
  // quick drags used to snap back when the first one's save came in).
  // `mine` is the package with every edit so far on it. When the last save
  // answers, the copy it wrote (`landed`) is shown until the list read again
  // catches up. A save that fails takes the edits off, with the reason.
  const [mine, setMine] = useState<{ key: string; pkg: WoPackage } | null>(null);
  const [landed, setLanded] = useState<{ key: string; pkg: WoPackage } | null>(null);
  const saved = all.packages[key];
  // The list's copy moved on: the copy held from the last save has done its job.
  const mark = `${key}|${saved?.updatedAt ?? ""}`;
  const [seen, setSeen] = useState(mark);
  if (seen !== mark) { setSeen(mark); setLanded(null); }
  const pkg = saved && mine && mine.key === key ? mine.pkg : saved && landed && landed.key === key ? landed.pkg : saved;
  // Saves still out: busy clears, and the edits come off, when the last one answers.
  const flying = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // What the note just said can be taken back (an accepted scan).
  const [undo, setUndo] = useState<{ label: string; run: () => Promise<void> } | null>(null);
  // A form's copies: the one in the package, the earlier ones, the blank.
  const [copiesOf, setCopiesOf] = useState<string | null>(null);
  // Photos just dropped in as pages while the cover had room: one tap puts them on it.
  const [coverOffer, setCoverOffer] = useState<string[] | null>(null);
  // The package shown in the app (a preview, or the copy to print), and
  // the drawings it was put together with (kept when it's printed).
  const [shown, setShown] = useState<(ShownPdf & { mode: "preview" | "print" | "review" | "copy"; reviewId?: string; status: WoPackage["status"]; drawings: Built["drawings"]; anchors: string[] }) | null>(null);
  // The Add sheet: its four ways in, or one of them open in the same sheet.
  const [adding, setAdding] = useState<null | "menu" | "forms" | "app">(null);
  // The signed-form sheet: every form still blank ("all"), or one form, with Scan and Upload.
  const [signing, setSigning] = useState<null | "all" | string>(null);
  // One drawing open over the package, to look at.
  const [openDoc, setOpenDoc] = useState<string | null>(null);
  // The file-to-the-equipment sheet is open (an offer made by itself waits on one line first).
  const [offerOpen, setOfferOpen] = useState(false);
  // The filing dialog's footer: the form's own buttons are drawn into it.
  const [filingFoot, setFilingFoot] = useState<HTMLDivElement | null>(null);
  // A filed package's path, open to correct (the PDF was moved or renamed).
  const [fixPath, setFixPath] = useState<string | null>(null);
  // A photo in the package, opened to look at.
  const [photoOpen, setPhotoOpen] = useState<{ path: string; title: string } | null>(null);
  const router = useRouter();
  // A phone: Preview goes in More (the footer keeps one row), and More is its dots alone.
  const phone = useMediaQuery("(max-width: 639.98px)");
  // Whether the cover's QR opens the package page for someone who scans it.
  const [qr, setQr] = useState<QrCheck | null>(null);
  useEffect(() => { let live = true; void checkQrLands().then((c) => { if (live) setQr(c); }); return () => { live = false; }; }, []);
  // The scanner's code comes while the package is read, so Scan opens at once.
  useEffect(() => { warmScanner(); }, []);
  // The package's equipment in the registry, and what's on file for it.
  const [asset, setAsset] = useState<PackageAsset | null | undefined>(undefined);
  const [onFile, setOnFile] = useState<FindDoc[] | null>(null);
  // Its own folder in Equipment Files (null: the workspace keeps none for it).
  const [ownFolder, setOwnFolder] = useState<string | null>(null);
  // The read of its equipment or its documents failed: said, with a way to
  // try again, never passed off as "nothing on file".
  const [onFileFailed, setOnFileFailed] = useState(false);
  // On file, in a library or folder this person isn't let into: counted
  // and said, never offered, and never passed off as "nothing on file".
  const [withheld, setWithheld] = useState(0);
  const [lookAgain, setLookAgain] = useState(0);
  const [suggestOff, setSuggestOff] = useState(false);
  // Files offered for filing to the equipment for good ("auto": it has nothing on file).
  const [offer, setOffer] = useState<{ ids: string[]; auto: boolean } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Every change to the list this visit, both ways (lib/packageUndo): Undo
  // and Redo as far back as they go. A page taken out keeps its stored files
  // until the package is left (another one opened, or closed), so Undo
  // always gets the real thing back; only then do they go for good.
  const [hist, setHist] = useState<{ key: string; h: ListHistory }>({ key, h: NO_HISTORY });
  // (Written in the same breath as the state, so it is never a render behind.)
  const histNow = useRef(hist);
  const putHist = useCallback((k: string, h: ListHistory) => { const v = { key: k, h }; histNow.current = v; setHist(v); }, []);
  // The list as it stood on the package the history is about, and the last
  // copy of it that is really saved (an edit still saving isn't in that one).
  const listNow = useRef<{ key: string; items: PkgItem[] }>({ key, items: [] });
  const savedNow = useRef<{ key: string; items: PkgItem[] }>({ key, items: [] });
  // One Undo or Redo at a time (a held Ctrl+Z is one step, not two), and the
  // pages a step is putting back while its save is still out: their files
  // are never deleted from under it when the package is closed meanwhile.
  const stepping = useRef(false);
  const puttingBack = useRef(new Set<string>());
  const busyNow = useRef<string | null>(null);
  useEffect(() => { busyNow.current = busy; }, [busy]);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // What's in the package, when deciding whose stored files may go: the list
  // on screen and, while a save is still out (it may yet fail), the saved copy too.
  const idsHere = useCallback((k: string) => {
    const here = new Set<string>();
    if (listNow.current.key === k) for (const i of listNow.current.items) here.add(i.id);
    if (flying.current > 0 && savedNow.current.key === k) for (const i of savedNow.current.items) here.add(i.id);
    return here;
  }, []);
  // Only pages this window took out are its to delete (lib/packageUndo
  // takenHere): one it added that someone else took out is theirs to put
  // back. And the package is read afresh first: a page someone else put
  // back meanwhile keeps its files. If it can't be read, nothing goes (the
  // Storage page's clean-up finds what's left over later).
  const purgeGone = useCallback((k: string, items: PkgItem[]) => {
    if (!items.length) return;
    forgetPackages(orgId, projectId);
    loadPackages(orgId, projectId).then((all) => {
      const there = new Set((all.packages[k]?.items ?? []).map((i) => i.id));
      for (const it of items) if (!there.has(it.id) && !puttingBack.current.has(it.id)) purge(it);
    }, () => {});
  }, [orgId, projectId]);
  const purgeHeld = useCallback(() => {
    const h = histNow.current, l = listNow.current;
    if (h.key !== l.key) return;
    const here = idsHere(l.key);
    purgeGone(l.key, takenHere(h.h).filter((it) => !here.has(it.id) && !puttingBack.current.has(it.id)));
  }, [idsHere, purgeGone]);
  // Pages an older history could put back and the new one can't (a new change
  // ended what Redo held, or an edit fell past the limit): unless they are in
  // the package, or on their way back in, their stored files go now.
  const purgeDropped = useCallback((k: string, was: ListHistory, now: ListHistory, wrote?: PkgItem[]) => {
    const dropped = droppedTaken(was, now);
    if (!dropped.length) return;
    const here = idsHere(k);
    for (const i of wrote ?? []) here.add(i.id);
    purgeGone(k, dropped.filter((it) => !here.has(it.id) && !puttingBack.current.has(it.id)));
  }, [idsHere, purgeGone]);
  // The last change's own take-back (a signed copy put in, a scan accepted,
  // the marks removed, marked printed). It is the Undo now: the status line
  // shows it in place of the arrow and Ctrl+Z runs it. Like any new change,
  // it ends what Redo held.
  // Any new change ends what Redo held (approve, back to draft, the marks
  // saved...): Ctrl+Y never changes a package whose state has moved on.
  const endRedo = useCallback((wrote?: PkgItem[]) => {
    const x = histNow.current;
    if (x.key !== key) return;
    const now = noRedo(x.h);
    if (now !== x.h) { putHist(key, now); purgeDropped(key, x.h, now, wrote); }
  }, [key, putHist, purgeDropped]);
  const offerTakeBack = (t: { label: string; run: () => Promise<void> }) => {
    setUndo(t);
    endRedo();
  };
  // (One at a time, like a step of the history: a second press while it saves does nothing.)
  const runTakeBack = useCallback(async (t: { run: () => Promise<void> }) => {
    if (stepping.current || flying.current > 0 || busyNow.current) return;
    stepping.current = true;
    try { await t.run(); } finally { stepping.current = false; }
  }, []);
  // (Before the effect that follows the list: it must see the package just left.)
  useEffect(() => {
    if (histNow.current.key !== key) { purgeHeld(); putHist(key, NO_HISTORY); }
  }, [key, purgeHeld, putHist]);
  useEffect(() => () => purgeHeld(), [purgeHeld]);
  useEffect(() => {
    if (pkg) listNow.current = { key, items: pkg.items };
    const kept = landed && landed.key === key ? landed.pkg : saved;
    if (kept) savedNow.current = { key, items: kept.items };
  });
  // The row to rename, in its own small sheet.
  const [renameTo, setRenameTo] = useState("");
  // Drawings whose pages can't be counted (the file can't be read): said on the row.
  const [uncountable, setUncountable] = useState<Set<string>>(new Set());
  const [scan, setScan] = useState<null | (({ for: "add" } | { for: "signed"; id: string; title: string }) & { first?: File })>(null);
  // The first tap on a Scan row opens the phone's camera itself; the photo is the scanner's first page (components/scan/useScanStart).
  const camera = useScanStart<{ for: "add" } | { for: "signed"; id: string; title: string }>((what, first) => setScan({ ...what, first }));
  // A scan back from "Scan pages" whose code didn't say which form it is: asked.
  const [scanned, setScanned] = useState<null | { pdf: Uint8Array; pages: number; other?: string }>(null);
  const [scanName, setScanName] = useState("");
  const [scanNameAsk, setScanNameAsk] = useState(false);
  const [filing, setFiling] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [code, setCode] = useState<string | null>(null);
  // The short code printed under the cover QR, typed in on a computer at <site>/r.
  const [desk, setDesk] = useState<string | null>(null);
  // The project's QR security (crew code), opened by the package's QR line.
  const [security, setSecurity] = useState(false);
  // The QR's link, computer code, security and Stop: one sheet.
  const [qrOpen, setQrOpen] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  const signedIn = useRef<HTMLInputElement>(null);
  // The project's letterhead: the cover is printed on it.
  const coverLh = useLetterheadFor(orgId, projectId);
  // The materials register: for Look up (what's listed for the work), and
  // for the bill of materials (its lines, its pages, what changed since printing).
  const [register, setRegister] = useState<Material[] | null>(null);
  // The read failed: said in Look up ("Couldn't read the materials"), never passed off as "none listed".
  const [registerFailed, setRegisterFailed] = useState(false);
  // (Read for every package, with a BOM sheet in the kit or not: the
  // materials listed for the work are read beside it in Look up.)
  useEffect(() => {
    let on = true;
    const read = (fresh: boolean | "now" = false) => void registerOf(projectId, fresh).then((rows) => { if (on) { setRegister(rows); setRegisterFailed(false); } }, () => { if (on) { setRegister((o) => o ?? []); setRegisterFailed(true); } });
    read();
    rereadRegister.current = () => read("now");
    // Back on the tab after changing the register elsewhere: read it again.
    const again = () => { if (document.visibilityState === "visible") read(true); };
    document.addEventListener("visibilitychange", again);
    // A line saved anywhere (the Materials tab, another browser tab): the list here follows.
    let soon = 0;
    const stop = onMaterialsChanged((id) => { if (id !== projectId) return; window.clearTimeout(soon); soon = window.setTimeout(() => read(true), 250); });
    return () => { on = false; rereadRegister.current = () => {}; document.removeEventListener("visibilitychange", again); stop(); window.clearTimeout(soon); };
  }, [projectId]);
  // A line added or changed on the package's bill of materials: read it again at once.
  const rereadRegister = useRef<() => void>(() => {});
  // The bill of materials item whose lines are open to change.
  const [bomOpen, setBomOpen] = useState<string | null>(null);
  // Opened from the Materials tab ("In its package", &bom=1): its bill of materials open and in view.
  const askedBom = useRef(openBom || (typeof window !== "undefined" && new URLSearchParams(window.location.search).has("bom")));
  useEffect(() => {
    if (!askedBom.current || !pkg) return;
    const bomIds = new Set(kit.forms.filter((f) => f.bom).map((f) => f.id));
    const it = pkg.items.find((x) => x.formId && bomIds.has(x.formId));
    askedBom.current = false;
    onBomShown?.();
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("bom");
      window.history.replaceState(window.history.state, "", u.href);
    } catch { /* a convenience */ }
    if (!it) return;
    if (canManage && pkg.status !== "filed") setBomOpen(it.id);
    window.setTimeout(() => document.querySelector(`[data-pkg-item="${CSS.escape(it.id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- onBomShown only clears the ask where it was made
  }, [pkg, kit, canManage]);
  const signedFor = useRef<string | null>(null);

  // A package that isn't there yet is drafted from the kit as it opens:
  // the forms its equipment gets, ready to check.
  const drafting = useRef<string | null>(null);
  // The draft didn't save: said, with Try again (never left on "Drafting…").
  const [draftFailed, setDraftFailed] = useState(0);
  useEffect(() => {
    if (pkg || drafting.current === key || !canManage) return;
    drafting.current = key;
    void (async () => {
      try {
        await updatePackages(orgId, projectId, (p) => (p.packages[key] ? p : { ...p, packages: { ...p.packages, [key]: draftPackage(group, kit, undefined, key) } }));
        sayPackagesChanged(projectId);
        // The scope's mark follows (the package is on screen already).
        void Promise.resolve(onMarkScope("drafted")).catch(() => undefined);
      } catch (e) { setError(sayError(e)); setDraftFailed((n) => n + 1); }
    })();
    // (draftFailed: "Try again" sets it back to 0, which runs this again.)
  }, [pkg, canManage, orgId, projectId, key, group, kit, onMarkScope, draftFailed]);

  // The package's own page (its QR), once it has been printed.
  const codeState = pkg && (pkg.status === "issued" || pkg.status === "approved") ? `${pkg.status}|${pkg.qrVersion ?? 1}` : null;
  useEffect(() => {
    if (!codeState) return;
    let on = true;
    packageCodesWithDesk(projectId, [key]).then((c) => { if (on) { setCode(c.codes[key] ?? null); setDesk(c.desk[key] ?? null); } }, () => undefined);
    return () => { on = false; };
  }, [codeState, projectId, key]);

  // One door for every change. `said` (what was done, in a few words: "Took
  // out the checklist") marks a change to the list itself: it goes on the
  // Undo history and is said back on the status line. Changes that are more
  // than the list (approve, accept a scan, a signed copy) leave `said` out
  // and keep their own take-back.
  const change = useCallback(async (words: string, fn: (p: WoPackage) => WoPackage, said?: string): Promise<boolean> => {
    const label = said ?? null;
    setBusy(words); setError(null); setNote(null); setUndo(null); setCoverOffer(null);
    if (pkg) { try { setMine({ key, pkg: fn(pkg) }); } catch { /* the save says why */ } }
    flying.current += 1;
    try {
      let edit: ListEdit | null = null as ListEdit | null;
      const next = await updatePackage(orgId, projectId, key, (p) => {
        const n = fn(p);
        // From the copy really written (someone else may have changed it since it was read here).
        edit = label ? listEdit(label, p.items, n.items) : null;
        if (!edit || (p.status !== "approved" && p.status !== "issued")) return n;
        // Its pages changed after it was approved or printed: kept, so it's
        // said (and kept on the edit, so Undo takes the mark back with it).
        const at = new Date().toISOString();
        edit = { ...edit, stamp: { from: p.changedAt ?? null, to: at } };
        return { ...n, changedAt: at };
      });
      const wrote = next.packages[key];
      if (wrote) setLanded({ key, pkg: wrote });
      const open = alive.current && histNow.current.key === key;
      if (edit && open) {
        const e = edit, was = histNow.current.h, now = didEdit(was, e);
        putHist(key, now);
        // What Redo held, and an edit pushed past the limit: nothing puts those pages back any more.
        purgeDropped(key, was, now, wrote?.items);
        setNote(`${e.label}.`);
      }
      if (!label && open) endRedo(wrote?.items);
      // Closed while it was saving: nothing can put back what it took out, so those files go now.
      if (edit && wrote && !open) { const here = new Set(wrote.items.map((i) => i.id)); for (const x of (edit as ListEdit).undo.put) if (!here.has(x.item.id)) purge(x.item); }
      sayPackagesChanged(projectId);
      return true;
    } catch (e) { setMine(null); setError(sayError(e)); return false; }
    finally {
      flying.current -= 1;
      if (flying.current === 0) { setMine(null); setBusy(null); }
    }
  }, [orgId, projectId, key, pkg, putHist, purgeDropped, endRedo]);
  // Undo and Redo on the list: the reverse patch on the package as it stands now.
  const stepHistory = useCallback(async (dir: "undo" | "redo") => {
    const h = histNow.current;
    if (h.key !== key) return;
    const e = dir === "undo" ? h.h.past[h.h.past.length - 1] : h.h.future[h.h.future.length - 1];
    // (Checked and set in the same breath: a second Ctrl+Z before this one
    // has saved would undo one change and drop two from the history.)
    if (!e || stepping.current || flying.current > 0 || busyNow.current) return;
    stepping.current = true;
    const patch = dir === "undo" ? e.undo : e.redo;
    const back = patch.put.map((x) => x.item.id);
    let saving = false;
    try {
      // A page this step takes out that has a copy back from the field: asked, like Take out.
      const going = listNow.current.key === key ? listNow.current.items.filter((i) => patch.take.includes(i.id) && (i.signed || i.history?.length)) : [];
      const copies = going.reduce((n, i) => n + (i.signed ? 1 : 0) + (i.history?.length ?? 0), 0);
      if (going.length && !(await appConfirm({
        title: going.length === 1 ? `Take out ${going[0].title}?` : `Take out ${going.length} pages?`,
        message: `${dir === "undo" ? "Undoing" : "Redoing"} "${e.label}" takes ${going.length === 1 ? "it" : "them"} out, and ${copies === 1 ? "the copy that came back" : `the ${copies} copies that came back`} from the field ${copies === 1 ? "goes" : "go"} too. ${dir === "undo" ? "Redo" : "Undo"} puts ${going.length === 1 ? "it" : "them"} back ${dir === "undo" ? "until your next change, or until you close the package" : "until you close the package"}.`,
        confirmLabel: going.length === 1 ? "Take it out" : "Take them out", tone: "danger",
      }))) return;
      saving = true;
      for (const id of back) puttingBack.current.add(id);
      setBusy(dir === "undo" ? "Undoing" : "Redoing"); setError(null); setUndo(null); setCoverOffer(null);
      flying.current += 1;
      let live: PkgItem[] = [];
      let stamp: ListEdit["stamp"];
      const next = await updatePackage(orgId, projectId, key, (p) => {
        live = p.items; stamp = undefined;
        // Filed meanwhile (another tab or computer): its list matches the PDF in the folder, so it stays as it is.
        if (p.status === "filed") throw new Error(`This package was filed meanwhile, so nothing was ${dir === "undo" ? "undone" : "done again"}.`);
        const items = applyItems(p.items, patch);
        // Already as the step leaves it (someone else did it): nothing is written or marked.
        if (!listEdit("", p.items, items)) return p;
        if (p.status !== "approved" && p.status !== "issued") return { ...p, items };
        // Taking back the very edit that set the "changed since" mark takes the mark back with it.
        if (dir === "undo" && e.stamp && p.changedAt === e.stamp.to) {
          const { changedAt: _c, ...rest } = p; void _c;
          return { ...rest, items, ...(e.stamp.from ? { changedAt: e.stamp.from } : {}) };
        }
        const at = new Date().toISOString();
        if (dir === "redo") stamp = { from: p.changedAt ?? null, to: at };
        return { ...p, items, changedAt: at };
      });
      const wrote = next.packages[key];
      if (wrote) setLanded({ key, pkg: wrote });
      // What the step took out is kept as it stood (a signed copy that came
      // in since goes with it), so the opposite step puts the real thing back.
      let as = keepTaken(e, dir, live);
      if (dir === "redo") { const { stamp: _s, ...rest } = as; void _s; as = stamp ? { ...rest, stamp } : rest; }
      { const x = histNow.current; if (x.key === key) putHist(key, didStep(x.h, dir, e, as)); }
      setNote(dir === "undo" ? `Undone: ${e.label}.` : `Done again: ${e.label}.`);
      // Closed while it was saving: nothing can put back what it took out, so those files go now.
      if (wrote && !alive.current) { const here = new Set(wrote.items.map((i) => i.id)); for (const it of live) if (patch.take.includes(it.id) && !here.has(it.id)) purge(it); }
      sayPackagesChanged(projectId);
    } catch (err) {
      setError(sayError(err));
      // (Read again, so a package filed meanwhile shows as filed.)
      sayPackagesChanged(projectId);
    }
    finally {
      stepping.current = false;
      for (const id of back) puttingBack.current.delete(id);
      if (saving) {
        flying.current -= 1;
        if (flying.current === 0) { setMine(null); setBusy(null); }
      }
    }
  }, [orgId, projectId, key, putHist]);

  // A waiting scan in the drawing viewer, Accept as its main button and
  // Reject beside it.
  const pkgStatus = pkg?.status;
  const openScan = useCallback(async (x: PendingReturn) => {
    setBusy("Opening the scan"); setError(null);
    try {
      const bytes = await fetchStored(x.path);
      setShown({ pdf: bytes, fileName: `${x.title}.pdf`, title: x.title, mode: "review", reviewId: x.id, status: pkgStatus ?? "issued", drawings: [], anchors: [],
        kicker: `To review · sent by ${x.from.name}, ${x.from.company} · ${when(x.at, tz)}` });
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
  }, [pkgStatus, tz]);
  // Opened from a scan's notice: that scan, at once. One the list here
  // doesn't have yet (it came in after the page loaded) is read again
  // first; one no longer waiting says who took it.
  const reviewTry = useRef<{ id: string; done: boolean } | null>(null);
  useEffect(() => {
    if (!pkg || !reviewId || (reviewTry.current?.id === reviewId && reviewTry.current.done)) return;
    const x = (pkg.pending ?? []).find((r) => r.id === reviewId);
    if (x) {
      reviewTry.current = { id: reviewId, done: true };
      void openScan(x);
      onReviewShown?.();
      return;
    }
    if (reviewTry.current?.id !== reviewId) {
      reviewTry.current = { id: reviewId, done: false };
      sayPackagesChanged(projectId);
      return;
    }
    reviewTry.current = { id: reviewId, done: true };
    const copy: SignedCopy | undefined = pkg.items.flatMap((i) => [i.signed, ...(i.history ?? [])]).find((c) => c?.pendingId === reviewId);
    setNote(copy
      ? `That scan isn't waiting any more: ${copy.acceptedBy ?? "someone on the team"} accepted it${copy.acceptedAt ? ` ${when(copy.acceptedAt, tz)}` : ""}.`
      : "That scan isn't waiting any more: someone on the team already accepted or rejected it.");
    void clearScanNotices([reviewId]).catch(() => undefined);
    onReviewShown?.();
  }, [pkg, reviewId, openScan, onReviewShown, projectId, tz]);

  // Each drawing's page count, read once, so every item's page number is
  // known before printing.
  // All of them at once, then one save (each drawing saved on its own was a
  // reload of everything per drawing). A drawing that can't be read isn't
  // read again this visit (lib/packageOps drawingPages keeps the answer).
  const counting = useRef(new Set<string>());
  const uncounted = pkg ? pkg.items.filter((it) => it.kind === "drawing" && it.documentId && it.pages == null && !counting.current.has(it.id)) : [];
  const uncountedKey = uncounted.map((it) => it.id).join("|");
  useEffect(() => {
    if (!uncounted.length || !canManage) return;
    for (const it of uncounted) counting.current.add(it.id);
    void Promise.all(uncounted.map((it) => drawingPages(it.documentId!).then((n) => [it.id, n] as const))).then((got) => {
      const n = new Map(got.filter((g): g is readonly [string, number] => !!g[1]));
      // One whose file can't be read: said on its row (it used to say "counting" for good).
      const bad = got.filter((g) => !g[1]).map((g) => g[0]);
      if (bad.length) setUncountable((s) => new Set([...s, ...bad]));
      if (!n.size) return;
      void updatePackage(orgId, projectId, key, (p) => ({ ...p, items: p.items.map((x) => (n.has(x.id) && x.pages == null ? { ...x, pages: n.get(x.id) } : x)) }))
        .then(() => sayPackagesChanged(projectId), () => undefined);
    });
  }, [uncountedKey, canManage, orgId, projectId, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the app already knows about the package's equipment.
  const loadOnFile = useCallback(async (a: PackageAsset) => {
    try { const f = await assetDocs(orgId, a.id); setOwnFolder(f.ownFolder); setOnFile(f.docs); setWithheld(f.withheld); setOnFileFailed(false); } catch { setOnFile([]); setWithheld(0); setOnFileFailed(true); }
  }, [orgId]);
  // Keyed on the work orders, not the list's array (a new one every time
  // the list draws, which looked the equipment up again and again).
  const groupKey = group.map((g) => g.wo).join("|");
  const groupNow = useRef(group);
  groupNow.current = group;
  useEffect(() => {
    let on = true;
    void findPackageAsset(orgId, groupNow.current).then((a) => { if (!on) return; setAsset(a); if (a) void loadOnFile(a); else setOnFileFailed(false); }, () => { if (on) { setAsset(null); setOnFileFailed(true); } });
    return () => { on = false; };
  }, [orgId, groupKey, loadOnFile, lookAgain]);
  // Try again after a failed read (Look up and the step-out's drawings).
  const lookAssetAgain = useCallback(() => { setOnFileFailed(false); setAsset(undefined); setOnFile(null); setLookAgain((n) => n + 1); }, []);
  // The unit the work is on, as the app already knows it (the work orders'
  // equipment numbers, else the project's one unit, else the registry): the
  // step-out starts with it, on screen and in print alike.
  const [soUnit, setSoUnit] = useState("");
  useEffect(() => {
    let on = true;
    void stepOutUnit(orgId, projectId, groupNow.current).then((u) => { if (on) setSoUnit(u); }, () => undefined);
    return () => { on = false; };
  }, [orgId, projectId, groupKey]);
  // The person signed in: the step-out's estimator until they say otherwise.
  const myName = useProfileName(uid, actorEmail ?? "");
  // The package's drawings by document number, as the print names them on
  // the step-out (an item's own title carries the drawing's title too).
  const drawingIds = (pkg?.items ?? []).filter((i) => i.kind === "drawing" && i.documentId).map((i) => i.documentId as string).join("|");
  const [drawingNos, setDrawingNos] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!drawingIds) return;
    let on = true;
    void docsByIds(drawingIds.split("|")).then((ds) => { if (on) setDrawingNos(Object.fromEntries(ds.map((d) => [d.id, drawingNo(d)]))); }, () => undefined);
    return () => { on = false; };
  }, [drawingIds]);
  const drawingNames = (pkg?.items ?? []).filter((i) => i.kind === "drawing").map((i) => (i.documentId && drawingNos[i.documentId]) || i.title);

  // The contents start on the cover; the pages they take after it (0: all
  // on the cover; null: a kit's own contents page), decided as the print
  // decides it, so the page numbers below are the printed ones.
  const [tocAfter, setTocAfter] = useState<number | null>(0);
  // The step-out: always page 2 (and on, when it runs long); its editor.
  const [soPages, setSoPages] = useState(1);
  // (Going through the step-outs never lands in the editor of a job marked "No step-out".)
  const [stepOutOpen, setStepOutOpen] = useState(() => openStepOut && !all.packages[key]?.noStepOut);
  // The list is told (it keeps the open step-out in the address: a reload,
  // or the way back from another page, lands in it again).
  const onStepOutNow = useRef(onStepOut);
  useEffect(() => { onStepOutNow.current = onStepOut; });
  useEffect(() => { onStepOutNow.current?.(stepOutOpen); }, [stepOutOpen]);
  // Look up: what there is to read beside the work. A column on a wide
  // screen; narrower, one row under the title opens it in a sheet. What it
  // remembers (the search, what's unfolded) is the same in both, and in the
  // step-out.
  const lookSt = useLookUp();
  const docked = useMediaQuery("(min-width: 1280px)");
  const [lookOpen, setLookOpen] = useState<null | { part: LookUpPart | null }>(null);
  // A document opened over the work, from anywhere in it (the list, Look up,
  // a sheet, the step-out): what had the keys before gets them back when it
  // closes, so typing goes on where it stopped.
  const focusBack = useRef<HTMLElement | null>(null);
  const openDocFrom = useCallback((id: string) => {
    const at = document.activeElement as HTMLElement | null;
    focusBack.current = at && at !== document.body ? at : null;
    setOpenDoc(id);
  }, []);
  const closeDoc = useCallback(() => {
    setOpenDoc(null);
    const el = focusBack.current;
    focusBack.current = null;
    // (A computer only: on a phone a focused box brings the keyboard up.)
    if (!el || !window.matchMedia("(pointer: fine)").matches) return;
    requestAnimationFrame(() => requestAnimationFrame(() => { if (el.isConnected) el.focus({ preventScroll: true }); }));
  }, []);
  // The kind of project: the step-out's phases are named for it.
  const ptype = useProjectType(projectId, projectName);
  // The names the crafts go by on this project's step-outs: its own when it
  // keeps some, else the site's (on the kit), else the app's. The steps keep
  // each person's craft by its key; the screen and the print show its name.
  const { roles: myRoles } = useRole();
  const craftsNow = craftsInForce(all.crafts, kit.crafts);
  const craftsKey = craftsNow.list.map((c) => `${c.key}=${c.code}`).join("|");
  const naming: CrewNaming | undefined = canManage ? {
    list: craftsNow.list, from: craftsNow.from, canSite: myRoles.includes("Admin"), siteHasOwn: !!kit.crafts?.list?.length,
    save: async (list: CraftName[], where: "project" | "site") => {
      const kept = { list, updatedAt: new Date().toISOString(), updatedBy: actorEmail };
      if (where === "site") {
        // For the whole site: on the kit, and this project's own list goes (it would hide the site's).
        const next = await updateKit(orgId, actorEmail, (k) => ({ ...k, crafts: kept }));
        onKit?.(next);
        if (all.crafts) await updatePackages(orgId, projectId, (p) => ({ ...p, crafts: undefined }));
      } else {
        await updatePackages(orgId, projectId, (p) => ({ ...p, crafts: kept }));
      }
      sayPackagesChanged(projectId);
    },
    useSite: async () => {
      await updatePackages(orgId, projectId, (p) => ({ ...p, crafts: undefined }));
      sayPackagesChanged(projectId);
    },
  } : undefined;
  const sheetKey = pkg ? JSON.stringify([pkg.items.map((i) => [i.id, i.title, i.kind, !!i.cover, !!i.path]), pkg.wos, pkg.equipment, pkg.description ?? "", pkg.status, !!kit.cover, !!kit.toc, projectName, pkg.stepOut?.updatedAt ?? "", pkg.stepOut?.steps?.length ?? 0, craftsKey]) : "";
  useEffect(() => {
    if (!pkg || coverLh === undefined) return;
    let live = true;
    const shown = new Set(kit.cover ? [] : coverPhotos(pkg.items).map((i) => i.id));
    const parts = pkg.items.filter((i) => !shown.has(i.id)).map((i) => ({ title: i.title, kind: i.kind === "form" || i.kind === "drawing" || i.kind === "photo" ? i.kind : "file" as const }));
    const status = pkg.status === "filed" ? "Filed" : pkg.status === "draft" ? "Draft" : pkg.status === "approved" ? "Approved" : "Issued";
    const meta = { workspace, project: projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description ?? "", printedAt: new Date(), status, letterhead: coverLh?.lh ?? null, projectType: ptype };
    void Promise.all([
      contentsAfterCover(meta, [{ title: "Step-out", kind: "stepout" as const }, ...parts], shown.size, { cover: !!kit.cover, toc: !!kit.toc }),
      // Filled as the print fills it (its drawings, its unit), so the pages counted are the pages printed.
      stepOutPages(meta, stepOutShown(stepOutWithDefaults(pkg.stepOut, { equipment: pkg.equipment, description: pkg.description, group, drawings: drawingNames, unit: soUnit }), craftsNow.list)),
    ]).then(([v, s]) => { if (live) { setTocAfter(v); setSoPages(s); } }, () => undefined);
    return () => { live = false; };
  }, [sheetKey, coverLh, soUnit, drawingNames.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  // Ctrl+Z, Ctrl+Shift+Z and Ctrl+Y on the list, while the package is the
  // top window (not in a box being typed in: that box has its own undo).
  // (A document open over it takes the keys: its own marks have an undo.)
  const keysOn = canManage && !!pkg && pkg.status !== "filed" && !shown && !stepOutOpen && !openDoc;
  const takeBackNow = useRef<{ label: string; run: () => Promise<void> } | null>(null);
  useEffect(() => { takeBackNow.current = keysOn && !busy && note && undo ? undo : null; });
  useEffect(() => {
    if (!keysOn) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !(e.ctrlKey || e.metaKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k !== "z" && k !== "y") return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      // A sheet, a question or a menu over the package: the keys are its own.
      // (A panel that sits in the page closed, like Notifications, is inert
      // and not drawn: counted, it switched these keys off for good.)
      const over = [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="menu"]')].filter((d) => !d.closest("[inert]") && d.getClientRects().length > 0);
      if (over.length > 1) return;
      e.preventDefault();
      // (A key held down is one step.)
      if (e.repeat) return;
      const redo = k === "y" || e.shiftKey;
      // The last change has its own take-back on the status line: that is what Undo undoes.
      if (!redo && takeBackNow.current) { void runTakeBack(takeBackNow.current); return; }
      void stepHistory(redo ? "redo" : "undo");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keysOn, stepHistory, runTakeBack]);

  // A scan not placed yet is work in hand: leaving (close, Previous, Next) asks first.
  const leave = async (then: () => void) => {
    if (scanned && !(await appConfirm({ title: `Throw away the ${scanned.pages === 1 ? "scanned page" : `${scanned.pages} scanned pages`}?`, message: "The scan isn't in the package yet. Name it or say what it replaces to keep it.", confirmLabel: "Throw it away", cancelLabel: "Keep it", tone: "danger" }))) return;
    setScanned(null);
    then();
  };
  const goTo = (k: string) => void leave(() => nav?.go(k));
  // A link out of the package (its equipment, Materials, the library): the
  // same ask first, and the way straight back is kept ("Back to WO 1001",
  // on every page until the package is open again).
  const goOut = (href: string) => void leave(() => {
    const p = all.packages[key];
    if (p) rememberPackage({ href: packageHref(projectId, key, stepOutOpen), label: packageLabel(p) });
    router.push(href);
  });

  if (!pkg) {
    return (
      <Sheet onClose={onClose} nav={nav} onGo={goTo} title={group.some((x) => /^\d/.test(x.wo)) ? `WO ${group.map((x) => x.wo).join(", ")}` : group[0].what} sub={!canManage ? "No package has been built for this work yet." : draftFailed ? "The package didn't draft." : "Drafting the package from the kit…"}>
        {error && <ErrorNote title={error} />}
        {/* The draft didn't save: one button tries again (never left on "Drafting…"). */}
        {canManage && draftFailed > 0 && <Button className="justify-self-start" onClick={() => { setError(null); drafting.current = null; setDraftFailed(0); }}><RotateCcw aria-hidden className="w-4 h-4" /> Try again</Button>}
        {/* Someone who can't edit the project never drafts one: said, not left on "Drafting…". */}
        {!canManage && <p className="text-body text-[var(--color-text-muted)]">Someone who can edit this project builds it. Until then there is nothing here to open.</p>}
      </Sheet>
    );
  }

  const st = packageStage(pkg);
  const filed = pkg.status === "filed";
  const items = pkg.items;
  // Forms that come back signed, the blank ones first.
  const returnable = items.filter((i) => i.kind === "form" && !i.ref).sort((a, b) => Number(!!a.signed) - Number(!!b.signed));
  // Every page a copy can take the place of: the forms (blank ones first),
  // then the drawings, files and photos printed as pages.
  const replaceables = [...returnable, ...pageItems(items).filter((i) => i.kind !== "form" && replaceable(i))];
  const kitForms = kit.forms.filter((f) => !items.some((i) => i.formId === f.id));
  // The contents as it prints: the page each item starts on, renumbered
  // whenever the order changes (the cover 1 with the contents on it when
  // they fit, else the contents pages after it; then the items). Unknown
  // only while a drawing's pages are still being counted.
  const bomLines = register && pkg ? bomLinesFor(register, pkg.wos) : null;
  const bomStale = bomLines && pkg?.issuedAt ? changedSince(bomLines, pkg.issuedAt) : [];
  const formPages = new Map(kit.forms.map((f) => [f.id, f.bom ? Math.max(1, Math.ceil((bomLines?.length ?? 0) / (f.bomRows || 26))) : f.pages]));
  const bomForm = new Set(kit.forms.filter((f) => f.bom).map((f) => f.id));
  // Photos on the cover don't take pages of their own (a kit's own cover has no room: they do then).
  const onCover = new Set(kit.cover ? [] : coverPhotos(items).map((i) => i.id));
  const listed = items.map((it, i) => ({ it, i })).filter((x) => !onCover.has(x.it.id));
  const tocN = tocAfter ?? contentsPages(listed.length, kit.toc ? (kit.toc.region?.h ?? 550) : null, !!kit.toc?.region?.cols);
  const starts: Array<number | null> = [];
  {
    // The cover 1, the step-out 2 (and on), then any contents that run on, then the items.
    let at: number | null = 2 + soPages + tocN;
    for (const it of items) {
      if (onCover.has(it.id)) { starts.push(null); continue; }
      starts.push(at);
      const n = it.kind === "form" && it.formId ? formPages.get(it.formId) : it.kind === "photo" ? 1 : it.pages;
      at = at != null && n ? at + n : null;
    }
  }

  // ── Adding ──
  const addFiles = async (files: FileList | File[] | null) => {
    if (!files?.length) return;
    setError(null); setAdding(null);
    const list = Array.from(files);
    const added: PkgItem[] = [];
    // One that fails never loses the ones that went up: each is tried on its own and named.
    const failed: string[] = [];
    for (const [n, f] of list.entries()) {
      setBusy(list.length > 1 ? `Adding ${n + 1} of ${list.length}` : "Adding the file");
      const mime = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "");
      if (!/^(application\/pdf|image\/(jpeg|png))$/.test(mime)) { failed.push(`${f.name} (not a PDF, JPEG or PNG)`); continue; }
      const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
      const path = packageFilePath(orgId, projectId, key, ext);
      try {
        await uploadToPath(f, path, { contentType: mime });
        const pages = await pagesOf(new Uint8Array(await f.arrayBuffer()), mime);
        added.push({ id: newItemId(), kind: mime.startsWith("image/") ? "photo" : "file", title: f.name.replace(/\.[a-z0-9]+$/i, ""), path, mime, pages });
      } catch { failed.push(f.name); }
    }
    setBusy(null);
    const said = added.length === 1 ? `Added ${added[0].title}` : `Added ${added.length} files`;
    const ok = added.length ? await change("Adding", (p) => ({ ...p, items: [...p.items, ...added.filter((a) => !p.items.some((i) => i.id === a.id))] }), said) : false;
    // The list didn't take them: their uploads don't stay behind.
    if (added.length && !ok) for (const a of added) purge(a);
    if (failed.length) setError(`${failed.length === 1 ? "1 file" : `${failed.length} files`} didn't go in: ${failed.join(", ")}. Add ${failed.length === 1 ? "it" : "them"} again.`);
    if (!ok) return;
    offerFiling(added.map((a) => a.id), stepOutOpen);
    // A photo dropped on the package (not on the cover row) is a page; the cover is a tap away.
    const room = kit.cover ? 0 : COVER_PHOTOS - coverPhotos(items).length;
    const photos = added.filter((a) => a.kind === "photo").map((a) => a.id).slice(0, Math.max(0, room));
    setCoverOffer(photos.length ? photos : null);
  };
  // Equipment with nothing on file: the files just added are offered to it
  // for good. Added from the step-out's drawings prompt they're always
  // offered: putting them in the library is what was asked there.
  const offerFiling = (ids: string[], asked = false) => {
    if (!ids.length || !asset || !canManage) return;
    const none = !!onFile && onFile.length === 0 && !onFileFailed && !withheld;
    if (none || asked) setOffer((o) => ({ ids: [...new Set([...(o?.ids ?? []), ...ids])], auto: none }));
  };
  // A copy in a page's place: a form's signed copy, a drawing's marked-up
  // copy, a newer copy of a file or photo. The copy it replaces is kept
  // (the page's history), never deleted, and Undo puts it back.
  // (True only when it's in: a scan that didn't go in is kept in hand, to try again.)
  const putSigned = async (id: string, title: string, bytes: Uint8Array, mime: string, via: "app" | "scan", said?: string): Promise<boolean> => {
    const target = items.find((i) => i.id === id);
    const word = copyWord(target ?? { kind: "form" });
    setBusy(`Putting in ${word.the} of ${title}`); setError(null);
    try {
      const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
      const path = packageFilePath(orgId, projectId, key, ext);
      await uploadToPath(new Blob([bytes as BlobPart], { type: mime }), path, { contentType: mime });
      const pages = await pagesOf(bytes, mime);
      let had: string | null = null;
      // Taken out, or the package filed, by someone else while it uploaded: nothing is written, and it's said.
      let lost = "";
      const whyNot = (p: WoPackage) => (p.status === "filed" ? "The package was filed meanwhile, so the copy wasn't put in." : p.items.some((i) => i.id === id) ? "" : `${title} was taken out of the package meanwhile, so the copy wasn't put in.`);
      await updatePackage(orgId, projectId, key, (p) => ((lost = whyNot(p)) ? p : { ...p, items: p.items.map((i) => { if (i.id !== id) return i; had = i.signed?.path ?? null; return { ...i, signed: { path, pages, at: new Date().toISOString(), by: actorEmail ?? "", via, mime }, history: i.signed ? [...(i.history ?? []), i.signed] : i.history }; }) }));
      if (lost) { void import("@/lib/storage").then((m) => m.deleteFile(path)).catch(() => undefined); throw new Error(lost); }
      sayPackagesChanged(projectId);
      const kind = target?.kind ?? "form";
      const was = had ? "the earlier copy (kept)" : kind === "form" ? "the blank" : kind === "drawing" ? "the drawing" : "the original";
      setNote(`${said ? `${said} ` : ""}${kind === "form" ? `The signed ${title}` : `${word.the[0].toUpperCase()}${word.the.slice(1)} of ${title}`} is in, in place of ${was}.${kind === "drawing" ? " A print for the field still has the drawing at its current revision." : ""}`);
      const before = had;
      offerTakeBack({ label: "Undo", run: async () => {
        if (!(await change("Putting it back", (p) => putCopyBack(p, id, before)))) return;
        setNote(`${title} has ${before ? "the earlier copy" : was} again. The copy you put in is kept under Copies.`);
      } });
      return true;
    } catch (e) { setError(sayError(e)); return false; }
    finally { setBusy(null); }
  };
  // A scan that didn't go in where it was meant: kept in hand, with the ways to place it.
  const keepScan = (out: { pdf: Uint8Array; pages: number }) => { setScanName(""); setScanned({ pdf: out.pdf, pages: out.pages }); };

  // ── The main button, by where it stands ──
  const build = async (opts: { withQr: boolean; signed: boolean; filing?: boolean; marks?: boolean }) => buildPackagePdf({
    orgId, projectId, projectName, workspace, logoUrl, pkg, kit, tz, who: { email: actorEmail }, group, projectType: ptype, crafts: all.crafts, ...opts, onStep: setStep,
  });
  // Opened in the app's drawing viewer (PackagePdfView): its marks shown as
  // marks that can still change, not printed on (marks: false).
  const view = (b: Built, mode: "preview" | "print") => setShown({
    pdf: b.pdf, fileName: b.fileName, title, mode, status: pkg.status, drawings: b.drawings, anchors: b.anchors,
    kicker: `Work package · ${STATUS[pkg.status].word} · ${mode === "preview" ? "preview, not marked printed" : "the copy for the field"}${qr && !qr.ok && pkg.status !== "draft" ? " · its QR doesn't open yet (see the package)" : ""}`,
    marks: marksToPages(pkg.markups, b.anchors),
    fields: b.fields,
  });
  const preview = async () => {
    setBusy("Putting the package together"); setError(null);
    try {
      const b = await build({ withQr: pkg.status !== "draft", signed: true, marks: false });
      view(b, "preview");
      if (b.problems.length) setError(`Left out: ${b.problems.join("; ")}`);
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); setStep(null); }
  };
  // Marks drawn in the viewer (Edit, then Save), kept on the package by the
  // sheet they're on, and what was typed in its forms' boxes, kept on each
  // form. A failure is said in the viewer, where Save was pressed.
  const saveMarks = async (states: Record<number, object>, anchors: string[], fills?: FormFills) => {
    const next = pagesToMarks(states, anchors, pkg.markups, pkg.items);
    const sameMarks = JSON.stringify(next) === JSON.stringify(pkg.markups ?? {});
    const typed = fills && Object.keys(fills).length ? fills : null;
    if (sameMarks && !typed) return;
    const at = new Date().toISOString();
    await updatePackage(orgId, projectId, key, (p) => {
      const marked = sameMarks ? p : { ...p, markups: pagesToMarks(states, anchors, p.markups, p.items) };
      if (!typed) return marked;
      // A form with too much on it isn't kept (two full-size signatures can
      // do it): the save stops and the viewer says which, not "Saved".
      const refused: string[] = [];
      const kept = setFills(marked, typed, actorEmail ?? "", at, refused);
      if (refused.length) throw new Error(`Not saved: ${refused[0].slice(0, 60)} has too much in it. Take off a signature and save again.`);
      return kept;
    });
    sayPackagesChanged(projectId);
    // (Kept marks are said under the package's heading; clearing them is said once here.)
    if (!sameMarks && !Object.keys(next).length) setNote("The marks are cleared from the package.");
  };
  // Every mark drawn on the package off at once (what's typed in its forms
  // stays), with Undo to put them all back.
  const removeMarks = async () => {
    const n = markedPages(pkg);
    if (!n) return;
    if (!(await appConfirm({ title: `Remove the marks from ${n === 1 ? "1 page" : `${n} pages`}?`, message: "Everything drawn on the package comes off: pen, text, clouds, stamps and notes. What's typed in its forms stays. You can undo it.", confirmLabel: "Remove the marks", tone: "danger" }))) return;
    const before = pkg.markups ?? {};
    if (!(await change("Removing the marks", (p) => ({ ...p, markups: {} })))) return;
    setNote(`The marks are off ${n === 1 ? "the page" : `all ${n} pages`}. Copies print without them.`);
    offerTakeBack({ label: "Undo", run: async () => {
      if (!(await change("Putting the marks back", (p) => ({ ...p, markups: { ...before, ...(p.markups ?? {}) } })))) return;
      setNote("The marks are back.");
    } });
  };
  // (True only when it saved: nothing says "Approved", and the work orders
  // aren't marked, on a save that failed.)
  const approve = async (): Promise<boolean> => {
    // Approving is looking: what the list changed is no longer news.
    if (!(await change("Approving", (p) => { const { changedAt: _c, ...rest } = withoutListChange(p); void _c; return { ...rest, status: "approved", approvedAt: new Date().toISOString(), approvedBy: actorEmail }; }))) return false;
    await onMarkScope("approved").catch(() => undefined);
    setNote("Approved. Print it for the field when it's ready.");
    return true;
  };
  const print = async () => {
    setBusy("Putting the package together"); setError(null);
    try {
      const b = await build({ withQr: true, signed: false, marks: false });
      // What couldn't go in (a kit cover that can't be read, a drawing held
      // back) is said before the copy opens: the viewer covers the builder,
      // where "Left out" shows, and it would print short with nobody told.
      if (b.problems.length) await appAlert({ title: "Something was left out of this copy", message: <ul className="grid gap-1 list-disc pl-5">{b.problems.map((p, i) => <li key={i}>{p}</li>)}</ul>, confirmLabel: "Open the copy" });
      // Shown in the viewer with Print: marked printed when it's printed or saved (printed() below).
      view(b, "print");
      if (b.problems.length) setError(`Left out: ${b.problems.join("; ")}`);
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); setStep(null); }
  };

  // ── Scans from outside: checked here before they change anything ──
  const waiting = pkg.pending ?? [];
  const accept = async (id: string) => {
    const x = waiting.find((r) => r.id === id);
    if (!(await change("Accepting", (p) => acceptPending(p, id, actorEmail ?? "the project team")))) return;
    void clearScanNotices([id]).catch(() => undefined);
    if (!x) return;
    const t = x.itemId === "add" ? undefined : items.find((i) => i.id === x.itemId);
    const had = !!t?.signed;
    setNote(!t ? `${x.title} is in the package, as a new document.`
      : t.kind === "form" ? `${x.title} is in, in place of ${had ? "the earlier copy (kept)" : "the blank"}.`
      : t.kind === "drawing" ? `The marked-up copy of ${t.title} is in its place, ${had ? "and the earlier copy is kept" : "on the record"}. A print for the field still has the drawing at its current revision.`
      : `The newer copy of ${t.title} is in its place. ${had ? "The earlier copy" : "The original"} is kept: Copies puts it back.`);
    // Taken back: the scan waits again and the form has what it had.
    offerTakeBack({ label: "Undo", run: async () => {
      if (!(await change("Taking it back", (p) => undoAccept(p, x)))) return;
      void reopenScanNotices([x.id]).catch(() => undefined);
      setNote(`${x.title} is back waiting for review, and the package has ${had ? "the earlier copy" : !t ? "what it had" : t.kind === "form" ? "the blank" : "the original"} again.`);
    } });
  };
  const reject = async (id: string): Promise<boolean> => {
    const x = waiting.find((r) => r.id === id);
    if (!x) return false;
    if (!(await appConfirm({ title: `Reject ${x.title} from ${x.from.name}?`, message: "It's deleted and never goes in the package.", confirmLabel: "Reject and delete it", tone: "danger" }))) return false;
    let path: string | null = null;
    if (!(await change("Rejecting", (p) => { const r = rejectPending(p, id); path = r.path; return r.pkg; }))) return false;
    void clearScanNotices([id]).catch(() => undefined);
    if (path) void import("@/lib/storage").then((m) => m.deleteFile(path!)).catch(() => undefined);
    setNote(`${x.title} from ${x.from.name} was rejected and deleted.`);
    return true;
  };
  const look = async (id: string) => {
    const x = waiting.find((r) => r.id === id);
    if (x) await openScan(x);
  };
  // A form's earlier copy (or a signed one) in the viewer, to look at only.
  const lookCopy = async (title: string, c: SignedCopy) => {
    setBusy("Opening the copy"); setError(null);
    try {
      const bytes = await fetchStored(c.path);
      setShown({ pdf: bytes, fileName: `${title}.pdf`, title, mode: "copy", status: pkg.status, drawings: [], anchors: [],
        kicker: `A copy of ${title} · ${c.from ? `sent by ${c.from.name}, ${c.from.company}` : c.by ? `added by ${c.by}` : "added"} · ${when(c.at, tz)}` });
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
  };
  // Every copy printed so far: view-only from now on.
  const stopQr = async () => {
    if (!(await appConfirm({ title: "Stop the QR on printed copies?", message: "Copies printed before now open the package to look at only; nothing can be sent from them. Print the package again for a working QR.", confirmLabel: "Stop the QR", tone: "danger" }))) return;
    // (Nothing says "stopped" on a save that failed: the QR still works then.)
    if (!(await change("Stopping the QR", (p) => ({ ...p, qrVersion: (p.qrVersion ?? 1) + 1 })))) return;
    setCode(null); setDesk(null);
    setNote("The QR on copies printed before now is stopped. Print the package again for a working QR.");
  };

  // The field copy was printed or saved: the package is out in the field.
  const printed = async (drawings: Built["drawings"]) => {
    try {
      const was = { status: pkg.status, issuedAt: pkg.issuedAt, issuedBy: pkg.issuedBy };
      // (Its "changed since" mark as it stood on the copy really written: taking the print back puts it back.)
      let hadChanged: string | undefined;
      await updatePackage(orgId, projectId, key, (p) => { const { changedAt: _c, ...rest } = p; hadChanged = _c; return { ...rest, items: withDrawings(p.items, drawings), status: p.status === "filed" ? p.status : "issued", issuedAt: new Date().toISOString(), issuedBy: actorEmail }; });
      sayPackagesChanged(projectId);
      setNote(`Marked printed.${drawings.length ? ` ${drawings.length} drawing${drawings.length === 1 ? " was" : "s were"} printed at a newer revision than when ${drawings.length === 1 ? "it was" : "they were"} added.` : ""}`);
      // The printer dialog was cancelled, or the paper never left the desk: one tap takes the mark back.
      if (was.status !== "filed") offerTakeBack({ label: "Not printed after all", run: async () => {
        if (!(await change("Taking the mark back", (p) => ({ ...p, status: was.status, issuedAt: was.issuedAt, issuedBy: was.issuedBy, ...(hadChanged && !p.changedAt ? { changedAt: hadChanged } : {}) })))) return;
        setNote(was.issuedAt ? "The print mark is back to the earlier printing." : "It's back to approved, not printed.");
      } });
    } catch (e) { setError(sayError(e)); }
  };
  // Printed by mistake, found later: back to approved (from More).
  const notPrinted = async () => {
    if (!(await appConfirm({ title: `Mark ${title} not printed?`, message: "It goes back to approved, as if it was never printed. Use it when no paper went to the field. Forms already back stay.", confirmLabel: "Mark it not printed" }))) return;
    if (!(await change("Taking the mark back", (p) => { const { issuedAt: _a, issuedBy: _b, changedAt: _c, ...rest } = p; void _a; void _b; void _c; return { ...rest, status: "approved" }; }))) return;
    setNote("It's back to approved, not printed.");
  };

  // One tap: it comes out at once and Undo (on the status line, or Ctrl+Z)
  // puts it back where it was. A page that has a copy back from the field
  // asks first: that copy goes with it once the package is closed.
  const remove = async (it: PkgItem) => {
    const back = (it.signed ? 1 : 0) + (it.history?.length ?? 0);
    if (back && !(await appConfirm({ title: `Take out ${it.title}?`, message: `${back === 1 ? "Its copy that came back" : `Its ${back} copies that came back`} from the field ${back === 1 ? "goes" : "go"} with it. Undo puts it back until you close the package.`, confirmLabel: "Take it out", tone: "danger" }))) return;
    await change("Taking it out", (p) => ({ ...p, items: p.items.filter((i) => i.id !== it.id) }), `Took out ${it.title}`);
  };

  // By the items themselves: a place in the list could be out of date by the
  // time the save runs (a second quick Move down undid the first).
  const move = (id: string, toId: string, name: string) => change("Moving", (p) => {
    const from = p.items.findIndex((x) => x.id === id);
    const to = p.items.findIndex((x) => x.id === toId);
    return from < 0 || to < 0 ? p : { ...p, items: moveItem(p.items, from, to) };
  }, `Moved ${name}`);
  const rename = (it: PkgItem, to: string) => change("Renaming", (p) => ({ ...p, items: p.items.map((x) => (x.id === it.id ? { ...x, title: to } : x)) }), `Renamed ${it.title} to ${to}`);
  const addForms = (ids: string[]) => {
    const fs = kit.forms.filter((f) => ids.includes(f.id));
    if (!fs.length) return Promise.resolve(false);
    return change("Adding", (p) => ({ ...p, items: [...p.items, ...fs.filter((f) => !p.items.some((i) => i.formId === f.id)).map((f) => kitItem(f))] }), fs.length === 1 ? `Added ${fs[0].title}` : `Added ${fs.length} forms`);
  };
  const toCover = (ids: string[], name: string) => change("Putting it on the cover", (p) => ({ ...p, items: p.items.map((x) => (ids.includes(x.id) ? { ...x, cover: true } : x)) }), `Put ${name} on the cover`);
  // Scanned pages that aren't a signed form: added under the name given.
  const addScan = async (sc: { pdf: Uint8Array; pages: number }, title: string) => {
    setBusy("Adding the scan"); setError(null);
    try {
      const path = packageFilePath(orgId, projectId, key, "pdf");
      await uploadToPath(new Blob([sc.pdf as BlobPart], { type: "application/pdf" }), path, { contentType: "application/pdf" });
      const id = newItemId();
      const it: PkgItem = { id, kind: "file", title, path, mime: "application/pdf", pages: sc.pages };
      if (!(await change("Adding the scan", (p) => ({ ...p, items: [...p.items, it] }), `Added ${title}`))) { purge(it); return; }
      setScanned(null);
      offerFiling([id]);
    } catch (e) { setError(sayError(e)); } finally { setBusy(null); }
  };

  // Documents from the app: in the package as drawings, at their current revision.
  const addFromApp = async (docs: FindDoc[]) => {
    const asked = docs.filter((d) => !items.some((i) => i.documentId === d.id));
    if (!asked.length) return;
    setError(null);
    try {
      // Only what they may read in the library goes in a package (asked of
      // the server at the add itself, whatever a list showed).
      const ok = await readableDocIds(orgId, asked.map((d) => d.id));
      const want = asked.filter((d) => ok.has(d.id));
      const left = asked.length - want.length;
      const leftOut = !left ? null : asked.length === 1 ? "That document isn't yours to read, so it wasn't added. Ask Document Control." : `${left} of ${asked.length} weren't added: they aren't yours to read. Ask Document Control.`;
      if (!want.length) { setError(leftOut); return; }
      const { data } = await supabase.from("documents").select("id, current_version_id").in("id", want.map((d) => d.id));
      const ver = new Map(((data ?? []) as Array<{ id: string; current_version_id: string | null }>).map((r) => [r.id, r.current_version_id]));
      // (Their ids made once: the copy shown at once and the copy saved are the same rows.)
      const rows = want.map((d) => ({ id: newItemId(), kind: "drawing" as const, title: docName(d), documentId: d.id, libraryId: d.libraryId, versionId: ver.get(d.id) ?? null, rev: d.rev }));
      const saved = await change(want.length === 1 ? "Adding the drawing" : `Adding ${want.length} drawings`, (p) => ({ ...p, items: [...p.items, ...rows.filter((r) => !p.items.some((i) => i.documentId === r.documentId))] }),
        want.length === 1 ? `Added ${rows[0].title}` : `Added ${want.length} drawings`);
      // Said after the save (which clears the line as it starts); a save
      // that failed keeps its own words.
      if (saved && leftOut) setError(leftOut);
      // In a package of this project: the document is tied to the project
      // too (its page lists it; a link that fails never blocks the add).
      if (saved) for (const d of want) void linkDocumentToProject(orgId, projectId, d.id).catch(() => undefined);
    } catch (e) { setError(sayError(e)); }
  };
  // Filed to the equipment: each item becomes that controlled drawing.
  const onFiled = async (done: Filed[], words: string) => {
    const asDrawing = (it: PkgItem, d: Filed): PkgItem => ({ id: it.id, kind: "drawing" as const, title: d.title, documentId: d.documentId, libraryId: d.libraryId, versionId: d.versionId, rev: d.rev, pages: it.signed?.pages ?? it.pages });
    const next = await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: p.items.map((it) => {
      const d = done.find((x) => x.itemId === it.id);
      return d ? asDrawing(it, d) : it;
    }) }));
    // Its stored copy went into the library: Undo and Redo put back the
    // controlled drawing from now on, never the file that is gone.
    const now = (next.packages[key]?.items ?? []).filter((i) => done.some((d) => d.itemId === i.id));
    const held = heldItems(histNow.current.h).flatMap((i) => { const d = done.find((x) => x.itemId === i.id); return d && !now.some((n) => n.id === i.id) ? [asDrawing(i, d)] : []; });
    { const x = histNow.current; if (x.key === key) putHist(key, swapHeld(x.h, [...now, ...held])); }
    sayPackagesChanged(projectId);
    // An older take-back (a scan accepted, a copy put in) is no longer what Undo would mean here.
    setUndo(null); setCoverOffer(null);
    setOffer((o) => (o ? { ...o, ids: o.ids.filter((id) => !done.some((d) => d.itemId === id)) } : o));
    if (words && asset) setNote(done.length === 1
      ? `${done[0].title} is filed to ${asset.tag} in ${words}, and in this package as a controlled drawing.`
      : `${done.length} files are filed to ${asset.tag} in ${words}, and in this package as controlled drawings.`);
    if (asset) void loadOnFile(asset);
  };

  const title = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
  // Files just added, offered to the equipment for good: in a sheet over
  // the package, or right in the step-out's drawings prompt.
  const offered = canManage && asset && offer ? items.filter((i) => offer.ids.includes(i.id) && i.path && (i.kind === "file" || i.kind === "photo")) : [];
  const filingPanel = canManage && asset && offer && offered.length ? (
    <FileToAsset orgId={orgId} projectId={projectId} asset={asset} uid={uid ?? null} actorEmail={actorEmail}
      items={offered}
      nothingOnFile={offer.auto} from={`${title} package, ${projectName}`}
      onFiled={onFiled} onCancel={() => { setOffer(null); setOfferOpen(false); }} />
  ) : null;
  const inPkgDocs = new Set(items.map((i) => i.documentId).filter(Boolean) as string[]);
  // What there is to read beside the work (the same in the package and in its step-out).
  const likeStepOuts = Object.values(all.packages ?? {}).filter((p) => p.key !== key && p.stepOut).map((p) => ({ key: p.key, name: p.wos.length ? `WO ${p.wos.join(", ")}` : p.equipment, equipment: p.equipment, stepOut: p.stepOut! }));
  const lookData: LookUpData = {
    orgId, projectId, group, byWo, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description,
    asset, assetMissing: group.find((x) => x.equipment)?.equipment ?? null, onFile, onFileFailed, withheld, inPkg: inPkgDocs,
    register, registerFailed, onRetryRegister: () => rereadRegister.current(), onRetryAsset: lookAssetAgain,
    scopeItems, packages: all.packages ?? {}, like: likeStepOuts, crafts: craftsNow.list, phases: phasesFor(ptype),
  };
  /** The header's equipment name: what else is on it and what was done on it before, in Look up. */
  const toEquipment = () => {
    if (!docked) { setLookOpen({ part: "eq" }); return; }
    document.querySelector('[role="dialog"][aria-labelledby="pb-title"] [data-lookup] [data-lu="eq"]')?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  // Out of approved (or printed) and back to draft: nothing in it changes.
  // A printed copy's QR then says it's out of date, and takes no scans.
  const backToDraft = async () => {
    const printed = pkg.status === "issued";
    if (!(await appConfirm({
      title: `Put ${title} back to draft?`,
      message: printed
        ? "Nothing in it changes. Printed copies show as out of date when their QR is scanned, and can't send forms until it's approved and printed again. Forms already back stay."
        : "Nothing in it changes. It needs approving again before it's printed.",
      confirmLabel: "Back to draft",
    }))) return;
    const ok = await change("Putting it back to draft", (p) => {
      const { approvedAt: _a, approvedBy: _b, ...rest } = p;
      void _a; void _b;
      return { ...rest, status: "draft" };
    });
    if (!ok) return;
    await onMarkScope("unapproved").catch(() => undefined);
    setNote(`${title} is back in draft. Approve it again when it's ready.`);
  };

  // The viewer's main button: the package's next step, its marks kept first.
  const viewPrimary = !shown || !canManage || shown.mode === "copy" ? undefined
    : shown.mode === "review"
      ? { label: "Accept", icon: Check, run: async () => { const id = shown.reviewId!; setShown(null); await accept(id); } }
    : shown.mode === "preview" && shown.status === "draft"
      ? { label: "Approve", icon: Check, run: async (_pdf: Uint8Array, marks: Record<number, object>, fills?: FormFills) => {
          if (!items.length) throw new Error("Nothing is in it yet but the cover and the step-out. Add its forms and drawings, then approve.");
          // (The viewer stays open, with the reason, when the approval didn't save.)
          await saveMarks(marks, shown.anchors, fills);
          if (await approve()) setShown(null); else throw new Error("It didn't save, so it isn't approved. Try Approve again.");
        } }
      : shown.mode === "print" || shown.status === "approved"
        ? { label: shown.mode === "print" ? "Print" : "Print for the field", icon: Printer, prints: true, run: async (pdf: Uint8Array, marks: Record<number, object>, fills?: FormFills) => {
            await saveMarks(marks, shown.anchors, fills); await printPdf(pdf); await printed(shown.drawings); setShown(null);
          } }
        : undefined;
  // Beside Accept on a scan: Reject (it asks first; the scan stays open if not).
  const viewSecondary = shown?.mode === "review" && canManage
    ? { label: "Reject", icon: X, run: async () => { const id = shown.reviewId!; if (await reject(id)) setShown(null); } }
    : undefined;

  // ── Where it stands, and the one thing to do next (lib/packageNext) ──
  // The footer's main button and the strip of parts come from the same rule,
  // so the big button is always the job the package needs, and always in view.
  const soStarted = stepOutStarted(pkg.stepOut);
  const soTotals = stepOutTotals(pkg.stepOut ? stepOutShown(pkg.stepOut, craftsNow.list) : pkg.stepOut);
  const coverN = coverPhotos(items).length;
  const coverDone = !!kit.cover || coverN > 0;
  const formsOut = st.forms - st.signed;
  // Changed after it went out: its pages, its step-out or its bill of materials.
  const after = (since?: string) => !!since && ((!!pkg.changedAt && pkg.changedAt > since) || (!!pkg.stepOut?.updatedAt && pkg.stepOut.updatedAt > since));
  // (Materials that moved on only matter to a print that has the bill of materials in it.)
  const hasBomPage = items.some((i) => !!i.formId && bomForm.has(i.formId));
  const changedSincePrint = pkg.status === "issued" && (after(pkg.issuedAt) || (hasBomPage && bomStale.length > 0));
  const changedSinceApproval = pkg.status === "approved" && after(pkg.approvedAt);
  // ("No step-out for this job" counts as dealt with: the page prints blank, to fill by hand.)
  const soSkipped = !!pkg.noStepOut && !soStarted;
  const stands = { status: pkg.status, waiting: waiting.length, stepOut: soStarted || soSkipped, items: listed.length, forms: st.forms, formsOut, changed: changedSincePrint };
  const next = canManage ? packageNext(stands) : null;
  const strip = packageStrip({
    ...stands, coverDone,
    coverWord: kit.cover ? "The kit's own" : coverN ? `${coverN} photo${coverN === 1 ? "" : "s"} on it` : "No photo yet",
    stepOutWord: soStarted ? `${soTotals.steps} step${soTotals.steps === 1 ? "" : "s"}` : soSkipped ? "Filled in by hand" : "Not written",
    printedWord: pkg.issuedAt ? `Printed ${when(pkg.issuedAt, tz)}` : null,
  }, next);
  // Filing waits for the scans still to review, and asks when forms are still blank.
  const startFiling = async () => {
    if (waiting.length) { setError(`${waiting.length === 1 ? "A scan is" : `${waiting.length} scans are`} waiting for review. Accept or reject ${waiting.length === 1 ? "it" : "them"} first, so the filed copy is complete.`); return; }
    if (formsOut > 0 && !(await appConfirm({ title: `File it with ${formsOut === 1 ? "1 form" : `${formsOut} forms`} still blank?`, message: "A blank prints where a signed copy is missing. You can reopen the package after and file it again.", confirmLabel: "File it anyway" }))) return;
    setFiling(true);
  };
  const runNext = () => {
    if (!next) return;
    if (next.kind === "review") void look(waiting[0].id);
    else if (next.kind === "stepout") setStepOutOpen(true);
    else if (next.kind === "add") setAdding("menu");
    else if (next.kind === "approve") void approve();
    else if (next.kind === "print" || next.kind === "reprint") void print();
    else if (next.kind === "signed") setSigning("all");
    else void startFiling();
  };
  const NextIcon = !next ? Check : next.kind === "review" ? Eye : next.kind === "stepout" ? ListChecks : next.kind === "add" ? Plus : next.kind === "approve" ? Check : next.kind === "signed" ? Camera : next.kind === "file" ? FolderOpen : Printer;
  // Each part of the strip goes to its part.
  const toPart = (id: StripPart["id"]) => {
    if (id === "stepout") { setStepOutOpen(true); return; }
    if (id === "print") { void (pkg.status === "draft" ? preview() : print()); return; }
    // (The first blank form for "Forms back"; the first page for "Pages".)
    const row = id === "back" ? returnable.find((i) => !i.signed) : id === "pages" ? listed[0]?.it : undefined;
    const el = row ? document.querySelector(`[data-pkg-item="${CSS.escape(row.id)}"]`) : document.getElementById(id === "cover" ? "pb-cover" : "pb-contents");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // A page opened by itself, to look at: a drawing over the package (at its
  // current revision; Back closes it), a file or a form in the viewer, a
  // photo in a box of its own.
  const openItem = async (it: PkgItem) => {
    if (it.kind === "drawing" && it.documentId) { openDocFrom(it.documentId); return; }
    const c = it.signed;
    const form = it.formId ? kit.forms.find((f) => f.id === it.formId) : undefined;
    const path = c?.path ?? it.path ?? form?.path;
    if (!path) { setError(`${it.title} has no file to open.`); return; }
    if (/^image\//.test(c?.mime ?? it.mime ?? "")) { setPhotoOpen({ path, title: it.title }); return; }
    setBusy("Opening it"); setError(null);
    try {
      const bytes = await fetchStored(path);
      setShown({ pdf: bytes, fileName: `${it.title}.pdf`, title: it.title, mode: "copy", status: pkg.status, drawings: [], anchors: [],
        kicker: `${KIND_WORD[it.kind]} in ${title}${c ? " · the copy that came back" : it.kind === "form" ? " · the blank, before the package's details go on it" : ""}` });
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
  };

  // ── After it's filed ──
  // Filing keeps the working copies (photos, files, signed scans), so a
  // package filed too soon can be opened again. They go when asked, below.
  const copiesKept = filed && !pkg.purgedAt ? workingPaths(pkg).length : 0;
  const reopen = async () => {
    if (!(await appConfirm({ title: `Reopen ${title}?`, message: "It goes back to printed, so it can change and be filed again. The PDF already in the folder stays as it is until then.", confirmLabel: "Reopen the package" }))) return;
    // (Its copies deleted meanwhile, here or by someone else: it stays filed. A reopened package would print with holes.)
    let gone = false;
    if (!(await change("Reopening", (p) => { gone = !!p.purgedAt; if (gone) return p; const { filed: _f, ...rest } = p; void _f; return { ...rest, status: "issued" }; }))) return;
    if (gone) { setError("Its working copies were deleted, so it can't be reopened. The PDF in the folder is the record."); return; }
    setNote(`${title} is open again, as printed. File it again when it's ready.`);
  };
  // (`again`: the copies a first try couldn't delete; it was already agreed to.)
  const purgeCopies = async (again = false) => {
    const n = copiesKept;
    if (!again && !(await appConfirm({ title: `Delete the ${n === 1 ? "working copy" : `${n} working copies`}?`, message: `Only once the PDF is in the folder and opens. The photos, files and signed scans the app holds for ${title} are deleted, and it can't be reopened after.`, confirmLabel: n === 1 ? "Delete the working copy" : `Delete the ${n} working copies`, tone: "danger" }))) return;
    setBusy("Deleting the working copies"); setError(null); setUndo(null);
    try {
      // Marked before the first copy goes: from here it can't be reopened,
      // even when some of them fail to delete (reopened, it would print with holes).
      const at = new Date().toISOString();
      // (And how many there are to delete: a delete cut short still offers to finish.)
      const marked = await updatePackage(orgId, projectId, key, (p) => {
        if (p.status !== "filed") return p;
        const left = workingPaths(p).length;
        const { copiesLeft: _l, ...rest } = p; void _l;
        return { ...rest, purgedAt: p.purgedAt ?? at, ...(left ? { copiesLeft: left } : {}) };
      });
      if (!marked.packages[key]?.purgedAt) { setError("It was reopened meanwhile, so nothing was deleted."); sayPackagesChanged(projectId); return; }
      const { deleted, failed } = await deleteWorkingCopies(pkg);
      await updatePackage(orgId, projectId, key, (p) => { const { copiesLeft: _l, ...rest } = p; void _l; return failed ? { ...rest, copiesLeft: failed } : rest; });
      sayPackagesChanged(projectId);
      if (failed) setError(`${failed === 1 ? "1 working copy" : `${failed} working copies`} couldn't be deleted. Try again under Filed.`);
      else setNote(`${deleted} working cop${deleted === 1 ? "y" : "ies"} deleted. The PDF in the folder is the record.`);
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
  };

  // ── More: what's used less, and the ways out to the rest of the project ──
  const more: MoreItem[] = !canManage || filed ? [] : [
    ...(phone ? [{ icon: <Eye aria-hidden className="w-4 h-4" />, label: "Preview the package", onClick: () => void preview() }] : []),
    ...(pkg.status === "issued" && next?.kind !== "reprint" ? [{ icon: <Printer aria-hidden className="w-4 h-4" />, label: "Print again", onClick: () => void print() }] : []),
    ...(pkg.status === "issued" && next?.kind !== "file" ? [{ icon: <FolderOpen aria-hidden className="w-4 h-4" />, label: "File it now", onClick: () => void startFiling() }] : []),
    ...(pkg.status === "issued" ? [{ icon: <RotateCcw aria-hidden className="w-4 h-4" />, label: "It wasn't printed: back to approved", onClick: () => void notPrinted() }] : []),
    ...(pkg.status !== "draft" ? [{ icon: <Pencil aria-hidden className="w-4 h-4" />, label: "Back to draft", onClick: () => void backToDraft() }] : []),
    // A draft that has its pages can be approved as it stands, whatever the big button is asking for.
    ...(pkg.status === "draft" && items.length > 0 && next && next.kind !== "approve" ? [{ icon: <Check aria-hidden className="w-4 h-4" />, label: "Approve it as it stands", onClick: () => void approve() }] : []),
    // A job with no step-out: the builder stops asking (page 2 prints blank, to fill by hand).
    ...(pkg.status === "draft" && !soStarted ? [pkg.noStepOut
      ? { icon: <ListChecks aria-hidden className="w-4 h-4" />, label: "Ask for the step-out again", onClick: () => void change("Saving", (p) => { const { noStepOut: _n, ...rest } = p; void _n; return rest; }).then((ok) => { if (ok) setNote("The step-out is asked for again."); }) }
      : { icon: <ListChecks aria-hidden className="w-4 h-4" />, label: "No step-out for this job", onClick: () => void change("Saving", (p) => ({ ...p, noStepOut: true })).then((ok) => { if (ok) { setNote("No step-out for this job: page 2 prints blank, to fill in by hand."); offerTakeBack({ label: "Undo", run: async () => { await change("Saving", (p) => { const { noStepOut: _n, ...rest } = p; void _n; return rest; }); } }); } }) }] : []),
    { icon: <Settings2 aria-hidden className="w-4 h-4" />, label: "Package kit (forms for every package)", line: true, onClick: () => onOpenKit() },
    // (Its equipment's page and its materials are read in Look up, beside
    // the list, with the way out to each at the foot of its part: not here too.)
  ];
  const lastEdit = hist.key === key ? hist.h.past[hist.h.past.length - 1] : undefined;
  const nextEdit = hist.key === key ? hist.h.future[hist.h.future.length - 1] : undefined;
  // The last change's own take-back, while its note is up: it is the Undo then, and the arrow steps aside.
  const takeBack = !busy && note && undo && canManage && !filed ? undo : null;

  return (
    <>
    {/* While the package or a document is open in the viewer, the viewer is
        the screen: the package, its step-out and any sheet open over them
        stay as they were underneath (scroll place, what was typed, what was
        open), out of sight and out of reach, and are there on the way back.
        (The viewers themselves are drawn outside this, below.) */}
    <ModalCover.Provider value={!!shown || !!openDoc}>
    <Sheet onClose={() => void leave(onClose)} nav={nav} onGo={goTo} navOff={!!busy} dismissable={!busy} fileIn={fileIn}
      onFiles={canManage && !filed && !shown && !stepOutOpen ? (fs) => void addFiles(fs) : undefined} title={title}
      // Look up: a column beside the list on a wide screen; narrower, one row under the title.
      aside={docked ? <LookUp data={lookData} state={lookSt} onOpenDoc={openDocFrom} onDoor={goOut} docked className="px-4 py-4" /> : null}
      lookRow={docked ? null : <LookUpRow second="The work order, drawings, materials, past jobs" onClick={() => setLookOpen({ part: null })} />}
      sub={<SubLine parts={[
        pkg.wos.length && pkg.equipment
          // Its equipment: what else is on it and what was done on it before, in Look up.
          ? <button key="eq" type="button" onClick={toEquipment} title={`See what else is on ${asset?.tag ?? pkg.equipment}, and its past jobs`} className="ui-hit font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">{pkg.equipment}</button>
          : null,
        <span key="st" className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${STATUS[pkg.status].dot}`} />{STATUS[pkg.status].word}</span>,
        st.forms ? <span key="forms" className="tabular-nums">{st.signed} of {st.forms} forms signed back</span> : null,
      ]} />}
      // What just happened and its Undo, pinned over the footer: never
      // written at the top of a list that has scrolled away.
      band={(error || note || busy || (canManage && !filed)) ? (
        <>
          {error && (
            <div className="flex items-start gap-1">
              <ErrorNote compact title={error} className="min-w-0 flex-1 py-1.5" />
              <button type="button" onClick={() => setError(null)} aria-label="Clear the message" title="Clear" className={ICON_BTN}><X aria-hidden className="w-4 h-4" /></button>
            </div>
          )}
          {/* (On a narrow phone the buttons drop under the words; the words are never squeezed to a sliver.) */}
          <div className="flex flex-wrap items-center justify-end gap-x-1 min-h-9 pointer-coarse:min-h-11">
            <p role="status" className="min-w-0 flex-1 basis-44 py-1 text-body text-[var(--color-text)] flex items-start gap-1.5">
              {busy ? <span className="text-[var(--color-text-muted)]">{step ?? busy}…</span>
                : note ? <><Check aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-[var(--state-released)]" /><span className="min-w-0 [overflow-wrap:anywhere]">{note}</span></>
                : changedSinceApproval ? <span className="text-[var(--color-text-muted)]">Changed since it was approved. It prints as it stands now.</span>
                : canManage && !filed ? <span className="text-caption text-[var(--color-text-muted)] pointer-coarse:hidden max-sm:hidden">Drag a row to reorder. Drop files anywhere to add them. Every change can be undone.</span> : null}
            </p>
            {!busy && note && coverOffer && canManage && !filed && (
              <button type="button" onClick={() => void toCover(coverOffer, coverOffer.length === 1 ? "the photo" : "the photos")}
                className="ui-press shrink-0 inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 px-2 rounded-lg text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">
                <FileImage aria-hidden className="w-4 h-4" />{coverOffer.length === 1 ? "Put it on the cover" : "Put them on the cover"}
              </button>
            )}
            {/* One Undo, for the last change: its own take-back by name while it stands, else the arrow. */}
            {takeBack && (
              <button type="button" onClick={() => void runTakeBack(takeBack)}
                className="ui-press shrink-0 inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 px-2 rounded-lg text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">
                <Undo2 aria-hidden className="w-4 h-4" />{takeBack.label}
              </button>
            )}
            {canManage && !filed && (
              <>
                {/* (On a touch screen the word stands under the arrow: no tooltip there.) */}
                {!takeBack && <button type="button" className={`${ICON_BTN} pointer-coarse:flex-col pointer-coarse:gap-1`} disabled={!lastEdit || !!busy} onClick={() => void stepHistory("undo")}
                  aria-label={lastEdit ? `Undo: ${lastEdit.label}` : "Nothing to undo"} title={lastEdit ? `Undo: ${lastEdit.label}` : "Nothing to undo"}><Undo2 aria-hidden className="w-4 h-4" /><span aria-hidden className="hidden pointer-coarse:block text-caption leading-none">Undo</span></button>}
                <button type="button" className={`${ICON_BTN} pointer-coarse:flex-col pointer-coarse:gap-1`} disabled={!nextEdit || !!busy} onClick={() => void stepHistory("redo")}
                  aria-label={nextEdit ? `Redo: ${nextEdit.label}` : "Nothing to redo"} title={nextEdit ? `Redo: ${nextEdit.label}` : "Nothing to redo"}><Redo2 aria-hidden className="w-4 h-4" /><span aria-hidden className="hidden pointer-coarse:block text-caption leading-none">Redo</span></button>
              </>
            )}
          </div>
        </>
      ) : null}
      // One row, always in view: Add, More, and the one thing the package needs next.
      footer={!canManage
        // Someone who can only look: the package itself, one tap.
        ? (items.length && !pkg.purgedAt ? <Button className="ml-auto" onClick={() => void preview()} loading={!!busy}><Eye aria-hidden className="w-4 h-4" /> Read the package</Button> : null)
        : filed ? (pkg.purgedAt ? null : <Button variant="secondary" className="ml-auto" onClick={() => void preview()} disabled={!!busy}><Eye aria-hidden className="w-4 h-4" /> Read the package</Button>)
        : (
          <>
            {next?.kind !== "add" && <Button variant="secondary" onClick={() => setAdding("menu")} disabled={!!busy}><Plus aria-hidden className="w-4 h-4" /> Add</Button>}
            {!phone && <Button variant="secondary" onClick={() => void preview()} disabled={!!busy}><Eye aria-hidden className="w-4 h-4" /> Preview</Button>}
            <MoreMenu items={more} label={phone ? "More for this package" : "More"} iconOnly={phone} />
            {next && (
              <Button className="ml-auto max-sm:flex-1 max-sm:min-w-0 max-sm:px-2 max-sm:text-body" onClick={runNext} loading={!phone && !!busy && busy !== "Moving"} disabled={!!busy}>
                <NextIcon aria-hidden className="w-4 h-4 shrink-0 max-sm:hidden" /><span className="truncate">{next.label}</span>
              </Button>
            )}
          </>
        )}>
      {/* Its parts in the order it's built, and the one line that says why the big button is what it is. */}
      {canManage && !filed && <PartsStrip parts={strip} onGo={toPart} />}
      {canManage && !filed && next && (
        <p className="text-body text-[var(--color-text-muted)]"><b className="font-semibold text-[var(--color-text)]">Next: {next.label.toLowerCase()}.</b> {next.why}</p>
      )}
      {/* Who approved it and who printed it, and when. */}
      {(pkg.approvedAt || pkg.issuedAt) && (
        <p className="text-caption text-[var(--color-text-muted)]">
          {[pkg.approvedAt ? `Approved ${when(pkg.approvedAt, tz)}${pkg.approvedBy ? ` by ${pkg.approvedBy}` : ""}` : null,
            pkg.issuedAt ? `Printed ${when(pkg.issuedAt, tz)}${pkg.issuedBy ? ` by ${pkg.issuedBy}` : ""}` : null].filter(Boolean).join(" · ")}
        </p>
      )}
      {/* Sent from the QR or a returns link: nothing changes until someone accepts it. */}
      {waiting.length > 0 && (
        <section aria-labelledby="pb-review" className="rounded-lg border border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_8%,var(--color-surface))] p-3 grid gap-2">
          <h3 id="pb-review" className="text-reading font-semibold text-[var(--color-text)] flex items-center gap-2"><Clock aria-hidden className="w-4 h-4 text-[var(--state-held-text)]" />Waiting for your review <span className="font-normal text-[var(--color-text-muted)] tabular-nums">{waiting.length}</span></h3>
          <p className="text-caption text-[var(--color-text-muted)]">Sent from the QR on the cover or a returns link, with no account. Tap its name to check it, then Accept or Reject. Nothing changes in the package until you accept it; a copy it replaces is kept, and Copies on the form puts it back.</p>
          <ul className="grid gap-1.5">
            {waiting.map((x) => {
              const form = x.itemId === "add" ? null : items.find((i) => i.id === x.itemId);
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-[var(--color-surface)] px-3 py-2">
                  <span className="min-w-0 flex-1 basis-60">
                    {/* Its name opens it to check (the big button opens the first one: no second "Look" button beside it). */}
                    <button type="button" onClick={() => void look(x.id)} disabled={!!busy} title={`Open ${x.title} to check it`} className="block max-w-full text-left text-body font-medium text-[var(--color-text)] hover:underline underline-offset-2 decoration-[var(--color-border-control)] pointer-coarse:min-h-11">{x.itemId === "add" ? `New document: ${x.title}` : !form ? `${x.title} (its page was taken out: it goes in as a new document)` : form.kind === "form" ? `Signed ${x.title}` : form.kind === "drawing" ? `Marked-up copy of ${form.title}` : `Newer copy of ${form.title}`}{form ? <span className="font-normal text-[var(--color-text-muted)]">{form.signed ? " · replaces the copy in now (kept)" : form.kind === "form" ? " · in place of the blank" : " · in its place"}</span> : null}</button>
                    <span className="block text-caption text-[var(--color-text-muted)]">From {x.from.name}, {x.from.company} · {when(x.at, tz)} · {x.pages} page{x.pages === 1 ? "" : "s"}{x.from.via === "qr" ? " · from the QR" : " · from a returns link"}</span>
                  </span>
                  {canManage && <Button variant="secondary" onClick={() => void accept(x.id)} disabled={!!busy}><Check className="w-4 h-4" /> Accept</Button>}
                  {canManage && <Button variant="ghost" onClick={() => void reject(x.id)} disabled={!!busy} aria-label={`Reject ${x.title} from ${x.from.name}`}><X className="w-4 h-4" /> Reject</Button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {listChange && listChange.group && (
        <ListChangeNote change={listChange} group={group} stepOutStarted={stepOutStarted(pkg.stepOut)} busy={!!busy} canManage={canManage} when={(iso) => when(iso, tz)}
          onAddForms={(ids) => void addForms(ids)}
          // (On the Undo history like any other take-out: one tap puts them back.)
          onTakeOut={(ids) => { const gone = items.filter((i) => ids.includes(i.id)); void change("Taking out", (p) => ({ ...p, items: p.items.filter((i) => !ids.includes(i.id)) }), gone.length === 1 ? `Took out ${gone[0].title}` : `Took out ${gone.length} pages`); }}
          onAck={() => void change("Saving", (p) => withoutListChange(p))}
          onUpdate={() => void (async () => {
            const back = pkg.status === "approved";
            if (!(await appConfirm({
              title: `Update ${title} to the new list?`,
              message: back ? "Its cover, title and contents take the new work orders. It goes back to draft, to check and approve again." : "Its cover, title and contents take the new work orders. Print it again after, so the crew has it. Forms already back stay.",
              confirmLabel: "Update the package",
            }))) return;
            const at = new Date().toISOString();
            const ok = await change("Updating", (p) => {
              const { approvedAt: _a, approvedBy: _b, ...rest } = p;
              void _a; void _b;
              // (Printed: its cover and contents changed after the print, so "Print again" is the next job.)
              return { ...(back ? { ...rest, status: "draft" as const } : p), ...groupProfile(group), listChange: { at, was: p.listChange?.was ?? p.wos }, ...(!back && p.status === "issued" ? { changedAt: at } : {}) };
            });
            if (ok && back) await onMarkScope("unapproved").catch(() => undefined);
          })()} />
      )}
      {/* Marks drawn on it in the viewer: said here, so a printed note never surprises anyone. */}
      {markedPages(pkg) > 0 && (
        <p className="text-body text-[var(--color-text-muted)] flex flex-wrap items-center gap-x-2">
          <span>Marked up on {markedPages(pkg)} page{markedPages(pkg) === 1 ? "" : "s"}: the marks print on every copy.</span>
          {canManage && !filed && <button type="button" onClick={() => void preview()} disabled={!!busy} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Open to change them</button>}
          {canManage && !filed && <button type="button" onClick={() => void removeMarks()} disabled={!!busy} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--state-overdue-text)] hover:underline underline-offset-2">Remove the marks</button>}
        </p>
      )}
      {/* Where the cover's QR lands, checked as someone scanning it would (no account). */}
      {canManage && pkg.status !== "filed" && qr && !qr.ok && (
        <p role="status" className="text-body text-[var(--state-held-text)]">The QR on the cover opens {qr.host}/r/…, and right now that address doesn&apos;t open the package page for someone who scans it: it&apos;s behind Vercel&apos;s sign-in, or it doesn&apos;t have this update yet. Copies printed now still carry it, and it starts working once that&apos;s fixed, with no reprint.</p>
      )}

      {/* What's on file for its equipment and not in the package yet: asked up front. */}
      {canManage && !filed && asset && !suggestOff && adding !== "app" && (() => {
        const missing = (onFile ?? []).filter((d) => !items.some((i) => i.documentId === d.id));
        if (!missing.length) return null;
        return (
          <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <p className="min-w-0 flex-1 basis-64 text-body text-[var(--color-text)]">
              <b>{missing.length} document{missing.length === 1 ? "" : "s"} on file for {asset.tag}</b> {missing.length === 1 ? "isn't" : "aren't"} in the package: {missing.slice(0, 3).map((d) => d.number || d.title).filter(Boolean).join(", ")}{missing.length > 3 ? ` and ${missing.length - 3} more` : ""}.
            </p>
            <Button variant="secondary" onClick={() => void addFromApp(missing)} disabled={!!busy}>{missing.length === 1 ? "Add it" : `Add all ${missing.length}`}</Button>
            <Button variant="ghost" onClick={() => setAdding("app")}>Pick</Button>
            <Button variant="ghost" onClick={() => setSuggestOff(true)}>Not now</Button>
          </div>
        );
      })()}

      {/* Files just added while the equipment has nothing on file: offered to it for good, one line (the form opens in a sheet). */}
      {!stepOutOpen && filingPanel && offer?.auto && !offerOpen && asset && (
        <div className="rounded-lg bg-[var(--color-surface-2)] px-3 py-2.5 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="min-w-0 flex-1 basis-64 text-body text-[var(--color-text)]"><b>{asset.tag} has no drawings on file yet.</b> File {offered.length === 1 ? "what you just added" : `the ${offered.length} you just added`} to it for good, so the next package finds {offered.length === 1 ? "it" : "them"}.</p>
          <Button variant="secondary" onClick={() => setOfferOpen(true)} disabled={!!busy}><Library aria-hidden className="w-4 h-4" /> File to {asset.tag}</Button>
          <Button variant="ghost" onClick={() => setOffer(null)}>Not now</Button>
        </div>
      )}

      {filed && pkg.filed && (
        <section aria-label="Filed" className="rounded-lg border border-[var(--color-border)] p-3 grid gap-1.5">
          <h3 className="text-body font-semibold text-[var(--color-text)]">Filed {when(pkg.filed.at, tz)}{pkg.filed.by ? ` by ${pkg.filed.by}` : ""}</h3>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
            <code className="min-w-0 flex-1 basis-56 break-all text-body text-[var(--color-text)]">{pkg.filed.path}</code>
            <button type="button" onClick={() => { void navigator.clipboard?.writeText(pkg.filed!.path); setNote("The path is copied."); }} className="ui-press shrink-0 inline-flex items-center gap-1 h-9 pointer-coarse:h-11 px-2 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]"><ClipboardCopy aria-hidden className="w-4 h-4" />Copy path</button>
            {canManage && <button type="button" onClick={() => setFixPath(pkg.filed!.path)} className="ui-press shrink-0 inline-flex items-center gap-1 h-9 pointer-coarse:h-11 px-2 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]"><Pencil aria-hidden className="w-4 h-4" />Fix the path</button>}
          </div>
          <p className="text-caption text-[var(--color-text-muted)]">{pkg.filed.pages} pages.{pkg.filed.how === "download" ? " Saved as a download to put in that folder." : ""} {pkg.purgedAt ? (pkg.copiesLeft ? `${pkg.copiesLeft === 1 ? "1 working copy" : `${pkg.copiesLeft} working copies`} couldn't be deleted; the rest are gone, and the PDF in the folder is the record.` : "Its working copies were deleted; the PDF in the folder is the record.") : copiesKept ? `The app still holds its ${copiesKept === 1 ? "working copy" : `${copiesKept} working copies`} (photos, files, signed scans), so it can be reopened.` : "It can be reopened if something was missed."}</p>
          {/* Filed too soon, or a form came back late: open again. The copies go only when asked. */}
          {canManage && !pkg.purgedAt && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button variant="secondary" onClick={() => void reopen()} disabled={!!busy}><RotateCcw aria-hidden className="w-4 h-4" /> Reopen the package</Button>
              {copiesKept > 0 && <Button variant="danger" onClick={() => void purgeCopies()} disabled={!!busy}><Trash2 aria-hidden className="w-4 h-4" /> Delete the working {copiesKept === 1 ? "copy" : "copies"}</Button>}
            </div>
          )}
          {/* Some didn't delete: one button tries the rest again. */}
          {canManage && !!pkg.purgedAt && !!pkg.copiesLeft && (
            <Button variant="danger" className="justify-self-start mt-1" onClick={() => void purgeCopies(true)} disabled={!!busy}><Trash2 aria-hidden className="w-4 h-4" /> Try deleting {pkg.copiesLeft === 1 ? "it" : "them"} again</Button>
          )}
        </section>
      )}

      {/* Returns: the package's own page (its QR on the cover). */}
      {(pkg.status === "issued" || pkg.status === "approved") && code && (
        // One line here: how forms come back and whether it's locked. The
        // link, the computer code, security and Stop are one tap behind it,
        // so the contents stay on the first screen.
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
          {canManage && all.returns?.crew ? <Lock aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-released-text)]" /> : canManage ? <LockOpen aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-held-text)]" /> : <Link2 aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />}
          <span className="min-w-0 flex-1 basis-56 text-[var(--color-text-muted)]">{pkg.status === "issued" ? "Crews send signed forms back from the QR on its cover." : "Once printed, crews send signed forms back from the QR on its cover."}{canManage && <span className="text-[var(--color-text)]"> {all.returns?.crew ? "Locked with a crew code." : "Open: no crew code."}</span>}</span>
          <button type="button" onClick={() => setQrOpen(true)} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">The QR and its page</button>
        </div>
      )}
      {code && (
        <FormSheet open={qrOpen} onClose={() => setQrOpen(false)} icon={Link2} title="The QR on the cover" subtitle="How signed forms come back from the field." closeLabel="Done">
          <p className="text-body text-[var(--color-text-muted)]">No account needed. The QR shows where this package stands and whether a printed copy is out of date. Anything sent from it waits here until you accept it.{(pkg.qrVersion ?? 1) > 1 ? " Copies printed before the QR was last stopped can only look." : ""}</p>
          <div className="flex flex-wrap items-center gap-2">
            <a href={packageUrl(code)} target="_blank" rel="noreferrer" title={packageUrl(code)} className="inline-flex items-center gap-1.5 min-h-10 pointer-coarse:min-h-11 px-3 rounded-lg border border-[var(--color-border-strong)] bg-[var(--color-surface)] text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"><ExternalLink aria-hidden className="w-4 h-4" /> Open the package page</a>
            <Button variant="secondary" onClick={() => { void navigator.clipboard?.writeText(packageUrl(code)).then(() => { setLinkCopied(true); window.setTimeout(() => setLinkCopied(false), 2000); }, () => undefined); }}>{linkCopied ? <><Check aria-hidden className="w-4 h-4" /> Copied</> : "Copy the link"}</Button>
          </div>
          {desk && <p className="text-body text-[var(--color-text-muted)]">On a computer: {packageUrl(code).replace(/^https?:\/\//, "").split("/")[0]}/r and the code <b className="font-semibold text-[var(--color-text)] whitespace-nowrap">{desk}</b>, printed under the QR. Filled-in PDFs dropped there sort themselves to their forms.</p>}
          {canManage && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--color-border)] pt-3">
              {all.returns?.crew ? <Lock aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-released-text)]" /> : <LockOpen aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-held-text)]" />}
              <span className="min-w-0 flex-1 basis-40 text-body text-[var(--color-text)]">{all.returns?.crew ? "Locked with a crew code" : "Open: no crew code"}</span>
              <Button variant="secondary" onClick={() => { setQrOpen(false); setSecurity(true); }}>QR security</Button>
              {pkg.status === "issued" && <Button variant="danger" onClick={() => { setQrOpen(false); void stopQr(); }}>Stop the QR on printed copies</Button>}
            </div>
          )}
        </FormSheet>
      )}
      <FormSheet open={security && canManage} onClose={() => setSecurity(false)} icon={Lock} title="QR security" size="lg" closeLabel="Done">
        <ReturnsSecurity projectId={projectId} all={all} onClose={() => setSecurity(false)} />
      </FormSheet>

      {/* The contents, in print order. */}
      <ol id="pb-contents" aria-label="What's in the package" className="rounded-lg border border-[var(--color-border)] divide-y divide-[var(--color-border)]">
        <CoverRow orgId={orgId} projectId={projectId} pkgKey={key} items={items} kit={kit} asset={asset} letterhead={coverLh ? coverLh.lh : undefined} letterheadFrom={coverLh?.from ?? null}
          withQr={pkg.status !== "draft"} contents={tocAfter !== null} canEdit={canManage && !filed} change={change} />
        <li className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12">
          <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0 max-sm:hidden" />
          <ListChecks aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] max-sm:hidden" />
          <span className="min-w-0 flex-1 basis-40">
            <span className="block text-reading text-[var(--color-text)]">Step-out</span>
            <span className="block text-caption text-[var(--color-text-muted)] tabular-nums">
              Page {soPages > 1 ? `2 to ${1 + soPages}` : "2"} · {soStarted ? `${soTotals.steps} step${soTotals.steps === 1 ? "" : "s"} · ${totalsWords(soTotals)}${pkg.stepOut?.updatedAt ? ` · saved ${when(pkg.stepOut.updatedAt, tz)}` : ""}` : "Not written yet: the job's steps, crew and hours, so the crew knows what to expect"}
            </span>
          </span>
          {/* Nothing to read and no right to write: no button (the line above says it isn't written).
              When writing it is the next job, the footer's main button carries it: not shown twice. */}
          {(soStarted || (canManage && !filed && next?.kind !== "stepout")) && <Button variant="secondary" onClick={() => setStepOutOpen(true)}>{soStarted ? (canManage && !filed ? "Edit" : "Open") : "Write the step-out"}</Button>}
        </li>
        {/* The bill of materials, where it belongs in the list: set up from here when the kit has none, added here when this package doesn't have it. */}
        {canManage && !filed && !kit.forms.some((f) => f.bom) && (
          <li className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)]">
            <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0 max-sm:hidden" />
            <ClipboardList aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] max-sm:hidden" />
            <span className="min-w-0 flex-1 basis-40"><span className="block text-reading text-[var(--color-text)]">Bill of materials</span>
              <span className="block text-caption text-[var(--color-text-muted)]">Not set up. Add your BOM sheet to the kit once and every package gets it, filled from the materials register.</span></span>
            <Button variant="secondary" onClick={() => onOpenKit("bom")}>Add your BOM sheet</Button>
          </li>
        )}
        {canManage && !filed && kit.forms.filter((f) => f.bom && !items.some((i) => i.formId === f.id)).map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)]">
            <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0 max-sm:hidden" />
            <ClipboardList aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] max-sm:hidden" />
            <span className="min-w-0 flex-1 basis-40"><span className="block text-reading text-[var(--color-text)]">{f.title}</span>
              <span className="block text-caption text-[var(--color-text-muted)]">In the kit, not in this package yet{bomLines ? `: ${bomLines.length} line${bomLines.length === 1 ? "" : "s"} in the materials register for it` : ""}.</span></span>
            <Button variant="secondary" onClick={() => void addForms([f.id])} disabled={!!busy}>Add it</Button>
          </li>
        ))}
        {tocAfter === null
          ? <Fixed icon={FileText} title="Contents" meta={`Page${tocN > 1 ? `s ${2 + soPages} to ${1 + soPages + tocN}` : ` ${2 + soPages}`} · every item below and the page it starts on`} />
          : tocAfter > 0 && <Fixed icon={FileText} title="Contents, continued" meta={`Page${tocN > 1 ? `s ${2 + soPages} to ${1 + soPages + tocN}` : ` ${2 + soPages}`} · the rest of the list from the cover`} />}
        {listed.map(({ it, i }, k) => {
          const menu: MoreItem[] = [
            { icon: <Eye aria-hidden className="w-4 h-4" />, label: it.kind === "drawing" ? "Open the drawing" : "Open it", onClick: () => void openItem(it) },
            ...(it.kind === "drawing" && it.documentId && it.libraryId ? [{ icon: <ExternalLink aria-hidden className="w-4 h-4" />, label: "Open it in the library", onClick: () => goOut(docHref({ id: it.documentId!, libraryId: it.libraryId! })) }] : []),
            ...(k > 0 ? [{ icon: <MoveUp aria-hidden className="w-4 h-4" />, label: "Move up", line: true, onClick: () => void move(it.id, listed[k - 1].it.id, it.title) }] : []),
            ...(k < listed.length - 1 ? [{ icon: <MoveDown aria-hidden className="w-4 h-4" />, label: "Move down", line: k === 0, onClick: () => void move(it.id, listed[k + 1].it.id, it.title) }] : []),
            // A long list on a phone: the ends in one tap (there is no drag there).
            ...(k > 1 ? [{ icon: <ArrowUpToLine aria-hidden className="w-4 h-4" />, label: "Move to the top", onClick: () => void move(it.id, listed[0].it.id, it.title) }] : []),
            ...(k < listed.length - 2 ? [{ icon: <ArrowDownToLine aria-hidden className="w-4 h-4" />, label: "Move to the bottom", onClick: () => void move(it.id, listed[listed.length - 1].it.id, it.title) }] : []),
            // Two at most on the cover: past that, one comes off first (on the cover row).
            ...(it.kind === "photo" && it.path && !kit.cover && coverPhotos(items).length < COVER_PHOTOS ? [{ icon: <FileImage aria-hidden className="w-4 h-4" />, label: "Put on the cover (one page fewer)", onClick: () => void toCover([it.id], it.title) }] : []),
            { icon: <Pencil aria-hidden className="w-4 h-4" />, label: "Rename", onClick: () => { setRenameTo(it.title); setRenaming(it.id); } },
            ...(it.kind === "form" && !it.ref ? [
              // (Printed and still blank: "Add the signed copy" on its row, or the big button, is the one way in; it offers both.)
              ...(pkg.status === "issued" && !it.signed ? [] : [
                { icon: <Camera aria-hidden className="w-4 h-4" />, label: it.signed ? "Rescan the signed copy" : "Scan the signed copy", line: true, onClick: () => camera.start({ for: "signed", id: it.id, title: it.title }) },
                { icon: <Upload aria-hidden className="w-4 h-4" />, label: "Upload the signed copy", onClick: () => { signedFor.current = it.id; signedIn.current?.click(); } },
              ]),
              ...(it.signed || it.history?.length ? [{ icon: <History aria-hidden className="w-4 h-4" />, label: `Copies (${(it.signed ? 1 : 0) + (it.history?.length ?? 0)} signed, and the blank)`, onClick: () => setCopiesOf(copiesOf === it.id ? null : it.id) }] : []),
              ...(it.signed ? [{ icon: <X aria-hidden className="w-4 h-4" />, label: "Back to the blank (the signed copy is kept)", onClick: () => void change("Putting the blank back", (p) => backToBlank(p, it.id)).then((ok) => { if (ok) setNote(`${it.title} is back to the blank. The signed copy is kept: Copies puts it back.`); }) }] : []),
            ] : []),
            // A drawing, file or photo: a newer or marked-up copy in its place
            // (the one in now is kept; Copies puts any of them back).
            ...(it.kind !== "form" && replaceable(it) && !(it.kind === "file" && it.signed && it.signed.path === it.path) ? [
              { icon: <Camera aria-hidden className="w-4 h-4" />, label: it.kind === "drawing" ? "Scan a marked-up copy in its place" : "Replace with a scan", line: true, onClick: () => camera.start({ for: "signed", id: it.id, title: it.title }) },
              { icon: <Upload aria-hidden className="w-4 h-4" />, label: it.kind === "drawing" ? "Upload a marked-up copy in its place" : "Replace with a file", onClick: () => { signedFor.current = it.id; signedIn.current?.click(); } },
              ...(it.signed || it.history?.length ? [{ icon: <History aria-hidden className="w-4 h-4" />, label: `Copies (${(it.signed ? 1 : 0) + (it.history?.length ?? 0)}, and the original)`, onClick: () => setCopiesOf(copiesOf === it.id ? null : it.id) }] : []),
              ...(it.signed ? [{ icon: <X aria-hidden className="w-4 h-4" />, label: "Back to the original (the copy is kept)", onClick: () => void change("Putting the original back", (p) => backToBlank(p, it.id)).then((ok) => { if (ok) setNote(`${it.title} is back to the original. The copy is kept: Copies puts it back.`); }) }] : []),
            ] : []),
            ...(asset && it.path && (it.kind === "file" || it.kind === "photo") ? [{ icon: <Library aria-hidden className="w-4 h-4" />, label: `File to ${asset.tag} for good`, line: true, onClick: () => setOffer({ ids: [it.id], auto: false }) }] : []),
          ];
          const Icon = it.kind === "drawing" ? FileText : it.kind === "photo" ? FileImage : FileStack;
          // Blank or signed: beside the name on a wide screen, under it on a phone (the name gets the room).
          // A copy that came in for a drawing, file or photo (not one that
          // came in as pages of its own).
          const copyIn = it.kind !== "form" && it.signed && !(it.kind === "file" && it.signed.path === it.path);
          const status = ((it.kind === "form" && !it.ref) || copyIn) && (
            <span className="inline-flex items-center gap-1.5 text-caption text-[var(--color-text-muted)]">
              <span aria-hidden className={`w-2 h-2 rounded-full ${it.signed ? "bg-[var(--state-released)]" : "bg-[var(--color-text-faint)]"}`} />
              {it.signed ? `${it.kind === "form" ? "Signed" : it.kind === "drawing" ? "Marked-up copy in" : "Newer copy in"}, ${when(it.signed.at, tz)}${it.signed.from ? ` (${it.signed.from.name})` : ""}` : it.fill && Object.values(it.fill).some((v) => v !== "" && v !== false) ? "Typed in, not signed yet" : "Blank"}{it.history?.length ? ` · ${it.history.length} earlier cop${it.history.length === 1 ? "y" : "ies"} kept` : ""}
            </span>
          );
          // Its bill of materials: changed right here (beside its name; on a phone, on a line of its own under the row).
          // And the same lines on the Materials tab, one tap away (the two are one list).
          const bomToggle = it.formId && bomForm.has(it.formId) && bomLines ? (
            <span className="flex flex-wrap items-center gap-x-3">
              {canManage && !filed && (
                <button type="button" onClick={() => setBomOpen((o) => (o === it.id ? null : it.id))} aria-expanded={bomOpen === it.id}
                  className="ui-press mt-0.5 -mx-2 px-2 inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] whitespace-nowrap">
                  {bomOpen === it.id ? <ChevronUp aria-hidden className="w-4 h-4" /> : <ListPlus aria-hidden className="w-4 h-4" />}
                  {bomOpen === it.id ? "Done changing the list" : bomLines.length ? "Add or change items" : "Add items"}
                </button>
              )}
              {pkg.wos.length > 0 && (
                <Link href={`/projects/${projectId}?tab=materials&wo=${encodeURIComponent(pkg.wos[0])}`} scroll={false}
                  onClick={(e) => { if (scanned) { e.preventDefault(); goOut(`/projects/${projectId}?tab=materials&wo=${encodeURIComponent(pkg.wos[0])}`); } }}
                  className="mt-0.5 inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
                  <ClipboardList aria-hidden className="w-4 h-4" />On the Materials tab
                </Link>
              )}
            </span>
          ) : null;
          const row = (
            <li key={it.id} data-pkg-item={it.id}
              draggable={canManage && !filed}
              onDragStart={() => setDrag(i)} onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i); }}
              onDrop={(e) => { e.preventDefault(); if (drag !== null && drag !== i && items[drag]) void move(items[drag].id, it.id, items[drag].title); setDrag(null); setOver(null); }}
              className={`flex items-center gap-2.5 max-sm:gap-1.5 px-2.5 max-sm:px-1.5 py-2 min-h-14 bg-[var(--color-surface)] ${bomToggle ? "max-sm:!border-b-0" : ""} ${drag === i ? "opacity-50" : ""} ${over === i && drag !== null && drag !== i ? "shadow-[inset_0_2px_0_var(--color-current)]" : ""}`}>
              {canManage && !filed && <GripVertical aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)] cursor-grab pointer-coarse:hidden" />}
              <span className="w-6 shrink-0 text-center text-caption tabular-nums text-[var(--color-text-muted)]">{k + 1}</span>
              {/* On a phone the line under the name says the kind; the name gets the room. */}
              <Icon aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] max-sm:hidden" />
              <span className="min-w-0 flex-1">
                {/* Its name opens it, by itself, to look at. */}
                <button type="button" onClick={() => void openItem(it)} disabled={!!busy} title={`Open ${it.title}`}
                  className="block max-w-full text-left text-reading text-[var(--color-text)] break-words sm:truncate hover:underline underline-offset-2 decoration-[var(--color-border-control)] pointer-coarse:min-h-11">{it.title}</button>
                <span className="block text-caption text-[var(--color-text-muted)]">
                  {it.formId && bomForm.has(it.formId) ? `Bill of materials, ${bomLines == null ? "reading the materials register" : `${bomLines.length} line${bomLines.length === 1 ? "" : "s"} from the materials register`}` : it.ref ? "Reference sheet, doesn't come back" : KIND_WORD[it.kind]}{it.kind === "drawing" && it.rev ? `, rev ${it.rev} when added (prints at the current one)` : ""}{it.pages ? ` · ${it.pages} page${it.pages === 1 ? "" : "s"}` : ""}{starts[i] != null ? ` · starts on page ${starts[i]}` : it.kind === "drawing" && it.pages == null ? (uncountable.has(it.id) ? " · its file can't be read, so its pages aren't counted" : " · counting its pages") : ""}
                </span>
                {status && <span className="block sm:hidden">{status}</span>}
                {/* Its blank is gone from the kit: said here, not first at Print. */}
                {it.kind === "form" && it.formId && !it.signed && !kit.forms.some((f) => f.id === it.formId) && (
                  <span className="block text-caption font-medium text-[var(--state-held-text)]">Its blank was taken out of the kit, so it can&apos;t print. Take it out, or put the sheet back in the kit.</span>
                )}
                {/* Out in the field and still blank: the way to put its signed copy in, on the row itself.
                    (The last blank one while the big button is the same job: the big button carries it.) */}
                {canManage && pkg.status === "issued" && it.kind === "form" && !it.ref && !it.signed && (next?.kind !== "signed" || formsOut > 1) && (
                  <button type="button" onClick={() => setSigning(it.id)} disabled={!!busy}
                    className="ui-press mt-0.5 -mx-2 px-2 inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)] whitespace-nowrap">
                    <Camera aria-hidden className="w-4 h-4" />Add the signed copy
                  </button>
                )}
                {it.formId && bomForm.has(it.formId) && bomLines && (bomStale.length > 0 && (pkg.status === "issued" || pkg.status === "approved") && pkg.issuedAt
                  ? <span className="block text-caption font-medium text-[var(--state-held-text)]">The materials register changed after it was printed ({bomStale.length} line{bomStale.length === 1 ? "" : "s"}). Print again so the crew has the list as it stands.</span>
                  : bomLines.length === 0 ? <span className="block text-caption text-[var(--color-text-muted)]">No lines in the materials register for {pkg.wos.length === 1 ? `WO ${pkg.wos[0]}` : "these work orders"} yet: it prints with the header filled and the rows blank.</span> : null)}
                {bomToggle && <span className="block max-sm:hidden">{bomToggle}</span>}
              </span>
              {status && <span className="shrink-0 max-sm:hidden">{status}</span>}
              {canManage && !filed && (
                // Out in one tap, right on its row; Undo is on the line over the footer.
                <button type="button" onClick={() => void remove(it)} disabled={!!busy} aria-label={`Take ${it.title} out of the package`} title="Take it out"
                  className="ui-press shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--state-overdue-text)] disabled:opacity-50">
                  <X aria-hidden className="w-4 h-4" />
                </button>
              )}
              {canManage && !filed && <MoreMenu items={menu} label={`${it.title}: more`} iconOnly triggerClass="shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]" />}
            </li>
          );
          // Its copies: the signed one in the package, the earlier ones
          // (newest first) and the blank. Any of them can go back in; none
          // is ever deleted from here.
          const copies = copiesOf === it.id && replaceable(it) && (it.signed || it.history?.length) ? (
            <li key={`${it.id}-copies`} className="px-2.5 max-sm:px-1.5 py-2.5 bg-[var(--color-surface-2)] grid gap-1.5">
              <div className="flex items-center gap-2">
                <History aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
                <span className="min-w-0 flex-1 text-body font-medium text-[var(--color-text)]">Copies of {it.title}</span>
                <button type="button" onClick={() => setCopiesOf(null)} aria-label={`Close the copies of ${it.title}`} title="Close"
                  className="ui-press shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface)] hover:text-[var(--color-text)]"><X aria-hidden className="w-4 h-4" /></button>
              </div>
              <ul className="grid gap-1">
                {[...(it.signed ? [{ c: it.signed, now: true }] : []), ...[...(it.history ?? [])].reverse().map((c) => ({ c, now: false }))].map(({ c, now }) => (
                  <li key={c.path} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-[var(--color-surface)] px-3 py-2">
                    <span className="min-w-0 flex-1 basis-48">
                      <span className="block text-body text-[var(--color-text)]">{c.from ? `From ${c.from.name}, ${c.from.company}` : c.by ? `Added by ${c.by}` : it.kind === "form" ? "Signed copy" : "Copy"}{now && <span className="font-semibold"> · in the package</span>}</span>
                      <span className="block text-caption text-[var(--color-text-muted)]">{when(c.at, tz)}{c.acceptedBy ? ` · accepted by ${c.acceptedBy}` : ""} · {c.pages} page{c.pages === 1 ? "" : "s"}</span>
                    </span>
                    <Button variant="ghost" onClick={() => void lookCopy(it.title, c)} disabled={!!busy}><Eye className="w-4 h-4" /> Look</Button>
                    {!now && <Button variant="secondary" onClick={() => void change("Putting that copy back", (p) => putCopyBack(p, it.id, c.path)).then((ok) => { if (ok) setNote(`The copy ${c.from ? `from ${c.from.name}` : "from " + when(c.at, tz)} is back in the package. The one it replaced is kept.`); })} disabled={!!busy}>Use this one</Button>}
                  </li>
                ))}
                <li className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-[var(--color-surface)] px-3 py-2">
                  <span className="min-w-0 flex-1 basis-48 text-body text-[var(--color-text)]">{it.kind === "form" ? "The blank" : it.kind === "drawing" ? "The drawing, at its current revision" : "The original"}{!it.signed && <span className="font-semibold"> · in the package</span>}</span>
                  {it.signed && <Button variant="secondary" onClick={() => void change(it.kind === "form" ? "Putting the blank back" : "Putting the original back", (p) => backToBlank(p, it.id)).then((ok) => { if (ok) setNote(`${it.title} is back to ${it.kind === "form" ? "the blank" : "the original"}. The copy is kept here.`); })} disabled={!!busy}>{it.kind === "form" ? "Use the blank" : "Use the original"}</Button>}
                </li>
              </ul>
            </li>
          ) : null;
          // Its bill of materials, changed right here: the Materials tab's add row and line form.
          const bomEdit = bomOpen === it.id && bomLines && canManage && !filed ? (
            <li key={`${it.id}-bom`} className="px-2.5 max-sm:px-1.5 py-3 bg-[var(--color-surface-2)]">
              <BomEditor orgId={orgId} projectId={projectId} wos={pkg.wos} phases={phases} actor={{ uid: uid ?? "", email: actorEmail ?? null }}
                lines={bomLines} onChanged={() => rereadRegister.current()} />
            </li>
          ) : null;
          const phoneToggle = bomToggle ? <li key={`${it.id}-bomtoggle`} className="sm:hidden pl-9 pr-1.5 pb-1.5 bg-[var(--color-surface)]">{bomToggle}</li> : null;
          const under = <>{phoneToggle}{copies}{bomEdit}</>;
          return copies || bomEdit || phoneToggle ? <React.Fragment key={it.id}>{row}{under}</React.Fragment> : row;
        })}
        {!listed.length && (
          <li className="px-3 py-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <span className="min-w-0 flex-1 basis-56 text-body text-[var(--color-text-muted)]">Nothing in it yet but its cover and step-out. {!canManage || filed ? "" : kit.forms.length ? "Add forms, drawings or files." : "The kit has no forms yet: add them once and every package gets the right ones."}</span>
            {/* (Add is in the footer, always in view: it isn't shown twice.) */}
          </li>
        )}
      </ol>
      <input ref={signedIn} type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = ""; const id = signedFor.current; signedFor.current = null;
        const it = items.find((x) => x.id === id);
        if (f && it) void f.arrayBuffer().then((b) => putSigned(it.id, it.title, new Uint8Array(b), f.type || "application/pdf", "app"));
      }} />

      {/* ── Sheets over the package: one thing at a time, each with its own button in view ── */}

      {/* Add: every way in, in one place; the one picked opens in the same sheet. */}
      <FormSheet open={!!adding} onClose={() => setAdding(null)} size={adding === "app" ? "lg" : "md"} icon={Plus}
        title={adding === "forms" ? "Forms from the kit" : adding === "app" ? "Drawings and documents" : "Add to the package"}
        subtitle={adding === "menu" ? "It goes at the end of the list. Move it after, from its row." : adding === "forms" ? "One tap adds it. Undo takes it back." : undefined}>
        {adding === "menu" && (
          <div className="grid gap-2">
            <AddWay icon={FileStack} title="Forms from the kit" meta={kitForms.length ? `${kitForms.length} not in this package yet` : kit.forms.length ? "Every kit form is already in it" : "The kit has no forms yet"} onClick={() => setAdding("forms")} />
            <AddWay icon={FileText} title="Drawings and documents" meta={asset ? `On file for ${asset.tag}, or search the library` : "Search the library"} onClick={() => setAdding("app")} />
            <AddWay icon={Upload} title="Files from this device" meta="PDF, JPEG or PNG" onClick={() => { setAdding(null); fileIn.current?.click(); }} />
            <AddWay icon={Camera} title="Scan pages" meta="With the camera: a sketch, a record, a marked-up sheet" onClick={() => { setAdding(null); camera.start({ for: "add" }); }} />
          </div>
        )}
        {/* What an add answers is said in the sheet (the package's own line is behind it). */}
        {adding && error && <ErrorNote compact title={error} />}
        {adding && adding !== "menu" && (
          <button type="button" onClick={() => setAdding("menu")} className="ui-press justify-self-start -ml-2 px-2 inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 rounded-lg text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]">
            <ChevronLeft aria-hidden className="w-4 h-4" />Every way to add
          </button>
        )}
        {adding === "forms" && (
          <AddForms kit={kit} group={group} inPkg={new Set(items.map((i) => i.formId).filter(Boolean) as string[])} busy={!!busy}
            onAdd={(id) => void addForms([id])}
            onTakeOut={(id) => { const it = items.find((i) => i.formId === id); if (it) void remove(it); }}
            onOpenKit={() => { setAdding(null); onOpenKit(); }} />
        )}
        {adding === "app" && (
          <AddFromApp orgId={orgId} asset={asset} failed={onFileFailed} onRetry={lookAssetAgain} assetMissing={group.find((x) => x.equipment)?.equipment ?? null} onFile={onFile} withheld={withheld}
            inPkg={inPkgDocs} onAdd={addFromApp} busy={busy} onOpenDoc={openDocFrom}
            onTakeOut={(docId) => { const it = items.find((i) => i.documentId === docId); if (it) void remove(it); }}
            onDeviceFiles={() => { setAdding(null); fileIn.current?.click(); }}
            onDone={() => setAdding(null)} />
        )}
      </FormSheet>

      {/* A scan to place: a signed copy swapped in, or something new, named. Closing it asks: it isn't saved yet. */}
      {scanned && (() => {
        const askThrow = () => void (async () => { if (await appConfirm({ title: "Throw this scan away?", message: "It isn't saved anywhere yet.", confirmLabel: "Throw it away", cancelLabel: "Keep it", tone: "danger" })) setScanned(null); })();
        return (
          <Modal onClose={askThrow} size="md" label="What did you scan?" dismissable={!busy}>
            <ModalHeader icon={Camera} title="What did you scan?" subtitle={`${scanned.pages} page${scanned.pages === 1 ? "" : "s"}, not in the package yet.`} onClose={askThrow} />
            <ModalBody className="grid grid-cols-[minmax(0,1fr)] gap-4">
              {error && <ErrorNote compact title={error} />}
              {scanned.other && <p className="text-body text-[var(--state-overdue-text)]">Its code is for another package (WO {scanned.other}). If it belongs there, scan it in that package.</p>}
              {replaceables.length > 0 && (
                <section className="grid gap-1.5">
                  <h3 className="text-body font-medium text-[var(--color-text)]">It takes the place of</h3>
                  {replaceables.map((f) => (
                    <Button key={f.id} variant="secondary" wrap className="justify-start text-left" disabled={!!busy}
                      onClick={() => void (async () => { if (await putSigned(f.id, f.title, scanned.pdf, "application/pdf", "scan")) setScanned(null); })()}>
                      {f.kind === "form" ? `The signed ${f.title}` : `${copyWord(f).one[0].toUpperCase()}${copyWord(f).one.slice(1)} of ${f.title}`}{f.signed ? " (the one in now is kept)" : ""}
                    </Button>
                  ))}
                </section>
              )}
              <form id="pb-scan-form" className="grid gap-2" onSubmit={(e) => {
                e.preventDefault();
                const t = scanName.trim();
                // (No name: said, and the box takes the cursor. Never a dead grey button.)
                if (!t) { setScanNameAsk(true); document.getElementById("pb-scan-name")?.focus(); return; }
                void addScan(scanned, t);
              }}>
                <label htmlFor="pb-scan-name" className={labelCls}>{replaceables.length ? "Or it's a new document, named" : "Name it"}</label>
                <input id="pb-scan-name" value={scanName} onChange={(e) => { setScanName(e.target.value); setScanNameAsk(false); }} placeholder="e.g. Torque record" className={fieldCls} autoComplete="off" aria-invalid={scanNameAsk || undefined} />
                {scanNameAsk && <p role="alert" className="text-body text-[var(--state-overdue-text)]">Name it first: the contents page lists it by this name.</p>}
                <div className="flex flex-wrap gap-1.5">
                  {SCAN_NAMES.map((n) => <button key={n} type="button" aria-pressed={scanName === n} onClick={() => { setScanName(n); setScanNameAsk(false); }} className="ui-chip">{n}</button>)}
                </div>
              </form>
            </ModalBody>
            <ModalFooter>
              <Button type="button" variant="ghost" onClick={askThrow} disabled={!!busy}>Throw it away</Button>
              <Button type="submit" form="pb-scan-form" loading={!!busy}><Plus aria-hidden className="w-4 h-4" /> Add as a new document</Button>
            </ModalFooter>
          </Modal>
        );
      })()}

      {/* A signed form: the blank ones, each with Scan and Upload. */}
      {signing && (() => {
        const forms = signing === "all" ? returnable.filter((f) => !f.signed) : returnable.filter((f) => f.id === signing);
        const one = forms.length === 1 ? forms[0] : null;
        return (
          <FormSheet open onClose={() => setSigning(null)} icon={Camera} title={one ? `The signed ${one.title}` : "Add a signed copy"}
            subtitle={one ? "It takes the blank's place. The blank is kept." : forms.length ? `${forms.length} still blank. Each signed copy takes its blank's place.` : undefined}>
            {!forms.length && <p className="text-body text-[var(--color-text)]">Every form has its signed copy.</p>}
            <ul className="grid gap-3">
              {forms.map((f) => (
                <li key={f.id} className="grid gap-1.5">
                  {!one && <span className="text-body font-medium text-[var(--color-text)] break-words">{f.title}</span>}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" onClick={() => { setSigning(null); camera.start({ for: "signed", id: f.id, title: f.title }); }}><Camera aria-hidden className="w-4 h-4" /> Scan it</Button>
                    <Button variant="secondary" onClick={() => { setSigning(null); signedFor.current = f.id; signedIn.current?.click(); }}><Upload aria-hidden className="w-4 h-4" /> Upload a file</Button>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-caption text-[var(--color-text-muted)]">The crew can also send it from the QR on the cover. It then waits here for your review.</p>
          </FormSheet>
        );
      })()}

      {/* Rename: a labelled box, Save and Cancel (it used to save when the box lost the cursor). */}
      {renaming && (() => {
        const it = items.find((x) => x.id === renaming);
        if (!it) return null;
        return (
          <FormSheet open onClose={() => setRenaming(null)} icon={Pencil} title="Rename" subtitle="How it's listed on the contents page." closeLabel="Cancel"
            action={<Button type="submit" form="pb-rename">Save</Button>}>
            <form id="pb-rename" className="grid gap-1.5" onSubmit={(e) => { e.preventDefault(); const v = renameTo.trim(); if (!v) { document.getElementById("pb-rename-to")?.focus(); return; } setRenaming(null); if (v !== it.title) void rename(it, v); }}>
              <label htmlFor="pb-rename-to" className={labelCls}>Name in the package</label>
              <input id="pb-rename-to" value={renameTo} onChange={(e) => setRenameTo(e.target.value)} className={fieldCls} autoComplete="off" aria-invalid={!renameTo.trim() || undefined} />
              {!renameTo.trim() && <p role="alert" className="text-body text-[var(--state-overdue-text)]">It needs a name.</p>}
              {it.kind === "drawing" && <p className="text-caption text-[var(--color-text-muted)]">Only its name in this package changes. The drawing keeps its number and title in the library.</p>}
            </form>
          </FormSheet>
        );
      })()}

      {/* A filed package's path, corrected (the PDF was moved or renamed on the drive). */}
      <FormSheet open={fixPath !== null} onClose={() => setFixPath(null)} icon={FolderOpen} title="Fix the path" subtitle="Where the filed PDF is now, if it was moved or renamed." closeLabel="Cancel"
        action={<Button type="submit" form="pb-fixpath">Save</Button>}>
        <form id="pb-fixpath" className="grid gap-1.5" onSubmit={(e) => {
          e.preventDefault();
          const v = (fixPath ?? "").trim();
          if (!v) { document.getElementById("pb-fixpath-to")?.focus(); return; }
          setFixPath(null);
          if (v !== pkg.filed?.path) void change("Saving the path", (p) => (p.filed ? { ...p, filed: { ...p.filed, path: v } } : p)).then((ok) => { if (ok) setNote("The path is updated."); });
        }}>
          <label htmlFor="pb-fixpath-to" className={labelCls}>Full path of the PDF</label>
          <input id="pb-fixpath-to" value={fixPath ?? ""} onChange={(e) => setFixPath(e.target.value)} className={fieldCls} spellCheck={false} autoComplete="off" />
          <p className="text-caption text-[var(--color-text-muted)]">Only the path the app keeps changes. The file itself isn&apos;t moved.</p>
        </form>
      </FormSheet>

      {/* Files to the equipment for good: its form in a sheet, its own button kept in view. */}
      {!stepOutOpen && filingPanel && asset && (offerOpen || !offer?.auto) && (
        <Modal onClose={() => { setOffer(null); setOfferOpen(false); }} size="lg" label={`File to ${asset.tag} for good`}>
          <ModalHeader icon={Library} title={`File to ${asset.tag} for good`} onClose={() => { setOffer(null); setOfferOpen(false); }} />
          <ModalBody className="grid grid-cols-[minmax(0,1fr)] gap-3"><InSheet>{React.cloneElement(filingPanel, { footer: filingFoot })}</InSheet></ModalBody>
          {/* Its buttons stand here (the form hands them over), so they never scroll away. */}
          <ModalFooter><div ref={setFilingFoot} className="contents" /></ModalFooter>
        </Modal>
      )}

      {filing && (
        <FileIt orgId={orgId} projectId={projectId} pkg={pkg} folder={all.folder ?? ""} actorEmail={actorEmail}
          build={() => build({ withQr: false, signed: true, filing: true })} onStep={setStep}
          onCancel={() => setFiling(false)} onDone={(words) => { setFiling(false); setUndo(null); setNote(words); sayPackagesChanged(projectId); }} />
      )}

      {/* A photo in the package, opened to look at. */}
      {photoOpen && (
        <Modal onClose={() => setPhotoOpen(null)} size="xl" label={photoOpen.title}>
          <ModalHeader icon={FileImage} title={photoOpen.title} onClose={() => setPhotoOpen(null)} />
          <ModalBody className="grid place-items-center">
            <SignedImg path={photoOpen.path} alt={photoOpen.title} className="max-w-full max-h-[70vh] object-contain rounded-md" placeholder={<span className="text-body text-[var(--color-text-muted)]">Opening the photo…</span>} />
          </ModalBody>
        </Modal>
      )}
      {camera.input}
      {scan && (
        <DocScanner open firstFile={scan.first} title={scan.for === "add" ? "Scan pages to add" : (() => { const t = items.find((i) => i.id === scan.id); return !t || t.kind === "form" ? `Scan the signed ${scan.title}` : `Scan ${copyWord(t).one} of ${scan.title}`; })()}
          mode={scan.for === "add" ? "color" : items.find((i) => i.id === scan.id)?.kind === "form" ? "bw" : items.find((i) => i.id === scan.id)?.kind === "photo" ? "photo" : "color"}
          onClose={() => setScan(null)}
          doneLabel={scan.for === "signed" ? () => "Put it in the package" : (k: number) => `Use ${k} page${k === 1 ? "" : "s"}`}
          onDone={(out) => {
            const s = scan; setScan(null);
            if (s.for === "signed") { void putSigned(s.id, s.title, out.pdf, "application/pdf", "scan").then((ok) => { if (!ok) keepScan(out); }); return; }
            // The code printed on a blank says which form it is: it goes in
            // that form's place at once (an earlier copy is kept, and Undo
            // puts it back); anything else is asked. (Dec 10: a form already
            // signed went in as extra pages instead of replacing it.)
            const m = out.qr ? /^pkgform:(.+):(it_[a-z0-9]+)$/.exec(out.qr) : null;
            const form = m && m[1] === key ? returnable.find((f) => f.id === m[2]) : undefined;
            if (form) {
              void putSigned(form.id, form.title, out.pdf, "application/pdf", "scan", `Its code says it's the ${form.title}.`).then((ok) => { if (!ok) keepScan(out); });
              return;
            }
            setScanName("");
            setScanned({ pdf: out.pdf, pages: out.pages, ...(m && m[1] !== key ? { other: m[1] } : {}) });
          }} />
      )}
    </Sheet>
    {/* Look up in a sheet (a phone, a narrow window): over the package, which stays as it is. */}
    {lookOpen && !docked && !stepOutOpen && (
      <LookUpSheet onClose={() => setLookOpen(null)}>
        <LookUp data={lookData} state={lookSt} onOpenDoc={openDocFrom} onDoor={goOut} focus={lookOpen.part} />
      </LookUpSheet>
    )}
    {stepOutOpen && (
          <StepOutEditor orgId={orgId} projectId={projectId} pkg={pkg} group={group}
            lookUp={{ data: lookData, state: lookSt, onOpenDoc: openDocFrom, onDoor: goOut }}
            inPackage={items.filter((i) => i.kind === "drawing").map((i) => ({ title: i.title, docId: i.documentId }))}
            drawings={items.filter((i) => i.kind === "drawing").map((i) => i.title)}
            known={{
              unit: soUnit, estimator: myName,
              // The package's first drawing, as the print names it. With none in the package yet, the one
              // drawing on file for the equipment: its drawing until someone says otherwise.
              drawing: drawingNames[0] ?? (canManage && !filed && !onFileFailed ? (() => { const d = oneDrawing(onFile, ownFolder); return d ? drawingNo(d) : undefined; })() : undefined),
              drawingInPackage: !!drawingNames[0],
              drawingChoices: [...drawingNames, ...(onFile ?? []).map(drawingNo)].filter(Boolean),
            }}
            drawingsHelp={canManage && !filed ? (
              <StepOutDrawings orgId={orgId} asset={asset} failed={onFileFailed} onRetry={lookAssetAgain}
                assetMissing={group.find((x) => x.equipment)?.equipment ?? null} onFile={onFile} withheld={withheld} ownFolder={ownFolder} inPkg={inPkgDocs}
                busy={busy} error={error} note={note} onAdd={addFromApp} onFiles={(fs) => void addFiles(fs)} onOpen={() => { setError(null); setNote(null); }} filing={filingPanel} onOpenDoc={openDocFrom} />
            ) : null}
            coverPhoto={(() => { const p = kit.cover ? null : coverPhotos(items)[0]; return p?.path ? { path: p.path, title: p.title } : null; })()}
            others={Object.values(all.packages ?? {}).filter((p) => p.key !== key).map((p) => p.stepOut)}
            like={likeStepOuts}
            meta={{ workspace, project: projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description ?? "", printedAt: new Date(), timeZone: tz }}
            projectType={ptype} actorEmail={actorEmail} canEdit={canManage && !filed} onClose={() => setStepOutOpen(false)}
            naming={naming ?? { list: craftsNow.list, from: craftsNow.from, canSite: false, siteHasOwn: !!kit.crafts?.list?.length, save: async () => undefined, useSite: async () => undefined }}
            nav={nav ? { ...nav, go: (k) => nav.go(k, { stepOut: true }) } : null} />
    )}
    </ModalCover.Provider>
    {/* A drawing or document, opened over all of it at its current revision (Back closes it). */}
    {openDoc && <DocInPlace docId={openDoc} onClose={closeDoc} />}
    {shown && <PackagePdfView key={shown.fileName + shown.mode} shown={shown} onClose={() => setShown(null)} primary={viewPrimary} secondary={viewSecondary}
      onPrinted={shown.mode === "print" ? () => printed(shown.drawings) : undefined}
      onMarks={shown.mode === "review" || shown.mode === "copy" || !canManage || filed ? undefined : (states, fills) => saveMarks(states, shown.anchors, fills)} />}
    </>
  );
}

/** The package's dialog: the app's one dialog shell (drawn over the whole
 *  page, Escape closes the top dialog only). */
/** Facts under a title, " · " between them, each kept whole: a narrow
 *  screen breaks the line between facts, never inside one. */
function SubLine({ parts }: { parts: React.ReactNode[] }) {
  const shown = parts.filter((x) => x !== null && x !== false && x !== undefined && x !== "");
  return <>{shown.map((x, i) => <React.Fragment key={i}><span className="inline-flex items-center whitespace-nowrap">{x}{i < shown.length - 1 ? <span aria-hidden className="ml-1.5">·</span> : null}</span>{i < shown.length - 1 ? " " : null}</React.Fragment>)}</>;
}

function Sheet({ title, sub, nav, onGo, navOff = false, band, footer, onClose, dismissable = true, onFiles, fileIn, aside = null, lookRow = null, children }: {
  title: React.ReactNode; sub?: React.ReactNode; footer?: React.ReactNode; onClose: () => void; dismissable?: boolean;
  /** What is read beside the list (Look up), on a screen wide enough for it. */
  aside?: React.ReactNode;
  /** On a narrower screen: the one row that opens it, under the title (it never scrolls away). */
  lookRow?: React.ReactNode;
  /** Its place in a walk through the packages: Previous and Next stand on the title row. */
  nav?: PackageNav | null;
  /** Open that package (after anything unplaced is dealt with). */
  onGo?: (key: string) => void;
  navOff?: boolean;
  /** What just happened and its Undo: pinned over the footer, never scrolled away. */
  band?: React.ReactNode;
  /** Files dropped, pasted or chosen from the computer anywhere on the package. */
  onFiles?: (files: File[]) => void;
  /** The package's file picker, for the Add menu. */
  fileIn?: React.Ref<HTMLInputElement>;
  children: React.ReactNode;
}) {
  return (
    // (A place someone works in for a long while: a stray click on the dimmed
    // edge doesn't close it. The X, Escape and Back do.)
    <Modal onClose={onClose} size={aside ? "split" : "xl"} dismissable={dismissable} outsideCloses={false} labelledBy="pb-title">
      <div className="pl-4 pr-3 sm:pl-6 sm:pr-5 pt-3 pb-2.5 border-b border-[var(--color-border)] shrink-0">
        <div className="flex items-start gap-0.5">
          <div className="flex-1 min-w-0 pr-1">
            <div className="text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)] truncate tabular-nums">
              {nav ? `Package ${nav.at} of ${nav.of}${nav.said ? ` · ${nav.said}` : ""}` : "Work package"}
            </div>
            <h2 id="pb-title" className="font-display text-section font-semibold text-[var(--color-text)] truncate">{title}</h2>
          </div>
          {nav && onGo && (
            <>
              <button type="button" className={ICON_BTN} disabled={navOff || !nav.prev} onClick={() => nav.prev && onGo(nav.prev.key)}
                aria-label={nav.prev ? `Previous package: ${nav.prev.label}` : "No package before this one"} title={nav.prev ? `Previous: ${nav.prev.label}` : "No package before this one"}><ChevronLeft aria-hidden className="w-5 h-5" /></button>
              <button type="button" className={ICON_BTN} disabled={navOff || !nav.next} onClick={() => nav.next && onGo(nav.next.key)}
                aria-label={nav.next ? `Next package: ${nav.next.label}` : "No package after this one"} title={nav.next ? `Next: ${nav.next.label}` : "No package after this one"}><ChevronRight aria-hidden className="w-5 h-5" /></button>
            </>
          )}
          <button type="button" onClick={onClose} aria-label="Close the package" title="Close" className={ICON_BTN}><X aria-hidden className="w-4 h-4" /></button>
        </div>
        {sub && <p className="mt-0.5 text-body text-[var(--color-text-muted)]">{sub}</p>}
        {lookRow && <div className="mt-1.5">{lookRow}</div>}
      </div>
      <div className="flex flex-1 min-h-0">
        {aside && <aside aria-label="Look up" className="w-[360px] shrink-0 overflow-y-auto custom-scrollbar border-r border-[var(--color-border)] bg-[var(--color-surface-2)]">{aside}</aside>}
        {/* Files from the computer drop anywhere on the package (rows dragged
            to reorder don't count: only files do). */}
        <DropZone variant="wrap" multiple accept="application/pdf,image/jpeg,image/png" kinds="PDF, JPEG or PNG"
          what="files to add to the package" disabled={!onFiles} inputRef={fileIn}
          letGo={(n) => (n === 1 ? "Let go to add it to the package" : `Let go to add ${n} files to the package`)}
          onFiles={(fs) => onFiles?.(fs)}
          className="px-4 sm:px-6 py-3 sm:py-4 grid grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto custom-scrollbar flex-1 min-w-0 min-h-0 content-start">
          {children}
        </DropZone>
      </div>
      {band && <div className="pl-4 pr-2 sm:pl-6 sm:pr-4 border-t border-[var(--color-border)] shrink-0">{band}</div>}
      {footer && <div className="px-4 sm:px-6 py-2.5 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] sm:rounded-b-xl flex items-center gap-2 pb-[max(0.625rem,env(safe-area-inset-bottom))] shrink-0">{footer}</div>}
    </Modal>
  );
}

/** The package's parts in the order it's built: done ones checked, the one
 *  the main button is about marked. Each jumps to its part. Five fit across
 *  a 320 px phone (short words, the count under each). */
function PartsStrip({ parts, onGo }: { parts: StripPart[]; onGo: (id: StripPart["id"]) => void }) {
  return (
    <nav aria-label="The package's parts">
      <ol className="grid gap-1 sm:gap-2" style={{ gridTemplateColumns: `repeat(${parts.length}, minmax(0, 1fr))` }}>
        {parts.map((x, i) => (
          <li key={x.id} className="min-w-0">
            <button type="button" onClick={() => onGo(x.id)} aria-current={x.here ? "step" : undefined} title={`${x.title}: ${x.meta}`}
              className={`ui-press w-full h-full min-h-12 rounded-lg border px-0.5 sm:px-2.5 py-1.5 grid justify-items-center sm:justify-items-start sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center gap-x-2 gap-y-0.5 text-center sm:text-left hover:bg-[var(--color-surface-2)] ${x.here ? "border-[var(--color-current)] ring-1 ring-[var(--color-current)]" : "border-[var(--color-border)]"}`}>
              <span aria-hidden className={`w-5 h-5 sm:w-6 sm:h-6 shrink-0 rounded-full grid place-items-center text-caption font-semibold tabular-nums sm:row-span-2 ${x.done ? "bg-[var(--state-released)] text-white" : x.here ? "bg-[var(--color-current)] text-white" : "border border-[var(--color-border-strong)] text-[var(--color-text-muted)]"}`}>
                {x.done ? <Check className="w-3 h-3 sm:w-3.5 sm:h-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0 max-w-full block text-caption sm:text-body font-semibold max-sm:tracking-tight text-[var(--color-text)] truncate">{x.title}</span>
              <span className="min-w-0 max-w-full block text-caption text-[var(--color-text-muted)] truncate max-sm:hidden">{x.done ? <span className="sr-only">Done: </span> : null}{x.meta}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** One way to add, in the Add sheet: a whole-row button that says what it brings in. */
function AddWay({ icon: Icon, title, meta, onClick }: { icon: React.ComponentType<{ className?: string }>; title: string; meta: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick}
      className="ui-press w-full text-left rounded-lg border border-[var(--color-border-strong)] px-3 py-2.5 min-h-14 flex items-center gap-3 hover:bg-[var(--color-surface-2)]">
      <Icon aria-hidden className="w-5 h-5 shrink-0 text-[var(--color-text-muted)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-reading font-medium text-[var(--color-text)]">{title}</span>
        <span className="block text-caption text-[var(--color-text-muted)]">{meta}</span>
      </span>
      <ChevronRight aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
    </button>
  );
}

function Fixed({ icon: Icon, title, meta }: { icon: React.ComponentType<{ className?: string }>; title: string; meta: string }) {
  return (
    <li className="flex items-center gap-2.5 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)]">
      <span className="w-4 shrink-0 pointer-coarse:hidden" />
      <span className="w-6 shrink-0" />
      <Icon aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
      <span className="min-w-0 flex-1">
        <span className="block text-reading text-[var(--color-text)]">{title}</span>
        <span className="block text-caption text-[var(--color-text-muted)]">{meta}</span>
      </span>
    </li>
  );
}

/** Kit forms, one tap each: the ones this equipment gets first, then the
 *  rest of the kit. A row says what it is (who it's for, its pages, whether
 *  it comes back signed), and a form just added can be taken straight back. */
function AddForms({ kit, group, inPkg, busy, onAdd, onTakeOut, onOpenKit }: {
  kit: PackageKit; group: ScopeWO[]; inPkg: Set<string>; busy: boolean;
  onAdd: (id: string) => void; onTakeOut: (id: string) => void; onOpenKit: () => void;
}) {
  // Added while this sheet is open: those rows offer Take it out.
  const [added, setAdded] = useState<Set<string>>(new Set());
  if (!kit.forms.length) {
    return (
      <div className="grid gap-2 justify-items-start">
        <p className="text-body text-[var(--color-text)]">The kit has no forms yet. Upload them once (checklists, test sheets, closure forms) and every package gets the right ones for its equipment.</p>
        <Button variant="secondary" onClick={onOpenKit}><Settings2 aria-hidden className="w-4 h-4" /> Open the kit</Button>
      </div>
    );
  }
  const mine = new Set(formsFor(kit, group).map((f) => f.id));
  const parts = [
    { title: "For this equipment", rows: kit.forms.filter((f) => mine.has(f.id)) },
    { title: mine.size ? "The rest of the kit" : "Kit forms", rows: kit.forms.filter((f) => !mine.has(f.id)) },
  ].filter((p) => p.rows.length);
  return (
    <div className="grid gap-4">
      {parts.map((part) => (
        <section key={part.title} className="grid gap-1">
          <h3 className="text-body font-medium text-[var(--color-text-muted)]">{part.title}</h3>
          <ul className="grid divide-y divide-[var(--color-border)] border-y border-[var(--color-border)]">
            {part.rows.map((f) => {
              const has = inPkg.has(f.id);
              const facts = [f.bom ? "Bill of materials, filled from the Materials tab" : null, f.for.length ? `For ${f.for.join(", ")}` : "Every package", `${f.pages} page${f.pages === 1 ? "" : "s"}`, f.returns === false ? null : "comes back signed"].filter(Boolean).join(" · ");
              return (
                <li key={f.id} className="flex items-center gap-2 py-1.5 min-h-14">
                  <span className="min-w-0 flex-1">
                    <span className="block text-reading text-[var(--color-text)] break-words">{f.title}</span>
                    <span className="block text-caption text-[var(--color-text-muted)]">{facts}</span>
                  </span>
                  {has && added.has(f.id)
                    ? <Button variant="ghost" disabled={busy} onClick={() => { setAdded((s) => { const n = new Set(s); n.delete(f.id); return n; }); onTakeOut(f.id); }}><Undo2 aria-hidden className="w-4 h-4" /> Take it out</Button>
                    : has ? <span className="shrink-0 px-2 inline-flex items-center gap-1 text-body text-[var(--color-text-muted)]"><Check aria-hidden className="w-4 h-4 text-[var(--state-released)]" />In it</span>
                    : <Button variant="secondary" disabled={busy} aria-label={`Add ${f.title}`} onClick={() => { setAdded((s) => new Set(s).add(f.id)); onAdd(f.id); }}><Plus aria-hidden className="w-4 h-4" /> Add</Button>}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
      <p className="text-caption text-[var(--color-text-muted)]">A form that isn&apos;t here yet goes in the kit once, then every package can use it. <button type="button" onClick={onOpenKit} className="ui-hit font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2">Open the kit</button></p>
    </div>
  );
}

/** The last folder name in a typed path ("\\\\server\\share\\Packages" → "packages"). */
const lastFolder = (path: string) => path.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop()?.trim().toLowerCase() ?? "";

/** Filing: the finished PDF into the project's network folder, and the app
 *  keeps its path. The working copies stay until they're deleted from the
 *  filed package itself, so one filed too soon can be opened again. */
function FileIt({ orgId, projectId, pkg, folder, actorEmail, build, onStep, onCancel, onDone }: {
  orgId: string; projectId: string; pkg: WoPackage; folder: string; actorEmail?: string;
  build: () => Promise<{ pdf: Uint8Array; pages: number; fileName: string; problems: string[] }>;
  onStep: (s: string | null) => void; onCancel: () => void; onDone: (words: string) => void;
}) {
  const st = packageStage(pkg);
  const [path, setPath] = useState(folder);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // A field left empty: asked for by the field, in plain words.
  const [ask, setAsk] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{ fileName: string; pages: number; bytes: number; leftOut: string[] } | null>(null);
  const direct = canWriteToFolder();
  useEffect(() => { void rememberedFolderName(projectId).then(setPicked); }, [projectId]);
  const fileName = useMemo(() => `${pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : "Package"} - ${pkg.equipment}.pdf`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 150), [pkg]);

  const record = async (how: "folder" | "download", pages: number, bytes: number, name: string, leftOut: string[]) => {
    const at = new Date().toISOString();
    const full = joinPath(path, name);
    await updatePackages(orgId, projectId, (all) => ({ ...all, folder: path.trim() || all.folder, packages: { ...all.packages, [pkg.key]: { ...all.packages[pkg.key], status: "filed", filed: { path: full, at, by: actorEmail ?? "", pages, bytes, how }, updatedAt: at } } }));
    onDone(`Filed to ${full}.${leftOut.length ? ` Left out of the PDF: ${leftOut.join("; ")}.` : ""} Its working copies are kept, so it can be reopened.`);
  };
  // No path: said at the box, and the box takes the cursor (never a dead grey button).
  const needPath = () => {
    if (path.trim()) return false;
    setAsk("Type the folder's path first: it's how the app (and anyone after you) finds the PDF.");
    document.getElementById("pb-folder")?.focus();
    return true;
  };

  const saveDirect = async (pickNew: boolean) => {
    if (needPath()) return;
    setErr(null);
    try {
      // The folder first, while the click still counts (the browser asks).
      const dir = await projectFolder(projectId, { pickNew });
      if (!dir) { setErr("No folder was picked. Pick the folder, or download the PDF and move it there yourself."); return; }
      setPicked(dir.name);
      // The app keeps the typed path, so it has to lead to the folder picked.
      const typed = lastFolder(path);
      if (typed && dir.name.toLowerCase() !== typed && !(await appConfirm({
        title: `Save the PDF in "${dir.name}"?`,
        message: `The path ends in "${path.trim().replace(/[\\/]+$/, "").split(/[\\/]/).pop()}", and the folder picked is "${dir.name}". The app keeps the path, so it should lead to where the PDF is saved.`,
        confirmLabel: `Save it in "${dir.name}"`, cancelLabel: "Go back",
      }))) return;
      setBusy("Building the PDF");
      const b = await build();
      setBusy("Saving it in the folder"); onStep("Saving it in the folder");
      await writeToFolder(dir, fileName, b.pdf);
      setBusy("Marking it filed");
      await record("folder", b.pages, b.pdf.byteLength, fileName, b.problems);
    } catch (e) { setErr(sayError(e)); }
    finally { setBusy(null); onStep(null); }
  };
  const saveDownload = async () => {
    if (needPath()) return;
    setErr(null); setBusy("Building the PDF");
    try {
      const b = await build();
      download(b.pdf, fileName);
      setDownloaded({ fileName, pages: b.pages, bytes: b.pdf.byteLength, leftOut: b.problems });
    } catch (e) { setErr(sayError(e)); }
    finally { setBusy(null); onStep(null); }
  };
  const confirmMoved = async () => {
    if (!downloaded || needPath()) return;
    setErr(null); setBusy("Marking it filed");
    try { await record("download", downloaded.pages, downloaded.bytes, downloaded.fileName, downloaded.leftOut); }
    catch (e) { setErr(sayError(e)); }
    finally { setBusy(null); }
  };
  const close = () => { if (!busy) onCancel(); };

  return (
    <Modal onClose={close} size="md" label="File it to the network drive" dismissable={!busy}>
      <ModalHeader icon={FolderOpen} title="File it to the network drive" onClose={close}
        subtitle={st.forms ? `The finished PDF, ${st.signed} of ${st.forms} form${st.forms === 1 ? "" : "s"} signed${st.signed < st.forms ? ". A blank prints where a signed copy is missing." : "."}` : "The finished PDF, as it stands now."} />
      <ModalBody className="grid grid-cols-[minmax(0,1fr)] gap-3">
        <div className="grid gap-1.5">
          <label htmlFor="pb-folder" className={labelCls}>Network folder</label>
          <input id="pb-folder" value={path} onChange={(e) => { setPath(e.target.value); setErr(null); setAsk(null); }} placeholder="e.g. \\server\share\Packages" className={fieldCls} spellCheck={false} autoComplete="off" disabled={!!busy}
            aria-invalid={!!ask} aria-describedby={ask ? "pb-folder-ask" : undefined} />
          {/* What's missing, by the field it's missing from (not an error to retry). */}
          {ask && <p id="pb-folder-ask" role="alert" className="text-body font-medium text-[var(--state-overdue-text)]">{ask}</p>}
          <p className="text-caption text-[var(--color-text-muted)] break-all">Saved as <code>{joinPath(path || "…", fileName)}</code></p>
          {folder && path.trim() === folder.trim() && <p className="text-caption text-[var(--color-text-muted)]">The folder this project&apos;s packages were filed to last.</p>}
        </div>
        {err && <ErrorNote title={err} />}
        {downloaded ? (
          <p className="text-body text-[var(--color-text)]">It downloaded as <b className="break-all">{downloaded.fileName}</b>. Move it into that folder, then say so below. Until then it stays printed, not filed.</p>
        ) : direct ? (
          <p className="text-caption text-[var(--color-text-muted)]">{picked ? `This computer remembers the folder "${picked}". ` : "The browser asks which folder: pick the one at the path above (a mapped drive works). "}The app keeps the path. The photos, files and signed scans stay until you delete them from the filed package.</p>
        ) : (
          <p className="text-caption text-[var(--color-text-muted)]">This browser can&apos;t write into a folder itself (Chrome and Edge can), so the PDF downloads and you move it there. The photos, files and signed scans stay until you delete them from the filed package.</p>
        )}
      </ModalBody>
      <ModalFooter>
        <Button type="button" variant="ghost" onClick={close} disabled={!!busy}>{downloaded ? "Not yet" : "Cancel"}</Button>
        {downloaded ? <Button onClick={() => void confirmMoved()} loading={!!busy}><Check aria-hidden className="w-4 h-4" /> It&apos;s in the folder</Button>
          : direct ? (
            <>
              {picked && <Button variant="secondary" onClick={() => void saveDirect(true)} disabled={!!busy}>Another folder</Button>}
              <Button onClick={() => void saveDirect(false)} loading={!!busy} wrap><FolderOpen aria-hidden className="w-4 h-4" /> {busy ?? (picked ? `Save in "${picked}"` : "Pick the folder and save")}</Button>
            </>
          ) : <Button onClick={() => void saveDownload()} loading={!!busy}><ArrowDownToLine aria-hidden className="w-4 h-4" /> {busy ?? "Download the PDF"}</Button>}
      </ModalFooter>
    </Modal>
  );
}
