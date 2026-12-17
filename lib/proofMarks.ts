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

/** Which cited passage a text-layer item belongs to (`at`, its place in the
 *  page's list) and how strongly: 2 a solid match, 1 a match by its words
 *  only (fragmented layers). null when it is part of none. */
export function proofMatch(str: string, pq: PageQuote[] | undefined): { level: 1 | 2; at: number } | null {
  if (!pq || pq.length === 0) return null;
  const norm = normalizeText(str);
  if (norm.length >= 10) {
    const at = pq.findIndex((q) => q.norm.includes(norm));
    if (at >= 0) return { level: 2, at };
  }
  const span = pq.findIndex((q) => q.norm.length >= 12 && q.norm.length <= 400
    && (norm.includes(q.norm) || straddles(norm, q.norm)));
  if (span >= 0) return { level: 2, at: span };
  const words = norm.split(" ").filter((w) => w.length >= 4);
  if (words.length > 0 && words.some((w) => w.length >= 5)) {
    const at = pq.findIndex((q) => words.every((w) => q.words.has(w)));
    if (at >= 0) return { level: 1, at };
  }
  return null;
}

/** How strongly a text-layer item is part of a cited passage: 2 a solid
 *  match, 1 a match by its words only (fragmented layers), 0 none. */
export function proofLevel(str: string, pq: PageQuote[] | undefined): 0 | 1 | 2 {
  return proofMatch(str, pq)?.level ?? 0;
}

// Marks are drawn on the page itself, and the paper is always white: these
// colors are fixed on purpose (they do not follow the theme).
export const FIND_WEAK = "rgba(100, 116, 139, 0.45)";
export const FIND_STRONG = "rgba(37, 99, 235, 0.42)";

/** A proof mark. `at` names which cited passage it belongs to, so a viewer
 *  can scroll to that passage's words. */
export const PROOF_MARK = (level: 1 | 2, safe: string, at?: number) =>
  `<mark data-proof="${at ?? ""}" style="background: color-mix(in srgb, var(--proof-mark) ${level === 2 ? 55 : 45}%, transparent); color: transparent; border-radius: 2px;">${safe}</mark>`;
export const FIND_MARK = (safe: string, strong = false) =>
  `<mark data-find style="background: ${strong ? FIND_STRONG : FIND_WEAK}; color: transparent; border-radius: 2px;">${safe}</mark>`;

/** The search term as a pattern over the page's own letters. Pages and
 *  terms are compared as lower-case words and digits (normalizeText), so
 *  the pattern lets any run of other characters stand between the words:
 *  "P 101" finds "P-101".
 *
 *  A tag is found however it's typed, as in every other search: "v4",
 *  "V-4" and "v 04" all find V-4 on the page, and not "REV 4" (the tag
 *  starts a word) or V-41 (its number ends there). `lead` says the pattern
 *  opens with the character before the tag, which is not part of the match.
 *
 *  One pattern for the marks and for the count, so the two always agree. */
function termPattern(term: string): { re: RegExp; lead: boolean } | null {
  const norm = normalizeText(term);
  if (norm.length < 2) return null;
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = norm.split(" ");
  const units: Array<{ src: string; tag: boolean }> = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    // "v4", "p101a": a tag typed as one word.
    const one = w.match(/^([a-z]{1,5})0*(\d+[a-z]{0,2})$/);
    if (one) { units.push({ src: `${one[1]}[^a-z0-9]*0*${one[2]}`, tag: true }); continue; }
    // "v 4", "V-04": its letters, then its number.
    const num = /^[a-z]{1,5}$/.test(w) ? (words[i + 1] ?? "").match(/^0*(\d+[a-z]{0,2})$/) : null;
    if (num) { units.push({ src: `${w}[^a-z0-9]*0*${num[1]}`, tag: true }); i++; continue; }
    units.push({ src: esc(w), tag: false });
  }
  const lead = units[0].tag;
  const src = `${lead ? "(^|[^a-z0-9])" : ""}${units.map((u) => u.src).join("[^a-z0-9]+")}${units[units.length - 1].tag ? "(?![0-9])" : ""}`;
  return { re: new RegExp(src, "gi"), lead };
}

/** An item's HTML with every occurrence of `term` marked, matched the way
 *  countHits counts. null when the term isn't in it. */
export function markOccurrences(str: string, term: string, strong = false): string | null {
  const p = termPattern(term);
  if (!p) return null;
  let out = "";
  let from = 0;
  let marked = false;
  let m: RegExpExecArray | null;
  while ((m = p.re.exec(str))) {
    if (m[0].length === 0) { p.re.lastIndex++; continue; }
    const skip = p.lead ? (m[1] ?? "").length : 0;
    out += escapeHtml(str.slice(from, m.index + skip)) + FIND_MARK(escapeHtml(m[0].slice(skip)), strong);
    from = m.index + m[0].length;
    marked = true;
  }
  return marked ? out + escapeHtml(str.slice(from)) : null;
}

/** How many times `normTerm` (normalized) occurs in a page's normalized text. */
export function countHits(normPage: string, normTerm: string): number {
  const p = termPattern(normTerm ?? "");
  if (!p) return 0;
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = p.re.exec(normPage))) {
    if (m[0].length === 0) { p.re.lastIndex++; continue; }
    n++;
  }
  return n;
}
