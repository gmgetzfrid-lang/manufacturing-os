"use client";

// FillAndSign: "Fill in and sign here" on a package's QR page. One form
// from the package, on this phone. On a phone it opens as a list: every box
// as a field with its name over it, in the order they read on the form, big
// enough to type in (the owner: "the form was laid out bad" when it was the
// page shrunk to the phone's width with one box at a time under it). "On
// the form" shows the page with the boxes on it. One button at the foot,
// always in the same place, goes on to Check it, then send (the same step a
// scan goes to). A form with no boxes of its own (a scan of a paper form):
// Add text or Add a signature, then tap where it goes.
//
// What's typed is kept as it's typed (the page above holds it, and this
// phone keeps it), so Back, a phone call or a locked screen loses nothing.
// Loaded only in the browser (next/dynamic, ssr: false).

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { ArrowLeft, ArrowRight, FileText, ListChecks, Loader2, Minus, PenLine, Plus, Type } from "lucide-react";
import { PDF_DOC_OPTIONS } from "@/lib/pdfjsConfig";
import { Button } from "@/components/ui/Button";
import { BoxLayer, FillBar, FillList, changedIn, useAboveKeyboard, useFormFill, type FillBox, type PageView } from "@/components/forms/FormFill";
import { drawFields, isBlankValue, type FillValues, type FormBox } from "@/lib/formFields";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

/** A form as the server sends it to fill in: the PDF (flat, with what the
 *  office filled in printed on it) and its boxes. */
export interface Blank { pdf: Uint8Array; fields: FormBox[]; name?: string }
/** What's typed so far on one form. */
export interface FillDraft { vals: FillValues; placed: FillBox[]; at: string }

type PageProxy = { getViewport(o: { scale: number }): PageView };
const viewAt = (p: PageProxy, width: number): PageView => {
  const base = p.getViewport({ scale: 1 });
  return p.getViewport({ scale: width / (base.width || 1) });
};
const ZOOMS = [1, 1.5, 2, 3];
const MAX_CANVAS_PX = 4096;
const clock = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

/** The filled-in copy's first pages as pictures, so the next step shows
 *  what goes (none when they can't be drawn: it still sends). */
async function pictures(pdf: Uint8Array, max = 4, width = 720): Promise<string[]> {
  const out: string[] = [];
  try {
    const doc = await pdfjs.getDocument({ ...PDF_DOC_OPTIONS, data: pdf.slice() }).promise;
    try {
      for (let n = 1; n <= Math.min(doc.numPages, max); n += 1) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const vp = page.getViewport({ scale: width / (base.width || 1) });
        const c = document.createElement("canvas");
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const ctx = c.getContext("2d");
        if (!ctx) break;
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: ctx, viewport: vp, canvas: c }).promise;
        out.push(c.toDataURL("image/jpeg", 0.82));
      }
    } finally { void doc.destroy(); }
  } catch { /* the copy still goes; there's just no picture of it */ }
  return out;
}

/** One page with its boxes; while placing, a press puts the box there. */
function FillPage({ n, width, boxes, fill, placing, onPlace, onMove }: {
  n: number; width: number; boxes: FillBox[]; fill: ReturnType<typeof useFormFill>;
  placing: "text" | "signature" | null;
  onPlace: (page: number, x: number, y: number, edge: { x0: number; y0: number; x1: number; y1: number }) => void;
  onMove: (key: string, x: number, y: number) => void;
}) {
  const [proxy, setProxy] = useState<PageProxy | null>(null);
  const view = useMemo(() => (proxy ? viewAt(proxy, width) : null), [proxy, width]);
  const dpr = typeof window !== "undefined" ? Math.min(window.devicePixelRatio || 1, MAX_CANVAS_PX / Math.max(width, 1)) : 1;
  return (
    <div data-page={n} className="relative bg-[#fff] shadow-md mx-auto" style={{ width }}>
      <Page pageNumber={n} width={width} devicePixelRatio={dpr} renderAnnotationLayer={false} renderTextLayer={false}
        onLoadSuccess={(p) => setProxy(p as unknown as PageProxy)}
        loading={<div style={{ width, height: Math.round(width * 1.29) }} className="grid place-items-center"><Loader2 aria-hidden className="w-5 h-5 animate-spin text-[var(--color-text-faint)]" /></div>} />
      {view && <BoxLayer boxes={boxes} view={view} fill={fill} active={!placing} onMove={onMove} />}
      {view && placing && (
        <button type="button" aria-label={`Put ${placing === "text" ? "the text" : "the signature"} here, on page ${n}`}
          className="absolute inset-0 z-[60] cursor-crosshair bg-[color-mix(in_srgb,var(--color-main)_6%,transparent)] outline-2 outline-dashed outline-[var(--color-main)]"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const [px, py] = view.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top);
            const [ax, ay] = view.convertToPdfPoint(0, 0);
            const [bx, by] = view.convertToPdfPoint(r.width, r.height);
            onPlace(n - 1, px, py, { x0: Math.min(ax, bx), y0: Math.min(ay, by), x1: Math.max(ax, bx), y1: Math.max(ay, by) });
          }} />
      )}
    </div>
  );
}

