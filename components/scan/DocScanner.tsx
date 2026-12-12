"use client";

// DocScanner: a phone document scanner, built by hand (no OpenCV, no new
// packages). The phone's own camera app takes the photo (so focus and
// flash work), we find the page and its edges, the person nudges the
// corners (and the middle of any bent edge), and each page is flattened
// and cleaned: crisp black and white, color with the shadows taken out, or
// left as shot (for a page that is a picture).
// Pages collect in a strip; Done hands back one PDF.
//
//   <DocScanner open={open} title="Scan the signed Exchanger closure"
//     onClose={() => setOpen(false)}
//     onDone={({ pdf, pages, qr }) => save(pdf)} />
//
// The pixel work lives in lib/scan (pure functions with tests) and runs
// off the page's thread (lib/scan/scanClient), so the screen keeps
// answering while a page is in work. For each
// page the squared-up original is kept, as a JPEG, so another look is
// cleaned from it without holding a large pixel buffer per page in a
// phone's memory. Each look once made is kept too (its JPEG and its
// picture), so switching back is at once.

import React from "react";
import { createPortal, flushSync } from "react-dom";
import { ArrowLeft, Camera, ImageIcon, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ErrorNote } from "@/components/ui/ErrorNote";
import DropZone from "@/components/ui/DropZone";
import { bandSeg, bandSegItem } from "@/components/admin/band";
import { useFullScreenLayer } from "@/hooks/useFullScreenLayer";
import { cleanLookOff, findPageOff, flattenPageOff, ScanStopped, stopScan, warmScan } from "@/lib/scan/scanClient";
import type { ImageDataLike } from "@/lib/scan/enhance";
import { type Pt, type Quad, isConvex, orderQuad } from "@/lib/scan/geometry";
import { type Bows, type CornerHold, carryBows, dragBow, holdEdges, moveCorner, sideMids, sidePoint } from "@/lib/scan/bend";

type Mode = "bw" | "color" | "photo";
type Step = "camera" | "adjust" | "pages";

export type DocScannerProps = {
  open: boolean;
  /** What's being scanned, shown at the top: "Scan the signed inspection form". */
  title: string;
  /** "bw" for forms (default), "color" for drawings and other line pages, "photo" (As shot) for a page that is a picture. */
  mode?: Mode;
  /** A photo already taken (the Scan button opened the camera itself): the
   *  scanner opens reading it, not on its first screen. */
  firstFile?: File;
  onClose: () => void;
  /** The main button's words on the pages step, for n pages: what happens next
   *  ("Next: check it and send"). Left out, it says "Done: 3 pages". */
  doneLabel?: (n: number) => string;
  /** The finished scan. `qr` is the text of a QR code found on the first page (when the browser can read QR codes), else null.
   *  `pictures` are its first pages as they came out (JPEG data URLs), to show what goes before it is sent. */
  onDone: (out: { pdf: Uint8Array; pages: number; qr: string | null; pictures: string[] }) => void;
};

/** Long side of the working photo. Plenty for a 1700 x 2200 page and
 *  well inside a phone's canvas limits. */
const MAX_SIDE = 2600;
const JPEG_QUALITY = 0.82;
/** Long side of the picture kept of each cleaned page, to look at: enough
 *  to read the writing on a phone, far lighter than the page itself. */
const PICTURE_SIDE = 1000;
/** How many pages' pictures go back with the scan (the check screen shows them). */
const PICTURES_BACK = 4;
/** Room around the photo so a corner handle at the very edge can still be grabbed. */
const PAD = 24;
const LOUPE = 112;
/** An edge shorter than this on screen has no room for a dot between its corners. */
const MID_MIN = 96;
const CORNERS = ["Top left", "Top right", "Bottom right", "Bottom left"] as const;
const EDGES = ["Top", "Right", "Bottom", "Left"] as const;
const READING = "Reading the photo…";

type Photo = {
  /** The working photo, held once: the magnifier draws from it, and the
   *  page's pixels are read from it when "Use this page" is tapped. */
  canvas: HTMLCanvasElement;
  /** A smaller JPEG for the screen. */
  previewUrl: string;
  w: number;
  h: number;
  quad: Quad;
  /** How each edge bends (straight unless the page is curled or bowed). */
  bows: Bows;
  confident: boolean;
};

/** One look of a page: its final JPEG, the picture to look at, and its QR code. */
type Cleaned = Awaited<ReturnType<typeof encodePage>>;

type Page = {
  id: number;
  /** The squared-up photo before cleaning; the toggle re-cleans from this.
   *  Made after the page is on screen, so it is asked for where it's used
   *  (and made again there if it could not be made the first time). */
  original: () => Promise<Blob>;
  mode: Mode;
  /** Each look this page has been cleaned into, kept so switching back is at once. */
  looks: Partial<Record<Mode, Cleaned>>;
  jpeg: Uint8Array;
  w: number;
  h: number;
  /** The cleaned page to look at, about 1000 px on its long side (a JPEG data URL). */
  picture: string;
  qr: string | null;
};

type Problem = { title: string; next: string };

export default function DocScanner(props: DocScannerProps): React.JSX.Element | null {
  // Mounting the sheet only while open starts every scan from a clean slate.
  if (!props.open || typeof document === "undefined") return null;
  return <ScannerSheet {...props} />;
}

