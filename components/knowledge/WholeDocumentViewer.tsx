"use client";

// components/knowledge/WholeDocumentViewer.tsx — the whole proof document.
// The cited-page viewer opens ONE page at the cited words; this opens every
// page in one scroll, searchable from end to end, with every passage the
// answer cited marked on its page and a row of proof chips to jump to each.
// Pages are drawn only as they come near the screen, so a 300-page standard
// opens as fast as a 3-page one; search reads the words of every page the
// first time it runs and says how far it has got.
//
// A proof chip and a Find step land ON the words, centered, not on the top
// of their page. Where you were (page, zoom, what you searched) is kept per
// file, so "Open large" and back do not start over.
//
// Works for library documents and for files the asker attached: both are
// storage paths, opened through the same signed link.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { PDF_DOC_OPTIONS } from "@/lib/pdfjsConfig";
import "react-pdf/dist/Page/AnnotationLayer.css";
import "react-pdf/dist/Page/TextLayer.css";
import {
  X, ChevronUp, ChevronDown, Loader2, AlertTriangle, Search, ZoomIn, ZoomOut, Maximize2, ExternalLink,
} from "lucide-react";
import { getSignedUrlForPath } from "@/lib/storage";
import { friendlyError } from "@/lib/friendlyError";
import { glide } from "@/lib/motion";
import { Modal } from "@/components/ui/Modal";
import { ErrorNote } from "@/components/ui/ErrorNote";
import {
  escapeHtml, normalizeText, quotesByPage, proofMatch, markOccurrences, countHits, PROOF_MARK, FIND_MARK,
  FIND_WEAK, FIND_STRONG,
  type PageQuote,
} from "@/lib/proofMarks";

pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

/** One passage the answer cited in this document. */
export interface WholeProof {
  n: number;
  page: number;
  /** The exact words (or the passage) to mark on the page. */
  quote: string | null;
  /** What it proves, in a few words (the chip's tooltip). */
  label?: string | null;
}

export interface WholeTarget {
  /** Storage path: a library file, or a chat attachment. */
  fileKey: string;
  title: string;
  /** The page to open at. */
  page: number;
  documentId?: string;
  /** Every passage of THIS document the answer cited. */
  proofs: WholeProof[];
  /** Said in the header: "Your file" for an attachment. */
  source?: "library" | "attachment";
}

type PdfLike = {
  numPages: number;
  getPage: (n: number) => Promise<{
    getTextContent: () => Promise<{ items: Array<{ str?: string }> }>;
  }>;
};

const LETTER = 11 / 8.5;

// The file's signed link, kept while it is good: opening the same document
// again (large, or from another proof) reuses the link, so the browser can
// reuse the file it already has.
const LINK_GOOD_MS = 45 * 60_000;
const LINKS = new Map<string, { url: string; at: number }>();
async function linkFor(fileKey: string): Promise<string> {
  const had = LINKS.get(fileKey);
  if (had && Date.now() - had.at < LINK_GOOD_MS) return had.url;
  const url = await getSignedUrlForPath(fileKey, 3600);
  LINKS.set(fileKey, { url, at: Date.now() });
  return url;
}

// Where the reader was in each file (the last few), so the large view opens
// where the docked one was, and back again.
interface Place { forPage: number; page: number; zoom: number; find: string }
const PLACES = new Map<string, Place>();
function remember(fileKey: string, place: Place) {
  PLACES.delete(fileKey);
  PLACES.set(fileKey, place);
  if (PLACES.size > 12) PLACES.delete(PLACES.keys().next().value as string);
}
/** The viewer was closed for good: the page and the search are let go (the
 *  zoom stays), so the same proof asked for again opens on its cited page. */
function forget(fileKey: string) {
  const p = PLACES.get(fileKey);
  if (p) PLACES.set(fileKey, { ...p, forPage: -1, find: "" });
}

