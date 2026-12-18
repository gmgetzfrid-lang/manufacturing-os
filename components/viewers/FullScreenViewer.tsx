"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  X,
  Download,
  Printer,
  Camera,
  ShieldAlert,
  Loader2,
  Pen,
  Highlighter,
  Type,
  ZoomIn,
  ZoomOut,
  Move,
  MousePointer2,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Minus,
  ArrowUpRight,
  Square,
  Cloud,
  StickyNote,
  Undo2,
  Redo2,
  Eraser,
  Stamp as StampIcon,
  FileDown,
  GitCompare,
  Send,
  Lock,
  Smartphone,
  Check,
  PanelLeft,
  Save,
  TextCursorInput,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { Document, Page, pdfjs } from "react-pdf";
import { PDF_DOC_OPTIONS } from "@/lib/pdfjsConfig";
import * as fabric from "fabric";
import { PDFDocument } from "pdf-lib";
import CheckoutStatusCell from "@/components/documents/CheckoutStatusCell";
import EquipmentTagsStrip from "@/components/assets/EquipmentTagsStrip";
import CompareRevisionsModal from "@/components/documents/CompareRevisionsModal";
import BackupViewer from "@/components/archive/BackupViewer";
import { listVersions } from "@/lib/revisions";
import { recordIntent } from "@/lib/intents";
import QrBadge from "@/components/ui/QrBadge";
import MoreMenu, { type MoreItem } from "@/components/ui/MoreMenu";
import { Modal, ModalHeader, ModalBody, ModalFooter } from "@/components/ui/Modal";
import { Button } from "@/components/ui/Button";
import { FieldError } from "@/components/ui/Field";
import DropZone from "@/components/ui/DropZone";
import { layerMark, nothingAbove, useEscapeClose } from "@/hooks/useEscapeClose";
import { useIsMobile } from "@/hooks/useIsMobile";
import CopyId from "@/components/ui/CopyId";
import { vDim, vPanel, vKicker, vTitle, vIcon, vTool, vQuiet, vGroup, vPrimary, vClose, vNote } from "@/components/viewers/viewerChrome";
import type { DocumentRecord, DocumentVersion } from "@/types/schema";
import { fileBlobIfStarted, fileLink } from "@/lib/docOpen";
import { bakeMarkupIntoDoc, bakeMarkupIntoPdf } from "@/lib/markupExport";
import { MARKS_TABLE_MISSING, loadDocumentMarks, saveDocumentMarks } from "@/lib/documentMarkups";
import { stashDraft } from "@/lib/draftHandoff";
import {
  downloadDocumentPdf,
  printDocumentPdf,
  determineControlState,
  viewerStatusBadge,
  type ViewBadgeTone,
  logDownloadAudit,
} from "@/lib/downloads";
import { applyStampToPdfDoc } from "@/lib/stamping";
import { publicOrigin } from "@/lib/publicOrigin";
import { useViewerPanZoom } from "@/lib/useViewerPanZoom";
import { BoxLayer, FillBar, useAboveKeyboard, useFormFill, type FillBox, type FillVals, type PageView } from "@/components/forms/FormFill";
import { drawFields, drawFieldsOnDoc, type FillValue, type FormBox } from "@/lib/formFields";

import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";

import { friendlyError } from "@/lib/friendlyError";
import { previewKind, fileTypeName } from "@/lib/filePreview";
import { shownRevision, uploadedName } from "@/lib/revisionShown";
// Serve the pdfjs worker from our own /public so the viewer doesn't depend
// on a CDN at all. The file is copied from node_modules during build via
// `scripts/copy-pdfjs-worker.mjs` (wired into `prebuild`/`predev`). CDN
// hosting of the exact pdfjs version react-pdf bundles has been unreliable
// (cdnjs returns 404 for 5.x patches; unpkg has variable cold starts).
pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

type Tool =
  | "select" | "pan" | "pen" | "highlight" | "line" | "arrow"
  | "rect" | "cloud" | "text" | "sticky" | "stamp" | "eraser"
  // Typing in a form's boxes (a work package's fillable forms).
  | "fill";

type ColorKey = "red" | "blue" | "black" | "yellow" | "green" | "orange";

// ─── Minimal typed shims for fabric.js v7 + react-pdf dynamics ──────────
// fabric v7 renamed Image -> FabricImage but keeps both at runtime; its
// published types don't expose the constructor uniformly, so we describe
// just the `fromURL` factory we call.
type FabricImageCtor = {
  fromURL(url: string, opts?: { crossOrigin?: string }): Promise<fabric.FabricImage>;
};
// Shape of the (de)serialized fabric canvas JSON we mutate during page-state
// normalization. Only the per-object transform fields are touched.
type CanvasObjectTransform = { left: number; top: number; scaleX: number; scaleY: number };
type CanvasJson = {
  objects?: Array<Record<string, number> & CanvasObjectTransform>;
  [k: string]: unknown;
};
// The slice of react-pdf's PageCallback we use in onRenderSuccess.
type PdfPageProxy = { getViewport(opts: { scale: number }): PageView };
// Marks are kept at scale 1 (the page's own points) whatever zoom they were
// drawn at: the saved marks, a page's marks while another page is up, and
// Undo's steps. normalize takes them there; denormalize brings them to a zoom.
const normalize = (json: CanvasJson, s: number): CanvasJson => {
  if (!json?.objects) return json;
  const inv = 1 / s;
  const out: CanvasJson = JSON.parse(JSON.stringify(json));
  out.objects!.forEach((o) => { o.left *= inv; o.top *= inv; o.scaleX *= inv; o.scaleY *= inv; });
  return out;
};
const denormalize = (json: CanvasJson, s: number): CanvasJson => {
  if (!json?.objects) return json;
  const out: CanvasJson = JSON.parse(JSON.stringify(json));
  out.objects!.forEach((o) => { o.left *= s; o.top *= s; o.scaleX *= s; o.scaleY *= s; });
  return out;
};
/** Values typed in a package's form boxes, by page item, then field name. */
export type FormFills = Record<string, Record<string, FillValue>>;
/** The values typed here, by page item (keys are "item\u0000field"). */
function fillsByItem(vals: FillVals): FormFills {
  const out: FormFills = {};
  for (const [k, v] of Object.entries(vals)) {
    const i = k.indexOf("\u0000");
    if (i > 0) (out[k.slice(0, i)] ??= {})[k.slice(i + 1)] = v;
  }
  return out;
}

/** Ends typing in a text mark, if one is being typed in. As typing ends an
 *  empty one comes off and words typed become an Undo step. True when the
 *  mark came off. */
function finishTyping(canvas: fabric.Canvas | null): boolean {
  const t = canvas?.getActiveObject() as (fabric.FabricObject & { isEditing?: boolean; exitEditing?: () => void }) | undefined;
  if (!canvas || !t?.isEditing) return false;
  // fabric throws after a mark that had words comes off as its typing ends
  // (it looks for the page the mark was on). The mark is off by then, and
  // the Save, Undo or page turn that ended the typing has to go on.
  try { t.exitEditing?.(); } catch { /* see above */ }
  return !canvas.getObjects().includes(t);
}

const COLOR_HEX: Record<ColorKey, string> = {
  red: "#dc2626", blue: "#2563eb", black: "#0f172a",
  yellow: "#facc15", green: "#16a34a", orange: "#ea580c",
};
const HIGHLIGHT_RGBA: Record<ColorKey, string> = {
  yellow: "rgba(250, 204, 21, 0.35)", red: "rgba(220, 38, 38, 0.35)",
  green: "rgba(22, 163, 74, 0.35)", blue: "rgba(37, 99, 235, 0.35)",
  black: "rgba(15, 23, 42, 0.30)", orange: "rgba(234, 88, 12, 0.35)",
};
const STAMPS: { label: string; tone: ColorKey }[] = [
  { label: "APPROVED", tone: "green" },
  { label: "FOR REVIEW", tone: "blue" },
  { label: "FOR CONSTRUCTION", tone: "blue" },
  { label: "AS-BUILT", tone: "green" },
  { label: "SUPERSEDED", tone: "yellow" },
  { label: "VOID", tone: "red" },
  { label: "REJECTED", tone: "red" },
  { label: "DRAFT", tone: "black" },
  { label: "FOR INFO ONLY", tone: "black" },
];
/** Custom stamps kept on this device, at most. */
const STAMP_CAP = 12;

interface FullScreenViewerProps {
  isOpen: boolean;
  onClose: () => void;
  url: string;
  title: string;
  docNumber: string;
  rev: string;
  document?: DocumentRecord;
  userRole?: string | null;
  currentUserId?: string;
  currentUserEmail?: string;
  onCheckout?: (doc: DocumentRecord) => void;
  // Asset registry integration — floating equipment-tag ribbon
  orgId?: string;
  customColumns?: Array<{ key: string; label: string; type?: string; pillGroupLabel?: string }>;
  // Markup persistence — so a parent (e.g. the book viewer) can keep each
  // sheet's annotations alive across opens. Seed from `initialPageStates`;
  // `onPageStatesChange` reports the latest (normalized) per-page state on close.
  initialPageStates?: Record<number, object>;
  onPageStatesChange?: (states: Record<number, object>) => void;
  /** Async commit on close: the parent persists + bakes, and the editor stays
   *  up (showing "applying…") until it resolves, so closing reveals the
   *  finished sheet with no flash of the un-marked original. */
  onCommit?: (states: Record<number, object>) => Promise<void>;
  /** Where Save keeps the marks (a work package's own place). Without it a
   *  document's marks are saved with its revision (lib/documentMarkups). */
  onSave?: (marks: Record<number, object>, fills?: FormFills) => Promise<void>;
  /** The boxes of the fillable forms on its pages (a work package): typed
   *  in here (Fill in), kept by Save with the marks, and printed on its
   *  Download, Print and main action. */
  formBoxes?: Array<FormBox & { itemId: string }>;
  /** The file's name when `url` doesn't carry one (a blob, e.g. a work package). */
  fileName?: string;
  /** The file's bytes, when the caller already has them: nothing is fetched. */
  bytes?: Uint8Array;
  /** A file that isn't a library document (a work package): no checkout,
   *  stamped copy or drafting request. Download and Print hand over the PDF
   *  with the marks drawn on it; `primary` is its one main action (the same
   *  PDF with the marks). */
  file?: {
    /** The line over the title ("Work package · Draft"). */
    kicker?: string;
    /** Each gets the PDF with the marks on it, and the marks by page (to keep them). */
    download: (pdf: Uint8Array, marks: Record<number, object>) => void | Promise<void>;
    print: (pdf: Uint8Array, marks: Record<number, object>) => void | Promise<void>;
    primary?: { label: string; icon?: LucideIcon; run: (pdf: Uint8Array, marks: Record<number, object>, fills?: FormFills) => void | Promise<void>; prints?: boolean };
    /** A second choice beside the main one, quiet (Reject, beside Accept). Its word shows on a phone too. */
    secondary?: { label: string; icon?: LucideIcon; run: () => void | Promise<void> };
  };
}