function ScannerSheet({ firstFile, title, mode: startMode = "bw", onClose, onDone, doneLabel }: DocScannerProps) {
  const [step, setStep] = React.useState<Step>("camera");
  const [mode, setMode] = React.useState<Mode>(startMode);
  const [photo, setPhoto] = React.useState<Photo | null>(null);
  const [pages, setPages] = React.useState<Page[]>([]);
  const [busy, setBusy] = React.useState<string | null>(firstFile ? READING : null);
  const [problem, setProblem] = React.useState<Problem | null>(null);
  const [removed, setRemoved] = React.useState<{ page: Page; at: number } | null>(null);
  const [confirmClose, setConfirmClose] = React.useState(false);
  /** The page opened big on the pages step (a page on its own is always shown big). */
  const [bigId, setBigId] = React.useState<number | null>(null);
  /** Which button brought the last photo, so Retake and Add a page reopen the same one. */
  const [lastPick, setLastPick] = React.useState<"take" | "choose">("take");

  const panelRef = React.useRef<HTMLDivElement>(null);
  const takeRef = React.useRef<HTMLInputElement>(null);
  const chooseRef = React.useRef<HTMLInputElement>(null);
  const bigRef = React.useRef<HTMLImageElement>(null);
  const nextId = React.useRef(1);
  const alive = React.useRef(true);
  /** Which piece of page work is the current one. Cancel and Retake move
   *  it on, and work that comes back from an older turn is dropped. */
  const turn = React.useRef(0);
  /** When the page in work was started (see cancelWork). */
  const workSince = React.useRef(0);
  const titleId = React.useId();
  const hintId = React.useId();

  const n = pages.length;
  // The page shown big on the pages step: the only page, or the one tapped.
  const bigPage = step === "pages" ? (n === 1 ? pages[0] : (pages.find((p) => p.id === bigId) ?? null)) : null;
  const bigAt = bigPage ? pages.indexOf(bigPage) : -1;

  // Closing with pages scanned asks first; Escape steps back out of that ask.
  const requestClose = () => {
    if (confirmClose) { setConfirmClose(false); return; }
    if (n > 0) { setConfirmClose(true); return; }
    onClose();
  };
  // Escape on a page opened big goes back to the pages first.
  const stepBack = () => {
    if (!confirmClose && n > 1 && bigPage) { setBigId(null); return; }
    requestClose();
  };
  // Escape, the page behind held still, each step's first focus, Tab kept
  // inside and focus put back on closing: shared with the fill-in screen
  // (hooks/useFullScreenLayer).
  const trapTab = useFullScreenLayer(panelRef, stepBack, `${step}:${confirmClose}:${n > 1 && bigPage ? bigPage.id : ""}`);

  // Work that finishes after the scanner has closed is dropped.
  React.useEffect(() => {
    alive.current = true;
    // The worker's code is fetched now (the mouse path, and Take a photo on
    // the scanner's own first screen), not when the first photo is read.
    warmScan();
    // The worker is ended with it: nobody is waiting for its page.
    return () => { alive.current = false; stopScan(); };
  }, []);

  // The screen preview is a blob URL; let it go when the photo goes.
  const previewUrl = photo?.previewUrl;
  React.useEffect(() => () => { if (previewUrl) URL.revokeObjectURL(previewUrl); }, [previewUrl]);
  // The photo's canvas is the biggest thing held: let its pixels go when the photo goes.
  const photoCanvas = photo?.canvas;
  React.useEffect(() => () => { if (photoCanvas) freeCanvas(photoCanvas); }, [photoCanvas]);

  // A page shown big starts as its picture; its own full-size JPEG then
  // takes its place, so small writing reads. That is a blob URL, made when
  // the page is opened and let go when it is left.
  const bigJpeg = bigPage?.jpeg;
  React.useEffect(() => {
    const el = bigRef.current;
    if (!el || !bigJpeg) return;
    const url = URL.createObjectURL(new Blob([bigJpeg as BlobPart], { type: "image/jpeg" }));
    el.src = url;
    return () => URL.revokeObjectURL(url);
  }, [bigJpeg]);

  /** Opens the camera (or the photo picker). Called straight from a tap,
   *  which the browser needs before it opens either. */
  const pick = (which: "take" | "choose") => {
    setLastPick(which);
    setProblem(null);
    (which === "take" ? takeRef : chooseRef).current?.click();
  };

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ""; // the same photo can be picked again
    void takeFile(file);
  };
  /** A photo from the camera, the picker, a drop or a paste. */
  const takeFile = async (file: File | undefined) => {
    if (!file) return;
    setProblem(null);
    setBusy(READING);
    try {
      await nextPaint();
      const p = await loadPhoto(file);
      if (!alive.current) return;
      setPhoto(p);
      setStep("adjust");
    } catch (e) {
      // Closed while the photo was being read: there is nobody to tell.
      if (e instanceof ScanStopped) return;
      console.error("scan: read", e);
      setStep("camera");
      setProblem({ title: "That photo couldn't be read.", next: "Try again." });
    } finally {
      setBusy(null);
    }
  };

  // Opened with a photo already taken: read it at once. From a timer, so
  // the sheet is on screen saying "Reading the photo…" before the work starts.
  React.useEffect(() => {
    if (!firstFile) return;
    const t = window.setTimeout(() => void takeFile(firstFile), 0);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, for the photo the sheet opened with
  }, []);

  /** Stops the page in work and gives the corners back. */
  const stopWork = () => {
    turn.current++;
    stopScan();
    setBusy(null);
  };
  /** Cancel sits where "Use this page" was, so the second tap of a double
   *  tap lands on it: a tap that soon is not a Cancel. */
  const cancelWork = () => {
    if (Date.now() - workSince.current < 600) return;
    stopWork();
  };

  const retake = () => {
    if (busy) stopWork();
    setPhoto(null);
    // The picker lives in the camera step's drop zone: show it before
    // opening it, still inside this tap.
    flushSync(() => setStep("camera"));
    pick(lastPick);
  };

  const acceptPage = async () => {
    if (!photo) return;
    // Corners dragged past each other still make a page once put back in
    // order (their edges' bends no longer belong to them, so those go).
    const quad = orderQuad(photo.quad);
    if (!isConvex(quad)) {
      setProblem({ title: "Those corners don't make a page.", next: "Drag each one to a corner of the page." });
      return;
    }
    const bows = carryBows(photo.quad, photo.bows, quad);
    const mine = ++turn.current;
    workSince.current = Date.now();
    setProblem(null);
    setBusy("Flattening the page…");
    try {
      await nextPaint();
      if (!alive.current || mine !== turn.current) return;
      // The photo's pixels are read only now, so they aren't held (about 20 MB)
      // while the corners are being set. They go to the worker and are not
      // kept here.
      const canvas = photo.canvas;
      const { flat, clean } = await flattenPageOff(() => pixelsOf(canvas), quad, bows, mode);
      const cleaned = await encodePage(clean, null);
      if (!alive.current || mine !== turn.current) return;
      // The page shows now; the original it is re-cleaned from is made after.
      const original = keepOriginal(flat);
      const id = nextId.current++;
      setPages((ps) => [...ps, { id, original, mode, looks: { [mode]: cleaned }, w: flat.width, h: flat.height, ...cleaned }]);
      // The PDF maker is fetched now, while the page is looked over, not at the
      // last tap (where a weak signal would fail the whole scan).
      void import("@/lib/scan/toPdf").catch(() => {});
      setPhoto(null);
      setRemoved(null);
      setBigId(null);
      setStep("pages");
    } catch (e) {
      // Stopped on purpose (Cancel, Retake, Close), or an older turn: say nothing.
      if (e instanceof ScanStopped || mine !== turn.current) return;
      console.error("scan: flatten", e);
      setProblem({ title: "That page couldn't be flattened.", next: "Try again." });
    } finally {
      // A stopped turn already gave the screen back, maybe to newer work.
      if (mine === turn.current) setBusy(null);
    }
  };

  const switchMode = async (next: Mode) => {
    // Pages a failed switch left in the old look: a second tap on the look that is on finishes them.
    const todo = pages.filter((p) => p.mode !== next);
    if (busy || (next === mode && !todo.length)) return;
    setMode(next);
    setRemoved(null); // an undone page would come back in the old look
    if (!todo.length) return;
    setProblem(null);
    const doing = next === "photo" ? "Putting back" : "Cleaning";
    try {
      for (const p of todo) {
        // A look made before is kept on the page: it comes back at once.
        const kept = p.looks[next];
        if (!kept) {
          setBusy(`${doing} page ${pages.indexOf(p) + 1} of ${n}…`);
          await nextPaint();
          // Closed meanwhile: the pages left are not worked on behind the screen.
          if (!alive.current) return;
        }
        const page: Page = kept ? { ...p, ...kept, qr: p.qr ?? kept.qr, mode: next } : await recolor(p, next);
        if (!alive.current) return;
        // One page at a time, so each picture changes as it is done.
        setPages((ps) => ps.map((x) => (x.id === p.id ? page : x)));
      }
    } catch (e) {
      // Closed while the pages were being changed: there is nobody to tell.
      if (e instanceof ScanStopped) return;
      console.error("scan: look", e);
      // The pages done stay done and the switch stays on the new look.
      setProblem({ title: "Not every page could be changed.", next: `Tap ${next === "bw" ? "Black and white" : next === "color" ? "Color" : "As shot"} again to finish.` });
    } finally {
      setBusy(null);
    }
  };

  const removePage = (id: number) => {
    const at = pages.findIndex((p) => p.id === id);
    if (at < 0) return;
    setRemoved({ page: pages[at], at });
    setPages(pages.filter((p) => p.id !== id));
  };

  const undoRemove = () => {
    if (!removed) return;
    const { page, at } = removed;
    setPages((ps) => { const c = ps.slice(); c.splice(Math.min(at, c.length), 0, page); return c; });
    setRemoved(null);
  };

  const addPage = () => {
    setRemoved(null);
    setStep("camera");
    pick(lastPick);
  };

  const finish = async () => {
    if (!n || busy) return;
    setProblem(null);
    setBusy("Making the PDF…");
    try {
      // pdf-lib only loads when a scan is finished, not with the page.
      const { pagesToPdf } = await import("@/lib/scan/toPdf");
      const pdf = await pagesToPdf(pages.map((p) => ({ jpeg: p.jpeg, w: p.w, h: p.h })));
      if (!alive.current) return;
      // The first page's code; failing that, the first one on any page.
      const qr = pages[0].qr ?? pages.find((p) => p.qr)?.qr ?? null;
      onDone({ pdf, pages: n, qr, pictures: pages.slice(0, PICTURES_BACK).map((p) => p.picture) });
    } catch (e) {
      console.error("scan: pdf", e);
      setProblem({ title: "The PDF couldn't be made.", next: "Try again." });
    } finally {
      if (alive.current) setBusy(null);
    }
  };

  const subtitle = step === "pages" ? (n ? pageWord(n) : "No pages yet") : `Page ${n + 1}`;
  const hint = step === "adjust" && photo
    ? photo.confident
      ? "Drag a dot if a corner is off. Bent edge? Drag its middle dot."
      : "Couldn't find the page. Drag the dots onto its corners."
    : null;

  return createPortal(
    <div className="scan-layer fixed inset-0 z-[450] flex sm:items-center sm:justify-center sm:p-4">
      <div aria-hidden className="absolute inset-0 bg-[var(--color-ink)]/55" onClick={requestClose} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={trapTab}
        className={`scan-sheet relative flex flex-col w-full h-full overflow-hidden bg-[var(--color-surface)] text-[var(--color-text)] sm:max-w-2xl sm:rounded-xl sm:border sm:border-[var(--color-border)] ui-float ui-float-in ${
          step === "adjust" ? "sm:h-[min(90dvh,860px)]" : "sm:h-auto sm:max-h-[90dvh]"
        }`}
      >
        {/* Title and close */}
        <div className="scan-head shrink-0 flex items-start gap-3 px-4 sm:px-5 pt-[max(12px,env(safe-area-inset-top))] sm:pt-4 pb-3 border-b border-[var(--color-border)]">
          <div className="min-w-0 flex-1">
            <h2 id={titleId} title={title} className="font-display text-section leading-tight font-semibold line-clamp-2 break-words">{title}</h2>
            <p className="mt-0.5 text-body text-[var(--color-text-muted)]">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label="Close"
            title="Close"
            className="ui-press shrink-0 -mr-1 inline-flex items-center justify-center w-9 h-9 pointer-coarse:w-11 pointer-coarse:h-11 rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"
          >
            <X aria-hidden className="w-5 h-5" />
          </button>
        </div>

        {/* The step */}
        {step === "camera" && (
          // A photo already on the computer can be dropped or pasted here
          // too; Choose a photo opens this zone's picker.
          <DropZone variant="wrap" accept="image/*" kinds="images" what="a photo of the page" inputRef={chooseRef} disabled={!!busy}
            letGo={() => "Let go to use this photo"} onFiles={(fs) => { setLastPick("choose"); void takeFile(fs[0]); }}
            className="scan-body flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-8 flex flex-col items-center justify-center gap-4 text-center">
            <p className="max-w-sm text-reading text-[var(--color-text)]">
              Lay the page flat on a darker surface, in good light. Get all four corners in the photo.
            </p>
            {n > 0 && (
              <Button variant="ghost" onClick={() => setStep("pages")} disabled={!!busy}>
                Back to {pageWord(n)}
              </Button>
            )}
          </DropZone>
        )}

        {step === "adjust" && photo && (
          <CornerEditor
            photo={photo}
            describedBy={hintId}
            disabled={!!busy}
            onChange={(quad, bows) => setPhoto((p) => (p ? { ...p, quad, bows } : p))}
          />
        )}

        {step === "pages" && (
          <div className="scan-body flex-1 min-h-0 overflow-y-auto px-4 sm:px-5 py-4 flex flex-col gap-4">
            <div role="radiogroup" aria-label="Look" className={`${bandSeg} self-start`}>
              {([["bw", "Black and white"], ["color", "Color"], ["photo", "As shot"]] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={mode === v} disabled={!!busy}
                  onClick={() => switchMode(v)} className={`ui-press ${bandSegItem(mode === v)}`}>
                  {label}
                </button>
              ))}
            </div>
            {n === 0 ? (
              <p className="text-reading text-[var(--color-text-muted)]">No pages yet. Add a page to start the scan.</p>
            ) : bigPage ? (
              // One page, or the page tapped: big enough to see that the shadow
              // went and the writing reads, before it goes anywhere.
              // On a phone the page takes the room that is left, so the look switch
              // above it and Remove under it stay in view (never under 240 px:
              // on a very short screen the step scrolls).
              <div className="flex flex-col gap-2 flex-1 min-h-0 sm:flex-none">
                {n > 1 && (
                  <Button variant="ghost" size="sm" data-autofocus className="self-start -ml-3" onClick={() => setBigId(null)}>
                    <ArrowLeft aria-hidden className="w-4 h-4" />Back to the pages
                  </Button>
                )}
                <div className="relative flex-1 min-h-60 sm:min-h-0 sm:flex-none">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL, then a blob URL: the image optimizer can't take either */}
                  <img
                    key={bigPage.id}
                    ref={bigRef}
                    src={bigPage.picture}
                    alt={`Page ${bigAt + 1}`}
                    className="absolute inset-0 m-auto sm:static sm:block sm:mx-auto w-auto h-auto max-w-full max-h-full sm:max-h-[55dvh] rounded-md border border-[var(--color-border)] bg-[#fff]"
                  />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-body text-[var(--color-text-muted)]">{n > 1 ? `Page ${bigAt + 1} of ${n}` : "Page 1"}</span>
                  <Button variant="secondary" size="sm" disabled={!!busy} aria-label={`Remove page ${bigAt + 1}`}
                    onClick={() => { removePage(bigPage.id); setBigId(null); }}>
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <ol className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {pages.map((p, i) => (
                  <li key={p.id} className="min-w-0 flex flex-col gap-2">
                    <button type="button" aria-label={`Page ${i + 1}, see it bigger`} onClick={() => setBigId(p.id)}
                      className="ui-press block w-full overflow-hidden rounded-md border border-[var(--color-border)] bg-[var(--color-surface-2)]">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a local data URL the image optimizer can't take */}
                    <img
                      src={p.picture}
                      alt=""
                      className="block w-full aspect-[17/22] object-contain"
                    />
                    </button>
                    <span className="text-body text-[var(--color-text-muted)]">Page {i + 1}</span>
                    <Button variant="secondary" size="sm" className="w-full" disabled={!!busy}
                      aria-label={`Remove page ${i + 1}`} onClick={() => removePage(p.id)}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ol>
            )}
            {removed && (
              <p className="flex flex-wrap items-center gap-x-2 text-body text-[var(--color-text)]">
                Page {removed.at + 1} removed.
                <Button variant="tertiary" size="sm" onClick={undoRemove}>Undo</Button>
              </p>
            )}
          </div>
        )}

        {/* Status, then the actions, within thumb reach */}
        <div className="scan-foot shrink-0 border-t border-[var(--color-border)] px-4 sm:px-5 pt-3 pb-[max(12px,env(safe-area-inset-bottom))] sm:pb-4 flex flex-col gap-3">
          {/* Setting the corners, this block is two lines tall whatever it says: the
              photo above takes the room that is left, and would jump with each change. */}
          <div aria-live="polite" className={step === "adjust" ? "min-h-12" : undefined}>
            {busy ? (
              <p className="flex items-center gap-2 text-reading text-[var(--color-text-muted)]">
                {/* The one spinner while a page is in work: its button says Cancel then. */}
                <Loader2 aria-hidden className="w-4 h-4 shrink-0 animate-spin" />
                {busy}
              </p>
            ) : problem ? (
              <ErrorNote compact title={problem.title} next={problem.next} />
            ) : hint ? (
              <p id={hintId} className={`text-reading text-[var(--color-text)] ${photo?.confident ? "" : "font-medium"}`}>{hint}</p>
            ) : null}
          </div>

          {confirmClose ? (
            <div className="flex flex-col gap-3">
              <div>
                <p className="text-reading font-medium">Discard {pageWord(n)}?</p>
                <p className="text-body text-[var(--color-text-muted)]">You can&apos;t undo this.</p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
                <Button variant="secondary" data-autofocus onClick={() => setConfirmClose(false)}>Keep scanning</Button>
                <Button variant="danger" onClick={onClose}>Discard</Button>
              </div>
            </div>
          ) : step === "camera" ? (
            <div className="flex flex-col gap-2 sm:flex-row-reverse sm:justify-start">
              <Button data-autofocus className="w-full sm:w-auto min-h-12" loading={busy === READING && lastPick === "take"}
                disabled={!!busy} onClick={() => pick("take")}>
                {/* Reading the photo, the button turns its own spinner: no second icon beside it. */}
                {!(busy === READING && lastPick === "take") && <Camera aria-hidden className="w-5 h-5" />}Take a photo
              </Button>
              <Button variant="secondary" className="w-full sm:w-auto" loading={busy === READING && lastPick === "choose"}
                disabled={!!busy} onClick={() => pick("choose")}>
                {!(busy === READING && lastPick === "choose") && <ImageIcon aria-hidden className="w-4 h-4" />}Choose a photo
              </Button>
            </div>
          ) : step === "adjust" ? (
            <div className="grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              {/* Both answer while a page is in work: Retake stops it for a new
                  photo, and the main button turns into Cancel in the same place. */}
              <Button variant="secondary" onClick={retake}>Retake</Button>
              <Button data-autofocus variant={busy ? "secondary" : "primary"} onClick={busy ? cancelWork : acceptPage}>
                {busy ? "Cancel" : "Use this page"}
              </Button>
            </div>
          ) : n > 0 ? (
            // One under the other on a phone: the main button says what happens
            // next, and half of a 320 px screen can't hold those words.
            <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" disabled={!!busy} onClick={addPage}>Add a page</Button>
              <Button data-autofocus loading={busy === "Making the PDF…"} disabled={!!busy} onClick={finish}>
                {doneLabel ? doneLabel(n) : `Done: ${pageWord(n)}`}
              </Button>
            </div>
          ) : (
            <div className="flex sm:justify-end">
              <Button data-autofocus className="w-full sm:w-auto" disabled={!!busy} onClick={addPage}>Add a page</Button>
            </div>
          )}
        </div>

        {/* The phone's own camera app (capture), opened by Take a photo.
            Choose a photo uses the drop zone's picker. */}
        <input ref={takeRef} type="file" accept="image/*" capture="environment" tabIndex={-1} aria-hidden className="sr-only" onChange={onFile} />
      </div>
    </div>,
    document.body,
  );
}