export default function FillAndSign({ title, getBlank, signer, draft, onDraft, onBack, onDone }: {
  /** The form's name ("Hydro test record"). */
  title: string;
  getBlank: () => Promise<Blank>;
  /** Who's filling it in (offered for a box that wants a name). */
  signer?: string;
  /** What was typed on it before (this visit, or kept on this phone). */
  draft?: FillDraft | null;
  onDraft: (d: FillDraft | null) => void;
  onBack: () => void;
  /** The filled-in copy, to check and send, and its first pages as pictures. */
  onDone: (pdf: Uint8Array, pages: string[]) => void;
}) {
  const [blank, setBlank] = useState<Blank | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const get = useRef(getBlank);
  useEffect(() => { get.current = getBlank; });
  useEffect(() => {
    let live = true;
    get.current()
      .then((b) => { if (live) { setBlank(b); setErr(null); } })
      .catch((e: unknown) => { if (live) setErr(e instanceof Error && e.message ? e.message : "The form couldn't be fetched. Check the signal and try again."); });
    return () => { live = false; };
  }, [tries]);

  const fields = useMemo<FillBox[]>(() => (blank?.fields ?? []).map((f) => ({ ...f, key: f.name })), [blank]);
  const [placed, setPlaced] = useState<FillBox[]>(() => draft?.placed ?? []);
  const boxes = useMemo(() => [...fields, ...placed], [fields, placed]);
  const fill = useFormFill(boxes, { initial: draft?.vals });
  const [restored] = useState(() => (draft && (Object.keys(draft.vals).length || draft.placed.length) ? draft.at : null));
  const [startedOver, setStartedOver] = useState(false);

  // Kept as it's typed.
  const said = useRef(onDraft);
  useEffect(() => { said.current = onDraft; });
  useEffect(() => {
    const any = Object.keys(fill.vals).length > 0 || placed.length > 0;
    said.current(any ? { vals: fill.vals, placed, at: new Date().toISOString() } : null);
  }, [fill.vals, placed]);

  // The page fits the screen's width; + and - zoom from there.
  const scroller = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setFit(Math.max(200, Math.min(900, el.clientWidth - (el.clientWidth < 640 ? 16 : 48))));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [zoomAt, setZoomAt] = useState(0);
  const width = Math.round(fit * ZOOMS[zoomAt]);
  const [pages, setPages] = useState(0);

  // A phone opens the list; a bigger screen the form itself. A form with no
  // boxes of its own is only the form (the text and signature go on it).
  const [mode, setMode] = useState<"list" | "page" | null>(null);
  const shown: "list" | "page" = fields.length === 0 ? "page" : mode ?? (fit > 0 && fit < 700 ? "list" : "page");
  // The form drawn fresh each time it's shown (pdf.js takes the bytes it's given).
  const file = useMemo(() => (blank && shown === "page" ? { data: blank.pdf.slice() } : null), [blank, shown]);
  const toPage = (key?: string) => { setMode("page"); if (key) fill.go(key); };

  // A box put on by hand (a form with no boxes of its own, or one more).
  const [placing, setPlacing] = useState<"text" | "signature" | null>(null);
  const place = (page: number, px: number, py: number, edge: { x0: number; y0: number; x1: number; y1: number }) => {
    const kind = placing;
    if (!kind) return;
    const room = edge.x1 - edge.x0 - 8;
    const w = Math.min(kind === "text" ? 220 : 150, room);
    const h = kind === "text" ? 16 : 44;
    const x = Math.min(Math.max(edge.x0 + 4, kind === "text" ? px - 2 : px - w / 2), edge.x1 - 4 - w);
    const y = Math.min(Math.max(edge.y0 + 4, kind === "text" ? py - h / 2 : py - h * 0.3), edge.y1 - 4 - h);
    const n = placed.filter((p) => p.kind === kind).length + 1;
    const key = `+${kind}-${Date.now().toString(36)}`;
    const box: FillBox = {
      key, name: key, kind, label: kind === "text" ? `Text you added${n > 1 ? ` (${n})` : ""}` : `Signature you added${n > 1 ? ` (${n})` : ""}`,
      page, x, y, w, h, size: kind === "text" ? 11 : 0, value: "", placed: true,
    };
    setPlaced((l) => [...l, box]);
    setPlacing(null);
    fill.go(key);
    if (kind === "signature") fill.sign(key);
  };
  const move = (key: string, x: number, y: number) => setPlaced((l) => l.map((b) => (b.key === key ? { ...b, x, y } : b)));
  const remove = (key: string) => {
    setPlaced((l) => l.filter((b) => b.key !== key));
    const { [key]: _gone, ...rest } = fill.vals;
    fill.reset(rest);
  };

  // Done: the values drawn on the form, then on to check and send.
  const [making, setMaking] = useState(false);
  const [asked, setAsked] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const left = fill.total - fill.done;
  // A note about the last press goes once something's typed.
  useEffect(() => { setNote(null); }, [fill.vals, placed]);
  const anything = boxes.some((b) => changedIn(fill.vals, b) || (b.placed && !isBlankValue(fill.vals[b.key])));
  const finish = async (sure = false) => {
    if (!blank || making) return;
    setNote(null);
    if (!anything) { fill.go(null); setNote(fields.length ? "Nothing is filled in yet. Fill in a box first." : "Nothing is on it yet. Add text or a signature first."); return; }
    if (left > 0 && !sure) { fill.go(null); setAsked(true); return; }
    setMaking(true);
    try {
      const pdf = await drawFields(blank.pdf, boxes, fill.vals);
      onDone(pdf, await pictures(pdf));
    } catch {
      setNote("The filled-in form couldn't be made on this phone. Press Next again.");
    } finally { setMaking(false); }
  };

  const lift = useAboveKeyboard(true);
  const empties = fill.groups.filter((g) => g.kind !== "check" && isBlankValue(fill.vals[g.key] ?? g.boxes[0].value));

  // The keyboard up on a phone: the list gets the room (Next on the keyboard goes box to box).
  const typingNow = !!lift && shown === "list";
  const restoredNote = restored && !startedOver ? (
    <p className="text-body text-[var(--color-text)]">
      Picked up where you left off ({clock(restored)}).{" "}
      <button type="button" className="min-h-11 font-medium text-[var(--color-accent-text)] hover:underline"
        onClick={() => { setStartedOver(true); setPlaced([]); fill.reset({}); }}>Start over</button>
    </p>
  ) : null;
  const tab = (on: boolean) => `inline-flex items-center justify-center gap-1.5 min-h-11 px-2 rounded-md text-body font-semibold transition-colors ${on
    ? "bg-[var(--color-surface)] text-[var(--color-text)] shadow-sm"
    : "text-[var(--color-text-muted)] hover:text-[var(--color-text)]"}`;

  return (
    <div className="fixed inset-0 z-50 flex flex-col text-left bg-[var(--color-canvas)]" style={lift} role="dialog" aria-modal="true" aria-label={`Fill in the ${title}`}>
      <header className="shrink-0 flex items-center gap-2 px-2 sm:px-4 min-h-14 py-1.5 bg-[var(--color-surface)] border-b border-[var(--color-border)]">
        <button type="button" onClick={onBack} aria-label="Back" title="Back (what you typed is kept)"
          className="w-11 h-11 shrink-0 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)] hover:text-[var(--color-text)]">
          <ArrowLeft aria-hidden className="w-5 h-5" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-caption text-[var(--color-text-muted)]">Step 2 of 3 · Fill in and sign</div>
          <h2 className="text-reading font-semibold text-[var(--color-text)] truncate">{title}</h2>
        </div>
      </header>

      {blank && !err && fields.length > 0 && !typingNow && (
        <div role="tablist" aria-label="How to see the form" className="shrink-0 grid grid-cols-2 gap-1 mx-3 mt-2 p-1 rounded-lg bg-[var(--color-surface-2)] max-w-2xl sm:mx-auto sm:w-full">
          <button type="button" role="tab" aria-selected={shown === "list"} className={tab(shown === "list")} onClick={() => { fill.go(null); setPlacing(null); setMode("list"); }}>
            <ListChecks aria-hidden className="w-4 h-4" />Fill-in list
          </button>
          <button type="button" role="tab" aria-selected={shown === "page"} className={tab(shown === "page")} onClick={() => toPage()}>
            <FileText aria-hidden className="w-4 h-4" />On the form
          </button>
        </div>
      )}

      <div className="relative flex-1 min-h-0">
        <div ref={scroller} className="absolute inset-0 overflow-auto overscroll-contain" style={shown === "page" ? { touchAction: "pan-x pan-y pinch-zoom" } : undefined}>
          {err ? (
            <div role="alert" className="max-w-md mx-auto mt-16 px-4 grid gap-3 text-center">
              <p className="text-reading text-[var(--color-text)]">{err}</p>
              <div className="flex justify-center gap-2">
                <Button variant="secondary" onClick={onBack}>Back</Button>
                <Button onClick={() => { setErr(null); setTries((t) => t + 1); }}>Try again</Button>
              </div>
            </div>
          ) : !blank || fit <= 0 ? (
            <div role="status" className="flex items-center justify-center gap-2 py-24 text-reading text-[var(--color-text-muted)]">
              <Loader2 aria-hidden className="w-5 h-5 animate-spin" /> Getting the {title} ready…
            </div>
          ) : shown === "list" ? (
            <div className="max-w-2xl mx-auto px-3 pt-3 pb-6 grid gap-3">
              {restoredNote}
              <FillList fill={fill} signer={signer} onRemove={remove} onShow={(key) => toPage(key)} />
            </div>
          ) : file && (
            <Document file={file} options={PDF_DOC_OPTIONS}
              onLoadSuccess={({ numPages }) => setPages(numPages)}
              onLoadError={() => setErr("The form couldn't be shown on this phone. Go back and try again.")}
              loading={<div role="status" className="flex items-center justify-center gap-2 py-24 text-reading text-[var(--color-text-muted)]"><Loader2 aria-hidden className="w-5 h-5 animate-spin" /> Opening…</div>}>
              <div className="py-3 sm:py-6 flex flex-col gap-3 sm:gap-5" style={{ minWidth: width + 16 }}>
                {Array.from({ length: pages }, (_, i) => (
                  <FillPage key={i} n={i + 1} width={width} boxes={boxes.filter((b) => b.page === i)} fill={fill}
                    placing={placing} onPlace={place} onMove={move} />
                ))}
              </div>
            </Document>
          )}
        </div>
        {blank && !err && shown === "page" && (
          // One solid pill, like a map's: a button that can't go further fades its sign, not itself.
          <div className="absolute right-3 bottom-3 z-10 flex flex-col rounded-full bg-[var(--color-surface)] border border-[var(--color-border)] shadow-md overflow-hidden">
            <button type="button" aria-label="Zoom in" title="Zoom in" disabled={zoomAt >= ZOOMS.length - 1} onClick={() => setZoomAt((z) => Math.min(ZOOMS.length - 1, z + 1))}
              className="w-11 h-11 grid place-items-center text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:text-[var(--color-text-faint)] disabled:hover:bg-transparent">
              <Plus aria-hidden className="w-5 h-5" />
            </button>
            <span aria-hidden className="h-px mx-2 bg-[var(--color-border)]" />
            <button type="button" aria-label="Zoom out" title="Zoom out" disabled={zoomAt <= 0} onClick={() => setZoomAt((z) => Math.max(0, z - 1))}
              className="w-11 h-11 grid place-items-center text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:text-[var(--color-text-faint)] disabled:hover:bg-transparent">
              <Minus aria-hidden className="w-5 h-5" />
            </button>
          </div>
        )}
      </div>

      {shown === "page" && fill.open ? (
        <FillBar fill={fill} signer={signer} onRemove={remove} />
      ) : blank && !err && !typingNow && (
        <div className="shrink-0 border-t border-[var(--color-border)] bg-[var(--color-surface)] px-3 pt-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <div className="max-w-2xl mx-auto grid gap-2">
            {placing ? (
              <div className="flex items-center gap-2">
                <p role="status" className="flex-1 text-reading font-medium text-[var(--color-text)]">Tap the page where {placing === "text" ? "the text" : "the signature"} goes.</p>
                <Button variant="secondary" onClick={() => setPlacing(null)}>Cancel</Button>
              </div>
            ) : asked && left > 0 ? (
              <>
                <p role="status" className="text-reading text-[var(--color-text)]">
                  {left === 1 ? "1 box is still empty" : `${left} boxes are still empty`}: {empties.slice(0, 3).map((g) => g.label).join(", ")}{empties.length > 3 ? ", …" : ""}. Leave {left === 1 ? "it" : "them"} empty?
                </p>
                <div className="grid grid-cols-[minmax(0,1fr)] sm:grid-cols-2 gap-2">
                  <Button onClick={() => void finish(true)} loading={making}>Leave {left === 1 ? "it" : "them"} empty, go on</Button>
                  <Button variant="secondary" onClick={() => {
                    setAsked(false);
                    const k = fill.firstEmpty();
                    if (shown === "page") { fill.go(k); return; }
                    const el = k ? scroller.current?.querySelector<HTMLElement>(`[data-field="${CSS.escape(k)}"]`) : null;
                    el?.scrollIntoView({ block: "center", behavior: "smooth" });
                    (el?.querySelector<HTMLElement>("input, textarea, select") ?? el?.querySelector<HTMLElement>("[role=checkbox], [role=radio], button:not([aria-label^='See '])"))?.focus({ preventScroll: true });
                  }}>Fill {left === 1 ? "it" : "them"} in</Button>
                </div>
              </>
            ) : (
              <>
                {shown === "page" && restoredNote}
                <p role="status" className="text-body text-[var(--color-text-muted)]">
                  {note ?? (fields.length
                    ? left === 0 ? `All ${fill.total} boxes have something in them.` : `${fill.done} of ${fill.total} boxes filled in.${shown === "page" ? " Tap a box on the form to fill it in." : ""}`
                    : "This form has no boxes to type in. Add text or a signature, then tap the spot on the page.")}
                </p>
                {shown === "page" && (
                  <div className="flex flex-wrap gap-2">
                    {fields.length > 0 && left > 0 && (
                      <Button variant="secondary" onClick={() => fill.go(fill.firstEmpty())}>
                        {fill.done ? "Next empty box" : "First box"}
                      </Button>
                    )}
                    <Button variant="secondary" onClick={() => { setNote(null); setPlacing("text"); }}><Type className="w-4 h-4" /> Add text</Button>
                    <Button variant="secondary" onClick={() => { setNote(null); setPlacing("signature"); }}><PenLine className="w-4 h-4" /> Add a signature</Button>
                  </div>
                )}
                {/* The one way on, in the same place on every form: never at the top, never two of them. */}
                <Button className="w-full" onClick={() => void finish()} loading={making} disabled={!blank}>
                  {making ? "Making the filled-in copy" : <>Next: check it and send <ArrowRight className="w-4 h-4" /></>}
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
