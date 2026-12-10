// lib/proofMarks.ts — which words on a PDF page are the proof, and which
// match a search. One piece, used by the cited-page viewer and the
// whole-document viewer, so a proof lights up the same way in both.
//
// A PDF's text layer comes as items (a line, a few words, sometimes one
// word). A cited passage is matched against them three ways: the item sits
// inside the passage, the passage sits inside the item, or the item
// straddles a short passage's start or end. A layer broken into single
// words falls back to "all of this item's words come from one passage".

export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

/** Lowercase letters and digits, single spaces: how pages and quotes are compared. */
export const normalizeText = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A text-layer line that STRADDLES a short cited span: its tail opens the
 *  span, or its head closes it. Exact-phrase citations are often shorter
 *  than one printed line, or cross a line break, so plain containment marks
 *  nothing. 12+ shared chars keeps chance overlaps out. */
export const straddles = (item: string, quote: string): boolean => {
  const max = Math.min(item.length, quote.length);
  for (let k = max; k >= 12; k--) {
    if (quote.startsWith(item.slice(item.length - k)) || quote.endsWith(item.slice(0, k))) return true;
  }
  return false;
};

export interface PageQuote { norm: string; words: Set<string> }

/** The cited passages, grouped by page. Word sets stay PER QUOTE: a union
 *  across several citations builds a vocabulary big enough to light up
 *  unrelated sentences, and each highlight must match its own claim. */
export function quotesByPage(list: Array<{ page: number; quote: string | null | undefined }>): Map<number, PageQuote[]> {
  const m = new Map<number, PageQuote[]>();
  for (const s of list) {
    if (!s.quote) continue;
    const entries = m.get(s.page) ?? [];
    const norm = normalizeText(s.quote);
    const words = new Set<string>();
    for (const w of norm.split(" ")) { if (w.length >= 4) words.add(w); }
    entries.push({ norm, words });
    m.set(s.page, entries);
  }
  return m;
}

/** How strongly a text-layer item is part of a cited passage: 2 a solid
 *  match, 1 a match by its words only (fragmented layers), 0 none. */
export function proofLevel(str: string, pq: PageQuote[] | undefined): 0 | 1 | 2 {
  if (!pq || pq.length === 0) return 0;
  const norm = normalizeText(str);
  if ((norm.length >= 10 && pq.some((q) => q.norm.includes(norm)))
    || pq.some((q) => q.norm.length >= 12 && q.norm.length <= 400
      && (norm.includes(q.norm) || straddles(norm, q.norm)))) return 2;
  const words = norm.split(" ").filter((w) => w.length >= 4);
  if (words.length > 0 && words.some((w) => w.length >= 5)
    && pq.some((q) => words.every((w) => q.words.has(w)))) return 1;
  return 0;
}

export const PROOF_MARK = (level: 1 | 2, safe: string) =>
  `<mark style="background: rgba(250, 204, 21, ${level === 2 ? 0.55 : 0.45}); color: transparent; border-radius: 2px;">${safe}</mark>`;
export const FIND_MARK = (safe: string, strong = false) =>
  `<mark style="background: ${strong ? "rgba(37, 99, 235, 0.42)" : "rgba(100, 116, 139, 0.45)"}; color: transparent; border-radius: 2px;">${safe}</mark>`;

/** An item's HTML with every case-insensitive occurrence of `term` marked.
 *  null when the term isn't in it as typed. */
export function markOccurrences(str: string, term: string, strong = false): string | null {
  const t = term.trim();
  if (t.length < 2) return null;
  const lower = str.toLowerCase();
  const needle = t.toLowerCase();
  let at = lower.indexOf(needle);
  if (at < 0) return null;
  let out = "";
  let from = 0;
  while (at >= 0) {
    out += escapeHtml(str.slice(from, at)) + FIND_MARK(escapeHtml(str.slice(at, at + t.length)), strong);
    from = at + t.length;
    at = lower.indexOf(needle, from);
  }
  return out + escapeHtml(str.slice(from));
}

/** How many times `normTerm` (normalized) occurs in a page's normalized text. */
export function countHits(normPage: string, normTerm: string): number {
  if (!normTerm || normTerm.length < 2) return 0;
  let n = 0;
  let at = normPage.indexOf(normTerm);
  while (at >= 0) { n++; at = normPage.indexOf(normTerm, at + normTerm.length); }
  return n;
}