// ── Corner editor ────────────────────────────────────────────────────

/** The photo fitted to the space, the page outlined, and a draggable
 *  handle on each corner and in the middle of each edge (drag it onto a
 *  bent edge and the outline bends to follow). While dragging, a
 *  magnifier above the finger (beside it for the top dots, where there is
 *  no room above) shows what's under it. Arrow keys move a
 *  focused handle (Shift for bigger steps), so dragging is never the only
 *  way. Handles 0-3 are the corners, 4-7 the edges' middles. */
function CornerEditor({ photo, onChange, describedBy, disabled }: {
  photo: Photo;
  onChange: (q: Quad, bows: Bows) => void;
  describedBy: string;
  disabled: boolean;
}) {
  const stageRef = React.useRef<HTMLDivElement>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);
  const loupeRef = React.useRef<HTMLCanvasElement>(null);
  /** Where the photo sits on screen, read once when a drag starts: it
   *  doesn't move under a finger, so it isn't measured on every move. */
  const boxAt = React.useRef<DOMRect | null>(null);
  /** The handle in the finger. For a corner, also its two edges as drawn
   *  when the drag began: every move fits them again from there, not from
   *  the last move, so the shape doesn't drift over a long drag. */
  const grab = React.useRef<{ i: number; dx: number; dy: number; held: CornerHold | null } | null>(null);
  /** The photo's size on screen, and the room between it and the stage's
   *  edge on each side (mx across, my up and down). */
  const [box, setBox] = React.useState({ w: 0, h: 0, mx: PAD, my: PAD });
  const [active, setActive] = React.useState<number | null>(null);

  // Fit the photo in the stage, and again when the screen turns or resizes.
  // The observer reports the first size itself, before the first paint.
  React.useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const fit = () => {
      const s = Math.min(Math.max(0, el.clientWidth - 2 * PAD) / photo.w, Math.max(0, el.clientHeight - 2 * PAD) / photo.h);
      const w = photo.w * s, h = photo.h * s;
      setBox({ w, h, mx: (el.clientWidth - w) / 2, my: (el.clientHeight - h) / 2 });
      // The photo moved on screen: measure it again on the next move.
      boxAt.current = null;
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [photo.w, photo.h]);

  const scale = box.w > 0 ? box.w / photo.w : 0;
  const q = photo.quad;
  const bows = photo.bows;
  /** Where each handle sits on the photo: the corners, then the edges' middles. */
  const spots: Pt[] = React.useMemo(() => [...q, ...sideMids(q, bows)], [q, bows]);
  const shown = spots.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  /** An edge's middle dot waits while its edge is short on screen (a phone on
   *  its side, a small page): under about 96 px the three 44 px targets
   *  overlap, and the corners matter more. */
  const midHidden = (k: number) => Math.hypot(shown[(k + 1) % 4].x - shown[k].x, shown[(k + 1) % 4].y - shown[k].y) < MID_MIN;

  const toPhoto = (clientX: number, clientY: number): Pt | null => {
    const r = boxAt.current ?? boxRef.current?.getBoundingClientRect();
    if (!r || !scale) return null;
    return { x: (clientX - r.left) / scale, y: (clientY - r.top) / scale };
  };
  const place = (i: number, p: Pt, held?: CornerHold) => {
    const at = { x: clamp(p.x, 0, photo.w - 1), y: clamp(p.y, 0, photo.h - 1) };
    if (i >= 4) { onChange(q, dragBow(q, bows, i - 4, at, bowSnap(scale))); return; }
    // A bent edge at this corner stays on the paper (see moveCorner).
    const next = moveCorner(q, bows, i, at, held);
    onChange(next.quad, next.bows);
  };
  const endDrag = () => { grab.current = null; boxAt.current = null; setActive(null); };

  // The magnifier: the full-size photo around the corner, 2.5x the screen view.
  React.useEffect(() => {
    if (active === null || !scale) return;
    const c = loupeRef.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    // Sized only when the size changes: setting it clears the canvas and
    // makes it anew, and this runs on every move of the finger.
    const side = Math.round(LOUPE * dpr);
    if (c.width !== side) c.width = side;
    if (c.height !== side) c.height = side;
    const span = LOUPE / (scale * 2.5);
    const p = spots[active];
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo.canvas, p.x - span / 2, p.y - span / 2, span, span, 0, 0, c.width, c.height);
  }, [active, spots, scale, photo.canvas]);

  // The page's outline along its (maybe bent) edges.
  const ring: string[] = [];
  for (let k = 0; k < 4; k++) {
    for (let j = 0; j < (bows[k] ? 24 : 1); j++) {
      const p = sidePoint(q, bows, k, j / (bows[k] ? 24 : 1));
      ring.push(`${(p.x * scale).toFixed(1)} ${(p.y * scale).toFixed(1)}`);
    }
  }
  const outline = `M${ring.join(" L")}Z`;
  const loupeAt = active === null ? null : loupeSpot(shown[active], box);

  return (
    <div ref={stageRef} className="scan-body relative flex-1 min-h-0 flex items-center justify-center overflow-hidden bg-[var(--color-ink)] touch-none" style={{ padding: PAD }}>
      <div ref={boxRef} className="relative shrink-0" style={{ width: box.w, height: box.h }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local blob URL of the photo just taken */}
        <img src={photo.previewUrl} alt="Your photo of the page" draggable={false} className="absolute inset-0 w-full h-full select-none" />
        {scale > 0 && (
          <svg aria-hidden className="absolute inset-0 pointer-events-none" width={box.w} height={box.h} viewBox={`0 0 ${box.w} ${box.h}`}>
            {/* Dim what's outside the page, so the page reads at a glance. */}
            <path d={`M0 0H${box.w}V${box.h}H0Z ${outline}`} fillRule="evenodd" style={{ fill: "var(--color-ink)", fillOpacity: 0.45 }} />
            <path d={outline} style={{ fill: "none", stroke: "var(--color-ink-fg)", strokeOpacity: 0.85, strokeWidth: 4, strokeLinejoin: "round" }} />
            <path d={outline} style={{ fill: "none", stroke: "var(--color-current)", strokeWidth: 2, strokeLinejoin: "round" }} />
          </svg>
        )}
        {scale > 0 && shown.map((p, i) => i >= 4 && midHidden(i - 4) ? null : (
          <button
            key={i}
            type="button"
            aria-label={i < 4 ? `${CORNERS[i]} corner` : `${EDGES[i - 4]} edge, middle`}
            aria-describedby={describedBy}
            disabled={disabled}
            className="absolute w-11 h-11 -translate-x-1/2 -translate-y-1/2 rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing touch-none select-none disabled:cursor-default"
            // A corner wins the tap where its target overlaps an edge's middle dot.
            style={{ left: p.x, top: p.y, zIndex: i < 4 ? 10 : undefined }}
            onPointerDown={(e) => {
              if (e.button !== 0 || disabled) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
              boxAt.current = boxRef.current?.getBoundingClientRect() ?? null;
              const at = toPhoto(e.clientX, e.clientY);
              if (!at) return;
              // Keep the handle where it is under the finger: no jump on touch.
              grab.current = { i, dx: spots[i].x - at.x, dy: spots[i].y - at.y, held: i < 4 ? holdEdges(q, bows, i) : null };
              setActive(i);
            }}
            onPointerMove={(e) => {
              const g = grab.current;
              if (!g || g.i !== i) return;
              const at = toPhoto(e.clientX, e.clientY);
              if (at) place(i, { x: at.x + g.dx, y: at.y + g.dy }, g.held ?? undefined);
            }}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onKeyDown={(e) => {
              // Delete or Backspace on an edge's middle dot takes its bend off.
              if (i >= 4 && (e.key === "Delete" || e.key === "Backspace")) {
                e.preventDefault();
                if (bows[i - 4]) onChange(q, bows.map((b, k) => (k === i - 4 ? null : b)) as Bows);
                return;
              }
              const dir = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as Record<string, [number, number]>)[e.key];
              if (!dir) return;
              e.preventDefault();
              const step = Math.max(photo.w, photo.h) * (e.shiftKey ? 0.02 : 0.004);
              const to = { x: spots[i].x + dir[0] * step, y: spots[i].y + dir[1] * step };
              // A key step can be shorter than the snap a finger gets: an edge's
              // middle dot uses half a step, so one press still bends a straight
              // edge and the press back takes the bend off.
              if (i >= 4) onChange(q, dragBow(q, bows, i - 4, { x: clamp(to.x, 0, photo.w - 1), y: clamp(to.y, 0, photo.h - 1) }, Math.min(bowSnap(scale), step / 2)));
              else place(i, to);
            }}
          >
            {/* Corners are big dots; an edge's middle is a smaller one. */}
            <span
              aria-hidden
              className={`block rounded-full bg-[var(--color-ink-fg)] ring-[var(--color-current)] shadow-[0_0_0_5px_color-mix(in_srgb,var(--color-ink)_40%,transparent)] transition-transform ${i < 4 ? "size-[18px] ring-[3px]" : "size-[12px] ring-2"} ${active === i ? "scale-125" : ""}`}
            />
          </button>
        ))}
        {loupeAt && (
          <div aria-hidden className="absolute z-20 pointer-events-none rounded-full overflow-hidden border-2 border-[var(--color-ink-fg)] bg-[var(--color-ink)] ui-float"
            style={{ left: loupeAt.left, top: loupeAt.top, width: LOUPE, height: LOUPE }}>
            <canvas ref={loupeRef} className="block w-full h-full" />
            {/* Crosshair on the exact corner point. */}
            <span className="absolute left-1/2 top-1/2 w-4 h-0.5 -translate-x-1/2 -translate-y-1/2 bg-[var(--color-current)]" />
            <span className="absolute left-1/2 top-1/2 w-0.5 h-4 -translate-x-1/2 -translate-y-1/2 bg-[var(--color-current)]" />
          </div>
        )}
      </div>
    </div>
  );
}