export default function FullScreenViewer({
  isOpen, onClose, url, title, docNumber, rev, document: docRecord,
  userRole, currentUserId, currentUserEmail, onCheckout,
  orgId, customColumns, initialPageStates, onPageStatesChange, onCommit,
  fileName, bytes, file, onSave, formBoxes,
}: FullScreenViewerProps) {
  const canManageAssets = userRole === 'Admin' || userRole === 'Manager' || userRole === 'Supervisor'
    || (userRole?.includes('Engineer') ?? false) || userRole === 'Drafter' || userRole === 'DocCtrl';
  const router = useRouter();
  // A Word, Excel or CAD file isn't a drawing this viewer can show: say so
  // in words (the panel's Download saves it) instead of a PDF parse error.
  const shownFileName = uploadedName(docRecord) || fileName || decodeURIComponent((url || "").split(/[?#]/)[0].split("/").pop() || "");
  const notViewable = previewKind({ fileName: shownFileName, path: url }) === "none";
  const isMobile = useIsMobile();
  const [tagsBarOpen, setTagsBarOpen] = useState(true);
  // ─── Pre-fetched PDF bytes (one fetch for view AND save) ──────────────
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  // ─── Phase 4: revision-diff state ─────────────────────────────────────
  // Loaded once per docRecord change. `currentVersion` is the head row
  // for the open document; `previousVersion` is the row it supersedes
  // (null if none — the Compare button stays disabled in that case).
  const [currentVersion, setCurrentVersion] = useState<DocumentVersion | null>(null);
  const [previousVersion, setPreviousVersion] = useState<DocumentVersion | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);
  const [phoneQrOpen, setPhoneQrOpen] = useState(false);
  // Resolved http(s) URL. `url` may arrive as a raw storage path
  // (e.g. "orgs/.../file.pdf"); we resolve it to a signed URL once and
  // reuse it for the PDF stream AND for the Download/Print code path.
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  // Set when the binary was shed to an offline space archive — the body then
  // shows the provide-the-zip prompt (in-memory viewer) instead of a dead PDF.
  const [archivedInfo, setArchivedInfo] = useState<{ archiveId: string | null; root: string | null; fileName: string } | null>(null);

  // Resolve a storage path (e.g. "orgs/.../foo.pdf") to a presigned URL,
  // from the shared cache (lib/storage): a file opened before, or pointed
  // at a moment ago, does not wait on the server again. If `url` is already
  // an http(s)/blob URL it is used as it is.
  const resolveToHttpUrl = async (raw: string): Promise<string> => {
    if (raw.startsWith("http://") || raw.startsWith("https://") || raw.startsWith("blob:")) return raw;
    const r = await fileLink(raw);
    if (r?.kind === "archived") {
      throw Object.assign(new Error("File archived offline"), {
        archivedInfo: { archiveId: r.archiveId, root: r.root, fileName: r.fileName || raw.split("/").pop() || "file" },
      });
    }
    if (!r) throw new Error("Could not get a link to the file. Check you are signed in, then try again.");
    return r.url;
  };
  // The file's bytes, when the preview (or a press on its row) already
  // fetched them: the drawing opens from memory, nothing downloads twice.
  const [fileData, setFileData] = useState<Uint8Array | null>(null);
  // react-pdf reloads when `file` changes identity, and pdf.js takes the
  // buffer it is given: one copy, made once.
  const fileSource = React.useMemo(() => (fileData ? { data: fileData.slice() } : null), [fileData]);
  // The thumbnails open the file on their own (pdf.js takes the buffer it's given): their own copy.
  const thumbSource = React.useMemo(() => (fileData ? { data: fileData.slice() } : null), [fileData]);

  // Ambient intent capture: opening the viewer records a VIEW intent (kind
  // 'view' decays in hours; it never triggers overlap advisories — only
  // edit×edit does). Fire-and-forget; never blocks the viewer.
  useEffect(() => {
    if (!isOpen || !docRecord?.id || !docRecord.orgId || !currentUserId) return;
    void recordIntent({
      orgId: docRecord.orgId,
      documentId: docRecord.id,
      libraryId: docRecord.libraryId ?? null,
      userId: currentUserId,
      userName: currentUserEmail?.split("@")[0] ?? null,
      kind: "view",
      source: "viewer",
      baseVersionId: docRecord.currentVersionId ?? null,
    });
  }, [isOpen, docRecord?.id, docRecord?.orgId, docRecord?.libraryId, docRecord?.currentVersionId, currentUserId, currentUserEmail]);

  useEffect(() => {
    if (!isOpen || !url) return;
    let cancelled = false;
    const ctl = new AbortController();
    setPdfBytes(null);
    setFetchError(null);
    setResolvedUrl(null);
    setArchivedInfo(null);

    // The bytes are already here or on their way (the preview fetched them):
    // open from those. Otherwise resolve the URL ONLY and let pdfjs stream
    // page 1 from a range request instead of downloading the whole PDF
    // before the first page appears. Raw bytes are then fetched lazily
    // (ensureBytes) only when markups are exported.
    setFileData(null);
    // The caller handed over the bytes (a work package just put together).
    if (bytes) { setPdfBytes(bytes); setFileData(bytes); }
    (async () => {
      try {
        const started = bytes ? null : fileBlobIfStarted(url);
        const link = resolveToHttpUrl(url);
        link.catch(() => undefined); // awaited below; never an unhandled rejection meanwhile
        if (started) {
          const blob = await started.catch(() => null);
          if (blob && !cancelled) {
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (!cancelled) { setPdfBytes(bytes); setFileData(bytes); }
          }
        }
        const httpUrl = await link;
        if (!cancelled && !ctl.signal.aborted) setResolvedUrl(httpUrl);
      } catch (e) {
        const shed = (e as { archivedInfo?: { archiveId: string | null; root: string | null; fileName: string } }).archivedInfo;
        if (!cancelled && shed) {
          setArchivedInfo(shed);
        } else if (!cancelled && (e as Error).name !== "AbortError") {
          setFetchError(friendlyError(e));
        }
      }
    })();

    return () => { cancelled = true; ctl.abort(); };
  }, [isOpen, url, bytes]);

  // Phase 4 — load current + previous DocumentVersion for the Compare
  // button. Cheap (one query); only fires when the open document
  // changes. Stale safety via `alive` flag.
  useEffect(() => {
    if (!isOpen || !docRecord?.id) {
      setCurrentVersion(null);
      setPreviousVersion(null);
      return;
    }
    let alive = true;
    (async () => {
      try {
        const versions = await listVersions(docRecord.id!);
        if (!alive) return;
        const cur = versions.find((v) => v.id === docRecord.currentVersionId) ?? versions[0] ?? null;
        setCurrentVersion(cur);
        // "Previous" = the version this one supersedes. Falls back to
        // the next-newest by chronological order if the supersedes
        // pointer is missing (legacy data before the chain was
        // tracked).
        let prev: DocumentVersion | null = null;
        if (cur?.supersedesVersionId) {
          prev = versions.find((v) => v.id === cur.supersedesVersionId) ?? null;
        }
        if (!prev && cur) {
          const curIdx = versions.findIndex((v) => v.id === cur.id);
          if (curIdx >= 0 && curIdx + 1 < versions.length) prev = versions[curIdx + 1];
        }
        setPreviousVersion(prev);
      } catch {
        if (alive) { setCurrentVersion(null); setPreviousVersion(null); }
      }
    })();
    return () => { alive = false; };
  }, [isOpen, docRecord?.id, docRecord?.currentVersionId]);

  // Lazily fetch the raw PDF bytes — needed only to BAKE markups into a download
  // (viewing streams straight from the URL). Cached after the first fetch so a
  // second export doesn't re-download.
  const ensureBytes = useCallback(async (): Promise<Uint8Array | null> => {
    if (pdfBytes) return pdfBytes;
    if (!resolvedUrl) return null;
    try {
      const res = await fetch(resolvedUrl);
      if (!res.ok) return null;
      const buf = new Uint8Array(await res.arrayBuffer());
      setPdfBytes(buf);
      return buf;
    } catch { return null; }
  }, [pdfBytes, resolvedUrl]);

  // ─── PDF page + zoom state ────────────────────────────────────────────
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.2);

  // ─── Tool + style ─────────────────────────────────────────────────────
  // Pan (the grab hand) is the DEFAULT: open a drawing and immediately drag
  // it around, mouse or finger — like every real PDF viewer. Select is one
  // click (or V) away for editing markups.
  const [tool, setTool] = useState<Tool>("pan");
  const [color, setColor] = useState<ColorKey>("red");
  const [strokeWidth, setStrokeWidth] = useState(3);
  const [stampMenuOpen, setStampMenuOpen] = useState(false);
  // Custom uploaded stamps (PNG/JPG) persisted to localStorage so they survive
  // refresh. Stored as data URLs (small per stamp), capped at 12:
  // a full list says so and takes no more (nothing is dropped on its own).
  const [customStamps, setCustomStamps] = useState<{ id: string; name: string; src: string }[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const raw = window.localStorage.getItem("manufacturingos.customStamps");
      return raw ? JSON.parse(raw) : [];
    } catch { return []; }
  });
  const stampFileInputRef = useRef<HTMLInputElement>(null);
  const stampsFull = customStamps.length >= STAMP_CAP;
  // The stamp just taken off, for Undo (and where it sat).
  const [removedStamp, setRemovedStamp] = useState<{ stamp: { id: string; name: string; src: string }; at: number } | null>(null);

  const persistCustomStamps = (next: { id: string; name: string; src: string }[]) => {
    setCustomStamps(next);
    try { window.localStorage.setItem("manufacturingos.customStamps", JSON.stringify(next)); } catch {}
  };

  const onUploadStamp = (file: File) => {
    if (!file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const src = String(reader.result || "");
      if (!src || customStamps.length >= STAMP_CAP) return;
      setRemovedStamp(null);
      persistCustomStamps([{ id: `cs-${Date.now()}`, name: file.name, src }, ...customStamps]);
    };
    reader.readAsDataURL(file);
  };

  const removeCustomStamp = (id: string) => {
    const at = customStamps.findIndex((s) => s.id === id);
    if (at < 0) return;
    setRemovedStamp({ stamp: customStamps[at], at });
    persistCustomStamps(customStamps.filter((s) => s.id !== id));
  };
  const undoRemoveStamp = () => {
    if (!removedStamp || stampsFull) return;
    const next = [...customStamps];
    next.splice(Math.min(removedStamp.at, next.length), 0, removedStamp.stamp);
    persistCustomStamps(next);
    setRemovedStamp(null);
  };

  const addCustomStamp = async (src: string) => {
    const c = fabricRef.current; if (!c) return;
    // Fabric v6 renamed Image -> FabricImage; v7 keeps both. Resolve whichever
    // the installed build exposes via a minimal typed shim.
    const ImageCtor = ((fabric as unknown as { FabricImage?: FabricImageCtor; Image?: FabricImageCtor }).FabricImage
      ?? (fabric as unknown as { Image?: FabricImageCtor }).Image)!;
    const img = await ImageCtor.fromURL(src, { crossOrigin: "anonymous" });
    const k = Math.min(0.5, (200 * scale) / (img.width ?? 200));
    img.set({ ...inView((img.width ?? 200) * k, (img.height ?? 200) * k), scaleX: k, scaleY: k });
    c.add(img); c.setActiveObject(img);
    setStampMenuOpen(false);
    setTool("select");
  };

  // ─── Per-page Fabric state (normalized at scale 1.0) ──────────────────
  const [pageStates, setPageStates] = useState<Record<number, object>>(() => initialPageStates ?? {});

  // ─── View or edit ─────────────────────────────────────────────────────
  // It opens to look at. Edit shows the markup tools; Save keeps the marks
  // (a work package's on the package; a document's with its revision, under
  // your name: lib/documentMarkups). Leaving with marks not saved asks first.
  const [editing, setEditing] = useState(false);
  const editingRef = useRef(false);
  useEffect(() => { editingRef.current = editing; }, [editing]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ at: string; by: string | null } | null>(null);
  const [leaving, setLeaving] = useState<null | "view" | "close">(null);
  // The marks as last saved (or as opened): Discard puts these back.
  const savedStates = useRef<Record<number, object>>(initialPageStates ?? {});
  // Marks being painted onto a page (not an edit, not an Undo step). A count:
  // a zoom can start the next painting before the last one is done.
  const pageLoadingRef = useRef(0);
  // Bumped to paint the page again with other marks (loaded, discarded).
  const [paintKey, setPaintKey] = useState(0);
  const marksDoc = !onSave && docRecord?.id && docRecord.currentVersionId && currentUserId ? String(docRecord.id) : null;
  const marksVer = marksDoc ? String(docRecord!.currentVersionId) : null;
  const canSave = !!onSave || !!marksDoc;

  // ─── Form boxes (a work package's fillable forms) ─────────────────────
  // Typed in with Fill in (or a press on a box), kept by Save with the
  // marks, printed on Download, Print and the main action. A value shows in
  // its box as it will print; the file itself changes when it's built again.
  const fillBoxes = React.useMemo<FillBox[]>(() => (formBoxes ?? []).map((b) => ({ ...b, key: `${b.itemId}\u0000${b.name}` })), [formBoxes]);
  const hasForms = fillBoxes.length > 0;
  const fill = useFormFill(fillBoxes, { onEdit: () => { if (editingRef.current) setDirty(true); }, signer: currentUserId ?? null });
  // The values as last saved: Discard puts these back.
  const savedFills = useRef<FillVals>({});
  // A phone's keyboard up (typing in a box or a text mark): the viewer fits above it.
  const lift = useAboveKeyboard(isOpen && isMobile && editing);
  const hasFormsRef = useRef(hasForms);
  useEffect(() => { hasFormsRef.current = hasForms; });
  // The viewer itself (a text mark's typing box lives in it, so focus stays in the dialog).
  const rootRef = useRef<HTMLDivElement>(null);
  // The page on screen, as pdf.js drew it (the boxes go over it).
  const [shownPage, setShownPage] = useState<{ n: number; page: PdfPageProxy } | null>(null);
  useEffect(() => {
    if (!isOpen || !marksDoc || !marksVer) return;
    let live = true;
    void loadDocumentMarks(marksDoc, marksVer, currentUserId!).then((r) => {
      if (!live || !r || r === "missing") return;
      savedStates.current = r.pages;
      setPageStates(r.pages);
      setSaved(r.at ? { at: r.at, by: null } : null);
      setPaintKey((k) => k + 1);
    }).catch(() => undefined);
    return () => { live = false; };
  }, [isOpen, marksDoc, marksVer, currentUserId]);

  // ─── Page thumbnails ──────────────────────────────────────────────────
  // A strip of the pages down the left, any size (the slider), remembered
  // on this device. On a phone it opens over the page.
  const [thumbsOpen, setThumbsOpenState] = useState<boolean | null>(() => {
    try { const v = window.localStorage.getItem("mfgos:viewer-thumbs"); return v === "1" ? true : v === "0" ? false : null; } catch { return null; }
  });
  const setThumbsOpen = (v: boolean) => { setThumbsOpenState(v); try { window.localStorage.setItem("mfgos:viewer-thumbs", v ? "1" : "0"); } catch { /* a convenience */ } };
  const [thumbW, setThumbWState] = useState<number>(() => {
    try { const n = Number(window.localStorage.getItem("mfgos:viewer-thumb-w")); return n >= THUMB_MIN && n <= THUMB_MAX ? n : THUMB_DEFAULT; } catch { return THUMB_DEFAULT; }
  });
  const setThumbW = (n: number) => { setThumbWState(n); try { window.localStorage.setItem("mfgos:viewer-thumb-w", String(n)); } catch { /* a convenience */ } };
  // True while the parent bakes markups on close (keeps the editor up).
  const [committing, setCommitting] = useState(false);
  // True while we bake markups into the PDF for a "Send to Drafting" handoff.
  const [sendingDraft, setSendingDraft] = useState(false);

  // Undo/redo per-page snapshot stacks
  const undoRef = useRef<Record<number, string[]>>({});
  const redoRef = useRef<Record<number, string[]>>({});
  const restoringRef = useRef(false);

  // ─── Download / print action state ────────────────────────────────────
  const [pending, setPending] = useState<null | { type: "download" | "print" | "markup" }>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [markupBusy, setMarkupBusy] = useState(false);
  const [markupError, setMarkupError] = useState<string | null>(null);

  // Scroll/canvas wrapper — target for pan drags + Ctrl+wheel/pinch zoom.
  const canvasScrollRef = useRef<HTMLDivElement>(null);

  // ─── Fabric canvas ────────────────────────────────────────────────────
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fabricRef = useRef<fabric.Canvas | null>(null);

  useEffect(() => {
    if (!isOpen || !canvasRef.current) return;
    console.warn("[FullScreenViewer] viewer mounted (build: markup-stamp-v3)");
    const c = new fabric.Canvas(canvasRef.current, { isDrawingMode: false, selection: true });
    fabricRef.current = c;
    return () => { c.dispose(); fabricRef.current = null; };
  }, [isOpen]);

  // The text mark just put on, until typing in it ends (textAt).
  const newTextRef = useRef<fabric.FabricObject | null>(null);
  // A text mark left empty when typing ends is taken off. One just put on
  // leaves nothing behind (a press that placed it by mistake: no Undo step,
  // nothing to save). One that had words comes off as a step Undo puts back.
  useEffect(() => {
    const c = fabricRef.current;
    if (!isOpen || !c) return;
    const done = (e: { target?: unknown }) => {
      const t = e.target as { text?: string } | undefined;
      const fresh = !!t && newTextRef.current === (t as unknown as fabric.FabricObject);
      if (fresh) newTextRef.current = null;
      if (!t || typeof t.text !== "string" || t.text.trim()) return;
      // One that had words: off as a step, like any mark taken off.
      if (!fresh) { c.remove(t as unknown as fabric.FabricObject); return; }
      // One just put on: off without a step (putting it on was not one either, see textAt).
      const was = restoringRef.current;
      restoringRef.current = true;
      try { c.remove(t as unknown as fabric.FabricObject); }
      finally { restoringRef.current = was; }
    };
    // Words typed in a text mark are a change to save from the first key
    // (Save and the ask before leaving see them). Their Undo step is taken
    // when typing ends: fabric says the mark was modified then.
    const typed = () => { if (editingRef.current) setDirty(true); };
    c.on("text:editing:exited", done);
    c.on("text:changed", typed);
    return () => { c.off("text:editing:exited", done); c.off("text:changed", typed); };
  }, [isOpen]);

  // What Undo, Redo and Clear page can do on this page: the buttons show it.
  // (`page`: the page these were read from, so a page turn never shows the last page's.)
  const [hist, setHist] = useState({ undo: false, redo: false, marks: 0, page: 0 });
  // "Took all 3 marks off page 1" stays only until the page changes again.
  const [cleared, setCleared] = useState<string | null>(null);
  const syncHist = useCallback(() => {
    const c = fabricRef.current;
    setCleared(null);
    const next = { undo: (undoRef.current[currentPage]?.length ?? 0) > 1, redo: (redoRef.current[currentPage]?.length ?? 0) > 0, marks: c ? c.getObjects().length : 0, page: currentPage };
    setHist((h) => (h.undo === next.undo && h.redo === next.redo && h.marks === next.marks && h.page === next.page ? h : next));
  }, [currentPage]);

  // Undo snapshot, kept at scale 1 like the saved marks: a zoom or a page
  // turn paints the page again, and the steps taken before it still fit.
  const pushSnapshot = useCallback(() => {
    const canvas = fabricRef.current;
    // (Putting a step back, or painting the page, is not a step.)
    if (!canvas || restoringRef.current || pageLoadingRef.current) return;
    if (editingRef.current) setDirty(true);
    const json = JSON.stringify(normalize(canvas.toJSON(), scale));
    const stack = undoRef.current[currentPage] ?? [];
    stack.push(json);
    if (stack.length > 100) stack.shift();
    undoRef.current[currentPage] = stack;
    redoRef.current[currentPage] = [];
    syncHist();
  }, [currentPage, scale, syncHist]);
  // (For handlers kept across renders: always this page's stack.)
  const pushRef = useRef(pushSnapshot);
  useEffect(() => { pushRef.current = pushSnapshot; });

  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    const h = () => pushSnapshot();
    canvas.on("object:added", h);
    canvas.on("object:modified", h);
    canvas.on("object:removed", h);
    canvas.on("path:created", h);
    return () => {
      canvas.off("object:added", h);
      canvas.off("object:modified", h);
      canvas.off("object:removed", h);
      canvas.off("path:created", h);
    };
  }, [pushSnapshot]);

  const undo = useCallback(async () => {
    const canvas = fabricRef.current;
    // Typing in a text mark ends first. Words just typed are a step of their
    // own, so this takes off just those; an empty box coming off is the undo.
    const steps = undoRef.current[currentPage]?.length ?? 0;
    if (finishTyping(canvas) && (undoRef.current[currentPage]?.length ?? 0) === steps) return;
    const stack = undoRef.current[currentPage] ?? [];
    if (!canvas || stack.length < 2) return;
    if (editingRef.current) setDirty(true);
    const current = stack.pop()!;
    redoRef.current[currentPage] = [...(redoRef.current[currentPage] ?? []), current];
    const prev = stack[stack.length - 1];
    restoringRef.current = true;
    // (Steps are kept at scale 1: this one is brought to the zoom on screen.)
    try { await canvas.loadFromJSON(denormalize(JSON.parse(prev), scale)); canvas.requestRenderAll(); }
    finally { restoringRef.current = false; syncHist(); }
  }, [currentPage, scale, syncHist]);

  const redo = useCallback(async () => {
    const canvas = fabricRef.current;
    // (Typing in a text mark ends first: words just typed are a new step, with nothing to redo after it.)
    finishTyping(canvas);
    const stack = redoRef.current[currentPage] ?? [];
    if (!canvas || stack.length === 0) return;
    if (editingRef.current) setDirty(true);
    const next = stack.pop()!;
    undoRef.current[currentPage] = [...(undoRef.current[currentPage] ?? []), next];
    restoringRef.current = true;
    try { await canvas.loadFromJSON(denormalize(JSON.parse(next), scale)); canvas.requestRenderAll(); }
    finally { restoringRef.current = false; syncHist(); }
  }, [currentPage, scale, syncHist]);

  // ─── Tool-state on canvas ─────────────────────────────────────────────
  useEffect(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    canvas.isDrawingMode = false;
    canvas.selection = false;
    canvas.defaultCursor = "default";
    canvas.hoverCursor = "move";

    if (tool === "pen") {
      canvas.isDrawingMode = true;
      const b = new fabric.PencilBrush(canvas);
      b.color = COLOR_HEX[color]; b.width = strokeWidth * scale;
      canvas.freeDrawingBrush = b;
      canvas.defaultCursor = canvas.hoverCursor = "crosshair";
    } else if (tool === "highlight") {
      canvas.isDrawingMode = true;
      const b = new fabric.PencilBrush(canvas);
      b.color = HIGHLIGHT_RGBA[color]; b.width = 20 * scale;
      canvas.freeDrawingBrush = b;
      canvas.defaultCursor = canvas.hoverCursor = "crosshair";
    } else if (tool === "select") canvas.selection = true;
    else if (tool === "pan") canvas.defaultCursor = canvas.hoverCursor = "grab";
    else if (tool === "text") canvas.defaultCursor = canvas.hoverCursor = "text";
    else if (tool === "fill") canvas.defaultCursor = canvas.hoverCursor = "default";
    else if (tool === "eraser") canvas.defaultCursor = canvas.hoverCursor = "not-allowed";
    else canvas.defaultCursor = canvas.hoverCursor = "crosshair";

    const active = canvas.getActiveObject();
    if (active && tool === "select") {
      if (active.type === "i-text" || active.type === "text" || active.type === "textbox") {
        active.set({ fill: COLOR_HEX[color] });
      } else {
        active.set({ stroke: COLOR_HEX[color], strokeWidth: strokeWidth * scale });
      }
      canvas.requestRenderAll();
    }
  }, [tool, color, strokeWidth, scale]);

  // ─── Page-state normalization ─────────────────────────────────────────
  // (normalize and denormalize are above the component: Undo's steps use them too.)

  const saveCurrentPage = useCallback(() => {
    const canvas = fabricRef.current;
    if (!canvas) return;
    // Typing in a text mark ends first: its words are kept with the page (and
    // are an Undo step), and an empty one comes off instead of being kept.
    finishTyping(canvas);
    setPageStates((prev) => ({ ...prev, [currentPage]: normalize(canvas.toJSON(), scale) }));
  }, [currentPage, scale]);

  // On a phone the first page opens fit to the screen's width (pinch to zoom from there).
  const fitted = useRef(false);
  // Which marks were last painted (paintKey): when other marks are put on the pages, Undo starts over.
  const paintedKeyRef = useRef(0);
  const onPageLoaded = (page: PdfPageProxy) => {
    setShownPage({ n: currentPage, page });
    if (isMobile && !fitted.current) {
      fitted.current = true;
      const room = (canvasScrollRef.current?.clientWidth ?? 0) - 16;
      const w = page.getViewport({ scale: 1 }).width;
      if (room > 100 && w > 0) {
        const fit = Math.min(3, Math.max(0.3, room / w));
        if (Math.abs(fit - scale) > 0.02) { setScale(fit); return; }
      }
    }
    const canvas = fabricRef.current;
    if (!canvas) return;
    const vp = page.getViewport({ scale });
    canvas.setDimensions({ width: vp.width, height: vp.height });
    canvas.calcOffset();
    pageLoadingRef.current += 1;
    canvas.clear();
    const kept = pageStates[currentPage];
    // Other marks were put on the pages (loaded, or a discard): Undo starts over from them.
    if (paintedKeyRef.current !== paintKey) { paintedKeyRef.current = paintKey; undoRef.current = {}; redoRef.current = {}; }
    // A page keeps its Undo steps through a zoom or a page turn (this runs
    // every time the page is painted, and used to throw them away, so Clear
    // page then a zoom left nothing for Undo to put back). A page with no
    // steps yet starts from what it opens with.
    if (!undoRef.current[currentPage]?.length) {
      undoRef.current[currentPage] = [JSON.stringify(kept ?? normalize(canvas.toJSON(), scale))];
      redoRef.current[currentPage] = [];
    }
    const painted = () => { pageLoadingRef.current -= 1; syncHist(); };
    if (kept) canvas.loadFromJSON(denormalize(kept as CanvasJson, scale)).then(() => { canvas.requestRenderAll(); }).finally(painted);
    else painted();
  };

  const goPage = (n: number) => { if (n < 1 || n > numPages) return; saveCurrentPage(); setCurrentPage(n); };
  // A box opened on another page (Next, or Fill in): that page comes up.
  const goPageRef = useRef(goPage);
  useEffect(() => { goPageRef.current = goPage; });
  useEffect(() => {
    if (!fill.open) return;
    const b = fillBoxes.find((x) => x.key === fill.open);
    if (b && b.page !== currentPage - 1) goPageRef.current(b.page + 1);
    // (Only when the open box changes: paging by hand stays where it's put.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill.open]);
  // The arrow keys turn the page (left goes back a page, right forward).
  const pageStepRef = useRef<(d: number) => void>(() => {});
  useEffect(() => { pageStepRef.current = (d: number) => goPage(currentPage + d); });
  const setZoom = (n: number) => { saveCurrentPage(); setScale(Math.min(3, Math.max(0.5, n))); };

  // Ctrl+wheel zoom via the shared viewer hook — smoothed + throttled, and
  // attached exactly the way the book viewer does it. enabled:false → wheel-zoom
  // only (no drag-pan): this editor has its own Pan tool + Fabric overlay.
  const scaleRef = useRef(scale);
  useEffect(() => { scaleRef.current = scale; });
  // On a phone, Edit's tool rail takes some width: the page fits again.
  const shownRef = useRef(shownPage);
  useEffect(() => { shownRef.current = shownPage; });
  useEffect(() => {
    if (!isMobile) return;
    const id = requestAnimationFrame(() => {
      const p = shownRef.current?.page;
      const room = (canvasScrollRef.current?.clientWidth ?? 0) - 16;
      const w = p?.getViewport({ scale: 1 }).width ?? 0;
      if (room <= 100 || w <= 0) return;
      const fit = Math.min(3, Math.max(0.3, room / w));
      if (Math.abs(fit - scaleRef.current) > 0.02) { saveCurrentPage(); setScale(fit); }
    });
    return () => cancelAnimationFrame(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing, isMobile]);
  const panZoom = useViewerPanZoom({
    containerRef: canvasScrollRef,
    onZoom: (f) => setZoom(scaleRef.current * f),
    enabled: tool === "pan" || tool === "fill",
    anchorZoom: true,
  });

  // ─── Shape constructors ───────────────────────────────────────────────
  // Where a new note or stamp lands: the middle of the part of the page on
  // screen (not the page's top corner, which may be scrolled out of sight).
  const inView = useCallback((w: number, h: number): { left: number; top: number } => {
    const el = canvasRef.current;
    const sc = canvasScrollRef.current;
    if (!el || !sc) return { left: 80 * scale, top: 80 * scale };
    const r = el.getBoundingClientRect();
    const v = sc.getBoundingClientRect();
    const cx = Math.min(Math.max(v.left + v.width / 2, r.left), r.right) - r.left;
    const cy = Math.min(Math.max(v.top + v.height / 2, r.top), r.bottom) - r.top;
    return {
      left: Math.max(4, Math.min(cx - w / 2, r.width - w - 4)),
      top: Math.max(4, Math.min(cy - h / 2, r.height - h - 4)),
    };
  }, [scale]);
  // Text: the Text tool, then a press where it goes; it opens ready to type.
  const textAt = (canvas: fabric.Canvas, pt: { x: number; y: number }) => {
    const size = 14 * scale;
    const t = new fabric.IText("", {
      left: pt.x, top: pt.y - size * 0.6, fontFamily: "Helvetica", fill: COLOR_HEX[color], fontSize: size,
      cursorColor: COLOR_HEX[color], cursorWidth: Math.max(1.5, 2 * scale), editingBorderColor: "#2262e6", padding: 2,
      ...(rootRef.current ? { hiddenTextareaContainer: rootRef.current } : {}),
    });
    // Not an Undo step, and nothing to save, until there are words in it:
    // typing that ends with words is the step, and an empty one is taken off.
    const was = restoringRef.current;
    restoringRef.current = true;
    try { canvas.add(t); } finally { restoringRef.current = was; }
    canvas.setActiveObject(t);
    newTextRef.current = t;
    t.enterEditing();
    t.hiddenTextarea?.focus({ preventScroll: true });
    canvas.requestRenderAll();
  };
  const addStickyNote = useCallback(() => {
    const c = fabricRef.current; if (!c) return;
    const w = 180 * scale, h = 110 * scale;
    const r = new fabric.Rect({ width: w, height: h, fill: "rgba(254, 240, 138, 0.92)", stroke: "#ca8a04", strokeWidth: 1, rx: 6, ry: 6, shadow: new fabric.Shadow({ color: "rgba(0,0,0,0.25)", blur: 6, offsetX: 2, offsetY: 3 }) });
    const txt = new fabric.Textbox("Note…", { width: w - 16 * scale, top: 8 * scale, left: 8 * scale, fontSize: 14 * scale, fill: "#713f12", fontFamily: "Helvetica" });
    const g = new fabric.Group([r, txt], inView(w, h));
    c.add(g); c.setActiveObject(g); setTool("select");
  }, [scale, inView]);
  const addStamp = (label: string, tone: ColorKey) => {
    const c = fabricRef.current; if (!c) return;
    const txt = new fabric.Text(label, { fontFamily: "Helvetica", fontSize: 28 * scale, fontWeight: 900, fill: COLOR_HEX[tone], originX: "center", originY: "center" });
    const padX = 18 * scale, padY = 8 * scale;
    const box = new fabric.Rect({ width: (txt.width ?? 0) + padX * 2, height: (txt.height ?? 0) + padY * 2, fill: "transparent", stroke: COLOR_HEX[tone], strokeWidth: 3 * scale, originX: "center", originY: "center" });
    const g = new fabric.Group([box, txt], { ...inView((txt.width ?? 0) + padX * 2, (txt.height ?? 0) + padY * 2), angle: -8, opacity: 0.85 });
    c.add(g); c.setActiveObject(g); setStampMenuOpen(false); setTool("select");
  };
  // Take marks off as one step (one Undo puts them all back).
  const takeOff = useCallback((marks: fabric.FabricObject[]) => {
    const c = fabricRef.current; if (!c || !marks.length) return;
    restoringRef.current = true;
    try { c.discardActiveObject(); marks.forEach((o) => c.remove(o)); }
    finally { restoringRef.current = false; }
    c.requestRenderAll();
    pushRef.current();
  }, []);
  // (Typing in a text mark ends first, so Undo can put its words back.)
  const deleteSelected = useCallback(() => { const c = fabricRef.current; if (!c) return; finishTyping(c); takeOff(c.getActiveObjects()); }, [takeOff]);
  // Every mark on this page off at once, said, with Undo beside it.
  const clearPage = () => {
    const c = fabricRef.current; if (!c) return;
    finishTyping(c);
    const n = c.getObjects().length; if (!n) return;
    takeOff([...c.getObjects()]);
    setCleared(`Took ${n === 1 ? "the mark" : `all ${n} marks`} off page ${currentPage}. Undo puts ${n === 1 ? "it" : "them"} back.`);
  };
  useEffect(() => { if (!cleared) return; const t = window.setTimeout(() => setCleared(null), 6000); return () => window.clearTimeout(t); }, [cleared]);
  useEffect(() => { setCleared(null); }, [currentPage, editing]);

  // Where the picked mark's × sits: the middle of the button, always on the
  // page (a press on × takes the mark off).
  const [picked, setPicked] = useState<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const c = fabricRef.current;
    if (!isOpen || !c) return;
    const place = () => {
      const a = c.getActiveObject() as (fabric.FabricObject & { isEditing?: boolean }) | undefined;
      let next: { x: number; y: number } | null = null;
      if (a && editingRef.current && !a.isEditing) {
        const r = a.getBoundingRect();
        const w = c.getWidth(), h = c.getHeight(), right = r.left + r.width;
        // 24 px off the top-right corner, clear of the handle that sizes the
        // mark, and never off the page (22 is half the button on a touch
        // screen). Held in at the right edge it would sit on that handle, so
        // a mark near the right edge has it off its top-left corner instead.
        const fitsRight = right + 24 <= w - 22, fitsLeft = r.left - 24 >= 22;
        const x = fitsRight || !fitsLeft ? right + 24 : r.left - 24;
        next = { x: Math.round(Math.max(22, Math.min(x, w - 22))), y: Math.round(Math.max(22, Math.min(r.top - 24, h - 22))) };
      }
      setPicked((p) => (p?.x === next?.x && p?.y === next?.y ? p : next));
    };
    // Placed when a mark is picked or let go, and when typing in one starts
    // or ends: not on every frame drawn. While a mark is moved, sized or
    // turned its × is hidden (placing it each frame drew the whole viewer
    // again each frame, and the × trailed behind the mark).
    const hide = () => setPicked(null);
    const moving = ["object:moving", "object:scaling", "object:rotating", "object:resizing", "object:skewing"] as const;
    const settled = ["object:modified", "selection:created", "selection:updated", "selection:cleared", "text:editing:entered", "text:editing:exited", "mouse:up"] as const;
    moving.forEach((n) => { c.on(n, hide); });
    settled.forEach((n) => { c.on(n, place); });
    return () => { moving.forEach((n) => { c.off(n, hide); }); settled.forEach((n) => { c.off(n, place); }); };
  }, [isOpen]);

  // ─── Drag-to-draw for line/arrow/rect/cloud ───────────────────────────
  const draftRef = useRef<fabric.Object | null>(null);
  const draftStartRef = useRef<{ x: number; y: number } | null>(null);
  // Snap indicator (small green dot rendered over Fabric while snapping)
  const [snapDot, setSnapDot] = useState<{ x: number; y: number } | null>(null);

  // Build a list of "snap points" (line endpoints) from existing line objects.
  // We compute scene coords from the line's current center + half-length so
  // snapping still works after a line has been moved.
  const collectSnapPoints = (canvas: fabric.Canvas): { x: number; y: number }[] => {
    const pts: { x: number; y: number }[] = [];
    for (const obj of canvas.getObjects()) {
      if (obj.type !== "line") continue;
      const ln = obj as fabric.Line;
      const cp = ln.getCenterPoint();
      const dx = ((ln.x2 ?? 0) - (ln.x1 ?? 0)) / 2;
      const dy = ((ln.y2 ?? 0) - (ln.y1 ?? 0)) / 2;
      pts.push({ x: cp.x - dx, y: cp.y - dy });
      pts.push({ x: cp.x + dx, y: cp.y + dy });
    }
    return pts;
  };

  // Snap candidate cursor to nearest line endpoint (within `tol` scene px).
  const snapToEndpoint = (
    pt: { x: number; y: number },
    canvas: fabric.Canvas,
    tol = 10
  ): { x: number; y: number; snapped: boolean } => {
    const tolerance = tol * scale;
    let best: { x: number; y: number } | null = null;
    let bestDist = tolerance;
    for (const p of collectSnapPoints(canvas)) {
      const d = Math.hypot(p.x - pt.x, p.y - pt.y);
      if (d < bestDist) { best = p; bestDist = d; }
    }
    return best ? { ...best, snapped: true } : { ...pt, snapped: false };
  };

  // Constrain a vector to 15° increments (shift-drag angle snap).
  const constrainAngle = (
    start: { x: number; y: number },
    pt: { x: number; y: number }
  ) => {
    const dx = pt.x - start.x;
    const dy = pt.y - start.y;
    const len = Math.hypot(dx, dy);
    const step = Math.PI / 12; // 15°
    const ang = Math.round(Math.atan2(dy, dx) / step) * step;
    return { x: start.x + Math.cos(ang) * len, y: start.y + Math.sin(ang) * len };
  };

  // SVG path for a Bluebeam-style rev cloud along a rectangle perimeter.
  // Uses outward-bulging arcs so the cloud reads as a closed scalloped shape.
  const buildCloudPath = (x1: number, y1: number, x2: number, y2: number, scallop = 10): string => {
    const lx = Math.min(x1, x2), rx = Math.max(x1, x2);
    const ty = Math.min(y1, y2), by = Math.max(y1, y2);
    const w = rx - lx, h = by - ty;
    const target = Math.max(8, scallop * scale);
    const sx = Math.max(2, Math.round(w / (target * 1.5)));
    const sy = Math.max(2, Math.round(h / (target * 1.5)));
    const dx = w / sx, dy = h / sy;
    const r = Math.min(dx, dy) / 1.4;
    let d = `M ${lx} ${ty}`;
    // Top: left → right (sweep=0 bulges upward)
    for (let i = 1; i <= sx; i++) d += ` A ${r} ${r} 0 0 0 ${lx + i * dx} ${ty}`;
    // Right: top → bottom (sweep=0 bulges right)
    for (let i = 1; i <= sy; i++) d += ` A ${r} ${r} 0 0 0 ${rx} ${ty + i * dy}`;
    // Bottom: right → left
    for (let i = 1; i <= sx; i++) d += ` A ${r} ${r} 0 0 0 ${rx - i * dx} ${by}`;
    // Left: bottom → top
    for (let i = 1; i <= sy; i++) d += ` A ${r} ${r} 0 0 0 ${lx} ${by - i * dy}`;
    d += " Z";
    return d;
  };

  const onCanvasMouseDown = (e: React.PointerEvent) => {
    const canvas = fabricRef.current;
    if (!canvas) return;

    if (tool === "text") {
      const pt = canvas.getScenePoint(e.nativeEvent);
      const editing = canvas.getActiveObject() as (fabric.FabricObject & { isEditing?: boolean; exitEditing?: () => void }) | undefined;
      const hit = canvas.getObjects().reverse().find((o) => o.containsPoint(pt));
      // On a text mark: type in it.
      if (hit && (hit.type === "i-text" || hit.type === "textbox")) {
        const t = hit as fabric.IText;
        if (editing && editing !== hit && editing.isEditing) editing.exitEditing?.();
        canvas.setActiveObject(t);
        if (!t.isEditing) { t.enterEditing(); t.hiddenTextarea?.focus({ preventScroll: true }); }
        canvas.requestRenderAll();
        return;
      }
      // Typing in one: a press away finishes it.
      if (editing?.isEditing) { editing.exitEditing?.(); canvas.discardActiveObject(); canvas.requestRenderAll(); return; }
      textAt(canvas, pt);
      return;
    }

    if (tool === "eraser") {
      const pt = canvas.getScenePoint(e.nativeEvent);
      const target = canvas.getObjects().reverse().find((o) => o.containsPoint(pt));
      if (target) canvas.remove(target);
      return;
    }

    // For shape tools, if the click hits an existing object, drop into Select
    // and let Fabric handle the move/rotate/scale gesture. This avoids the
    // 'crosshair keeps drawing while I'm trying to drag' problem.
    if (tool === "line" || tool === "arrow" || tool === "rect" || tool === "cloud") {
      // Use a manual hit test instead of canvas.findTarget — Fabric v7
      // changed findTarget's return type to a wrapper, which fails the
      // production TS build. containsPoint is stable across versions.
      const pt = canvas.getScenePoint(e.nativeEvent);
      const hit = canvas.getObjects().reverse().find((o) => o.containsPoint(pt));
      if (hit) {
        setTool("select");
        canvas.selection = true;
        canvas.setActiveObject(hit);
        canvas.requestRenderAll();
        return;
      }
    }

    if (tool === "line" || tool === "arrow") {
      const raw = canvas.getScenePoint(e.nativeEvent);
      const snap = snapToEndpoint(raw, canvas);
      const start = { x: snap.x, y: snap.y };
      const line = new fabric.Line([start.x, start.y, start.x, start.y], {
        stroke: COLOR_HEX[color], strokeWidth: strokeWidth * scale, selectable: false,
      });
      canvas.add(line);
      draftRef.current = line;
      draftStartRef.current = start;
      return;
    }

    if (tool === "rect") {
      const pt = canvas.getScenePoint(e.nativeEvent);
      const r = new fabric.Rect({
        left: pt.x, top: pt.y, width: 1, height: 1,
        fill: "transparent", stroke: COLOR_HEX[color], strokeWidth: strokeWidth * scale, selectable: false,
      });
      canvas.add(r);
      draftRef.current = r;
      draftStartRef.current = { x: pt.x, y: pt.y };
      return;
    }

    if (tool === "cloud") {
      const pt = canvas.getScenePoint(e.nativeEvent);
      // Initial path is a degenerate dot; replaced on every move
      const path = new fabric.Path(`M ${pt.x} ${pt.y} Z`, {
        fill: "transparent", stroke: COLOR_HEX[color], strokeWidth: strokeWidth * scale, selectable: false,
      });
      canvas.add(path);
      draftRef.current = path;
      draftStartRef.current = { x: pt.x, y: pt.y };
      return;
    }
  };

  const onCanvasMouseMove = (e: React.PointerEvent) => {
    const canvas = fabricRef.current;
    if (!canvas) return;

    // Hover snap preview when we're about to start a line/arrow
    if ((tool === "line" || tool === "arrow") && !draftRef.current) {
      const raw = canvas.getScenePoint(e.nativeEvent);
      const snap = snapToEndpoint(raw, canvas);
      setSnapDot(snap.snapped ? { x: snap.x, y: snap.y } : null);
      return;
    }

    if ((tool === "line" || tool === "arrow") && draftRef.current && draftStartRef.current) {
      const raw = canvas.getScenePoint(e.nativeEvent);
      let pt: { x: number; y: number } = { x: raw.x, y: raw.y };
      const endSnap = snapToEndpoint(raw, canvas);
      if (endSnap.snapped) pt = { x: endSnap.x, y: endSnap.y };
      else if (e.shiftKey) pt = constrainAngle(draftStartRef.current, raw);
      setSnapDot(endSnap.snapped ? { x: endSnap.x, y: endSnap.y } : null);
      const ln = draftRef.current as fabric.Line;
      ln.set({ x2: pt.x, y2: pt.y });
      canvas.requestRenderAll();
      return;
    }

    if (tool === "rect" && draftRef.current && draftStartRef.current) {
      const pt = canvas.getScenePoint(e.nativeEvent);
      const s = draftStartRef.current;
      const r = draftRef.current as fabric.Rect;
      r.set({
        left: Math.min(s.x, pt.x), top: Math.min(s.y, pt.y),
        width: Math.abs(pt.x - s.x), height: Math.abs(pt.y - s.y),
      });
      r.setCoords();
      canvas.requestRenderAll();
      return;
    }

    if (tool === "cloud" && draftRef.current && draftStartRef.current) {
      const pt = canvas.getScenePoint(e.nativeEvent);
      const s = draftStartRef.current;
      const d = buildCloudPath(s.x, s.y, pt.x, pt.y);
      // Replace the draft path: removing + re-adding is the most reliable
      // path-update strategy across fabric versions.
      canvas.remove(draftRef.current);
      const next = new fabric.Path(d, {
        fill: "transparent", stroke: COLOR_HEX[color], strokeWidth: strokeWidth * scale, selectable: false,
      });
      canvas.add(next);
      draftRef.current = next;
      canvas.requestRenderAll();
      return;
    }
  };

  const onCanvasMouseUp = () => {
    setSnapDot(null);
    const canvas = fabricRef.current;
    if (!canvas) return;

    if ((tool === "line" || tool === "arrow") && draftRef.current) {
      const ln = draftRef.current as fabric.Line;
      ln.set({ selectable: true }); ln.setCoords();
      if (tool === "arrow") {
        const x1 = ln.x1 ?? 0, y1 = ln.y1 ?? 0, x2 = ln.x2 ?? 0, y2 = ln.y2 ?? 0;
        const angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
        const head = new fabric.Triangle({
          left: x2, top: y2, originX: "center", originY: "center",
          width: 14 * scale, height: 18 * scale, fill: COLOR_HEX[color], angle: angle + 90,
        });
        canvas.add(head);
      }
    } else if (tool === "rect" && draftRef.current) {
      const r = draftRef.current as fabric.Rect;
      // Discard zero-sized rects from accidental clicks
      if ((r.width ?? 0) < 2 || (r.height ?? 0) < 2) canvas.remove(r);
      else r.set({ selectable: true });
    } else if (tool === "cloud" && draftRef.current) {
      const p = draftRef.current as fabric.Path;
      p.set({ selectable: true });
    }

    draftRef.current = null;
    draftStartRef.current = null;
  };

  // ─── Keyboard shortcuts ───────────────────────────────────────────────
  // Escape steps out one layer: the stamp menu or a drawing tool, then the
  // phone code, and once nothing is open it closes the viewer (same as the X).
  // It shares the dialog stack, so a dialog opened over the viewer (the
  // stamped-copy question, a confirm) closes first.
  const escState = useRef({ tool, stampMenuOpen, pending: !!pending, diffOpen, phoneQrOpen, editing, boxOpen: !!fill.open });
  useEffect(() => { escState.current = { tool, stampMenuOpen, pending: !!pending, diffOpen, phoneQrOpen, editing, boxOpen: !!fill.open }; });
  const closeBoxRef = useRef(() => fill.go(null));
  useEffect(() => { closeBoxRef.current = () => fill.go(null); });
  const leaveRef = useRef<(to: "view" | "close") => void>(() => {});
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  // A menu open in the chrome closes itself on Escape; the viewer stays. The
  // menu is gone by the time the close below runs, so look before it goes.
  const menuOpenAtEsc = useRef(false);
  useEffect(() => {
    if (!isOpen) return;
    const look = (e: KeyboardEvent) => {
      if (e.key === "Escape") menuOpenAtEsc.current = !!document.querySelector("[data-fullscreen-viewer] [role=menu]");
    };
    window.addEventListener("keydown", look, true);
    return () => window.removeEventListener("keydown", look, true);
  }, [isOpen]);
  useEscapeClose(() => {
    const st = escState.current;
    if (st.diffOpen) return; // the compare window handles its own Escape
    if (menuOpenAtEsc.current) return;
    if (st.phoneQrOpen) { setPhoneQrOpen(false); return; }
    // A form box open: Escape closes it (the tool stays).
    if (st.boxOpen) { closeBoxRef.current(); return; }
    if (st.stampMenuOpen || st.tool !== "pan") { setStampMenuOpen(false); setTool("pan"); return; }
    if (st.editing) { leaveRef.current("view"); return; }
    // A box being typed in keeps the key, and the first Escape leaves the box.
    // A slider or a tick box is not typing: Escape and Back still close from there.
    const active = document.activeElement;
    const typing = active instanceof HTMLTextAreaElement
      || (active instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "submit"].includes(active.type));
    if (typing) { (active as HTMLElement).blur(); return; }
    closeBtnRef.current?.click();
  }, isOpen);
  // Focus: the viewer takes it when it opens (the button that opened it may
  // sit in a dialog now hidden under it) and keeps Tab inside while it is the
  // layer on top, so Tab never wanders through the page behind. (The mark is
  // taken after useEscapeClose above has put it in the stack.)
  useEffect(() => {
    if (!isOpen) return;
    const el = rootRef.current;
    if (!el) return;
    const mark = layerMark();
    const raf = requestAnimationFrame(() => { if (!el.contains(document.activeElement)) el.focus({ preventScroll: true }); });
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Tab" || e.defaultPrevented || !nothingAbove(mark)) return;
      const at = document.activeElement as HTMLElement | null;
      const inside = !!at && el.contains(at);
      // Focus in a menu or picker drawn outside the viewer: left to it.
      if (!inside && at && at !== document.body) return;
      const stops = Array.from(el.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]'))
        .filter((x) => x.tabIndex >= 0 && x.getClientRects().length > 0);
      const first = stops[0], last = stops[stops.length - 1];
      if (!first) { e.preventDefault(); el.focus({ preventScroll: true }); return; }
      const out = e.shiftKey ? (!inside || at === first || at === el) : (!inside || at === last);
      if (out) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => { cancelAnimationFrame(raf); document.removeEventListener("keydown", onKey); };
  }, [isOpen]);
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      // Typing (a form box, a text mark, any field): the keys are the words.
      const act = fabricRef.current?.getActiveObject() as { isEditing?: boolean } | undefined;
      if (act?.isEditing) return;
      const tgt = e.target as HTMLElement | null;
      if (tgt instanceof HTMLInputElement || tgt instanceof HTMLTextAreaElement || tgt instanceof HTMLSelectElement || tgt?.isContentEditable) return;
      // Looking, not editing: only the page keys.
      if (!editingRef.current && !["ArrowLeft", "ArrowRight", "PageUp", "PageDown"].includes(e.key)) return;
      const meta = e.ctrlKey || e.metaKey;
      if (meta && e.key.toLowerCase() === "z" && !e.shiftKey) { e.preventDefault(); void undo(); return; }
      if (meta && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) { e.preventDefault(); void redo(); return; }
      if (e.key === "Delete" || e.key === "Backspace") {
        const act = fabricRef.current?.getActiveObject();
        if (act && (act.type === "i-text" || act.type === "textbox") && (act as unknown as { isEditing?: boolean }).isEditing) return;
        deleteSelected(); return;
      }
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement) return;
      if (escState.current.pending || escState.current.diffOpen) return;
      if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); pageStepRef.current(-1); return; }
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); pageStepRef.current(1); return; }
      const k = e.key.toLowerCase();
      if (k === "v") setTool("select");
      else if (k === "h") setTool("pan");
      else if (k === "p") setTool("pen");
      else if (k === "l") setTool("line");
      else if (k === "a") setTool("arrow");
      else if (k === "r") setTool("rect");
      else if (k === "t") setTool("text");
      else if (k === "f" && hasFormsRef.current) setTool("fill");
      else if (k === "n") addStickyNote();
      else if (k === "e") setTool("eraser");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isOpen, undo, redo, addStickyNote, deleteSelected]);

  // ─── Download / Print (original document, optionally stamped) ─────────
  const controlState = docRecord && currentUserId
    ? determineControlState(docRecord, currentUserId) : "uncontrolled";
  const isControlled = controlState === "controlled";

  const runDocAction = async (type: "download" | "print") => {
    if (!docRecord || !currentUserId) return;
    setActionBusy(true); setActionError(null);
    try {
      const ctx = { doc: docRecord, fileUrl: resolvedUrl ?? url, userId: currentUserId,
        userEmail: currentUserEmail ?? null, userLabel: currentUserEmail ?? null,
        versionId: docRecord.currentVersionId ?? undefined };
      if (type === "download") await downloadDocumentPdf(ctx);
      else await printDocumentPdf(ctx);
      setPending(null);
    } catch (e) {
      setActionError(friendlyError(e));
    } finally { setActionBusy(false); }
  };
  // ─── Save ─────────────────────────────────────────────────────────────
  const currentStates = (): Record<number, object> => {
    const states: Record<number, object> = { ...pageStates };
    if (fabricRef.current) states[currentPage] = normalize(fabricRef.current.toJSON(), scale) as object;
    return states;
  };
  const saveMarks = async (): Promise<boolean> => {
    if (!canSave) return false;
    setSaving(true); setSaveError(null);
    try {
      saveCurrentPage();
      const states = currentStates();
      let at = new Date().toISOString();
      const vals = fill.vals;
      if (onSave) await onSave(states, hasForms && Object.keys(vals).length ? fillsByItem(vals) : undefined);
      else if (marksDoc && marksVer && docRecord?.orgId && currentUserId) {
        at = await saveDocumentMarks({ orgId: String(docRecord.orgId), documentId: marksDoc, versionId: marksVer, pages: states, uid: currentUserId });
      }
      savedStates.current = states;
      savedFills.current = vals;
      setSaved({ at, by: currentUserEmail ?? null });
      setDirty(false);
      return true;
    } catch (e) {
      // What the caller already worded as "Not saved: ..." goes as written.
      setSaveError(e instanceof Error && (e.message === MARKS_TABLE_MISSING || e.message.startsWith("Not saved: ")) ? e.message : `Not saved: ${friendlyError(e)}`);
      return false;
    } finally { setSaving(false); }
  };
  const discardMarks = () => {
    setPageStates(savedStates.current);
    fill.reset(savedFills.current);
    undoRef.current = {}; redoRef.current = {};
    setDirty(false); setSaveError(null);
    setPaintKey((k) => k + 1);
  };
  const stopEditing = () => { setEditing(false); setTool("pan"); setStampMenuOpen(false); fill.go(null); };
  // Fill in: into Edit with the form tool, at a box (or the first empty one).
  const startFill = (key?: string | null) => {
    if (!editingRef.current) { editingRef.current = true; setEditing(true); setSaveError(null); }
    setTool("fill");
    setStampMenuOpen(false);
    if (key !== undefined) fill.go(key);
  };
  // Leaving Edit, or the viewer: marks not saved are asked about first.
  const requestLeave = (to: "view" | "close") => {
    // Typing in a text mark ends first: an empty one comes off, so a press
    // that placed one by mistake never asks to be saved.
    finishTyping(fabricRef.current);
    if (dirty) { setLeaving(to); return; }
    if (to === "view") stopEditing(); else void handleClose();
  };
  leaveRef.current = requestLeave;
  const savedWords = saving ? "Saving…" : dirty ? "Not saved yet"
    : saved ? `Saved ${new Date(saved.at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}${saved.by && saved.by !== currentUserEmail ? ` by ${saved.by}` : ""}`
    : canSave ? "Nothing saved yet" : "Marks here aren't kept: Download with markups saves a copy";

  // A file that isn't a library document: the PDF with the marks drawn on
  // it, handed to the caller's Download, Print or main action.
  const runFile = async (fn: (pdf: Uint8Array, marks: Record<number, object>, fills?: FormFills) => void | Promise<void>) => {
    setActionBusy(true); setActionError(null);
    try {
      saveCurrentPage();
      const states: Record<number, object> = { ...pageStates };
      if (fabricRef.current) states[currentPage] = normalize(fabricRef.current.toJSON(), scale) as object;
      const src = await ensureBytes();
      if (!src) throw new Error("The file couldn't be read. Close it and open it again.");
      // What's typed in the form boxes goes on first (the marks go over it).
      const vals = fill.vals;
      const filled = hasForms && Object.keys(vals).length > 0;
      const marked = Object.values(states).some((st) => ((st as { objects?: unknown[] }).objects?.length ?? 0) > 0);
      const boxes = fillBoxes.map((b) => ({ ...b, name: b.key }));
      let out: Uint8Array = src;
      if (filled && marked) {
        // Both: the file is read once and written once, not once for each
        // (on a long package that was a second wait with the screen stuck).
        const doc = await PDFDocument.load(src);
        await drawFieldsOnDoc(doc, boxes, vals);
        await bakeMarkupIntoDoc(doc, states);
        out = await doc.save();
      } else if (filled) out = await drawFields(src, boxes, vals);
      else if (marked) out = await bakeMarkupIntoPdf(src, states);
      await fn(out, states, filled ? fillsByItem(vals) : undefined);
    } catch (e) {
      setActionError(e instanceof Error && e.message.startsWith("Not saved: ") ? e.message : friendlyError(e));
    } finally { setActionBusy(false); }
  };
  const requestDownload = () => {
    if (file) { void runFile(file.download); return; }
    if (!docRecord || !currentUserId) return;
    if (isControlled) void runDocAction("download"); else setPending({ type: "download" });
  };
  const requestPrint = () => {
    if (file) { void runFile(file.print); return; }
    if (!docRecord || !currentUserId) return;
    if (isControlled) void runDocAction("print"); else setPending({ type: "print" });
  };

  /**
   * Open a new drafting request pre-filled with this document as the
   * source / reference. The destination route reads query params:
   *  - title         "Revision: <docNumber> – <docTitle>"
   *  - description   prefilled body that names the source doc + rev
   *  - sourceDocId   so the request can backlink to this document
   *  - sourceDocNum  so the form has the doc number even pre-fetch
   *  - sourceDocTitle
   *  - sourceDocRev
   *  - sourceFileUrl (the R2 path so /requests/new can resolve and attach)
   *  - sourceFileName
   */
  const sendToDrafting = async () => {
    if (!docRecord || sendingDraft) return;
    setSendingDraft(true);
    try {
      const d = docRecord;
      const filename = (() => {
        const base = (d.name || d.title || "document").replace(/\s+/g, "_");
        return base.endsWith(".pdf") ? base : `${base}.pdf`;
      })();

      // Pull a sheet number / unit out of either the typed columns or any
      // custom metadata field, so the request body is prefilled the same way
      // the curated-book handoff does it.
      const metaVal = (re: RegExp): string | null => {
        const m = (d.metadata ?? {}) as Record<string, unknown>;
        for (const [k, v] of Object.entries(m)) if (re.test(k) && v != null && v !== "") return String(v);
        return null;
      };
      const sheet = d.sheetNumber != null ? String(d.sheetNumber) : metaVal(/sheet/i);
      const unit = metaVal(/\bunit\b|\barea\b/i) ?? "";
      const docNum = docNumber || d.documentNumber || "";
      const docTitle = title || d.title || "";
      const docRev = rev || shownRevision(d.rev, uploadedName(d)) || "";

      // Capture any markups the user has drawn (including the live page).
      saveCurrentPage();
      const states: Record<number, object> = { ...pageStates };
      if (fabricRef.current) states[currentPage] = normalize(fabricRef.current.toJSON(), scale) as object;
      const hasMarkup = Object.values(states).some(
        (p) => ((p as { objects?: unknown[] }).objects?.length ?? 0) > 0,
      );

      // If there are markups, bake them into the PDF and hand THAT off, so the
      // marked-up sheet — not the clean original — lands in the request's
      // source files. With no markups we keep the original-attachment path.
      let draftKey = "";
      if (hasMarkup) {
        const bytes = await ensureBytes();
        if (bytes) {
          try {
            const baked = await bakeMarkupIntoPdf(bytes, states);
            const stem = `${docNum || docTitle || "sheet"}${docRev ? `_Rev${docRev}` : ""}_markup`.replace(/[^\w.\-]+/g, "_");
            draftKey = await stashDraft([{ name: `${stem}.pdf`, blob: new Blob([baked as BlobPart], { type: "application/pdf" }), docId: d.id, docNumber: docNum }]);
          } catch (e) {
            console.error("bake markup for drafting failed; falling back to clean original", e);
          }
        }
      }

      const description = [
        `Source: ${docNum || "(no number)"}${docRev ? ` Rev ${docRev}` : ""}${sheet ? ` · Sheet ${sheet}` : ""}${docTitle ? ` - ${docTitle}` : ""}`,
        draftKey ? "(marked-up sheet attached as a Source file)" : "",
        unit ? `\nUnit: ${unit}` : "",
        "\nWhat needs to change:\n- ",
      ].filter(Boolean).join("\n");

      const params = new URLSearchParams({
        title: `Revision: ${docNum || "Document"} – ${docTitle}`.trim(),
        description,
        sourceDocId: String(d.id || ""),
        sourceDocNum: String(docNum),
        sourceDocTitle: String(docTitle),
        sourceDocRev: String(docRev),
      });
      if (draftKey) {
        // The baked markup carries the content — skip the clean-original
        // attachment so the request doesn't get a duplicate of the sheet.
        params.set("draft", draftKey);
      } else {
        params.set("sourceFileUrl", String(url || ""));
        params.set("sourceFileName", filename);
      }
      if (unit) params.set("unit", unit);
      router.push(`/requests/new?${params.toString()}`);
    } catch (e) {
      console.error("Send to drafting failed", e);
      setSendingDraft(false);
    }
  };

  // ─── Download with markup baked in ────────────────────────────────────
  // Applies the same UNCONTROLLED-COPY watermark + footer + audit row as a
  // plain Download when the user does not hold a checkout, so the markup
  // export never bypasses the document-control gate.
  const downloadWithMarkup = async () => {
    if (!resolvedUrl) return;
    setMarkupBusy(true); setMarkupError(null);
    // Recompute control state from props at the moment of execution rather
    // than relying on a captured closure — defends against any stale React
    // batching and makes the decision tree easier to debug.
    const liveState: "controlled" | "uncontrolled" =
      docRecord && currentUserId
        ? determineControlState(docRecord, currentUserId)
        : "uncontrolled";
    const stampNow = liveState !== "controlled";
    console.warn("[FullScreenViewer] downloadWithMarkup", {
      liveState, stampNow, hasDocRecord: !!docRecord, currentUserId,
      checkedOutBy: docRecord?.checkedOutBy,
    });

    try {
      saveCurrentPage();
      let currentNorm: CanvasJson | null = null;
      if (fabricRef.current) currentNorm = normalize(fabricRef.current.toJSON(), scale);

      const srcBytes = await ensureBytes();
      if (!srcBytes) { setMarkupError("Couldn't load the PDF to export."); setMarkupBusy(false); return; }
      const pdfDoc = await PDFDocument.load(srcBytes);
      const pages = pdfDoc.getPages();

      const states: Record<number, object> = { ...pageStates };
      if (currentNorm) states[currentPage] = currentNorm;

      // 1. Bake Fabric annotations into each page
      for (const [k, st] of Object.entries(states)) {
        const pn = parseInt(k, 10);
        if (pn < 1 || pn > pages.length) continue;
        const page = pages[pn - 1];
        const { width, height } = page.getSize();
        const tempEl = window.document.createElement("canvas");
        const sc = new fabric.StaticCanvas(tempEl, { width: 1000, height: 1000 });
        await sc.loadFromJSON(st as CanvasJson);
        sc.setDimensions({ width, height });
        sc.renderAll();
        const png = sc.toDataURL({ format: "png", multiplier: 2 });
        const pngBytes = await fetch(png).then((r) => r.arrayBuffer());
        const img = await pdfDoc.embedPng(pngBytes);
        page.drawImage(img, { x: 0, y: 0, width, height });
      }

      // 2. Apply UNCONTROLLED stamp on top if the user doesn't hold checkout
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 24 * 3600 * 1000);
      let suffix = "_markup";
      if (stampNow) {
        await applyStampToPdfDoc(pdfDoc, {
          sourceBytes: pdfBytes ?? undefined,
          userLabel: currentUserEmail ?? undefined,
          email: currentUserEmail ?? undefined,
          timestamp: now,
          expiresAt,
          watermarkText: "UNCONTROLLED - FOR REVIEW ONLY",
          footerNotice: `${docNumber || title || "Document"} Rev ${rev ?? "?"} WITH MARKUPS at time of export: markups are not part of the controlled revision.`,
          verifyUrl: docRecord?.id && docRecord.currentVersionId && publicOrigin()
            ? `${publicOrigin()}/verify/${docRecord.id}?v=${docRecord.currentVersionId}`
            : undefined,
        });
        suffix = "_markup_UNCONTROLLED";
      }

      // 3. Save + trigger local download
      const bytes = await pdfDoc.save();
      const blob = new Blob([bytes as BlobPart], { type: "application/pdf" });
      const u = URL.createObjectURL(blob);
      const stem = `${docNumber || title || "document"}${rev ? `_Rev${rev}` : ""}${suffix}`.replace(/[^\w.\-]+/g, "_");
      const a = window.document.createElement("a");
      a.href = u; a.download = `${stem}.pdf`;
      window.document.body.appendChild(a); a.click(); window.document.body.removeChild(a);
      URL.revokeObjectURL(u);

      // 4. Audit log — same row shape as a plain Download
      if (docRecord && currentUserId) {
        await logDownloadAudit({
          doc: docRecord,
          versionId: docRecord.currentVersionId ?? undefined,
          userId: currentUserId,
          userEmail: currentUserEmail ?? null,
          state: liveState,
          expiresAt: stampNow ? expiresAt : null,
        });
        // Marking up is the most edit-like act in the viewer — record it so
        // overlap advisories and provenance see the work.
        if (docRecord.orgId && docRecord.id) {
          void recordIntent({
            orgId: docRecord.orgId,
            documentId: docRecord.id,
            libraryId: docRecord.libraryId ?? null,
            userId: currentUserId,
            userName: currentUserEmail?.split("@")[0] ?? null,
            kind: "edit",
            source: "download",
            baseVersionId: docRecord.currentVersionId ?? null,
          });
        }
      }

      setPending(null);
    } catch (e) {
      console.error("Markup download failed", e);
      setMarkupError(friendlyError(e));
    } finally { setMarkupBusy(false); }
  };

  // Always force the confirm modal when the doc is uncontrolled so the user
  // can't quietly bypass the watermark by clicking too fast. Only skip the
  // modal in the ad-hoc viewer case where we have no doc/user context.
  const requestMarkupDownload = () => {
    console.warn("[FullScreenViewer] requestMarkupDownload entry", {
      hasResolvedUrl: !!resolvedUrl, hasDocRecord: !!docRecord, currentUserId,
    });
    if (!resolvedUrl) return;
    if (!docRecord || !currentUserId) {
      console.warn("[FullScreenViewer] no doc/user context → direct downloadWithMarkup");
      void downloadWithMarkup();
      return;
    }
    const live = determineControlState(docRecord, currentUserId);
    console.warn("[FullScreenViewer] live control state:", live);
    if (live === "controlled") {
      // User holds checkout → raw bake, no stamp, no modal
      void downloadWithMarkup();
      return;
    }
    console.warn("[FullScreenViewer] opening uncontrolled confirm modal");
    setPending({ type: "markup" });
  };

  if (!isOpen) return null;

  // Report the latest per-page markup (including the live current page) before
  // closing, so a parent can persist it across opens.
  const handleClose = async () => {
    const canvas = fabricRef.current;
    const merged: Record<number, object> = { ...pageStates };
    if (canvas) merged[currentPage] = normalize(canvas.toJSON(), scale) as object;
    if (onCommit) {
      // Stay up showing "applying…" until the parent has the baked sheet ready,
      // so closing doesn't flash the un-marked original.
      setCommitting(true);
      try { await onCommit(merged); } catch (e) { console.error("markup commit failed", e); }
      setCommitting(false);
    } else if (onPageStatesChange) {
      onPageStatesChange(merged);
    }
    onClose();
  };

  // A drawing tool: quiet, or a white pill when chosen.
  const toolBtn = (value: Tool, Icon: LucideIcon, label: string) => (
    <button key={value} type="button" onClick={() => setTool(value)} title={label} aria-label={label} aria-pressed={tool === value}
      className={vTool(tool === value)}>
      <Icon className="w-5 h-5" />
    </button>
  );
  const railBtn = "w-9 h-9 sm:w-10 sm:h-10 pointer-coarse:w-11 pointer-coarse:h-11 shrink-0 rounded-lg grid place-items-center text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-ink-2)] transition-colors";
  const railLine = <div className="w-7 h-px shrink-0 bg-[var(--color-border)] my-1" aria-hidden="true" />;

  // Detect whether the doc has any equipment tags worth showing — if
  // not we don't render the floating bar at all (cleaner viewer).
  const hasAnyTags = !!(docRecord?.metadata && Object.values(docRecord.metadata).some(
    (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === "string")
  ));

  // The drawing's state in words, on the line over its name. Status colors
  // keep their meanings: green issued, amber not yet / not current, red void.
  const vb = docRecord ? viewerStatusBadge({ status: docRecord.status, rev: docRecord.rev ?? rev }) : null;
  const statusWord = vb ? vb.label.replace(/\s·\sRev\s.*$/, "") : null;
  const statusTone: Record<ViewBadgeTone, string> = {
    controlled: "text-[var(--on-dark-good)]",
    caution: "text-[var(--on-dark-warn)]",
    danger: "text-[var(--on-dark-bad)]",
    muted: "text-[var(--color-text-muted)]",
  };
  const lockedByOther = !!(docRecord?.checkedOutBy && currentUserId && String(docRecord.checkedOutBy) !== String(currentUserId));
  const canDocAction = (!!docRecord && !!currentUserId) || !!file;
  // Thumbnails: as last chosen, else on for a multi-page file on a big screen.
  const thumbsShown = thumbsOpen ?? (!isMobile && numPages > 1);
  const markedPages = new Set(Object.entries(pageStates).filter(([, st]) => ((st as { objects?: unknown[] }).objects?.length ?? 0) > 0).map(([k]) => Number(k)));
  // The page on screen shows its marks as they are now. The kept copy is
  // only written on a zoom or a page turn, so its dot used to lag: a first
  // mark showed none, and Undo after Clear page left the page looking empty.
  if (hist.page === currentPage) { if (hist.marks > 0) markedPages.add(currentPage); else markedPages.delete(currentPage); }
  // A copy as it is (no stamp): a checked-out document, or a file that isn't one.
  const plainCopy = isControlled || !!file;

  // Less-used actions live in More. On a phone, Download and Print move in too.
  const moreItems: MoreItem[] = [
    ...(isMobile && canDocAction ? [
      { icon: <Download className="w-4 h-4" />, label: plainCopy ? "Download" : "Download a stamped copy", onClick: requestDownload },
      ...(file?.primary?.prints ? [] : [{ icon: <Printer className="w-4 h-4" />, label: plainCopy ? "Print" : "Print a stamped copy", onClick: requestPrint }]),
    ] : []),
    // (A file's own Download already carries its marks.)
    ...(resolvedUrl && !file ? [{ icon: <FileDown className="w-4 h-4" />, label: markupBusy ? "Preparing your copy…" : "Download with markups", onClick: requestMarkupDownload }] : []),
    ...(docRecord ? [{ icon: <GitCompare className="w-4 h-4" />, label: "Compare revisions", onClick: () => setDiffOpen(true), line: true }] : []),
    ...(docRecord?.id && docRecord.libraryId ? [{ icon: <Smartphone className="w-4 h-4" />, label: phoneQrOpen ? "Hide the phone code" : "Open on your phone", onClick: () => setPhoneQrOpen((v) => !v) }] : []),
  ];

  const closePending = () => { setPending(null); setActionError(null); setMarkupError(null); };
  // The forms' boxes on the page on screen, where pdf.js drew it.
  const pageView = hasForms && shownPage && shownPage.n === currentPage ? shownPage.page.getViewport({ scale }) : null;
  const pageBoxes = hasForms ? fillBoxes.filter((b) => b.page === currentPage - 1) : [];
  const pendingBusy = actionBusy || markupBusy;
  // A failed download or print says so here, next to the drawing, unless the
  // stamped-copy question is open (then it says so in there).
  const chromeError = !pending ? (actionError || markupError || saveError) : null;

  return (
    <div ref={rootRef} data-fullscreen-viewer role="dialog" aria-modal="true" aria-label={title} tabIndex={-1}
      className="fixed inset-0 z-[100] outline-none" style={lift} onPointerUp={onCanvasMouseUp} onPointerCancel={onCanvasMouseUp} onMouseLeave={onCanvasMouseUp}>
      {/* The page behind stays in view at the edges, dimmed. */}
      <div className={vDim} aria-hidden="true" />

      <div className={vPanel}>
        {committing && (
          <div className="absolute inset-0 z-[200] bg-[color-mix(in_srgb,var(--color-ink)_85%,transparent)] backdrop-blur-sm flex flex-col items-center justify-center gap-3">
            <Loader2 className="w-9 h-9 animate-spin text-[var(--color-text-muted)]" />
            <span className="text-body font-medium text-[var(--color-text)]">Applying your markups…</span>
          </div>
        )}

        {/* ─── TOP CHROME ──────────────────────────────────────────────
            Which drawing, big. Then the few controls used every time, the
            rest in More, one orange action, and the X. On a phone the
            controls drop to their own row under the name. */}
        <header className="relative z-[60] shrink-0 border-b border-[var(--color-border)] px-3 sm:px-5 py-2.5 sm:py-3 flex flex-wrap lg:flex-nowrap items-center gap-x-3 gap-y-2">
          <div className="min-w-0 flex-1 basis-[calc(100%-56px)] lg:basis-auto">
            <div className={vKicker}>
              {file?.kicker ?? <>{docNumber && docNumber !== title ? <>{docNumber} · </> : null}{rev ? `Rev ${rev}` : "No revision set"}</>}
              {vb && statusWord && (
                <> · <span className={statusTone[vb.tone]} title="Status of the live version you're viewing. A copy you download or print is stamped separately.">{statusWord}</span></>
              )}
            </div>
            <h2 className={vTitle} title={title}>
              {docNumber && docNumber === title ? <CopyId value={docNumber} label="document number" /> : title}
            </h2>
          </div>

          <button ref={closeBtnRef} type="button" data-viewer-close onClick={() => requestLeave("close")} disabled={committing || saving}
            title="Close (Esc)" aria-label="Close" className={`${vClose} lg:order-last`}>
            <X className="w-5 h-5" />
          </button>

          <div className="w-full lg:w-auto flex items-center gap-1.5 sm:gap-2 min-w-0">
            {docRecord && onCheckout && (
              <div className="shrink-0 max-sm:hidden">
                <CheckoutStatusCell docRecord={docRecord} currentUserId={currentUserId} currentUserEmail={currentUserEmail} userRole={userRole} onCheckout={onCheckout} />
              </div>
            )}
            {/* Pages: left goes back a page (the arrow keys too) */}
            <div className={vGroup}>
              <button type="button" onClick={() => goPage(currentPage - 1)} disabled={currentPage <= 1} aria-label="Previous page" title="Previous page (Left arrow)" className={vIcon}><ChevronLeft className="w-4 h-4" /></button>
              <span className="px-1 min-w-[3.25rem] text-center" aria-live="polite">{currentPage} / {numPages || "-"}</span>
              <button type="button" onClick={() => goPage(currentPage + 1)} disabled={currentPage >= numPages} aria-label="Next page" title="Next page (Right arrow)" className={vIcon}><ChevronRight className="w-4 h-4" /></button>
            </div>
            {/* Zoom (on a phone, pinch) */}
            <div className={`${vGroup} max-sm:hidden`}>
              <button type="button" onClick={() => setZoom(scale - 0.25)} aria-label="Zoom out" title="Zoom out" className={vIcon}><ZoomOut className="w-4 h-4" /></button>
              <span className="px-0.5 min-w-[2.75rem] text-center">{Math.round(scale * 100)}%</span>
              <button type="button" onClick={() => setZoom(scale + 0.25)} aria-label="Zoom in" title="Zoom in" className={vIcon}><ZoomIn className="w-4 h-4" /></button>
            </div>

            {/* The page thumbnails, on or off. */}
            {numPages > 1 && (
              <button type="button" onClick={() => setThumbsOpen(!thumbsShown)} aria-pressed={thumbsShown}
                className={vQuiet} aria-label="Page thumbnails" title={thumbsShown ? "Hide the page thumbnails" : "Show the page thumbnails"}>
                <PanelLeft className="w-4 h-4" /> <span className="hidden xl:inline">Pages</span>
              </button>
            )}

            <div className="flex-1" />

            {editing ? (
              <>
                <span role="status" className={`min-w-0 truncate text-body max-sm:hidden ${dirty ? "text-[var(--on-dark-warn)] font-medium" : "text-[var(--color-text-muted)]"}`}>{savedWords}</span>
                <button type="button" onClick={() => requestLeave("view")} disabled={saving} className={vQuiet} title="Stop editing (Esc)">Done</button>
                {canSave && (
                  <button type="button" onClick={() => void saveMarks()} disabled={!dirty || saving} className={vPrimary} aria-label="Save" title={dirty ? (hasForms ? "Save your marks and what's typed in the forms" : "Save your marks") : "Nothing to save"}>
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    <span className="max-md:hidden">Save</span>
                  </button>
                )}
              </>
            ) : <>
            {/* The forms in it: type in their boxes. */}
            {hasForms && !notViewable && (
              <button type="button" onClick={() => startFill(fill.firstEmpty())} disabled={!resolvedUrl}
                className={vQuiet} aria-label="Fill in the forms" title="Type in the forms' boxes and sign them. Save keeps what you type.">
                <TextCursorInput className="w-4 h-4" /> <span className="max-sm:hidden">Fill in</span>
              </button>
            )}
            {/* Mark it up: the tools, and Save. */}
            {!notViewable && (
              <button type="button" onClick={() => { setEditing(true); setSaveError(null); }} disabled={!resolvedUrl}
                className={vQuiet} aria-label="Edit" title="Mark it up: pen, text, clouds, stamps. Save keeps the marks.">
                <Pen className="w-4 h-4" /> <span className="max-sm:hidden">Edit</span>
              </button>
            )}

            {/* Download and print the original (stamped if uncontrolled) */}
            {!isMobile && (
              <>
                <button type="button" onClick={requestDownload} disabled={!canDocAction || actionBusy}
                  className={vQuiet} aria-label="Download"
                  title={file ? "Download it, with your marks" : isControlled ? "Download the original PDF" : "Download a stamped (uncontrolled) PDF"}>
                  {actionBusy && pending?.type !== "print" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span className="hidden xl:inline">Download</span>
                </button>
                {!file?.primary?.prints && <button type="button" onClick={requestPrint} disabled={!canDocAction || actionBusy}
                  className={vQuiet} aria-label="Print" title={file ? "Print it, with your marks" : isControlled ? "Print" : "Print a stamped (uncontrolled) copy"}>
                  <Printer className="w-4 h-4" /> <span className="hidden xl:inline">Print</span>
                </button>}
              </>
            )}

            {/* Less-used: markup download, compare revisions, open on a phone. */}
            <div className="relative shrink-0">
              <MoreMenu label="More" iconOnly triggerClass={vQuiet} items={moreItems} />
              {phoneQrOpen && docRecord?.id && docRecord.libraryId && (
                <div className="absolute right-0 top-full mt-2 z-[60] w-[184px] flex justify-center rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl p-3 pt-8">
                  <button type="button" onClick={() => setPhoneQrOpen(false)} aria-label="Hide the phone code" className="ui-hit absolute top-1 right-1 w-7 h-7 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-ink-2)]"><X className="w-4 h-4" /></button>
                  <QrBadge
                    value={`${window.location.origin}/documents/${docRecord.libraryId}?doc=${docRecord.id}`}
                    size={150}
                    caption="Scan to open this drawing on your phone"
                  />
                </div>
              )}
            </div>

            {/* The one action: a drafting request for this drawing, markups
                included as the Source file. A file that isn't a document
                brings its own (a work package: approve it, print it). */}
            {file ? (file.primary && (() => {
              const Icon = file.primary.icon ?? Check;
              const Second = file.secondary?.icon;
              // With a second choice (Accept or Reject) both words show, and
              // on a phone the two go to a bar at the bottom (the top row has
              // no room for them, and the thumb is there).
              return (
                <>
                  {file.secondary && (
                    <button type="button" onClick={() => void file.secondary!.run()} disabled={actionBusy}
                      className={`${vQuiet} max-sm:hidden`} aria-label={file.secondary.label}>
                      {Second && <Second className="w-4 h-4" />}
                      <span>{file.secondary.label}</span>
                    </button>
                  )}
                  <button type="button" onClick={() => void runFile(file.primary!.run)} disabled={actionBusy}
                    className={`${vPrimary} max-sm:hidden`} aria-label={file.primary.label}>
                    {actionBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
                    <span className={file.secondary ? "" : "max-md:hidden"}>{file.primary.label}</span>
                  </button>
                </>
              );
            })()) : (
              <button type="button" onClick={() => void sendToDrafting()} disabled={!docRecord || sendingDraft}
                className={vPrimary} aria-label="Send to drafting"
                title="Start a drafting request for this drawing. Your markups go with it.">
                {sendingDraft ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span className="max-md:hidden">Send to drafting</span>
              </button>
            )}
            </>}
          </div>
        </header>

        {/* On a phone the checkout sits on its own line under the controls. */}
        {docRecord && onCheckout && (
          <div className="sm:hidden shrink-0 px-3 py-1.5 border-b border-[var(--color-border)]">
            <CheckoutStatusCell docRecord={docRecord} currentUserId={currentUserId} currentUserEmail={currentUserEmail} userRole={userRole} onCheckout={onCheckout} />
          </div>
        )}

        {/* Someone ELSE holds the checkout: said here, on the drawing it's
            about, passively (who, why, since when, one tap to their thread). */}
        {lockedByOther && docRecord && (
          <div className={`${vNote} text-[var(--on-dark-warn)]`}>
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              <b>{docRecord.checkedOutByName || "Another user"}</b> is working on this drawing
              {docRecord.checkedOutAt ? <> since {new Date(String(docRecord.checkedOutAt)).toLocaleDateString()}</> : null}
              {docRecord.checkoutNote ? <>: <i>{docRecord.checkoutNote}</i></> : null}
              . Talk to them before you change it.
            </span>
            {onCheckout && (
              <button type="button" onClick={() => onCheckout(docRecord)}
                className="pointer-coarse:h-11 ml-auto shrink-0 h-7 px-2.5 rounded-lg bg-[var(--color-ink-2)] text-[var(--color-text)] hover:bg-[var(--color-ink-line)] text-body font-medium">
                Open checkout thread
              </button>
            )}
          </div>
        )}

        {chromeError && (
          <p role="alert" className={`${vNote} text-[var(--on-dark-bad)]`}>
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{chromeError}</span>
            <button type="button" onClick={() => { setActionError(null); setMarkupError(null); setSaveError(null); }} aria-label="Dismiss"
              className="ui-hit ml-auto shrink-0 w-7 h-7 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-ink-2)]"><X className="w-3.5 h-3.5" /></button>
          </p>
        )}

        {/* ─── BODY: Tool rail | Canvas ─────────────────────────────────── */}
        <div className="relative flex-1 min-h-0 overflow-hidden flex">
          {thumbsShown && (resolvedUrl || fileSource) && numPages > 1 && (
            <PageThumbs file={thumbSource ?? resolvedUrl!} numPages={numPages} current={currentPage} width={thumbW} onWidth={setThumbW}
              marked={markedPages} overlay={isMobile}
              onPick={(n) => { goPage(n); if (isMobile) setThumbsOpen(false); }} onClose={() => setThumbsOpen(false)} />
          )}
          {/* TOOL RAIL (in Edit) */}
          {editing && <div className="relative z-[60] w-12 sm:w-14 border-r border-[var(--color-border)] flex flex-col shrink-0" role="toolbar" aria-label="Markup tools" aria-orientation="vertical">
            {/* Scrolls when the screen is shorter than the tools (a phone, a
                laptop): none falls off the bottom. The stamp list opens beside it. */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:none] flex flex-col items-center py-2 gap-1">
            {hasForms && <>{toolBtn("fill", TextCursorInput, "Fill in the form (F): press a box to type in it")}{railLine}</>}
            {toolBtn("pan", Move, "Pan / move page (H or Esc)")}
            {toolBtn("select", MousePointer2, "Select markups (V)")}
            {railLine}
            {toolBtn("pen", Pen, "Pen (P)")}
            {toolBtn("highlight", Highlighter, "Highlighter")}
            {toolBtn("line", Minus, "Line (L)")}
            {toolBtn("arrow", ArrowUpRight, "Arrow (A)")}
            {toolBtn("rect", Square, "Rectangle (R)")}
            {toolBtn("cloud", Cloud, "Rev cloud (drag to draw the box)")}
            {toolBtn("text", Type, "Text (T): press where it goes, then type")}
            <button type="button" onClick={addStickyNote} className={railBtn} title="Sticky note (N)" aria-label="Sticky note"><StickyNote className="w-5 h-5" /></button>
            <div>
              <button type="button" onClick={() => { setStampMenuOpen((v) => !v); setRemovedStamp(null); }} aria-expanded={stampMenuOpen} aria-label="Stamp" title="Stamp" className={vTool(stampMenuOpen)}><StampIcon className="w-5 h-5" /></button>
              {stampMenuOpen && (
                <div className="absolute left-full ml-1 bottom-2 w-64 rounded-xl bg-[var(--color-surface)] border border-[var(--color-border)] shadow-2xl p-2 z-50 max-h-[min(52vh,30rem)] overflow-y-auto">
                  <div className="text-body font-medium text-[var(--color-text-muted)] px-2 pb-2">Standard</div>
                  {/* Each stamp shown as it lands on the sheet: its color on paper. */}
                  <div className="grid grid-cols-1 gap-1">
                    {STAMPS.map((s) => (
                      <button type="button" key={s.label} onClick={() => addStamp(s.label, s.tone)} className="text-left px-1.5 py-1 rounded-md hover:bg-[var(--color-ink-2)]">
                        <span className="inline-block px-2 py-0.5 rounded border-2 bg-[var(--color-ink-fg)] text-body font-medium tracking-wide" style={{ color: COLOR_HEX[s.tone], borderColor: COLOR_HEX[s.tone] }}>{s.label}</span>
                      </button>
                    ))}
                  </div>

                  {/* A stamp image dropped or pasted here is added, like + Upload. */}
                  <DropZone variant="wrap" accept="image/png,image/jpeg,image/webp,image/svg+xml" kinds="PNG, JPG or SVG" what="a stamp image"
                    inputRef={stampFileInputRef} letGo={() => "Let go to add the stamp"} onFiles={(fs) => onUploadStamp(fs[0])}
                    refuse={stampsFull ? `${STAMP_CAP} stamps fill the list. Remove one first.` : null}
                    className="mt-3 rounded-md">
                  <div className="pt-2 border-t border-[var(--color-border)] flex items-center justify-between px-2 pb-2">
                    <span className="text-body font-medium text-[var(--color-text-muted)] ">Custom</span>
                    <button
                      type="button"
                      onClick={() => stampFileInputRef.current?.click()}
                      disabled={stampsFull}
                      className="pointer-coarse:h-11 text-body font-medium h-7 px-2.5 rounded-lg bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)] text-[var(--color-text)] disabled:opacity-50 disabled:cursor-not-allowed"
                    >+ Upload</button>
                  </div>
                  {customStamps.length === 0 ? (
                    <div className="text-caption text-[var(--color-text-muted)] px-2 pb-2">Upload PNG, JPG or SVG stamps. They&apos;re kept on this device.</div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1 px-1 pb-1">
                      {customStamps.map((s) => (
                        <div key={s.id} className="relative group">
                          <button
                            type="button"
                            onClick={() => void addCustomStamp(s.src)}
                            className="w-full h-14 rounded-md bg-[var(--color-ink-fg)] border border-[var(--color-border)] hover:border-[var(--color-text-muted)] overflow-hidden p-1"
                            title={s.name}
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element -- user-uploaded stamp thumbnails are data/storage URLs the optimizer can't process */}
                            <img src={s.src} alt={s.name} className="w-full h-full object-contain" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeCustomStamp(s.id)}
                            className="ui-hit absolute -top-1 -right-1 w-4 h-4 pointer-coarse:w-6 pointer-coarse:h-6 grid place-items-center bg-[var(--state-overdue)] text-[var(--color-ink-fg)] rounded-full text-caption font-medium opacity-60 sm:opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 transition-opacity"
                            title="Remove" aria-label={`Remove ${s.name}`}
                          >×</button>
                        </div>
                      ))}
                    </div>
                  )}
                  {stampsFull && (
                    <div className="text-caption text-[var(--color-text-muted)] px-2 pb-2">{STAMP_CAP} stamps fill the list. Remove one to add another.</div>
                  )}
                  {removedStamp && (
                    <div role="status" className="flex items-center gap-2 px-2 pb-2">
                      <span className="min-w-0 flex-1 truncate text-caption text-[var(--color-text-muted)]" title={removedStamp.stamp.name}>Removed {removedStamp.stamp.name}</span>
                      <button type="button" onClick={undoRemoveStamp}
                        className="shrink-0 pointer-coarse:h-11 text-body font-medium h-7 px-2.5 rounded-lg bg-[var(--color-ink-2)] hover:bg-[var(--color-ink-line)] text-[var(--color-text)]">Undo</button>
                    </div>
                  )}
                  </DropZone>
                </div>
              )}
            </div>
            {railLine}
            {toolBtn("eraser", Eraser, "Eraser (E): press a mark to take it off")}
            <button type="button" onClick={deleteSelected} className={`${railBtn} hover:text-[var(--on-dark-bad)]`} title="Take off the picked mark (Delete)" aria-label="Take off the picked mark"><Trash2 className="w-5 h-5" /></button>
            </div>
          </div>}

          {/* PROPERTY BAR + CANVAS */}
          <div className="relative flex-1 min-w-0 flex flex-col">
            {editing && <div className="h-10 border-b border-[var(--color-border)] flex items-center px-3 gap-3 shrink-0 overflow-x-auto">
              {tool === "fill" ? (
                <span className="min-w-0 truncate text-body text-[var(--color-text)]">
                  {/* A phone keeps the count and the next step; the tinted boxes say where to press. */}
                  <span className="max-sm:hidden">Press a box on a form to type in it.{" "}</span>
                  <span className="sm:text-[var(--color-text-muted)] tabular-nums">{fill.done} of {fill.total} filled<span className="max-sm:hidden"> in</span>{fill.total > fill.done ? "" : "."}</span>
                  {fill.total > fill.done && !fill.open && (
                    <> <button type="button" onClick={() => fill.go(fill.firstEmpty())} className="pointer-coarse:min-h-11 font-medium text-[var(--color-accent-text)] hover:underline">Next empty box</button></>
                  )}
                </span>
              ) : <>
              {/* Pen colors stay the markup colors drawn on the sheet. */}
              <div className="flex items-center gap-1.5 shrink-0" role="radiogroup" aria-label="Markup color">
                {(Object.keys(COLOR_HEX) as ColorKey[]).map((c) => (
                  <button type="button" key={c} onClick={() => setColor(c)} role="radio" aria-checked={color === c} aria-label={`${c} pen`}
                    className={`pointer-coarse:size-11 w-5 h-5 rounded-full border-2 ring-1 ring-[var(--color-ink-line)] transition-transform ${color === c ? "border-[var(--color-ink-fg)] scale-110" : "border-transparent hover:scale-105"}`}
                    style={{ backgroundColor: COLOR_HEX[c] }} title={c} />
                ))}
              </div>
              <div className="w-px h-5 shrink-0 bg-[var(--color-border)]" />
              <label className="flex items-center gap-2 shrink-0">
                <span className="text-body font-medium text-[var(--color-text-muted)] ">Width</span>
                <input type="range" min={1} max={12} value={strokeWidth} onChange={(e) => setStrokeWidth(Number(e.target.value))}
                  className="w-24 h-1 rounded-lg accent-[var(--color-ink-fg)] cursor-pointer" />
                <span className="text-body tabular-nums text-[var(--color-text)] w-5 text-right">{strokeWidth}</span>
              </label>
              {tool === "text" && <span className="shrink-0 text-body text-[var(--color-text-muted)]">Press where the text goes, then type.</span>}
              {(tool === "select" || tool === "eraser") && <span className="max-sm:hidden shrink-0 text-body text-[var(--color-text-muted)]">{tool === "eraser" ? "Press a mark to take it off." : "Press a mark to pick it; its × takes it off."}</span>}
              </>}
              {/* Where things stand, on a phone (the header has no room). */}
              <span role="status" className={`sm:hidden ml-auto shrink-0 text-body ${dirty ? "text-[var(--on-dark-warn)] font-medium" : "text-[var(--color-text-muted)]"}`}>{dirty ? "Not saved yet" : saved ? "Saved" : ""}</span>
            </div>}

            {/* EQUIPMENT TAGS: pull up an item's photos while studying the
                drawing, without closing it. Hide it to see more sheet. */}
            {orgId && docRecord && hasAnyTags && (tagsBarOpen ? (
              <div className="absolute top-12 left-3 right-3 z-40 rounded-xl bg-[color-mix(in_srgb,var(--color-ink)_88%,transparent)] backdrop-blur border border-[var(--color-border)] px-3 py-2 shadow-lg flex items-center gap-2">
                <div className="flex-1 min-w-0 overflow-x-auto">
                  <EquipmentTagsStrip
                    metadata={docRecord.metadata as Record<string, unknown>}
                    customColumns={customColumns}
                    orgId={orgId}
                    userId={currentUserId}
                    canManage={canManageAssets}
                    variant="ribbon"
                  />
                </div>
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); setTagsBarOpen(false); }}
                  title="Hide equipment tags"
                  aria-label="Hide equipment tags"
                  className="ui-hit shrink-0 w-7 h-7 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-ink-2)]"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); setTagsBarOpen(true); }}
                className="absolute top-12 right-3 z-40 inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[color-mix(in_srgb,var(--color-ink)_88%,transparent)] backdrop-blur border border-[var(--color-border)] text-[var(--color-text)] text-caption font-medium shadow-lg"
                title="Show the equipment tags"
              >
                <Camera className="w-3.5 h-3.5" /> Equipment tags
              </button>
            ))}

            <div ref={canvasScrollRef} className={`flex-1 overflow-auto relative bg-[var(--color-surface)] p-4 sm:p-6 ${editing && tool !== "fill" ? "!pb-20" : ""} ${panZoom.cursorClass}`}
                 onPointerDown={(e) => { panZoom.panHandlers.onPointerDown(e); if (tool !== "pan" && tool !== "fill") onCanvasMouseDown(e); }}
                 onPointerMove={(e) => { panZoom.panHandlers.onPointerMove(e); if (tool !== "pan" && tool !== "fill") onCanvasMouseMove(e); }}
                 onPointerUp={(e) => panZoom.panHandlers.onPointerUp(e)}
                 onPointerCancel={(e) => panZoom.panHandlers.onPointerCancel(e)}
                 onPointerLeave={(e) => panZoom.panHandlers.onPointerLeave(e)}
                 style={{
                   // When a pan/draw tool is active, claim touch gestures so the
                   // browser doesn't steal them for scroll/zoom — this is what
                   // makes finger-drawing and one-finger pan work on a tablet.
                   // In select/none/pen mode we leave native scroll intact (Fabric
                   // handles pen drawing on its own canvas).
                   touchAction:
                     tool === "pan" || tool === "fill" || tool === "line" || tool === "arrow" ||
                     tool === "rect" || tool === "cloud" || tool === "eraser"
                       ? "none"
                       : "auto",
                 }}>
              {/* Archived-offline: this revision's binary was shed for space —
                  show the provide-the-zip prompt + in-memory viewer instead of a
                  dead stream. */}
              {archivedInfo && (
                <div className="absolute inset-0 overflow-y-auto bg-[var(--color-canvas)] p-4 sm:p-6 z-10">
                  <div className="max-w-4xl mx-auto">
                    <BackupViewer
                      target={{
                        storageKey: url,
                        fileName: archivedInfo.fileName,
                        archiveId: archivedInfo.archiveId,
                        root: archivedInfo.root,
                        kind: "space",
                      }}
                    />
                  </div>
                </div>
              )}
              {/* Couldn't open it / opening: said in place of the drawing */}
              {!archivedInfo && fetchError && (
                <div role="alert" className="absolute inset-0 flex flex-col items-center justify-center p-8 text-center">
                  <ShieldAlert className="w-10 h-10 text-[var(--on-dark-bad)] mb-3" />
                  <div className="text-reading font-medium text-[var(--color-text)] mb-1">{notViewable ? `${fileTypeName({ fileName: shownFileName, path: url })} can't be shown here` : "Couldn't open this drawing"}</div>
                  <div className="text-body text-[var(--color-text-muted)] max-w-md">{notViewable ? "Close this and use Download in the document's panel to open it in its own program." : fetchError}</div>
                </div>
              )}
              {!archivedInfo && !fetchError && !resolvedUrl && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-[var(--color-text-muted)]">
                  <Loader2 className="w-9 h-9 animate-spin mb-3" />
                  <div className="text-body font-medium">Opening the drawing…</div>
                </div>
              )}

              {/* "safe": a page wider than the screen starts at its left edge (scrolls), never cut off. */}
              <div className="min-w-full min-h-full flex items-center-safe justify-center-safe">
                <div className="relative shadow-2xl shadow-black/40 bg-white">
                  <div className="relative z-0" style={{ pointerEvents: "none", userSelect: "none" }}>
                    {resolvedUrl && (
                      <Document options={PDF_DOC_OPTIONS}
                        file={fileSource ?? resolvedUrl}
                        onLoadSuccess={({ numPages }) => setNumPages(numPages)}
                        onLoadError={(err) => setFetchError(err.message || "PDF parse failed")}
                        loading={null}
                        className="block"
                      >
                        <Page key={paintKey}
                          pageNumber={currentPage}
                          scale={scale}
                          onRenderSuccess={onPageLoaded}
                          renderAnnotationLayer={false}
                          renderTextLayer={false}
                          className="block"
                        />
                      </Document>
                    )}
                  </div>
                  <div className="absolute top-0 left-0 z-[50]" style={{ width: "100%", height: "100%", pointerEvents: editing && tool !== "fill" ? undefined : "none" }}>
                    <canvas ref={canvasRef} />
                  </div>
                  {/* The picked mark's ×, just off its corner (clear of the handle
                      that sizes it) and always on the page: a press takes the mark off. */}
                  {editing && picked && tool !== "fill" && (
                    <button type="button" onPointerDown={(e) => e.stopPropagation()} onClick={deleteSelected}
                      aria-label="Take this mark off" title="Take this mark off (Delete)"
                      className="group absolute z-[70] -translate-x-1/2 -translate-y-1/2 size-9 pointer-coarse:size-11 grid place-items-center"
                      style={{ left: picked.x, top: picked.y }}>
                      <span className="size-6 pointer-coarse:size-7 grid place-items-center rounded-full bg-[var(--state-overdue)] text-[#fff] shadow-md ring-2 ring-[#fff] transition-transform group-hover:scale-110"><X className="w-3.5 h-3.5" strokeWidth={3} /></span>
                    </button>
                  )}
                  {/* The forms' boxes: press one to type in it (looking, or with Fill in or Pan). */}
                  {hasForms && pageView && pageBoxes.length > 0 && (
                    <BoxLayer boxes={pageBoxes} view={pageView} fill={fill}
                      active={!editing || tool === "fill" || tool === "pan"}
                      onPick={() => startFill()} />
                  )}
                  {/* Snap point indicator — green dot, pointer-events-none */}
                  {snapDot && (
                    <div
                      className="absolute z-[60] pointer-events-none rounded-full bg-emerald-400 ring-2 ring-emerald-300/60"
                      style={{ left: snapDot.x - 5, top: snapDot.y - 5, width: 10, height: 10 }}
                    />
                  )}
                </div>
              </div>
            </div>
            {/* Undo, Redo and Clear page, always in view while marking up (the
                tools beside can scroll; these never go off the screen). */}
            {editing && tool !== "fill" && (
              <div className="absolute left-3 bottom-3 z-[55] flex flex-col items-start gap-1.5 pointer-events-none">
                {cleared && <p role="status" className="pointer-events-auto max-w-[17rem] rounded-lg bg-[var(--color-surface-2)] border border-[var(--color-border)] shadow-lg px-3 py-2 text-body text-[var(--color-text)]">{cleared}</p>}
                <div role="group" aria-label="Undo and clear" className="pointer-events-auto flex items-center gap-1 p-1 rounded-xl bg-[var(--color-surface-2)] border border-[var(--color-border)] shadow-lg">
                  <button type="button" onClick={() => void undo()} disabled={!hist.undo} className={`${railBtn} disabled:opacity-40 disabled:pointer-events-none`} title="Undo (Ctrl+Z)" aria-label="Undo"><Undo2 className="w-5 h-5" /></button>
                  <button type="button" onClick={() => void redo()} disabled={!hist.redo} className={`${railBtn} disabled:opacity-40 disabled:pointer-events-none`} title="Redo (Ctrl+Y)" aria-label="Redo"><Redo2 className="w-5 h-5" /></button>
                  <span aria-hidden className="w-px h-6 mx-0.5 bg-[var(--color-border)]" />
                  <button type="button" onClick={clearPage} disabled={!hist.marks} title="Take every mark off this page"
                    className="h-9 sm:h-10 pointer-coarse:h-11 px-3 rounded-lg inline-flex items-center gap-1.5 text-body font-medium text-[var(--color-text)] hover:bg-[var(--color-ink-2)] transition-colors disabled:opacity-40 disabled:pointer-events-none">
                    <Eraser aria-hidden className="w-4 h-4" />Clear page
                  </button>
                </div>
              </div>
            )}
            {/* The open form box: its name, its field, Back and Next. */}
            {hasForms && fill.open && <FillBar fill={fill} className="relative z-[60]" />}
          </div>
        </div>

        {/* The file's main button on a phone, with its words (Approve, Print
            for the field; Accept or Reject as a pair): full width at the
            bottom, where the thumb is. In the top row it was an icon alone. */}
        {file?.primary && !editing && (() => {
          const Icon = file.primary.icon ?? Check;
          const Second = file.secondary?.icon;
          return (
            <div className="sm:hidden shrink-0 border-t border-[var(--color-border)] px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] flex gap-2">
              {file.secondary && <button type="button" onClick={() => void file.secondary!.run()} disabled={actionBusy}
                className={`${vQuiet} flex-1`} aria-label={file.secondary.label}>
                {Second && <Second className="w-4 h-4" />}
                <span>{file.secondary.label}</span>
              </button>}
              <button type="button" onClick={() => void runFile(file.primary!.run)} disabled={actionBusy}
                className={`${vPrimary} flex-1`} aria-label={file.primary.label}>
                {actionBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Icon className="w-4 h-4" />}
                <span>{file.primary.label}</span>
              </button>
            </div>
          );
        })()}
      </div>

      {/* Phase 4 — revision compare (true overlay, with version pickers) */}
      {diffOpen && docRecord && (
        <CompareRevisionsModal
          isOpen
          onClose={() => setDiffOpen(false)}
          doc={docRecord}
          initialBaseVersionId={previousVersion?.id}
          initialCompareVersionId={currentVersion?.id}
        />
      )}

      {/* ─── Marks not saved: asked before leaving Edit or the viewer ───── */}
      {leaving && (
        <Modal onClose={() => setLeaving(null)} dismissable={!saving} size="sm" zIndex={400}>
          <ModalHeader icon={Save} title={leaving === "close" ? `Save your ${hasForms ? "changes" : "marks"} before closing?` : `Save your ${hasForms ? "changes" : "marks"}?`}
            subtitle={canSave ? "They aren't saved yet." : "Marks here can't be saved. Download with markups (under More) keeps a copy."}
            onClose={saving ? undefined : () => setLeaving(null)} />
          <ModalBody><p className="text-body text-[var(--color-text-muted)]">{canSave ? (onSave ? (hasForms ? "Saved marks and what's typed in the forms stay with it and print on every copy." : "Saved marks stay with it and print on every copy.") : "Saved marks stay with this revision of the drawing, under your name, and open with it next time. They aren't part of the drawing.") : "Leaving drops them."}</p></ModalBody>
          <ModalFooter>
            <Button variant="ghost" onClick={() => setLeaving(null)} disabled={saving}>Keep editing</Button>
            <Button variant="secondary" disabled={saving} onClick={() => { const to = leaving; setLeaving(null); discardMarks(); if (to === "view") stopEditing(); else void handleClose(); }}>
              {leaving === "close" ? "Close without saving" : "Discard the changes"}
            </Button>
            {canSave && (
              <Button loading={saving} onClick={async () => { const to = leaving; if (await saveMarks()) { setLeaving(null); if (to === "view") stopEditing(); else void handleClose(); } }}>
                {leaving === "close" ? "Save and close" : "Save"}
              </Button>
            )}
          </ModalFooter>
        </Modal>
      )}

      {/* ─── Uncontrolled-copy question ─────────────────────────────── */}
      {pending && (
        <Modal onClose={closePending} dismissable={!pendingBusy} size="sm" zIndex={400}>
          <ModalHeader
            icon={ShieldAlert}
            iconClassName="bg-[color-mix(in_srgb,var(--state-held)_12%,transparent)] text-[var(--state-held-text)]"
            title="This copy will be stamped uncontrolled"
            subtitle="You don't have this document checked out."
            onClose={pendingBusy ? undefined : closePending}
          />
          <ModalBody className="space-y-3">
            <p className="text-body text-[var(--color-text-muted)]">Each page gets an &quot;UNCONTROLLED - FOR REVIEW ONLY&quot; mark and a footer with your email and the time. It&apos;s logged.</p>
            {(pending.type === "markup" ? markupError : actionError) && (
              <FieldError>{pending.type === "markup" ? markupError : actionError}</FieldError>
            )}
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={closePending} disabled={pendingBusy}>Cancel</Button>
            <Button
              loading={pendingBusy}
              onClick={() => {
                if (pending.type === "markup") void downloadWithMarkup();
                else void runDocAction(pending.type);
              }}
            >
              {pending.type === "download" ? "Download stamped copy" :
               pending.type === "print" ? "Print stamped copy" :
               "Download stamped markup"}
            </Button>
          </ModalFooter>
        </Modal>
      )}
    </div>
  );
}

