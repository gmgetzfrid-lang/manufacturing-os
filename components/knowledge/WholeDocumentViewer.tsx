"use client";

// components/knowledge/WholeDocumentViewer.tsx — the whole proof document.
// The cited-page viewer opens ONE page at the cited words; this opens every
// page in one scroll, searchable from end to end, with every passage the
// answer cited marked on its page and a row of proof chips to jump to each.
// Pages are drawn only as they come near the screen, so a 300-page standard
// opens as fast as a 3-page one; search reads the words of every page the
// first time it runs and says how far it has got.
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
import {
  escapeHtml, normalizeText, quotesByPage, proofLevel, markOccurrences, countHits, PROOF_MARK, FIND_MARK,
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

export default function WholeDocumentViewer({ target, onClose, embedded = false, onExpand }: {
  target: WholeTarget;
  onClose: () => void;
  /** Docked in a panel (fills it, no backdrop, Escape left to the host). */
  embedded?: boolean;
  /** Docked: open it large, over the page. */
  onExpand?: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [numPages, setNumPages] = useState<number | null>(null);
  const pdfRef = useRef<PdfLike | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const slots = useRef(new Map<number, HTMLDivElement>());
  const [baseWidth, setBaseWidth] = useState(720);
  const [zoom, setZoom] = useState(1);
  const [aspects, setAspects] = useState<Map<number, number>>(() => new Map());
  const [near, setNear] = useState<Set<number>>(() => new Set([target.page]));
  const [current, setCurrent] = useState(target.page);
  const [flash, setFlash] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    setUrl(null); setError(null);
    getSignedUrlForPath(target.fileKey, 3600)
      .then((u) => { if (!cancelled) setUrl(u); })
      .catch((e) => { if (!cancelled) setError(friendlyError(e)); });
    return () => { cancelled = true; };
  }, [target.fileKey]);

  useEffect(() => {
    if (embedded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, embedded]);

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
    const reduce = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    root.scrollTo({ top: Math.max(0, el.offsetTop - 12), behavior: opts.smooth && !reduce ? "smooth" : "auto" });
    setCurrent(p);
    if (opts.flash) setFlash(p);
  }, []);
  useEffect(() => {
    if (flash === null) return;
    const t = setTimeout(() => setFlash(null), 1600);
    return () => clearTimeout(t);
  }, [flash]);

  // Open at the cited page once the pages are laid out.
  const opened = useRef(false);
  useEffect(() => {
    if (!numPages || opened.current) return;
    opened.current = true;
    requestAnimationFrame(() => goTo(Math.min(Math.max(1, target.page), numPages), { flash: true }));
  }, [numPages, target.page, goTo]);

  // A zoom keeps you on the page you were reading.
  const zoomed = useRef(zoom);
  useEffect(() => {
    if (zoomed.current === zoom) return;
    zoomed.current = zoom;
    const p = current;
    requestAnimationFrame(() => goTo(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom]);

  // ── The proof: every cited passage of this document, by page ──
  const proofs = useMemo(() => {
    const seen = new Set<string>();
    return [...target.proofs]
      .sort((a, b) => a.page - b.page || a.n - b.n)
      .filter((p) => { const k = `${p.n}:${p.page}`; if (seen.has(k)) return false; seen.add(k); return true; });
  }, [target.proofs]);
  const pageQuotes = useMemo(() => quotesByPage(proofs), [proofs]);
  const proofPages = useMemo(() => [...new Set(proofs.map((p) => p.page))], [proofs]);

  // ── Search the whole document ──
  const [findInput, setFindInput] = useState("");
  const [term, setTerm] = useState("");
  const [texts, setTexts] = useState<string[] | null>(null);
  const [reading, setReading] = useState<{ done: number; total: number } | null>(null);
  const [hitIdx, setHitIdx] = useState(0);
  const readingRef = useRef(false);

  const readAll = useCallback(async () => {
    const pdf = pdfRef.current;
    if (!pdf || readingRef.current) return;
    readingRef.current = true;
    const out: string[] = [];
    setReading({ done: 0, total: pdf.numPages });
    try {
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const tc = await page.getTextContent();
        out.push(normalizeText(tc.items.map((it) => it.str ?? "").join(" ")));
        if (p % 8 === 0 || p === pdf.numPages) {
          setTexts([...out]);
          setReading({ done: p, total: pdf.numPages });
          // Let the page breathe between batches.
          await new Promise((r) => setTimeout(r, 0));
        }
      }
    } catch (e) {
      setError(`Couldn't read the words of every page: ${friendlyError(e)}`);
    } finally {
      setReading(null);
      readingRef.current = false;
    }
  }, []);

  const termNorm = useMemo(() => normalizeText(term), [term]);
  const hits = useMemo(() => {
    if (!texts || termNorm.length < 2) return [] as Array<{ page: number; count: number }>;
    const out: Array<{ page: number; count: number }> = [];
    texts.forEach((t, i) => { const c = countHits(t, termNorm); if (c > 0) out.push({ page: i + 1, count: c }); });
    return out;
  }, [texts, termNorm]);
  const occurrences = useMemo(() => hits.flatMap((h) => Array.from({ length: h.count }, () => h.page)), [hits]);
  const hitPages = useMemo(() => new Set(hits.map((h) => h.page)), [hits]);
  const hitPage = occurrences.length > 0 ? occurrences[Math.min(hitIdx, occurrences.length - 1)] : null;

  const runFind = (dir: 1 | -1 = 1) => {
    const t = findInput.trim();
    if (!t) { setTerm(""); return; }
    if (t !== term) {
      setTerm(t);
      // The first hit at or after the page you're on.
      setHitIdx(-1);
      if (!texts) void readAll();
      return;
    }
    if (occurrences.length === 0) return;
    setHitIdx((i) => (i + dir + occurrences.length) % occurrences.length);
  };
  // Find as you type: a short pause in typing runs the search (Enter and
  // the arrows still step through the matches).
  useEffect(() => {
    const t = findInput.trim();
    if (t === term) return;
    const id = window.setTimeout(() => {
      if (t.length < 2) { setTerm(""); return; }
      setTerm(t);
      setHitIdx(-1);
      if (!texts) void readAll();
    }, 300);
    return () => window.clearTimeout(id);
  }, [findInput, term, texts, readAll]);
  // A new term lands on the first hit from where you are (while the pages
  // are still being read, it waits for one at or after this page).
  useEffect(() => {
    if (hitIdx !== -1 || occurrences.length === 0) return;
    const from = occurrences.findIndex((p) => p >= current);
    if (from < 0 && reading) return;
    setHitIdx(from >= 0 ? from : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [occurrences, hitIdx, reading]);
  useEffect(() => {
    if (hitPage !== null && hitIdx >= 0) goTo(hitPage, { smooth: true });
  }, [hitPage, hitIdx, goTo]);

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
      ? occurrences.length > 0 ? `${Math.max(0, hitIdx) + 1} of ${occurrences.length} · page ${hitPage}` : "Not in this document"
      : "";

  return (
    <div className={embedded
      ? "relative h-full w-full flex"
      : "fixed inset-0 z-[60] bg-[color-mix(in_srgb,var(--color-ink)_70%,transparent)] flex items-center justify-center"}
      onClick={embedded ? undefined : onClose}>
      <div role={embedded ? undefined : "dialog"} aria-modal={embedded ? undefined : true} aria-label={embedded ? undefined : target.title}
        className={embedded
          ? "w-full h-full bg-[var(--color-surface)] flex flex-col overflow-hidden"
          : "w-[80vw] h-[88vh] max-md:w-[96vw] max-md:h-[94vh] bg-[var(--color-surface)] rounded-xl ui-float flex flex-col overflow-hidden ui-float-in"}
        onClick={(e) => e.stopPropagation()}>
        {/* Where you are, the document (big), what's marked in it. */}
        <div className="px-4 sm:px-5 pt-3 pb-3 shrink-0">
          <div className="flex items-center gap-1.5 min-h-9">
            <div className="min-w-0 flex-1 truncate text-body font-medium text-[var(--color-text-muted)]">
              {target.source === "attachment" ? "Your file, whole" : "Whole document"}{numPages ? ` · page ${current} of ${numPages}` : ""}
            </div>
            {url && (
              <a href={`${url}#page=${current}`} target="_blank" rel="noopener noreferrer"
                className={`${square} max-sm:hidden`} title="Open the PDF in a new tab" aria-label="Open the PDF in a new tab">
                <ExternalLink className="w-4 h-4" />
              </a>
            )}
            {onExpand && (
              <button type="button" onClick={onExpand} className={square} title="Open large" aria-label="Open large">
                <Maximize2 className="w-4 h-4" />
              </button>
            )}
            <button type="button" onClick={onClose} aria-label="Close" title={embedded ? "Close" : "Close (Esc)"}
              className="pointer-coarse:size-11 w-9 h-9 grid place-items-center rounded-lg bg-[var(--color-surface-2)] text-[var(--color-text-muted)] hover:text-[var(--color-text)]">
              <X className="w-4 h-4" />
            </button>
          </div>
          <h2 className="mt-1 font-display text-section sm:text-title leading-[1.1] font-semibold text-[var(--color-text)] line-clamp-2 break-words">
            {target.title.replace(/\.pdf$/i, "")}
          </h2>
          <p className="mt-1 text-body text-[var(--color-text-muted)] line-clamp-2">{stateLine}</p>
        </div>

        {/* Find in the whole document, step through the hits, zoom. */}
        <div className="px-3 sm:px-4 py-2 border-y border-[var(--color-border)] shrink-0 space-y-2">
          <div className="flex items-center gap-x-2 gap-y-2 flex-wrap">
            <form className="flex items-center gap-1 min-w-0 flex-1 basis-60" role="search"
              onSubmit={(e) => { e.preventDefault(); runFind(1); }}>
              <div className="relative min-w-0 flex-1">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--color-text-muted)]" aria-hidden />
                <input type="search" value={findInput} onChange={(e) => setFindInput(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Enter" && e.shiftKey) { e.preventDefault(); runFind(-1); } }}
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
            <div className="flex items-center">
              <button onClick={() => setZoom((z) => Math.max(0.5, z / 1.2))} className={iconTool} title="Zoom out" aria-label="Zoom out">
                <ZoomOut className="w-4 h-4" />
              </button>
              <button onClick={() => setZoom(1)}
                className="pointer-coarse:h-11 h-8 px-1.5 rounded-lg text-body font-medium tabular-nums text-[var(--color-text-muted)] hover:bg-[var(--color-surface-2)]"
                title="Fit the width" aria-label="Fit the width">
                {Math.round(zoom * 100)}%
              </button>
              <button onClick={() => setZoom((z) => Math.min(4, z * 1.2))} className={iconTool} title="Zoom in" aria-label="Zoom in">
                <ZoomIn className="w-4 h-4" />
              </button>
            </div>
          </div>
          {findStatus && (
            <p className="flex items-center gap-1.5 text-body text-[var(--color-text-muted)]" aria-live="polite">
              {reading && <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden />}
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
                    <button type="button" onClick={() => goTo(p.page, { flash: true, smooth: true })}
                      title={p.label ? `${p.label} · page ${p.page}` : `Page ${p.page}`}
                      aria-current={current === p.page ? "page" : undefined}
                      className={`h-8 pointer-coarse:h-11 px-2.5 inline-flex items-center gap-1.5 rounded-lg border text-body font-medium tabular-nums transition-colors ${current === p.page
                        ? "border-[var(--color-text)] bg-[var(--color-surface-2)] text-[var(--color-text)]"
                        : "border-[var(--color-border-strong)] bg-[var(--color-surface)] text-[var(--color-text)] hover:bg-[var(--color-surface-2)]"}`}>
                      <span className="inline-grid place-items-center min-w-5 h-5 px-1 rounded bg-[rgba(250,204,21,0.55)] text-caption font-semibold text-[var(--color-text)]">{p.n}</span>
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
            </div>
          ) : !url ? (
            <div className="mt-16 flex items-center justify-center gap-2 text-body text-[var(--color-ink-fg)] opacity-80" aria-busy="true">
              <Loader2 className="w-5 h-5 animate-spin" /> Getting the file…
            </div>
          ) : (
            <Document options={PDF_DOC_OPTIONS} file={url}
              onLoadSuccess={(pdf) => { pdfRef.current = pdf as unknown as PdfLike; setNumPages(pdf.numPages); }}
              onLoadError={(e) => setError(`Couldn't open the PDF: ${e.message}`)}
              loading={<div className="mt-16 flex items-center justify-center gap-2 text-body text-[var(--color-ink-fg)] opacity-80"><Loader2 className="w-5 h-5 animate-spin" /> Opening the document…</div>}>
              <div className="flex flex-col items-center gap-4">
                {numPages !== null && Array.from({ length: numPages }, (_, i) => i + 1).map((p) => (
                  <PageSlot key={p} n={p} width={width} height={heightOf(p)} drawn={near.has(p)}
                    register={register} onAspect={onAspect}
                    flash={flash === p} proof={pageQuotes.get(p)} hasProof={pageQuotes.has(p)}
                    term={term} termNorm={termNorm} hit={hitPages.has(p)} strong={hitPage === p} />
                ))}
              </div>
            </Document>
          )}
        </div>
      </div>
    </div>
  );
}

/** One page: its place held at its size until it comes near the screen,
 *  then drawn with its text layer, proof marked yellow and search hits
 *  marked (blue on the page of the current hit, gray elsewhere). */
const PageSlot = React.memo(function PageSlot({ n, width, height, drawn, register, flash, proof, hasProof, term, termNorm, hit, strong, onAspect }: {
  n: number; width: number; height: number; drawn: boolean;
  register: (n: number, el: HTMLDivElement | null) => void;
  flash: boolean;
  proof: PageQuote[] | undefined; hasProof: boolean;
  term: string; termNorm: string; hit: boolean; strong: boolean;
  onAspect: (n: number, a: number) => void;
}) {
  const setRef = useCallback((el: HTMLDivElement | null) => register(n, el), [register, n]);
  const renderer = useCallback(({ str }: { str: string }) => {
    if (hit && term) {
      const marked = markOccurrences(str, term, strong);
      if (marked) return marked;
      // A phrase that runs across items: mark the items it covers.
      const norm = normalizeText(str);
      if (termNorm.length >= 6 && norm.length >= 6 && (norm.includes(termNorm) || termNorm.includes(norm))) {
        return FIND_MARK(escapeHtml(str), strong);
      }
    }
    const level = proofLevel(str, proof);
    return level ? PROOF_MARK(level, escapeHtml(str)) : escapeHtml(str);
  }, [hit, term, termNorm, strong, proof]);
  return (
    <div ref={setRef} data-page={n} style={{ width, minHeight: height }}
      className={`relative shrink-0 bg-[var(--color-surface)] rounded-sm transition-shadow duration-500 ${flash
        ? "shadow-[0_0_0_4px_rgba(250,204,21,0.8)]"
        : "shadow-[0_1px_3px_rgb(0_0_0/0.4)]"}`}>
      {drawn ? (
        <Page pageNumber={n} width={width} customTextRenderer={renderer} renderAnnotationLayer={false}
          onLoadSuccess={(pg) => { const w = pg.originalWidth, h = pg.originalHeight; if (w > 0 && h > 0) onAspect(n, h / w); }}
          loading={<div style={{ height }} className="grid place-items-center text-body text-[var(--color-text-muted)]"><Loader2 className="w-5 h-5 animate-spin" /></div>} />
      ) : (
        <div style={{ height }} aria-hidden />
      )}
      {/* The page number, and a mark where the proof is. */}
      <span className="absolute -left-px -top-px px-1.5 h-6 inline-flex items-center gap-1 rounded-br-md rounded-tl-sm bg-[var(--color-ink)] text-caption font-semibold tabular-nums text-[var(--color-ink-fg)]">
        {n}{hasProof && <span aria-label="has proof" className="w-2 h-2 rounded-full bg-[rgb(250,204,21)]" />}
      </span>
    </div>
  );
});