// ── Pixels in and out ────────────────────────────────────────────────

/** Lets the browser paint the working state before heavy work holds the thread. */
function nextPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
}

function pageWord(k: number): string {
  return `${k} ${k === 1 ? "page" : "pages"}`;
}

/** How near the straight line (in photo px) an edge's middle dot is
 *  dropped for the edge to go straight: about 3 px on screen. */
function bowSnap(scale: number): number {
  return scale > 0 ? Math.max(2, 3 / scale) : 2;
}

/** Where the magnifier goes for a dot at `p` (px from the photo's top
 *  left): above the finger when there is room, else beside it on the side
 *  with more room, never under the hand. Kept inside the stage, which
 *  clips what sticks out. */
function loupeSpot(p: Pt, box: { w: number; h: number; mx: number; my: number }): { left: number; top: number } {
  const GAP = 36, EDGE = 4;
  // The stage's edges as the photo sees them, less a hair.
  const minL = EDGE - box.mx, maxL = box.w + box.mx - LOUPE - EDGE;
  const minT = EDGE - box.my, maxT = box.h + box.my - LOUPE - EDGE;
  const above = p.y - LOUPE - GAP;
  if (above >= minT) return { left: clamp(p.x - LOUPE / 2, minL, maxL), top: above };
  const roomRight = box.w + box.mx - (p.x + GAP), roomLeft = p.x - GAP + box.mx;
  return {
    left: clamp(roomRight >= roomLeft ? p.x + GAP : p.x - LOUPE - GAP, minL, maxL),
    top: clamp(p.y - LOUPE / 2, minT, maxT),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/** Decodes a photo upright: "from-image" follows the camera's EXIF turn. */
async function decode(file: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void }> {
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
      return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close() };
    } catch {
      // Older browsers: an <img> below, which follows EXIF on its own.
    }
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
  return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
}