// ─── Page thumbnails ────────────────────────────────────────────────────
const THUMB_MIN = 64;
const THUMB_MAX = 280;
const THUMB_DEFAULT = 112;

/** The pages as thumbnails down the left: the one shown is outlined, a
 *  page with marks on it has a dot, a click goes to it, and the slider sets
 *  their size. Each draws once it comes near the strip's view. */
function PageThumbs({ file, numPages, current, width, onWidth, marked, overlay, onPick, onClose }: {
  file: string | { data: Uint8Array };
  numPages: number; current: number; width: number; onWidth: (n: number) => void;
  marked: Set<number>; overlay: boolean;
  onPick: (n: number) => void; onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { list.current?.querySelector(`[data-thumb="${current}"]`)?.scrollIntoView({ block: "nearest" }); }, [current]);
  return (
    <aside aria-label="Page thumbnails" data-page-thumbs
      className={`${overlay ? "absolute inset-y-0 left-0 z-[70] shadow-2xl max-w-[80vw]" : "relative"} shrink-0 border-r border-[var(--color-border)] bg-[var(--color-ink)] flex flex-col`}
      style={{ width: width + 40 }}>
      <div className="h-10 shrink-0 flex items-center gap-2 pl-3 pr-1 border-b border-[var(--color-border)]">
        <label className="flex-1 min-w-0 flex items-center gap-2">
          <span className="shrink-0 text-caption text-[var(--color-text-muted)]">Size</span>
          <input type="range" min={THUMB_MIN} max={THUMB_MAX} step={8} value={width} onChange={(e) => onWidth(Number(e.target.value))}
            aria-label="Thumbnail size" title="Thumbnail size" className="flex-1 min-w-0 h-1 rounded-lg accent-[var(--color-ink-fg)] cursor-pointer" />
        </label>
        <button type="button" onClick={onClose} aria-label="Hide the page thumbnails" title="Hide the page thumbnails"
          className="shrink-0 w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-ink-2)]">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div ref={list} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2 py-3">
        <Document file={file} options={PDF_DOC_OPTIONS} loading={null} className="grid gap-3 justify-items-center">
          {Array.from({ length: numPages }, (_, i) => (
            <Thumb key={i + 1} n={i + 1} width={width} on={i + 1 === current} marked={marked.has(i + 1)} root={list} onPick={onPick} />
          ))}
        </Document>
      </div>
    </aside>
  );
}

