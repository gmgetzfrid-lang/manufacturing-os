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
// One main button, by where it stands: Approve → Print for the field →
// File it. Printing puts the package's own QR on the cover: crews check the
// drawings are current, and send signed forms back by scanning them. A
// signed form takes its blank's place. Filing writes the finished PDF to
// the project's network folder and keeps only the path.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Camera, Check, ClipboardList, ClipboardCopy, Clock, FileImage, FileStack, FileText, FolderOpen, GripVertical, Library, Link2,
  ChevronUp, ListChecks, ListPlus, Lock, LockOpen, MoveDown, MoveUp, Pencil, Plus, Printer, Upload, X, Eye, History, Undo2,
} from "lucide-react";
import StepOutEditor from "@/components/projects/packages/StepOutEditor";
import PackageNavBar from "@/components/projects/packages/PackageNavBar";
import type { PackageNav } from "@/lib/woPackages";
import { craftsInForce, stepOutShown, stepOutStarted, stepOutTotals, stepOutWithDefaults, totalsWords, type CraftName } from "@/lib/stepOut";
import type { CrewNaming } from "@/components/projects/packages/CrewNames";
import { useRole } from "@/components/providers/RoleContext";
import { useProjectType } from "@/lib/shiftTimesStore";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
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
  setFills, updateKit, updatePackage, updatePackages, type PackageKit, type PendingReturn, type PkgItem, type ProjectPackages, type SignedCopy, type WoPackage,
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
const SCAN_NAMES = ["Inspection photos", "Torque record", "Hydro test chart", "Punch list", "Material certs", "Field sketch"];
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