/** A canvas holding `src` shrunk to fit `maxSide`. `readBack` keeps it in
 *  memory the CPU can read fast (getImageData). */
function fitCanvas(src: CanvasImageSource, w: number, h: number, maxSide: number, readBack = false): HTMLCanvasElement {
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * s));
  c.height = Math.max(1, Math.round(h * s));
  const ctx = c.getContext("2d", readBack ? { willReadFrequently: true } : undefined);
  if (!ctx) throw new Error("No canvas");
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

function canvasOf(img: ImageDataLike): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("No canvas");
  // Drawn straight from the page's own pixels: no second copy of the page.
  ctx.putImageData(new ImageData(img.data as Uint8ClampedArray<ArrayBuffer>, img.width, img.height), 0, 0);
  return c;
}

/** Lets a canvas's pixels go now. A browser frees them late, and a phone
 *  runs out of canvas memory long before it runs out of anything else. */
function freeCanvas(c: HTMLCanvasElement): void {
  c.width = 0;
  c.height = 0;
}

/** The pixels of a canvas made with `readBack`. */
function pixelsOf(c: HTMLCanvasElement): ImageData {
  const ctx = c.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("No canvas");
  return ctx.getImageData(0, 0, c.width, c.height);
}

/** The squared-up page as a JPEG, kept so the look can be switched later.
 *  Made after the page is on screen: nothing needs it before then, and it
 *  is waited for where it is used. */