/** What to bring to the middle of the screen: a Find match or a cited
 *  passage, by its place on the page. `nonce` makes each ask a new one. */
interface Focus { page: number; kind: "find" | "proof"; index: number; nonce: number }

export default function WholeDocumentViewer({ target, onClose, embedded = false, onExpand }: {
  target: WholeTarget;
  onClose: () => void;
  /** Docked in a panel (fills it, no backdrop, Escape left to the host). */
  embedded?: boolean;
  /** Docked: open it large, over the page. */
  onExpand?: () => void;
}) {
  // Same cited page as last time in this file: carry on where the reader was.
  const [start] = useState(() => {
    const was = PLACES.get(target.fileKey);
    return was && was.forPage === target.page ? was : { forPage: target.page, page: target.page, zoom: was?.zoom ?? 1, find: "" };
  });
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [numPages, setNumPages] = useState<number | null>(null);
  const pdfRef = useRef<PdfLike | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const slots = useRef(new Map<number, HTMLDivElement>());
  const [baseWidth, setBaseWidth] = useState(720);
  const [zoom, setZoom] = useState(start.zoom);
  const [aspects, setAspects] = useState<Map<number, number>>(() => new Map());
  const [near, setNear] = useState<Set<number>>(() => new Set([start.page]));
  const [current, setCurrent] = useState(start.page);
  const [flash, setFlash] = useState<number | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const nonce = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // The place is carried only between the docked view and the large one
  // (Open large, and closing the large view back to the docked one).
  // Closed any other way it is let go.
  const handoff = useRef(false);
  useEffect(() => {
    handoff.current = false;
    return () => { if (!handoff.current) forget(target.fileKey); };
  }, [target.fileKey]);
  const expand = () => { handoff.current = true; onExpand?.(); };
  const close = () => { if (!embedded) handoff.current = true; onClose(); };

  useEffect(() => {
    let cancelled = false;
    linkFor(target.fileKey)
      .then((u) => { if (!cancelled) setUrl(u); })
      .catch((e) => { if (!cancelled) setError(friendlyError(e)); });
    return () => { cancelled = true; };
  }, [target.fileKey, tries]);

  // Fit to width: a page fills the column at 100%; zoom multiplies.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const measure = () => setBaseWidth(Math.max(260, Math.min(1100, el.clientWidth - 32)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const width = Math.round(baseWidth * zoom);
  // Stable hands for the pages, so a page redraws only when what it shows changes.
  const register = useCallback((p: number, el: HTMLDivElement | null) => {
    if (el) slots.current.set(p, el); else slots.current.delete(p);
  }, []);
  const onAspect = useCallback((p: number, a: number) => {
    setAspects((m) => (m.get(p) === a ? m : new Map(m).set(p, a)));
  }, []);
  const heightOf = useCallback((p: number) => Math.round(width * (aspects.get(p) ?? aspects.get(1) ?? LETTER)), [width, aspects]);

  // Which pages are near the screen (drawn) and which one you are on.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !numPages) return;
    const io = new IntersectionObserver((entries) => {
      setNear((prev) => {
        const next = new Set(prev);
        for (const e of entries) {
          const p = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) next.add(p); else next.delete(p);
        }
        return next;
      });
    }, { root, rootMargin: "1200px 0px" });
    for (const el of slots.current.values()) io.observe(el);
    return () => io.disconnect();
  }, [numPages]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !numPages) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const top = root.scrollTop + root.clientHeight * 0.3;
        let on = 1;
        for (let p = 1; p <= numPages; p++) {
          const el = slots.current.get(p);
          if (!el) continue;
          if (el.offsetTop <= top) on = p; else break;
        }
        setCurrent(on);
      });
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    return () => { root.removeEventListener("scroll", onScroll); cancelAnimationFrame(raf); };
  }, [numPages]);

  const goTo = useCallback((p: number, opts: { flash?: boolean; smooth?: boolean } = {}) => {
    const root = scrollRef.current;
    const el = slots.current.get(p);
    if (!root || !el) return;
    root.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: opts.smooth ? glide() : "auto" });
    setCurrent(p);
    if (opts.flash) setFlash(p);
  }, []);
  /** Bring one mark to the middle of the pages (both ways when zoomed in). */
  const center = useCallback((el: HTMLElement) => {
    const root = scrollRef.current;
    if (!root) return;
    const r = el.getBoundingClientRect();
    const rr = root.getBoundingClientRect();
    root.scrollTo({
      top: Math.max(0, root.scrollTop + (r.top - rr.top) - root.clientHeight / 2 + r.height / 2),
      left: Math.max(0, root.scrollLeft + (r.left - rr.left) - root.clientWidth / 2 + r.width / 2),
      behavior: glide(),
    });
  }, []);
  useEffect(() => {
    if (flash === null) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  // ── The proof: every cited passage of this document, by page ──
  const proofs = useMemo(() => {
    const seen = new Set<string>();
    return [...target.proofs]
      .sort((a, b) => a.page - b.page || a.n - b.n)
      .filter((p) => { const k = `${p.n}:${p.page}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }, [target.proofs]);
  const pageQuotes = useMemo(() => quotesByPage(proofs), [proofs]);
  const proofPages = useMemo(() => [...new Set(proofs.map((p) => p.page))], [proofs]);
  /** A proof's place among its page's marked passages (-1: nothing to mark). */
  const proofAt = useCallback((proof: WholeProof): number => {
    if (!proof.quote) return -1;
    return proofs.filter((p) => p.page === proof.page && p.quote).indexOf(proof);
  }, [proofs]);
  /** Go to a page and, when it has cited words, to those words. */
  const showProof = useCallback((page: number, index: number, smooth: boolean) => {
    goTo(page, { flash: true, smooth });
    if (index >= 0) setFocus({ page, kind: "proof", index, nonce: ++nonce.current });
  }, [goTo]);

  // Open at the cited page once the pages are laid out; another proof in
  // the same file later moves there without opening the file again.
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (!numPages) return;
    const first = shown.current === null;
    if (shown.current === target.page) return;
    shown.current = target.page;
    const page = Math.min(Math.max(1, first ? start.page : target.page), numPages);
    // Carrying on from another page (the large view and back): go there
    // with no proof ring. The ring is only for the cited page.
    if (first && start.page !== target.page) { requestAnimationFrame(() => goTo(page)); return; }
    const cited = pageQuotes.get(page)?.length ? 0 : -1;
    requestAnimationFrame(() => showProof(page, cited, !first));
  }, [numPages, target.page, start.page, pageQuotes, showProof, goTo]);

  // A zoom keeps you on the page you were reading.
  const zoomed = useRef(zoom);
  useEffect(() => {
    if (zoomed.current === zoom) return;
    zoomed.current = zoom;
    const p = current;
    requestAnimationFrame(() => goTo(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  // ── Search the whole document ──
  const [findInput, setFindInput] = useState(start.find);
  // A search carried over from the other view marks and counts its matches
  // without moving the reader; typing, Enter or an arrow moves again.
  const quiet = useRef(!!start.find.trim());
  const [term, setTerm] = useState("");
  const [texts, setTexts] = useState<string[] | null>(null);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [findError, setFindError] = useState<string | null>(null);
  const [hitIdx, setHitIdx] = useState(0);
  const readingRef = useRef(false);

  useEffect(() => {
    remember(target.fileKey, { forPage: target.page, page: current, zoom, find: findInput });
  }, [target.fileKey, target.page, current, zoom, findInput]);

  const readAll = useCallback(async () => {
    const pdf = pdfRef.current;
    if (!pdf || readingRef.current) return;
    readingRef.current = true;
    setFindError(null);
    const out: string[] = [];
    setReading({ done: 0, total: pdf.numPages });
    try {
      for (let p = 1; p <= pdf.numPages; p++) {
        // The viewer was closed, or the file was opened again: stop quietly.
        if (!alive.current || pdfRef.current !== pdf) return;
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        out.push(normalizeText(tc.items.map((it) => it.str ?? "").join(" ")));
        if (p % 8 === 0 || p === pdf.numPages) {
          if (!alive.current || pdfRef.current !== pdf) return;
          setTexts([...out]);
          setReading({ done: p, total: pdf.numPages });
          // Let the page breathe between batches.
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (e) {
      // The pages stay on screen; only Find says it failed. The half-read
      // words are dropped so Try again reads them all.
      if (alive.current && pdfRef.current === pdf) { setTexts(null); setFindError(friendlyError(e)); }
    } finally {
      readingRef.current = false;
      if (alive.current) setReading(null);
    }
  }, []);

  const termNorm = useMemo(() => normalizeText(term), [term]);
  const hits = useMemo(() => {
    if (!texts || termNorm.length < 2) return [] as Array<{ page: number; count: number }>;
    const out: Array<{ page: number; count: number }> = [];
    texts.forEach((t, i) => { const c = countHits(t, termNorm); if (c > 0) out.push({ page: i + 1, count: c }); });
    return out;
  }, [texts, termNorm]);
  // Every match in reading order: its page, and its place on that page.
  const occurrences = useMemo(() => hits.flatMap((h) => Array.from({ length: h.count }, (_, k) => ({ page: h.page, k }))), [hits]);
  const hitPages = useMemo(() => new Set(hits.map((h) => h.page)), [hits]);
  const hit = occurrences.length > 0 && hitIdx >= 0 ? occurrences[Math.min(hitIdx, occurrences.length - 1)] : null;

  const runFind = (dir: 1 | -1 = 1) => {
    quiet.current = false;
    const t = findInput.trim();
    if (!t) { setTerm(""); return; }
    if (t !== term) {
      setTerm(t);
      // The first hit at or after the page you're on.
      setHitIdx(-1);
      if (!texts) void readAll();
      return;
    }
    if (!texts && !reading) { void readAll(); return; }
    if (occurrences.length === 0) return;
    setHitIdx((i) => (Math.max(0, i) + dir + occurrences.length) % occurrences.length);
  };
  // Find as you type: a short pause in typing runs the search (Enter and
  // the arrows still step through the matches).
  useEffect(() => {
    const t = findInput.trim();
    if (t === term) return;
    const id = window.setTimeout(() => {
      if (t.length < 2) { setTerm(""); return; }
      if (!pdfRef.current) return;
      setTerm(t);
      setHitIdx(-1);
      if (!texts) void readAll();
    }, 300);
    return () => window.clearTimeout(id);
  }, [findInput, term, texts, readAll, numPages]);
  // A new term lands on the first hit from where you are (while the pages
  // are still being read, it waits for one at or after this page).
  useEffect(() => {
    if (hitIdx !== -1 || occurrences.length === 0) return;
    const from = occurrences.findIndex((o) => o.page >= current);
    if (from < 0 && reading) return;
    setHitIdx(from >= 0 ? from : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occurrences, hitIdx, reading]);
  // Step to a match: a page far away is scrolled to first (so it is drawn),
  // then the page brings the match itself to the middle.
  const hitPage = hit?.page ?? null;
  const hitK = hit?.k ?? 0;
  useEffect(() => {
    if (hitPage === null) return;
    if (quiet.current) { quiet.current = false; return; }
    const root = scrollRef.current;
    const el = slots.current.get(hitPage);
    if (root && el && (el.offsetTop > root.scrollTop + root.clientHeight || el.offsetTop + el.offsetHeight < root.scrollTop)) goTo(hitPage);
    setFocus({ page: hitPage, kind: "find", index: hitK, nonce: ++nonce.current });
  }, [hitPage, hitK, hitIdx, goTo]);

  const retryOpen = () => {
    LINKS.delete(target.fileKey);
    pdfRef.current = null;
    shown.current = null;
    setError(null); setUrl(null); setNumPages(null); setTexts(null); setFindError(null);
    setTries((n) => n + 1);
  };

  const stateLine = (() => {
    const pages = numPages ? `${numPages} page${numPages === 1 ? "" : "s"}` : "";
    const proofWords = proofs.length > 0
      ? `${proofs.length} proof${proofs.length === 1 ? "" : "s"} marked on page${proofPages.length === 1 ? "" : "s"} ${proofPages.slice(0, 6).join(", ")}${proofPages.length > 6 ? "…" : ""}`
      : "No passage of this document was cited";
    return [proofWords, pages].filter(Boolean).join(" · ");
  })();

  const iconTool = "w-8 h-8 pointer-coarse:size-11 grid place-items-center rounded-lg text-[var(--color-text)] hover:bg-[var(--color-surface-2)] disabled:opacity-40 transition-colors";
  const square = "w-9 h-9 pointer-coarse:size-11 grid place-items-center rounded-lg text-[var(--color-text-muted)] hover:text-[var(--color-text)] hover:bg-[var(--color-surface-2)] transition-colors";
  const findStatus = reading
    ? `Reading page ${reading.done} of ${reading.total}${occurrences.length ? `, ${occurrences.length} found so far` : ""}`
    : term && texts
      ? occurrences.length > 0 ? `${Math.max(0, hitIdx) + 1} of ${occurrences.length} · page ${hitPage ?? occurrences[0].page}` : "Not in this document"
      : "";
  const kind = target.source === "attachment" ? "Your file, whole" : "Whole document";
  const zoomTools = (
    <>
      <button type="button" onClick={() => setZoom((z) => Math.max(0.5, z / 1.2))} className={iconTool} title="Zoom out" aria-label="Zoom out">
        <ZoomOut className="w-4 h-4" />
      </button>
      <button type="button" onClick={() => setZoom(1)}
        className="pointer-coarse:h-11 h-8 px-1.5 rounded-lg text-body font-medium tabular-nums text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"
        title="Fit the width" aria-label="Fit the width">
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" onClick={() => setZoom((z) => Math.min(4, z * 1.2))} className={iconTool} title="Zoom in" aria-label="Zoom in">
        <ZoomIn className="w-4 h-4" />
      </button>
    </>
  );

  const body = (
    <>
      {/* Where you are, the document (big), what's marked in it. On a
          phone the header is two short rows: the pages need the room. */}
      <div className="px-4 sm:px-5 pt-3 pb-3 max-sm:pt-1 max-sm:pb-2 shrink-0">
        <div className="flex items-center gap-1.5 min-h-9">
          <div className="min-w-0 flex-1 truncate text-body font-medium text-[var(--color-text-muted)]">
            <span className="max-sm:hidden">{kind}{numPages ? ` · page ${current} of ${numPages}` : ""}</span>
            <span className="sm:hidden">{numPages ? `Page ${current} of ${numPages}` : kind}</span>
          </div>
          <div className="sm:hidden flex items-center shrink-0">{zoomTools}</div>
          {url && (
            <a href={`${url}#page=${current}`} target="_blank" rel="noopener noreferrer"
              className={`${square} max-sm:hidden`} title="Open the PDF in a new tab" aria-label="Open the PDF in a new tab">
              <ExternalLink className="w-4 h-4" />
            </a>
          )}
          {onExpand && (
            <button type="button" onClick={expand} className={`${square} max-sm:hidden`} title="Open large" aria-label="Open large">
              <Maximize2 className="w-4 h-4" />
            </button>
          )}
          <button type="button" onClick={close} aria-label="Close" title={embedded ? "Close" : "Close (Esc)"}
            className="shrink-0 pointer-coarse:size-11 w-9 h-9 grid place-items-center rounded-lg bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
            <X className="w-4 h-4" />
          </button>
        </div>
        <h2 className="mt-1 max-sm:mt-0 font-display text-section sm:text-title leading-[1.1] font-semibold text-[var(--color-text)] line-clamp-2 max-sm:line-clamp-1 break-words">
          {target.title.replace(/\.pdf$/i, "")}
        </h2>
        <p className="mt-1 text-body text-[var(--color-text-muted)] line-clamp-2 max-sm:hidden">{stateLine}</p>
      </div>

      {/* Find in the whole document, step through the hits, zoom. */}
      <div className="px-3 sm:px-4 py-2 border-y border-[var(--color-border)] shrink-0 space-y-2">
        <div className="flex items-center gap-x-2 gap-y-2 flex-wrap">
          <form className="flex items-center gap-1 min-w-0 flex-1 basis-60 max-sm:basis-full" role="search"
            onSubmit={(e) => { e.preventDefault(); runFind(1); }}>
            <div className="relative min-w-0 flex-1">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)]" aria-hidden />
              <input type="search" value={findInput} onChange={(e) => { quiet.current = false; setFindInput(e.target.value); }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); runFind(-1); }
                  // Escape with words in the box clears the box and stops there:
                  // the viewer stays open (the shared Escape skips a handled key).
                  else if (e.key === "Escape" && findInput) { e.preventDefault(); setFindInput(""); }
                }}
                aria-label="Find in the whole document" placeholder="Find in the whole document"
                className="w-full h-9 pointer-coarse:h-11 pl-8 pr-2 rounded-lg text-body border border-[var(--color-border)] bg-[var(--color-surface-2)] text-[var(--color-text)] placeholder:text-[var(--color-text-faint)]" />
            </div>
            <button type="button" onClick={() => runFind(-1)} disabled={occurrences.length === 0}
              className={iconTool} title="Previous match (Shift+Enter)" aria-label="Previous match">
              <ChevronUp className="w-4 h-4" />
            </button>
            <button type="submit" disabled={!findInput.trim()}
              className={iconTool} title="Find, then next match (Enter)" aria-label="Next match">
              <ChevronDown className="w-4 h-4" />
            </button>
          </form>
          <div className="flex items-center max-sm:hidden">{zoomTools}</div>
        </div>
        {findError && (
          <ErrorNote compact title="Find couldn't read every page's words." next={findError} onRetry={() => void readAll()} />
        )}
        {findStatus && !findError && (
          <p className="flex items-center gap-1.5 text-body text-[var(--color-text-muted)]" aria-live="polite">
            {reading && <Loader2 className="w-3.5 h-3.5 animate-spin motion-reduce:animate-none" aria-hidden />}
            {findStatus}
            {term && hits.length > 0 && !reading && <span className="max-sm:hidden">· on {hits.length} page{hits.length === 1 ? "" : "s"}</span>}
          </p>
        )}
        {/* The proof, as stops: each cited passage, a tap away. */}
        {proofs.length > 0 && (
          <div className="flex items-center gap-2 min-w-0">
            <span className="shrink-0 text-body font-medium text-[var(--color-text-muted)]">Proof</span>
            <ol className="flex items-center gap-1.5 overflow-x-auto pr-6 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" aria-label="Cited passages">
              {proofs.map((p) => (
                <li key={`${p.n}-${p.page}`} className="shrink-0">
                  <button type="button" onClick={() => showProof(p.page, proofAt(p), true)}
                    title={p.label ? `${p.label} · page ${p.page}` : `Page ${p.page}`}
                    aria-current={current === p.page ? "page" : undefined}
                    className={`h-8 pointer-coarse:h-11 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-body font-medium tabular-nums text-[var(--color-text)] transition-colors ${current === p.page
                      ? "border-[var(--color-border-strong)] bg-[var(--color-surface-2)]"
                      : "border-[var(--color-border)] bg-[var(--color-surface)] hover:bg-[var(--color-surface-2)]"}`}>
                    <span className="inline-grid place-items-center min-w-5 h-5 px-1 rounded bg-[var(--proof-mark)] text-caption font-semibold text-[var(--proof-mark-text)]">{p.n}</span>
                    p. {p.page}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {/* Every page, on charcoal, one scroll. */}
      <div ref={scrollRef} className="relative flex-1 overflow-auto bg-[var(--color-ink)] px-4 py-4">
        {error ? (
          <div role="alert" className="mt-16 mx-auto max-w-sm text-center">
            <AlertTriangle className="w-5 h-5 mx-auto text-[var(--state-overdue)]" />
            <p className="mt-2 text-body font-medium text-[var(--color-ink-fg)]">This document didn&apos;t open.</p>
            <p className="mt-1 text-body text-[var(--color-ink-text)] break-words">{error}</p>
            <button type="button" onClick={retryOpen}
              className="mt-3 h-9 pointer-coarse:h-11 px-4 rounded-lg border border-[var(--color-ink-text)] text-body font-medium text-[var(--color-ink-fg)] hover:bg-[color-mix(in_srgb,var(--color-ink-fg)_12%,transparent)]">
              Try again
            </button>
          </div>
        ) : !url ? (
          <div className="mt-16 flex items-center justify-center gap-2 text-body text-[var(--color-ink-fg)] opacity-80" aria-busy="true">
            <Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" /> Getting the file…
          </div>
        ) : (
          <Document key={tries} options={PDF_DOC_OPTIONS} file={url}
            onLoadSuccess={(pdf) => { pdfRef.current = pdf as unknown as PdfLike; setNumPages(pdf.numPages); }}
            onLoadError={(e) => setError(friendlyError(e))}
            loading={<div className="mt-16 flex items-center justify-center gap-2 text-body text-[var(--color-ink-fg)] opacity-80"><Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" /> Opening the document…</div>}>
            <div className="flex flex-col items-center gap-4">
              {numPages !== null && Array.from({ length: numPages }, (_, i) => i + 1).map((p) => (
                <PageSlot key={p} n={p} width={width} height={heightOf(p)} drawn={near.has(p)}
                  register={register} onAspect={onAspect} center={center}
                  flash={flash === p} proof={pageQuotes.get(p)} hasProof={pageQuotes.has(p)}
                  term={term} termNorm={termNorm} hit={hitPages.has(p)}
                  focus={focus && focus.page === p ? focus : null} />
              ))}
            </div>
          </Document>
        )}
      </div>
    </>
  );

  if (embedded) {
    return (
      <div className="relative h-full w-full flex">
        <div className="w-full h-full bg-[var(--color-surface)] flex flex-col overflow-hidden">{body}</div>
      </div>
    );
  }
  // Large: the app's one dialog (backdrop, Escape, a sheet on a phone).
  return (
    <Modal onClose={close} size="full" label={target.title} className="h-[90vh] max-sm:h-[92dvh] overflow-hidden">
      {body}
    </Modal>
  );
}

/** One page: its place held at its size until it comes near the screen,
 *  then drawn with its text layer, proof marked yellow and search hits
 *  marked gray, the current hit blue. The page brings the mark it is asked
 *  for (`focus`) to the middle once its words are drawn. */
const PageSlot = React.memo(function PageSlot({ n, width, height, drawn, register, flash, proof, hasProof, term, termNorm, hit, focus, center, onAspect }: {
  n: number; width: number; height: number; drawn: boolean;
  register: (n: number, el: HTMLDivElement | null) => void;
  flash: boolean;
  proof: PageQuote[] | undefined; hasProof: boolean;
  term: string; termNorm: string; hit: boolean;
  focus: Focus | null;
  center: (el: HTMLElement) => void;
  onAspect: (n: number, a: number) => void;
}) {
  const holder = useRef<HTMLDivElement | null>(null);
  const setRef = useCallback((el: HTMLDivElement | null) => { holder.current = el; register(n, el); }, [register, n]);
  // Counts each time the page's words are drawn again (zoom, a new search).
  const [layer, setLayer] = useState(0);
  // One function for the page's whole life. A new one on every draw made
  // the page draw its words again, which called it again: a loop.
  const wordsDrawn = useCallback(() => setLayer((l) => l + 1), []);
  const renderer = useCallback(({ str }: { str: string }) => {
    if (hit && term) {
      const marked = markOccurrences(str, term);
      if (marked) return marked;
      // A phrase that runs across items: mark the items it covers.
      const norm = normalizeText(str);
      if (termNorm.length >= 6 && norm.length >= 6 && (norm.includes(termNorm) || termNorm.includes(norm))) {
        return FIND_MARK(escapeHtml(str));
      }
    }
    const m = proofMatch(str, proof);
    return m ? PROOF_MARK(m.level, escapeHtml(str), m.at) : escapeHtml(str);
  }, [hit, term, termNorm, proof]);

  // The current match wears the strong color, and each ask to show a mark
  // is answered once: redrawing the words later does not pull the reader back.
  const answered = useRef(0);
  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const marks = el.querySelectorAll<HTMLElement>("mark[data-find]");
    marks.forEach((m) => { m.style.background = FIND_WEAK; });
    if (!focus) return;
    const mark = focus.kind === "find"
      ? marks[Math.min(focus.index, marks.length - 1)]
      : el.querySelector<HTMLElement>(`mark[data-proof="${focus.index}"]`) ?? el.querySelector<HTMLElement>("mark[data-proof]");
    if (!mark) {
      // A match that runs across two lines is counted but has no mark of its
      // own: once the page's words are drawn (react-pdf adds .endOfContent
      // last), bring the page itself to the middle, once.
      if (focus.kind === "find" && answered.current !== focus.nonce && el.querySelector(".textLayer .endOfContent")) {
        answered.current = focus.nonce;
        center(el);
      }
      return;
    }
    if (focus.kind === "find") mark.style.background = FIND_STRONG;
    if (answered.current === focus.nonce) return;
    answered.current = focus.nonce;
    center(mark);
  }, [focus, layer, center]);

  return (
    <div ref={setRef} data-page={n} style={{ width, minHeight: height }}
      className={`relative shrink-0 bg-[#fff] rounded-sm transition-shadow duration-500 motion-reduce:transition-none ${flash
        ? "shadow-[0_0_0_4px_var(--proof-mark)]"
        : "shadow-[0_1px_3px_rgb(0_0_0/0.4)]"}`}>
      {drawn ? (
        <Page pageNumber={n} width={width} customTextRenderer={renderer} renderAnnotationLayer={false}
          onLoadSuccess={(pg) => { const w = pg.originalWidth, h = pg.originalHeight; if (w > 0 && h > 0) onAspect(n, h / w); }}
          onRenderTextLayerSuccess={wordsDrawn}
          loading={<div style={{ height }} className="grid place-items-center text-body text-[#64748b]"><Loader2 className="w-5 h-5 animate-spin motion-reduce:animate-none" /></div>} />
      ) : (
        <div style={{ height }} aria-hidden />
      )}
      {/* The page number, and a mark where the proof is. */}
      <span className="absolute -left-px -top-px px-1.5 h-6 inline-flex items-center gap-1 rounded-br-md rounded-tl-sm bg-[var(--color-ink)] text-caption font-semibold tabular-nums text-[var(--color-ink-fg)]">
        {n}{hasProof && <span aria-label="has proof" className="w-2 h-2 rounded-full bg-[var(--proof-mark)]" />}
      </span>
    </div>
  );
});