function Thumb({ n, width, on, marked, root, onPick }: { n: number; width: number; on: boolean; marked: boolean; root: React.RefObject<HTMLDivElement | null>; onPick: (n: number) => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  const [near, setNear] = useState(n <= 4);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setNear(true); }, { root: root.current, rootMargin: "600px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [near, root]);
  return (
    <button ref={ref} type="button" data-thumb={n} onClick={() => onPick(n)} aria-label={`Page ${n}${marked ? ", marked up" : ""}`} aria-current={on ? "page" : undefined}
      className={`grid gap-1 justify-items-center rounded-md p-1 ${on ? "ring-2 ring-[var(--color-current)]" : "hover:ring-1 hover:ring-[var(--color-border-strong)]"}`}>
      <span className="block bg-white shadow" style={{ width, minHeight: near ? undefined : Math.round(width * 1.29) }}>
        {near && <Page pageNumber={n} width={width} renderTextLayer={false} renderAnnotationLayer={false} loading={<span className="block" style={{ width, height: Math.round(width * 1.29) }} />} />}
      </span>
      <span className={`inline-flex items-center gap-1 text-caption tabular-nums ${on ? "text-[var(--color-text)] font-semibold" : "text-[var(--color-text-muted)]"}`}>
        {n}{marked && <span aria-hidden className="w-1.5 h-1.5 rounded-full bg-[var(--on-dark-bad)]" title="Marked up" />}
      </span>
    </button>
  );
}