function keepOriginal(flat: ImageDataLike): () => Promise<Blob> {
  // The pixels are held until the JPEG exists, so a try that fails (a phone
  // short of canvas memory) is made again at the next look switch.
  let pixels: ImageDataLike | null = flat;
  let made: Promise<Blob> | null = null;
  const make = (): Promise<Blob> => {
    const p = (async () => {
      if (!pixels) throw new Error("No original");
      const sheet = canvasOf(pixels);
      try {
        return await canvasBlob(sheet, "image/jpeg", 0.92);
      } finally {
        freeCanvas(sheet);
      }
    })();
    // Made: the pixels can go. Not made: forgotten, so the next ask tries again.
    void p.then(() => { pixels = null; }, () => { if (made === p) made = null; });
    return p;
  };
  const get = (): Promise<Blob> => (made ??= make());
  // If it can't be made now, that is heard where it is used (the look switch),
  // not as a stray error here.
  void nextPaint().then(get).catch(() => {});
  return get;
}

function canvasBlob(c: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    c.toBlob((b) => (b ? resolve(b) : reject(new Error("Couldn't encode the image"))), type, quality),
  );
}

async function loadPhoto(file: Blob): Promise<Photo> {
  const d = await decode(file);
  try {
    if (!d.w || !d.h) throw new Error("Empty image");
    const canvas = fitCanvas(d.src, d.w, d.h, MAX_SIDE, true);
    const { quad, confident, bows } = await findPageOff(() => pixelsOf(canvas)).catch((e) => {
      // Stopped or failed: this photo won't be kept, so let its pixels go now.
      freeCanvas(canvas);
      throw e;
    });
    const preview = fitCanvas(canvas, canvas.width, canvas.height, 1600);
    const previewUrl = URL.createObjectURL(await canvasBlob(preview, "image/jpeg", 0.85));
    freeCanvas(preview);
    // The pixels are not kept: the canvas holds the photo, and they are read
    // from it again when the page is used.
    return { canvas, previewUrl, w: canvas.width, h: canvas.height, quad, bows, confident };
  } finally {
    d.done();
  }
}