export default function PackageBuilder({
  orgId, projectId, projectName, workspace, logoUrl, tz, uid, actorEmail, phases = NO_PHASES, canManage, group, pkgKey, listChange = null, kit, all, onClose, onMarkScope, onOpenKit, onKit, nav, openStepOut = false,
  reviewId = null, onReviewShown,
}: {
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
  const [adding, setAdding] = useState<null | "forms" | "app">(null);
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
  // The item just taken out, kept for Undo where it was. Its stored file is
  // deleted only once Undo is gone (time up, another take-out, another
  // package or the window closed), so Undo always gets the real thing back.
  const [out, setOut] = useState<{ it: PkgItem; at: number; key: string } | null>(null);
  const outNow = useRef(out);
  useEffect(() => { outNow.current = out; }, [out]);
  // Undo lasts a while, then the file goes for good.
  useEffect(() => {
    if (!out) return;
    const t = window.setTimeout(() => { purge(out.it); setOut(null); }, 30_000);
    return () => window.clearTimeout(t);
  }, [out]);
  // Moving to another package or closing: no Undo left, so the file goes.
  useEffect(() => {
    if (outNow.current && outNow.current.key !== key) { purge(outNow.current.it); setOut(null); }
  }, [key]);
  useEffect(() => () => { if (outNow.current) purge(outNow.current.it); }, []);
  const [scan, setScan] = useState<null | (({ for: "add" } | { for: "signed"; id: string; title: string }) & { first?: File })>(null);
  // The first tap on a Scan row opens the phone's camera itself; the photo is the scanner's first page (components/scan/useScanStart).
  const camera = useScanStart<{ for: "add" } | { for: "signed"; id: string; title: string }>((what, first) => setScan({ ...what, first }));
  // A scan back from "Scan pages" whose code didn't say which form it is: asked.
  const [scanned, setScanned] = useState<null | { pdf: Uint8Array; pages: number; other?: string }>(null);
  const [scanName, setScanName] = useState("");
  const [filing, setFiling] = useState(false);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const [code, setCode] = useState<string | null>(null);
  // The short code printed under the cover QR, typed in on a computer at <site>/r.
  const [desk, setDesk] = useState<string | null>(null);
  // The project's QR security (crew code), opened by the package's QR line.
  const [security, setSecurity] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);
  const signedIn = useRef<HTMLInputElement>(null);
  // The project's letterhead: the cover is printed on it.
  const coverLh = useLetterheadFor(orgId, projectId);
  // The materials register, for the bill of materials (its lines, its pages, and what changed since printing).
  const hasBom = kit.forms.some((f) => f.bom);
  const [register, setRegister] = useState<Material[] | null>(null);
  useEffect(() => {
    if (!hasBom) return;
    let on = true;
    const read = (fresh: boolean | "now" = false) => void registerOf(projectId, fresh).then((rows) => { if (on) setRegister(rows); }, () => { if (on) setRegister((o) => o ?? []); });
    read();
    rereadRegister.current = () => read("now");
    // Back on the tab after changing the register elsewhere: read it again.
    const again = () => { if (document.visibilityState === "visible") read(true); };
    document.addEventListener("visibilitychange", again);
    // A line saved anywhere (the Materials tab, another browser tab): the list here follows.
    let soon = 0;
    const stop = onMaterialsChanged((id) => { if (id !== projectId) return; window.clearTimeout(soon); soon = window.setTimeout(() => read(true), 250); });
    return () => { on = false; rereadRegister.current = () => {}; document.removeEventListener("visibilitychange", again); stop(); window.clearTimeout(soon); };
  }, [hasBom, projectId]);
  // A line added or changed on the package's bill of materials: read it again at once.
  const rereadRegister = useRef<() => void>(() => {});
  // The bill of materials item whose lines are open to change.
  const [bomOpen, setBomOpen] = useState<string | null>(null);
  // Opened from the Materials tab ("In its package", &bom=1): its bill of materials open and in view.
  const askedBom = useRef(typeof window !== "undefined" && new URLSearchParams(window.location.search).has("bom"));
  useEffect(() => {
    if (!askedBom.current || !pkg) return;
    const bomIds = new Set(kit.forms.filter((f) => f.bom).map((f) => f.id));
    const it = pkg.items.find((x) => x.formId && bomIds.has(x.formId));
    askedBom.current = false;
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete("bom");
      window.history.replaceState(window.history.state, "", u.href);
    } catch { /* a convenience */ }
    if (!it) return;
    if (canManage && pkg.status !== "filed") setBomOpen(it.id);
    window.setTimeout(() => document.querySelector(`[data-pkg-item="${CSS.escape(it.id)}"]`)?.scrollIntoView({ block: "start", behavior: "smooth" }), 300);
  }, [pkg, kit, canManage]);
  const signedFor = useRef<string | null>(null);

  // A package that isn't there yet is drafted from the kit as it opens:
  // the forms its equipment gets, ready to check.
  const drafting = useRef(false);
  useEffect(() => {
    if (pkg || drafting.current || !canManage) return;
    drafting.current = true;
    void (async () => {
      try {
        await updatePackages(orgId, projectId, (p) => (p.packages[key] ? p : { ...p, packages: { ...p.packages, [key]: draftPackage(group, kit, undefined, key) } }));
        sayPackagesChanged(projectId);
        // The scope's mark follows (the package is on screen already).
        void Promise.resolve(onMarkScope("drafted")).catch(() => undefined);
      } catch (e) { setError(sayError(e)); }
    })();
  }, [pkg, canManage, orgId, projectId, key, group, kit, onMarkScope]);

  // The package's own page (its QR), once it has been printed.
  const codeState = pkg && (pkg.status === "issued" || pkg.status === "approved") ? `${pkg.status}|${pkg.qrVersion ?? 1}` : null;
  useEffect(() => {
    if (!codeState) return;
    let on = true;
    packageCodesWithDesk(projectId, [key]).then((c) => { if (on) { setCode(c.codes[key] ?? null); setDesk(c.desk[key] ?? null); } }, () => undefined);
    return () => { on = false; };
  }, [codeState, projectId, key]);

  const change = useCallback(async (words: string, fn: (p: WoPackage) => WoPackage): Promise<boolean> => {
    setBusy(words); setError(null); setNote(null); setUndo(null); setCoverOffer(null);
    if (pkg) { try { setMine({ key, pkg: fn(pkg) }); } catch { /* the save says why */ } }
    flying.current += 1;
    try {
      const next = await updatePackage(orgId, projectId, key, fn);
      const wrote = next.packages[key];
      if (wrote) setLanded({ key, pkg: wrote });
      sayPackagesChanged(projectId);
      return true;
    } catch (e) { setMine(null); setError(sayError(e)); return false; }
    finally {
      flying.current -= 1;
      if (flying.current === 0) { setMine(null); setBusy(null); }
    }
  }, [orgId, projectId, key, pkg]);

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
  const [stepOutOpen, setStepOutOpen] = useState(openStepOut);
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

  const navBar = nav ? <PackageNavBar nav={nav} disabled={!!busy} onGo={(to) => nav.go(to.key)} /> : null;

  if (!pkg) {
    return (
      <Sheet onClose={onClose} nav={navBar} title={group.some((x) => /^\d/.test(x.wo)) ? `WO ${group.map((x) => x.wo).join(", ")}` : group[0].what} sub={canManage ? "Drafting the package from the kit…" : "No package has been built for this work yet."}>
        {error && <ErrorNote title={error} />}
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
  // Undo sits where the item was: before the row now in its place, or last.
  const undoAt = out && out.key === key ? (listed.find((x) => x.i >= out.at)?.i ?? null) : null;
  const outRow = out && out.key === key ? (
    <li key="taken-out" role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)] text-body">
      <span className="min-w-0 flex-1 basis-48 text-[var(--color-text)]"><b className="font-medium break-words">{out.it.title}</b> is out of the package.</span>
      <Button variant="secondary" onClick={() => void undoOut()} disabled={!!busy}>Undo</Button>
    </li>
  ) : null;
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
    setBusy("Adding files"); setError(null);
    try {
      const added: PkgItem[] = [];
      for (const f of Array.from(files)) {
        const mime = f.type || (/\.pdf$/i.test(f.name) ? "application/pdf" : "");
        if (!/^(application\/pdf|image\/(jpeg|png))$/.test(mime)) { setError(`${f.name}: add a PDF, JPEG or PNG.`); continue; }
        const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
        const path = packageFilePath(orgId, projectId, key, ext);
        await uploadToPath(f, path, { contentType: mime });
        const pages = await pagesOf(new Uint8Array(await f.arrayBuffer()), mime);
        added.push({ id: newItemId(), kind: mime.startsWith("image/") ? "photo" : "file", title: f.name.replace(/\.[a-z0-9]+$/i, ""), path, mime, pages });
      }
      if (added.length) await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: [...p.items, ...added] }));
      sayPackagesChanged(projectId);
      offerFiling(added.map((a) => a.id), stepOutOpen);
      // From the step-out (the builder is behind it): said where it was asked.
      if (stepOutOpen && added.length) setNote(`${added.length === 1 ? `${added[0].title} is` : `${added.length} files are`} in the package.`);
      // A photo dropped on the package (not on the cover row) is a page; the cover is a tap away.
      const room = kit.cover ? 0 : COVER_PHOTOS - coverPhotos(items).length;
      const photos = added.filter((a) => a.kind === "photo").map((a) => a.id).slice(0, Math.max(0, room));
      setCoverOffer(photos.length ? photos : null);
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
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
  const putSigned = async (id: string, title: string, bytes: Uint8Array, mime: string, via: "app" | "scan", said?: string) => {
    const target = items.find((i) => i.id === id);
    const word = copyWord(target ?? { kind: "form" });
    setBusy(`Putting in ${word.the} of ${title}`); setError(null);
    try {
      const ext = mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : "jpg";
      const path = packageFilePath(orgId, projectId, key, ext);
      await uploadToPath(new Blob([bytes as BlobPart], { type: mime }), path, { contentType: mime });
      const pages = await pagesOf(bytes, mime);
      let had: string | null = null;
      await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: p.items.map((i) => { if (i.id !== id) return i; had = i.signed?.path ?? null; return { ...i, signed: { path, pages, at: new Date().toISOString(), by: actorEmail ?? "", via, mime }, history: i.signed ? [...(i.history ?? []), i.signed] : i.history }; }) }));
      sayPackagesChanged(projectId);
      const kind = target?.kind ?? "form";
      const was = had ? "the earlier copy (kept)" : kind === "form" ? "the blank" : kind === "drawing" ? "the drawing" : "the original";
      setNote(`${said ? `${said} ` : ""}${kind === "form" ? `The signed ${title}` : `${word.the[0].toUpperCase()}${word.the.slice(1)} of ${title}`} is in, in place of ${was}.${kind === "drawing" ? " A print for the field still has the drawing at its current revision." : ""}`);
      const before = had;
      setUndo({ label: "Undo", run: async () => {
        if (!(await change("Putting it back", (p) => putCopyBack(p, id, before)))) return;
        setNote(`${title} has ${before ? "the earlier copy" : was} again. The copy you put in is kept under Copies.`);
      } });
    } catch (e) { setError(sayError(e)); }
    finally { setBusy(null); }
  };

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
    setUndo({ label: "Undo", run: async () => {
      if (!(await change("Putting the marks back", (p) => ({ ...p, markups: { ...before, ...(p.markups ?? {}) } })))) return;
      setNote("The marks are back.");
    } });
  };
  const approve = async () => {
    // Approving is looking: what the list changed is no longer news.
    await change("Approving", (p) => ({ ...withoutListChange(p), status: "approved", approvedAt: new Date().toISOString(), approvedBy: actorEmail }));
    await onMarkScope("approved").catch(() => undefined);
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
    setUndo({ label: "Undo", run: async () => {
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
    await change("Stopping the QR", (p) => ({ ...p, qrVersion: (p.qrVersion ?? 1) + 1 }));
    setCode(null); setDesk(null);
    setNote("The QR on copies printed before now is stopped. Print the package again for a working QR.");
  };

  // The field copy was printed or saved: the package is out in the field.
  const printed = async (drawings: Built["drawings"]) => {
    try {
      await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: withDrawings(p.items, drawings), status: p.status === "filed" ? p.status : "issued", issuedAt: new Date().toISOString(), issuedBy: actorEmail }));
      sayPackagesChanged(projectId);
      setNote(`Marked printed.${drawings.length ? ` ${drawings.length} drawing${drawings.length === 1 ? " was" : "s were"} printed at a newer revision than when ${drawings.length === 1 ? "it was" : "they were"} added.` : ""}`);
    } catch (e) { setError(sayError(e)); }
  };

  // One tap, no question: it comes out at once and Undo puts it back where it was.
  const remove = async (it: PkgItem, at: number) => {
    const before = outNow.current;
    if (!(await change("Taking it out", (p) => ({ ...p, items: p.items.filter((i) => i.id !== it.id) })))) return;
    if (before) purge(before.it);
    setOut({ it, at, key });
  };
  const undoOut = async () => {
    const o = outNow.current;
    if (!o) return;
    setOut(null);
    const back = await change("Putting it back", (p) => {
      if (p.items.some((i) => i.id === o.it.id)) return p;
      const next = [...p.items];
      next.splice(Math.min(o.at, next.length), 0, o.it);
      return { ...p, items: next };
    });
    if (!back) setOut(o);
  };

  // By the items themselves: a place in the list could be out of date by the
  // time the save runs (a second quick Move down undid the first).
  const move = (id: string, toId: string) => change("Moving", (p) => {
    const from = p.items.findIndex((x) => x.id === id);
    const to = p.items.findIndex((x) => x.id === toId);
    return from < 0 || to < 0 ? p : { ...p, items: moveItem(p.items, from, to) };
  });
  // Scanned pages that aren't a signed form: added under the name given.
  const addScan = async (sc: { pdf: Uint8Array; pages: number }, title: string) => {
    setBusy("Adding the scan"); setError(null);
    try {
      const path = packageFilePath(orgId, projectId, key, "pdf");
      await uploadToPath(new Blob([sc.pdf as BlobPart], { type: "application/pdf" }), path, { contentType: "application/pdf" });
      const id = newItemId();
      await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: [...p.items, { id, kind: "file", title, path, mime: "application/pdf", pages: sc.pages }] }));
      sayPackagesChanged(projectId);
      setScanned(null); setNote(`${title} added.`);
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
      const saved = await change(want.length === 1 ? "Adding the drawing" : `Adding ${want.length} drawings`, (p) => ({ ...p, items: [...p.items, ...want.filter((d) => !p.items.some((i) => i.documentId === d.id)).map((d) => ({ id: newItemId(), kind: "drawing" as const, title: docName(d), documentId: d.id, libraryId: d.libraryId, versionId: ver.get(d.id) ?? null, rev: d.rev }))] }));
      // Said after the save (which clears the line as it starts); a save
      // that failed keeps its own words.
      if (saved && leftOut) setError(leftOut);
    } catch (e) { setError(sayError(e)); }
  };
  // Filed to the equipment: each item becomes that controlled drawing.
  const onFiled = async (done: Filed[], words: string) => {
    await updatePackage(orgId, projectId, key, (p) => ({ ...p, items: p.items.map((it) => {
      const d = done.find((x) => x.itemId === it.id);
      return d ? { id: it.id, kind: "drawing" as const, title: d.title, documentId: d.documentId, libraryId: d.libraryId, versionId: d.versionId, rev: d.rev, pages: it.pages } : it;
    }) }));
    sayPackagesChanged(projectId);
    setOffer((o) => (o ? { ...o, ids: o.ids.filter((id) => !done.some((d) => d.itemId === id)) } : o));
    if (words && asset) setNote(done.length === 1
      ? `${done[0].title} is filed to ${asset.tag} in ${words}, and in this package as a controlled drawing.`
      : `${done.length} files are filed to ${asset.tag} in ${words}, and in this package as controlled drawings.`);
    if (asset) void loadOnFile(asset);
  };

  const primary = filed ? null
    : pkg.status === "draft" ? { label: "Approve", icon: Check, run: approve }
    : pkg.status === "approved" ? { label: "Print for the field", icon: Printer, run: print }
    : { label: "File it", icon: FolderOpen, run: async () => setFiling(true) };
  const title = pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : pkg.equipment;
  // Files just added, offered to the equipment for good: shown where they
  // were added (the package, or the step-out's drawings prompt).
  const filingPanel = canManage && asset && offer && offer.ids.some((id) => items.some((i) => i.id === id && i.path)) ? (
    <FileToAsset orgId={orgId} projectId={projectId} asset={asset} uid={uid ?? null} actorEmail={actorEmail}
      items={items.filter((i) => offer.ids.includes(i.id) && i.path && (i.kind === "file" || i.kind === "photo"))}
      nothingOnFile={offer.auto} from={`${title} package, ${projectName}`}
      onFiled={onFiled} onCancel={() => setOffer(null)} />
  ) : null;
  const inPkgDocs = new Set(items.map((i) => i.documentId).filter(Boolean) as string[]);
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
          await saveMarks(marks, shown.anchors, fills); await approve(); setShown(null);
          setNote("Approved. Print it for the field when it's ready.");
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

  // Building a package, in order: the cover, the step-out, the forms and
  // drawings, then print. Each says where it stands; the first not done is
  // where you are; each opens its part.
  const soStarted = stepOutStarted(pkg.stepOut);
  const soTotals = stepOutTotals(pkg.stepOut ? stepOutShown(pkg.stepOut, craftsNow.list) : pkg.stepOut);
  const coverDone = !!kit.cover || coverPhotos(items).length > 0;
  const toList = () => document.getElementById("pb-contents")?.scrollIntoView({ behavior: "smooth", block: "start" });
  const flow: FlowStep[] = [
    { title: "Cover", done: coverDone, meta: kit.cover ? "Your kit's cover" : coverDone ? `${coverPhotos(items).length === 1 ? "Photo" : "Photos"} on it` : "Add the equipment's photo", go: toList },
    { title: "Step-out", done: soStarted, meta: soStarted ? `${soTotals.steps} step${soTotals.steps === 1 ? "" : "s"} · ${totalsWords(soTotals)}` : "Write the job's steps", go: () => setStepOutOpen(true) },
    { title: "Forms and drawings", done: listed.length > 0, meta: listed.length ? `${listed.length} item${listed.length === 1 ? "" : "s"}` : "Add the kit's forms and the drawings", go: toList },
    { title: pkg.status === "draft" ? "Approve and print" : "Print", done: pkg.status === "issued", meta: pkg.issuedAt ? `Printed ${when(pkg.issuedAt, tz)}` : "Preview it, then print", go: () => void preview() },
  ];

  return (
    <>
    {/* While the package is open in the viewer, the viewer is the screen. */}
    {!shown && <Sheet onClose={onClose} nav={navBar} dismissable={!busy} fileIn={fileIn} onFiles={canManage && !filed ? (fs) => void addFiles(fs) : undefined} title={title} sub={<SubLine parts={[
        pkg.wos.length ? pkg.equipment : null,
        <span key="st" className="inline-flex items-center gap-1.5"><span aria-hidden className={`w-2 h-2 rounded-full ${STATUS[pkg.status].dot}`} />{STATUS[pkg.status].word}</span>,
        canManage && (pkg.status === "approved" || pkg.status === "issued")
          ? <button key="back" type="button" onClick={() => void backToDraft()} disabled={!!busy} className="pointer-coarse:min-h-11 pointer-coarse:-my-3 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 disabled:opacity-50">Back to draft</button>
          : null,
        st.forms ? <span key="forms" className="tabular-nums">{st.signed} of {st.forms} forms signed back</span> : null,
      ]} />}
      footer={!canManage ? null : (
        <>
          {!filed && <Button variant="secondary" onClick={() => void preview()} disabled={!!busy}><Eye className="w-4 h-4" /> Preview</Button>}
          {pkg.status === "issued" && <Button variant="secondary" onClick={() => void print()} disabled={!!busy}><Printer className="w-4 h-4" /> Print again</Button>}
          <span className="ml-auto flex items-center gap-2">
            {busy && <span role="status" className="text-body text-[var(--color-text-muted)]">{step ?? busy}…</span>}
            {primary && <Button onClick={() => void primary.run()} loading={!!busy && busy !== "Moving"} disabled={!!busy || (pkg.status === "draft" && !items.length)}><primary.icon className="w-4 h-4" /> {primary.label}</Button>}
          </span>
        </>
      )}>
      {error && <ErrorNote title={error} />}
      {note && (
        <p role="status" className="text-body text-[var(--color-text)] flex flex-wrap items-start gap-x-1.5 gap-y-1">
          <Check aria-hidden className="w-4 h-4 mt-0.5 shrink-0 text-[var(--state-released)]" /><span className="min-w-0 flex-1">{note}</span>
          {undo && canManage && <button type="button" onClick={() => void undo.run()} disabled={!!busy} className="ui-press inline-flex items-center gap-1 min-h-9 pointer-coarse:min-h-11 px-2 -my-1.5 rounded-lg font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]"><Undo2 aria-hidden className="w-4 h-4" />{undo.label}</button>}
        </p>
      )}
      {/* Sent from the QR or a returns link: nothing changes until someone accepts it. */}
      {waiting.length > 0 && (
        <section aria-labelledby="pb-review" className="rounded-lg border border-[var(--state-held)] bg-[color-mix(in_srgb,var(--state-held)_8%,var(--color-surface))] p-3 grid gap-2">
          <h3 id="pb-review" className="text-reading font-semibold text-[var(--color-text)] flex items-center gap-2"><Clock aria-hidden className="w-4 h-4 text-[var(--state-held-text)]" />Waiting for your review <span className="font-normal text-[var(--color-text-muted)] tabular-nums">{waiting.length}</span></h3>
          <p className="text-caption text-[var(--color-text-muted)]">Sent from the QR on the cover or a returns link, with no account. Open one to check it, then Accept or Reject. Nothing changes in the package until you accept it; a copy it replaces is kept, and Copies on the form puts it back.</p>
          <ul className="grid gap-1.5">
            {waiting.map((x) => {
              const form = x.itemId === "add" ? null : items.find((i) => i.id === x.itemId);
              return (
                <li key={x.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md bg-[var(--color-surface)] px-3 py-2">
                  <span className="min-w-0 flex-1 basis-60">
                    <span className="block text-body font-medium text-[var(--color-text)]">{x.itemId === "add" ? `New document: ${x.title}` : !form ? `${x.title} (its page was taken out: it goes in as a new document)` : form.kind === "form" ? `Signed ${x.title}` : form.kind === "drawing" ? `Marked-up copy of ${form.title}` : `Newer copy of ${form.title}`}{form ? <span className="font-normal text-[var(--color-text-muted)]">{form.signed ? " · replaces the copy in now (kept)" : form.kind === "form" ? " · in place of the blank" : " · in its place"}</span> : null}</span>
                    <span className="block text-caption text-[var(--color-text-muted)]">From {x.from.name}, {x.from.company} · {when(x.at, tz)} · {x.pages} page{x.pages === 1 ? "" : "s"}{x.from.via === "qr" ? " · from the QR" : " · from a returns link"}</span>
                  </span>
                  <Button variant="ghost" onClick={() => void look(x.id)} disabled={!!busy}><Eye className="w-4 h-4" /> Look</Button>
                  {canManage && <Button variant="secondary" onClick={() => void accept(x.id)} disabled={!!busy}><Check className="w-4 h-4" /> Accept</Button>}
                  {canManage && <Button variant="ghost" onClick={() => void reject(x.id)} disabled={!!busy} aria-label={`Reject ${x.title} from ${x.from.name}`}><X className="w-4 h-4" /> Reject</Button>}
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {coverOffer && canManage && !filed && (
        <p role="status" className="text-body text-[var(--color-text)] flex flex-wrap items-center gap-x-2 gap-y-1">
          <Check aria-hidden className="w-4 h-4 shrink-0 text-[var(--state-released)]" />
          <span>{coverOffer.length === 1 ? "The photo is in as a page of its own." : "The photos are in as pages of their own."}</span>
          <button type="button" disabled={!!busy}
            onClick={() => { const ids = new Set(coverOffer); void change("Putting it on the cover", (p) => ({ ...p, items: p.items.map((x) => (ids.has(x.id) ? { ...x, cover: true } : x)) })); }}
            className="min-h-9 pointer-coarse:min-h-11 inline-flex items-center gap-1.5 font-medium text-[var(--color-accent-text)] hover:underline underline-offset-2 disabled:opacity-50">
            <FileImage aria-hidden className="w-4 h-4" />{coverOffer.length === 1 ? "Put it on the cover" : "Put them on the cover"}
          </button>
        </p>
      )}
      {listChange && listChange.group && (
        <ListChangeNote change={listChange} group={group} stepOutStarted={stepOutStarted(pkg.stepOut)} busy={!!busy} canManage={canManage} when={(iso) => when(iso, tz)}
          onAddForms={(ids) => void change("Adding", (p) => ({ ...p, items: [...p.items, ...kit.forms.filter((f) => ids.includes(f.id) && !p.items.some((i) => i.formId === f.id)).map((f) => kitItem(f))] }))}
          onTakeOut={(ids) => void change("Taking out", (p) => ({ ...p, items: p.items.filter((i) => !ids.includes(i.id)) }))}
          onAck={() => void change("Saving", (p) => withoutListChange(p))}
          onUpdate={() => void (async () => {
            const back = pkg.status === "approved";
            if (!(await appConfirm({
              title: `Update ${title} to the new list?`,
              message: back ? "Its cover, title and contents take the new work orders. It goes back to draft, to check and approve again." : "Its cover, title and contents take the new work orders. Print it again after, so the crew has it. Forms already back stay.",
              confirmLabel: "Update the package",
            }))) return;
            const at = new Date().toISOString();
            await change("Updating", (p) => {
              const { approvedAt: _a, approvedBy: _b, ...rest } = p;
              void _a; void _b;
              return { ...(back ? { ...rest, status: "draft" as const } : p), ...groupProfile(group), listChange: { at, was: p.listChange?.was ?? p.wos } };
            });
            if (back) await onMarkScope("unapproved").catch(() => undefined);
          })()} />
      )}
      {canManage && !filed && <BuildSteps steps={flow} />}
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

      {/* Files just added, offered to the equipment for good. */}
      {!stepOutOpen && filingPanel}

      {/* A scan to place: a signed form swapped in, or something new, named. */}
      {scanned && (
        <section aria-label="What you scanned" className="rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-2.5">
          <p className="text-body font-semibold text-[var(--color-text)]">What did you scan? <span className="font-normal text-[var(--color-text-muted)]">{scanned.pages} page{scanned.pages === 1 ? "" : "s"}</span></p>
          {scanned.other && <p className="text-body text-[var(--state-overdue-text)]">Its code is for another package (WO {scanned.other}). If it belongs there, scan it in that package.</p>}
          {replaceables.length > 0 && (
            <div className="grid gap-1.5">
              <span className="text-body text-[var(--color-text-muted)]">It takes the place of:</span>
              {replaceables.map((f) => (
                <Button key={f.id} variant="secondary" wrap className="justify-start text-left" disabled={!!busy}
                  onClick={() => { const sc = scanned; setScanned(null); void putSigned(f.id, f.title, sc.pdf, "application/pdf", "scan"); }}>
                  {f.kind === "form" ? `The signed ${f.title}` : `${copyWord(f).one[0].toUpperCase()}${copyWord(f).one.slice(1)} of ${f.title}`}{f.signed ? " (the one in now is kept)" : ""}
                </Button>
              ))}
            </div>
          )}
          <form onSubmit={(e) => { e.preventDefault(); const t = scanName.trim(); if (t) void addScan(scanned, t); }} className="grid gap-2">
            <label htmlFor="pb-scan-name" className="text-body font-medium text-[var(--color-text)]">{replaceables.length ? "Or a new document, named" : "Name it"}</label>
            <div className="flex flex-wrap gap-1.5">
              {SCAN_NAMES.map((n) => <button key={n} type="button" aria-pressed={scanName === n} onClick={() => setScanName(n)} className="ui-chip">{n}</button>)}
            </div>
            <div className="flex flex-wrap gap-2">
              <input id="pb-scan-name" value={scanName} onChange={(e) => setScanName(e.target.value)} placeholder="e.g. Torque record" className={`${fieldCls} flex-1 min-w-40`} />
              <Button type="submit" variant="secondary" disabled={!scanName.trim() || !!busy}>Add it</Button>
            </div>
          </form>
          <Button variant="ghost" className="justify-self-start" onClick={() => void (async () => { if (await appConfirm({ title: "Throw this scan away?", message: "It isn't saved anywhere yet.", confirmLabel: "Throw it away", tone: "danger" })) setScanned(null); })()}>Throw it away</Button>
        </section>
      )}

      {filed && pkg.filed && (
        <div className="rounded-lg border border-[var(--color-border)] p-3 grid gap-1">
          <div className="text-body font-semibold text-[var(--color-text)]">Filed {when(pkg.filed.at, tz)}{pkg.filed.by ? ` by ${pkg.filed.by}` : ""}</div>
          <div className="flex items-center gap-2 min-w-0">
            <code className="min-w-0 flex-1 truncate text-body text-[var(--color-text)]" title={pkg.filed.path}>{pkg.filed.path}</code>
            <button type="button" onClick={() => void navigator.clipboard?.writeText(pkg.filed!.path)} className="shrink-0 inline-flex items-center gap-1 h-9 pointer-coarse:h-11 px-2 rounded-md text-body font-medium text-[var(--color-accent-text)] hover:bg-[var(--color-surface-2)]"><ClipboardCopy aria-hidden className="w-4 h-4" />Copy path</button>
          </div>
          <div className="text-caption text-[var(--color-text-muted)]">{pkg.filed.pages} pages. {pkg.purgedAt ? "The working copies were deleted; the PDF on the drive is the record." : ""}{pkg.filed.how === "download" ? " Saved as a download to put in that folder." : ""}</div>
        </div>
      )}

      {/* Returns: the package's own page (its QR on the cover). */}
      {(pkg.status === "issued" || pkg.status === "approved") && code && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
          <Link2 aria-hidden className="w-4 h-4 text-[var(--color-text-muted)]" />
          <span className="text-[var(--color-text-muted)]">{pkg.status === "issued" ? "Crews send signed forms back from the QR on the cover, or this page:" : "Once printed, crews send signed forms back from the QR on the cover, or this page:"}</span>
          <a href={packageUrl(code)} target="_blank" rel="noreferrer" className="font-medium text-[var(--color-accent-text)] hover:underline" title={packageUrl(code)}>Open the package page</a>
          <span className="basis-full text-caption text-[var(--color-text-muted)]">No account needed. The QR shows where this package stands and whether a printed copy is out of date. Anything sent from it waits here until you accept it.{(pkg.qrVersion ?? 1) > 1 ? " Copies printed before the QR was last stopped can only look." : ""}</span>
          <button type="button" onClick={() => void navigator.clipboard?.writeText(packageUrl(code))} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline">Copy the link</button>
          {desk && <span className="basis-full text-caption text-[var(--color-text-muted)]">On a computer: {packageUrl(code).replace(/^https?:\/\//, "").split("/")[0]}/r and the code <b className="font-semibold text-[var(--color-text)] whitespace-nowrap">{desk}</b>, printed under the QR. Filled-in PDFs dropped there sort themselves to their forms.</span>}
          {canManage && (
            <span className="inline-flex items-center gap-1.5">
              {all.returns?.crew ? <Lock aria-hidden className="w-4 h-4 text-[var(--state-released-text)]" /> : <LockOpen aria-hidden className="w-4 h-4 text-[var(--state-held-text)]" />}
              <span className="text-[var(--color-text)]">{all.returns?.crew ? "Locked with a crew code" : "Open: no crew code"}</span>
              <button type="button" aria-expanded={security} onClick={() => setSecurity((v) => !v)} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline">QR security</button>
            </span>
          )}
          {canManage && pkg.status === "issued" && <button type="button" onClick={() => void stopQr()} className="min-h-9 pointer-coarse:min-h-11 font-medium text-[var(--state-overdue-text)] hover:underline">Stop the QR on printed copies</button>}
        </div>
      )}
      {security && canManage && <ReturnsSecurity projectId={projectId} all={all} onClose={() => setSecurity(false)} />}

      {/* The contents, in print order. */}
      <ol id="pb-contents" aria-label="What's in the package" className="rounded-lg border border-[var(--color-border)] divide-y divide-[var(--color-border)]">
        <CoverRow orgId={orgId} projectId={projectId} pkgKey={key} items={items} kit={kit} asset={asset} letterhead={coverLh ? coverLh.lh : undefined} letterheadFrom={coverLh?.from ?? null}
          withQr={pkg.status !== "draft"} contents={tocAfter !== null} canEdit={canManage && !filed} change={change} />
        <li className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12">
          <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0" />
          <ListChecks aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
          <span className="min-w-0 flex-1 basis-56">
            <span className="block text-reading text-[var(--color-text)]">Step-out</span>
            <span className="block text-caption text-[var(--color-text-muted)] tabular-nums">
              Page {soPages > 1 ? `2 to ${1 + soPages}` : "2"} · {soStarted ? `${soTotals.steps} step${soTotals.steps === 1 ? "" : "s"} · ${totalsWords(soTotals)}${pkg.stepOut?.updatedAt ? ` · saved ${when(pkg.stepOut.updatedAt, tz)}` : ""}` : "Not written yet: the job's steps, crew and hours, so the crew knows what to expect"}
            </span>
          </span>
          {/* Nothing to read and no right to write: no button (the line above says it isn't written). */}
          {(soStarted || (canManage && !filed)) && <Button variant="secondary" onClick={() => setStepOutOpen(true)}>{soStarted ? (canManage && !filed ? "Edit" : "Open") : "Write the step-out"}</Button>}
        </li>
        {/* The bill of materials, where it belongs in the list: set up from here when the kit has none, added here when this package doesn't have it. */}
        {canManage && !filed && !kit.forms.some((f) => f.bom) && (
          <li className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)]">
            <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0" />
            <ClipboardList aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
            <span className="min-w-0 flex-1 basis-56"><span className="block text-reading text-[var(--color-text)]">Bill of materials</span>
              <span className="block text-caption text-[var(--color-text-muted)]">Not set up. Add your BOM sheet to the kit once and every package gets it, filled from the materials register.</span></span>
            <Button variant="secondary" onClick={() => onOpenKit("bom")}>Add your BOM sheet</Button>
          </li>
        )}
        {canManage && !filed && kit.forms.filter((f) => f.bom && !items.some((i) => i.formId === f.id)).map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-2.5 px-2.5 py-2 min-h-12 bg-[var(--color-surface-2)]">
            <span className="w-4 shrink-0 pointer-coarse:hidden" /><span className="w-6 shrink-0" />
            <ClipboardList aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)]" />
            <span className="min-w-0 flex-1 basis-56"><span className="block text-reading text-[var(--color-text)]">{f.title}</span>
              <span className="block text-caption text-[var(--color-text-muted)]">In the kit, not in this package yet{bomLines ? `: ${bomLines.length} line${bomLines.length === 1 ? "" : "s"} in the materials register for it` : ""}.</span></span>
            <Button variant="secondary" onClick={() => void change("Adding the bill of materials", (p) => ({ ...p, items: [...p.items, kitItem(f)] }))}>Add it</Button>
          </li>
        ))}
        {tocAfter === null
          ? <Fixed icon={FileText} title="Contents" meta={`Page${tocN > 1 ? `s ${2 + soPages} to ${1 + soPages + tocN}` : ` ${2 + soPages}`} · every item below and the page it starts on`} />
          : tocAfter > 0 && <Fixed icon={FileText} title="Contents, continued" meta={`Page${tocN > 1 ? `s ${2 + soPages} to ${1 + soPages + tocN}` : ` ${2 + soPages}`} · the rest of the list from the cover`} />}
        {listed.map(({ it, i }, k) => {
          const menu: MoreItem[] = [
            ...(k > 0 ? [{ icon: <MoveUp aria-hidden className="w-4 h-4" />, label: "Move up", onClick: () => void move(it.id, listed[k - 1].it.id) }] : []),
            ...(k < listed.length - 1 ? [{ icon: <MoveDown aria-hidden className="w-4 h-4" />, label: "Move down", onClick: () => void move(it.id, listed[k + 1].it.id) }] : []),
            // Two at most on the cover: past that, one comes off first (on the cover row).
            ...(it.kind === "photo" && it.path && !kit.cover && coverPhotos(items).length < COVER_PHOTOS ? [{ icon: <FileImage aria-hidden className="w-4 h-4" />, label: "Put on the cover (one page fewer)", onClick: () => void change("Putting it on the cover", (p) => ({ ...p, items: p.items.map((x) => (x.id === it.id ? { ...x, cover: true } : x)) })) }] : []),
            { icon: <Pencil aria-hidden className="w-4 h-4" />, label: "Rename", onClick: () => setRenaming(it.id) },
            ...(it.kind === "form" && !it.ref ? [
              { icon: <Camera aria-hidden className="w-4 h-4" />, label: it.signed ? "Rescan the signed copy" : "Scan the signed copy", line: true, onClick: () => camera.start({ for: "signed", id: it.id, title: it.title }) },
              { icon: <Upload aria-hidden className="w-4 h-4" />, label: "Upload the signed copy", onClick: () => { signedFor.current = it.id; signedIn.current?.click(); } },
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
              {it.signed ? `${it.kind === "form" ? "Signed" : it.kind === "drawing" ? "Marked-up copy in" : "Newer copy in"}, ${when(it.signed.at, tz)}${it.signed.from ? ` (${it.signed.from.name})` : ""}` : "Blank"}{it.history?.length ? ` · ${it.history.length} earlier cop${it.history.length === 1 ? "y" : "ies"} kept` : ""}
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
                <a href={`/projects/${projectId}?tab=materials&wo=${encodeURIComponent(pkg.wos[0])}`}
                  className="mt-0.5 inline-flex items-center gap-1.5 min-h-9 pointer-coarse:min-h-11 text-body font-medium text-[var(--color-accent-text)] hover:underline whitespace-nowrap">
                  <ClipboardList aria-hidden className="w-4 h-4" />On the Materials tab
                </a>
              )}
            </span>
          ) : null;
          const row = (
            <li key={it.id} data-pkg-item={it.id}
              draggable={canManage && !filed}
              onDragStart={() => setDrag(i)} onDragEnd={() => { setDrag(null); setOver(null); }}
              onDragOver={(e) => { if (drag === null) return; e.preventDefault(); setOver(i); }}
              onDrop={(e) => { e.preventDefault(); if (drag !== null && drag !== i && items[drag]) void move(items[drag].id, it.id); setDrag(null); setOver(null); }}
              className={`flex items-center gap-2.5 max-sm:gap-1.5 px-2.5 max-sm:px-1.5 py-2 min-h-14 bg-[var(--color-surface)] ${bomToggle ? "max-sm:!border-b-0" : ""} ${drag === i ? "opacity-50" : ""} ${over === i && drag !== null && drag !== i ? "shadow-[inset_0_2px_0_var(--color-current)]" : ""}`}>
              {canManage && !filed && <GripVertical aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-faint)] cursor-grab pointer-coarse:hidden" />}
              <span className="w-6 shrink-0 text-center text-caption tabular-nums text-[var(--color-text-muted)]">{k + 1}</span>
              {/* On a phone the line under the name says the kind; the name gets the room. */}
              <Icon aria-hidden className="w-4 h-4 shrink-0 text-[var(--color-text-muted)] max-sm:hidden" />
              <span className="min-w-0 flex-1">
                {renaming === it.id ? (
                  <form onSubmit={(e) => { e.preventDefault(); const v = String(new FormData(e.currentTarget).get("t") ?? "").trim(); setRenaming(null); if (v && v !== it.title) void change("Renaming", (p) => ({ ...p, items: p.items.map((x) => (x.id === it.id ? { ...x, title: v } : x)) })); }}>
                    <input name="t" defaultValue={it.title} autoFocus onBlur={(e) => e.currentTarget.form?.requestSubmit()} className={fieldCls} aria-label="Name" />
                  </form>
                ) : (
                  <span className="block text-reading text-[var(--color-text)] break-words sm:truncate" title={it.title}>{it.title}</span>
                )}
                <span className="block text-caption text-[var(--color-text-muted)]">
                  {it.formId && bomForm.has(it.formId) ? `Bill of materials, ${bomLines == null ? "reading the materials register" : `${bomLines.length} line${bomLines.length === 1 ? "" : "s"} from the materials register`}` : it.ref ? "Reference sheet, doesn't come back" : KIND_WORD[it.kind]}{it.kind === "drawing" && it.rev ? `, rev ${it.rev} when added (prints at the current one)` : ""}{it.pages ? ` · ${it.pages} page${it.pages === 1 ? "" : "s"}` : ""}{starts[i] != null ? ` · starts on page ${starts[i]}` : it.kind === "drawing" ? " · counting its pages" : ""}
                </span>
                {status && <span className="block sm:hidden">{status}</span>}
                {it.formId && bomForm.has(it.formId) && bomLines && (bomStale.length > 0 && (pkg.status === "issued" || pkg.status === "approved") && pkg.issuedAt
                  ? <span className="block text-caption font-medium text-[var(--state-held-text)]">The materials register changed after it was printed ({bomStale.length} line{bomStale.length === 1 ? "" : "s"}). Print again so the crew has the list as it stands.</span>
                  : bomLines.length === 0 ? <span className="block text-caption text-[var(--color-text-muted)]">No lines in the materials register for {pkg.wos.length === 1 ? `WO ${pkg.wos[0]}` : "these work orders"} yet: it prints with the header filled and the rows blank.</span> : null)}
                {bomToggle && <span className="block max-sm:hidden">{bomToggle}</span>}
              </span>
              {status && <span className="shrink-0 max-sm:hidden">{status}</span>}
              {canManage && !filed && (
                // Out in one tap, right on its row; Undo shows where it was.
                <button type="button" onClick={() => void remove(it, i)} disabled={!!busy} aria-label={`Take ${it.title} out of the package`} title="Take it out"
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
          return undoAt === i ? <React.Fragment key={it.id}>{outRow}{row}{under}</React.Fragment> : copies || bomEdit || phoneToggle ? <React.Fragment key={it.id}>{row}{under}</React.Fragment> : row;
        })}
        {out && out.key === key && undoAt == null && outRow}
        {!listed.length && <li className="px-3 py-3 text-body text-[var(--color-text-muted)]">Nothing in it yet. {kit.forms.length ? "Add forms, drawings or files." : "The kit has no forms yet: add them once and every package gets the right ones."}</li>}
      </ol>

      {canManage && !filed && (
        <div className="flex flex-wrap items-center gap-2">
          <MoreMenu label="Add" items={[
            { icon: <FileStack aria-hidden className="w-4 h-4" />, label: kitForms.length ? `Forms from the kit (${kitForms.length})` : "Forms from the kit", onClick: () => setAdding("forms") },
            { icon: <FileText aria-hidden className="w-4 h-4" />, label: asset ? `From the app: ${asset.tag}'s drawings, or search` : "From the app: search drawings and documents", onClick: () => setAdding("app") },
            { icon: <Upload aria-hidden className="w-4 h-4" />, label: "Files from this computer", onClick: () => fileIn.current?.click() },
            { icon: <Camera aria-hidden className="w-4 h-4" />, label: "Scan pages", onClick: () => camera.start({ for: "add" }) },
          ]} trigger={<span className="inline-flex items-center gap-1.5"><Plus aria-hidden className="w-4 h-4" />Add</span>} />
          <button type="button" onClick={() => onOpenKit()} className="min-h-10 pointer-coarse:min-h-11 px-2 text-body font-medium text-[var(--color-accent-text)] hover:underline">Package kit</button>
          <span className="text-caption text-[var(--color-text-muted)] hidden sm:inline pointer-coarse:hidden">Drag to reorder; the contents and page numbers follow. Drop files from your computer anywhere here.</span>
        </div>
      )}
      <input ref={signedIn} type="file" accept="application/pdf,image/jpeg,image/png" className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = ""; const id = signedFor.current; signedFor.current = null;
        const it = items.find((x) => x.id === id);
        if (f && it) void f.arrayBuffer().then((b) => putSigned(it.id, it.title, new Uint8Array(b), f.type || "application/pdf", "app"));
      }} />

      {adding === "forms" && (
        <AddForms kit={kit} inPkg={new Set(items.map((i) => i.formId).filter(Boolean) as string[])} onCancel={() => setAdding(null)} onOpenKit={onOpenKit}
          onAdd={(ids) => { setAdding(null); void change("Adding forms", (p) => ({ ...p, items: [...p.items, ...kit.forms.filter((f) => ids.includes(f.id)).map((f) => kitItem(f))] })); }} />
      )}
      {adding === "app" && (
        <AddFromApp orgId={orgId} asset={asset} failed={onFileFailed} assetMissing={group.find((x) => x.equipment)?.equipment ?? null} onFile={onFile} withheld={withheld}
          inPkg={inPkgDocs} onAdd={addFromApp} onDone={() => setAdding(null)} />
      )}

      {filing && (
        <FileIt orgId={orgId} projectId={projectId} pkg={pkg} folder={all.folder ?? ""} actorEmail={actorEmail}
          build={() => build({ withQr: false, signed: true, filing: true })} onStep={setStep}
          onCancel={() => setFiling(false)} onDone={(words) => { setFiling(false); setNote(words); sayPackagesChanged(projectId); }} />
      )}

      {camera.input}
      {scan && (
        <DocScanner open firstFile={scan.first} title={scan.for === "add" ? "Scan pages to add" : (() => { const t = items.find((i) => i.id === scan.id); return !t || t.kind === "form" ? `Scan the signed ${scan.title}` : `Scan ${copyWord(t).one} of ${scan.title}`; })()}
          mode={scan.for === "add" ? "color" : items.find((i) => i.id === scan.id)?.kind === "form" ? "bw" : items.find((i) => i.id === scan.id)?.kind === "photo" ? "photo" : "color"}
          onClose={() => setScan(null)}
          doneLabel={scan.for === "signed" ? () => "Put it in the package" : (k: number) => `Use ${k} page${k === 1 ? "" : "s"}`}
          onDone={(out) => {
            const s = scan; setScan(null);
            if (s.for === "signed") { void putSigned(s.id, s.title, out.pdf, "application/pdf", "scan"); return; }
            // The code printed on a blank says which form it is: it goes in
            // that form's place at once (an earlier copy is kept, and Undo
            // puts it back); anything else is asked. (Dec 10: a form already
            // signed went in as extra pages instead of replacing it.)
            const m = out.qr ? /^pkgform:(.+):(it_[a-z0-9]+)$/.exec(out.qr) : null;
            const form = m && m[1] === key ? returnable.find((f) => f.id === m[2]) : undefined;
            if (form) {
              void putSigned(form.id, form.title, out.pdf, "application/pdf", "scan", `Its code says it's the ${form.title}.`);
              return;
            }
            setScanName("");
            setScanned({ pdf: out.pdf, pages: out.pages, ...(m && m[1] !== key ? { other: m[1] } : {}) });
          }} />
      )}
    </Sheet>}
    {stepOutOpen && (
          <StepOutEditor orgId={orgId} projectId={projectId} pkg={pkg} group={group}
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
              <StepOutDrawings orgId={orgId} asset={asset} failed={onFileFailed} onRetry={() => { setOnFileFailed(false); setAsset(undefined); setOnFile(null); setLookAgain((n) => n + 1); }}
                assetMissing={group.find((x) => x.equipment)?.equipment ?? null} onFile={onFile} withheld={withheld} ownFolder={ownFolder} inPkg={inPkgDocs}
                busy={busy} error={error} note={note} onAdd={addFromApp} onFiles={(fs) => void addFiles(fs)} onOpen={() => { setError(null); setNote(null); }} filing={filingPanel} />
            ) : null}
            coverPhoto={(() => { const p = kit.cover ? null : coverPhotos(items)[0]; return p?.path ? { path: p.path, title: p.title } : null; })()}
            others={Object.values(all.packages ?? {}).filter((p) => p.key !== key).map((p) => p.stepOut)}
            meta={{ workspace, project: projectName, wos: pkg.wos, equipment: pkg.equipment, description: pkg.description ?? "", printedAt: new Date(), timeZone: tz }}
            projectType={ptype} actorEmail={actorEmail} canEdit={canManage && !filed} onClose={() => setStepOutOpen(false)}
            naming={naming ?? { list: craftsNow.list, from: craftsNow.from, canSite: false, siteHasOwn: !!kit.crafts?.list?.length, save: async () => undefined, useSite: async () => undefined }}
            nav={nav ? { ...nav, go: (k) => nav.go(k, { stepOut: true }) } : null} />
    )}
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

function Sheet({ title, sub, nav, footer, onClose, dismissable = true, onFiles, fileIn, children }: {
  title: React.ReactNode; sub?: React.ReactNode; footer?: React.ReactNode; onClose: () => void; dismissable?: boolean;
  /** Previous and Next, under the title. */
  nav?: React.ReactNode;
  /** Files dropped, pasted or chosen from the computer anywhere on the package. */
  onFiles?: (files: File[]) => void;
  /** The package's file picker, for the Add menu. */
  fileIn?: React.Ref<HTMLInputElement>;
  children: React.ReactNode;
}) {
  return (
    <Modal onClose={onClose} size="xl" dismissable={dismissable} labelledBy="pb-title">
      <div className="px-5 sm:px-6 pt-4 pb-3 border-b border-[var(--color-border)] grid gap-2 shrink-0">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <div className="max-sm:hidden text-caption font-medium uppercase tracking-[0.08em] text-[var(--color-text-muted)]">Work package</div>
            <h2 id="pb-title" className="font-display text-section font-semibold text-[var(--color-text)] truncate">{title}</h2>
            {sub && <p className="mt-0.5 text-body text-[var(--color-text-muted)]">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 inline-flex items-center justify-center rounded-lg hover:bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]"><X className="w-4 h-4" /></button>
        </div>
        {nav}
      </div>
      {/* Files from the computer drop anywhere on the package (rows dragged
          to reorder don't count: only files do). */}
      <DropZone variant="wrap" multiple accept="application/pdf,image/jpeg,image/png" kinds="PDF, JPEG or PNG"
        what="files to add to the package" disabled={!onFiles} inputRef={fileIn}
        letGo={(n) => (n === 1 ? "Let go to add it to the package" : `Let go to add ${n} files to the package`)}
        onFiles={(fs) => onFiles?.(fs)}
        className="px-5 sm:px-6 py-4 grid grid-cols-[minmax(0,1fr)] gap-4 overflow-y-auto custom-scrollbar flex-1 min-h-0 content-start">
        {children}
      </DropZone>
      {footer && <div className="px-5 sm:px-6 py-3 border-t border-[var(--color-border)] bg-[var(--color-surface-2)] rounded-b-xl flex flex-wrap items-center gap-2 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0">{footer}</div>}
    </Modal>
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

function AddForms({ kit, inPkg, onAdd, onCancel, onOpenKit }: { kit: PackageKit; inPkg: Set<string>; onAdd: (ids: string[]) => void; onCancel: () => void; onOpenKit: () => void }) {
  const [pick, setPick] = useState<Set<string>>(new Set());
  if (!kit.forms.length) {
    return (
      <div className="rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-2">
        <p className="text-body text-[var(--color-text)]">The kit has no forms yet. Upload them once (flange log, hydro test, closure forms) and every package gets the right ones for its equipment.</p>
        <div className="flex gap-2"><Button variant="secondary" onClick={onOpenKit}>Open the kit</Button><Button variant="ghost" onClick={onCancel}>Cancel</Button></div>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-2">
      <div className="text-body font-semibold text-[var(--color-text)]">Forms from the kit</div>
      <ul className="grid gap-0.5">
        {kit.forms.map((f) => {
          const has = inPkg.has(f.id);
          return (
            <li key={f.id}>
              <label className={`flex items-center gap-2.5 min-h-11 px-1 rounded-md ${has ? "opacity-60" : "cursor-pointer hover:bg-[var(--color-surface-2)]"}`}>
                <input type="checkbox" disabled={has} checked={has || pick.has(f.id)} onChange={(e) => setPick((p) => { const n = new Set(p); if (e.target.checked) n.add(f.id); else n.delete(f.id); return n; })} className="w-4 h-4" />
                <span className="min-w-0 flex-1 text-body text-[var(--color-text)]">{f.title}</span>
                <span className="text-caption text-[var(--color-text-muted)]">{has ? "In it" : f.for.length ? f.for.join(", ") : "Every package"}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex gap-2">
        <Button variant="secondary" disabled={!pick.size} onClick={() => onAdd([...pick])}>{pick.size ? `Add ${pick.size}` : "Add"}</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

/** Filing: the finished PDF into the project's network folder; the app
 *  keeps the path, and the working copies are deleted. */
function FileIt({ orgId, projectId, pkg, folder, actorEmail, build, onStep, onCancel, onDone }: {
  orgId: string; projectId: string; pkg: WoPackage; folder: string; actorEmail?: string;
  build: () => Promise<{ pdf: Uint8Array; pages: number; fileName: string; problems: string[] }>;
  onStep: (s: string | null) => void; onCancel: () => void; onDone: (words: string) => void;
}) {
  const st = packageStage(pkg);
  const [path, setPath] = useState(folder);
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState<{ fileName: string; pages: number; bytes: number } | null>(null);
  const direct = canWriteToFolder();
  useEffect(() => { void rememberedFolderName(projectId).then(setPicked); }, [projectId]);
  const fileName = useMemo(() => `${pkg.wos.length ? `WO ${pkg.wos.join(", ")}` : "Package"} - ${pkg.equipment}.pdf`.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").slice(0, 150), [pkg]);

  const record = async (how: "folder" | "download", pages: number, bytes: number, name: string) => {
    const at = new Date().toISOString();
    const full = joinPath(path, name);
    await updatePackages(orgId, projectId, (all) => ({ ...all, folder: path.trim() || all.folder, packages: { ...all.packages, [pkg.key]: { ...all.packages[pkg.key], status: "filed", filed: { path: full, at, by: actorEmail ?? "", pages, bytes, how }, updatedAt: at } } }));
    const { deleted, failed } = await deleteWorkingCopies(pkg);
    await updatePackages(orgId, projectId, (all) => ({ ...all, packages: { ...all.packages, [pkg.key]: { ...all.packages[pkg.key], purgedAt: failed ? undefined : new Date().toISOString() } } }));
    onDone(`Filed to ${full}.${deleted ? ` ${deleted} working cop${deleted === 1 ? "y" : "ies"} deleted.` : ""}${failed ? ` ${failed} couldn't be deleted; they're kept.` : ""}`);
  };

  const saveDirect = async (pickNew: boolean) => {
    if (!path.trim()) { setErr("Type the folder's path first, so the app can keep it."); return; }
    setErr(null);
    // The folder first, while the click still counts (the browser asks).
    const dir = await projectFolder(projectId, { pickNew });
    if (!dir) { setErr("No folder picked. Pick the folder, or download it instead."); return; }
    setPicked(dir.name);
    setBusy(true);
    try {
      const b = await build();
      onStep("Saving it in the folder");
      await writeToFolder(dir, fileName, b.pdf);
      await record("folder", b.pages, b.pdf.byteLength, fileName);
    } catch (e) { setErr(sayError(e)); }
    finally { setBusy(false); onStep(null); }
  };
  const saveDownload = async () => {
    if (!path.trim()) { setErr("Type the folder's path first, so the app can keep it."); return; }
    setErr(null); setBusy(true);
    try {
      const b = await build();
      download(b.pdf, fileName);
      setDownloaded({ fileName, pages: b.pages, bytes: b.pdf.byteLength });
    } catch (e) { setErr(sayError(e)); }
    finally { setBusy(false); onStep(null); }
  };

  return (
    <div className="rounded-lg border border-[var(--color-border-strong)] p-3 grid gap-3">
      <div>
        <div className="text-reading font-semibold text-[var(--color-text)]">File it to the network drive</div>
        <p className="text-body text-[var(--color-text-muted)]">The finished PDF ({st.signed} of {st.forms} forms signed{st.signed < st.forms ? "; blanks print where the rest are missing" : ""}). The app keeps only its path and deletes its working copies.</p>
      </div>
      <div>
        <label htmlFor="pb-folder" className={labelCls}>Network folder</label>
        <input id="pb-folder" value={path} onChange={(e) => setPath(e.target.value)} placeholder="e.g. \\kern-fs01\TAR\2027 Crude\Packages" className={fieldCls} spellCheck={false} />
        <p className="mt-1 text-caption text-[var(--color-text-muted)]">Saved as <code>{joinPath(path || "…", fileName)}</code></p>
      </div>
      {err && <ErrorNote title={err} />}
      {downloaded ? (
        <div className="grid gap-2">
          <p className="text-body text-[var(--color-text)]">It downloaded as <b>{downloaded.fileName}</b>. Move it into that folder, then confirm.</p>
          <div className="flex flex-wrap gap-2">
            <Button onClick={async () => {
              if (!(await appConfirm({ title: "Delete the working copies?", message: `Only once ${downloaded.fileName} is in ${path}. The app then keeps just its path.`, confirmLabel: "It's in the folder: delete them", tone: "danger" }))) return;
              setBusy(true);
              try { await record("download", downloaded.pages, downloaded.bytes, downloaded.fileName); } catch (e) { setErr(sayError(e)); } finally { setBusy(false); }
            }} loading={busy}>It&apos;s in the folder</Button>
            <Button variant="ghost" onClick={onCancel} disabled={busy}>Not yet</Button>
          </div>
        </div>
      ) : direct ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void saveDirect(false)} loading={busy}><FolderOpen className="w-4 h-4" /> {picked ? `Save in "${picked}"` : "Pick the folder and save"}</Button>
          {picked && <Button variant="secondary" onClick={() => void saveDirect(true)} disabled={busy}>Pick another folder</Button>}
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <p className="basis-full text-caption text-[var(--color-text-muted)]">Pick the same folder as the path above (a mapped drive works). This computer remembers it.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void saveDownload()} loading={busy}><FolderOpen className="w-4 h-4" /> Download it to save there</Button>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>Cancel</Button>
          <p className="basis-full text-caption text-[var(--color-text-muted)]">This browser can&apos;t write into a folder directly (Chrome and Edge can).</p>
        </div>
      )}
    </div>
  );
}

interface FlowStep { title: string; done: boolean; meta: string; go: () => void }

/** The package's steps, in order: done ones checked, the first not done
 *  marked as where you are; each opens its part. */
function BuildSteps({ steps }: { steps: FlowStep[] }) {
  const here = steps.findIndex((x) => !x.done);
  return (
    <nav aria-label="Building the package">
      <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {steps.map((x, i) => (
          <li key={x.title}>
            <button type="button" onClick={x.go} aria-current={i === here ? "step" : undefined}
              className={`w-full h-full min-h-14 text-left rounded-lg border px-3 py-2 flex items-start gap-2.5 hover:bg-[var(--color-surface-2)] ${i === here ? "border-[var(--color-current)] ring-1 ring-[var(--color-current)]" : "border-[var(--color-border)]"}`}>
              <span aria-hidden className={`mt-0.5 w-6 h-6 shrink-0 rounded-full grid place-items-center text-caption font-semibold tabular-nums ${x.done ? "bg-[var(--state-released)] text-white" : i === here ? "bg-[var(--color-current)] text-white" : "border border-[var(--color-border-strong)] text-[var(--color-text-muted)]"}`}>
                {x.done ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-body font-semibold text-[var(--color-text)]">{x.title}</span>
                <span className="block text-caption text-[var(--color-text-muted)]">{x.done ? <span className="sr-only">Done: </span> : null}{x.meta}</span>
              </span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