/** A cleaned page as its final JPEG, a picture to look at, and any QR code on it
 *  (when the browser can read them). */
async function encodePage(clean: ImageDataLike, knownQr: string | null): Promise<{ jpeg: Uint8Array; picture: string; qr: string | null }> {
  const canvas = canvasOf(clean);
  const blob = await canvasBlob(canvas, "image/jpeg", JPEG_QUALITY);
  const jpeg = new Uint8Array(await blob.arrayBuffer());
  const small = fitCanvas(canvas, canvas.width, canvas.height, PICTURE_SIDE);
  const picture = small.toDataURL("image/jpeg", 0.8);
  freeCanvas(small);
  const qr = knownQr ?? (await readQr(canvas));
  // Everything has been read off the canvas: let its pixels go now.
  freeCanvas(canvas);
  return { jpeg, picture, qr };
}

/** The same page cleaned the other way, from its kept original. */
async function recolor(page: Page, mode: Mode): Promise<Page> {
  const d = await decode(await page.original());
  try {
    const c = fitCanvas(d.src, d.w, d.h, Infinity, true);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("No canvas");
    const flat = ctx.getImageData(0, 0, c.width, c.height);
    // The pixels are out: the canvas they were decoded onto can go.
    freeCanvas(c);
    const clean = await cleanLookOff(() => flat, mode);
    const cleaned = await encodePage(clean, page.qr);
    return { ...page, ...cleaned, mode, looks: { ...page.looks, [mode]: cleaned } };
  } finally {
    d.done();
  }
}

type QrReader = { detect(src: ImageBitmapSource): Promise<Array<{ rawValue?: string }>> };

/** The first QR code's text, using the browser's own reader where there
 *  is one (Chrome on Android, Safari 17+). Null when there's no reader,
 *  no code, or any error: a QR code is a bonus, never a blocker. */
async function readQr(src: HTMLCanvasElement): Promise<string | null> {
  if (typeof window === "undefined" || !("BarcodeDetector" in window)) return null;
  try {
    const Reader = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => QrReader }).BarcodeDetector;
    const found = await new Reader({ formats: ["qr_code"] }).detect(src);
    return found.find((f) => f.rawValue)?.rawValue ?? null;
  } catch {
    return null;
  }
}
